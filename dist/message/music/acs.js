"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.WaAcsCredentialProvider = exports.MAX_TOKEN_AGE_SECONDS = exports.MAX_REDEEMS_PER_TOKEN = void 0;
const acs_crypto_1 = require("./acs-crypto.js");
const constants_1 = require("../../protocol/constants.js");
const defaults_1 = require("../../protocol/defaults.js");
const helpers_1 = require("../../transport/node/helpers.js");
const query_1 = require("../../transport/node/query.js");
/**
 * Fetches and caches ACS anonymous credentials ("privacy pass" tokens) over the
 * `privatestats` IQ, mirroring WA Web's `WAWebFetchACSTokens` +
 * `WAWebRedeemACSTokenFromStorage` legacy path. A signed token is redeemed at
 * most {@link MAX_REDEEMS_PER_TOKEN} times and lives {@link MAX_TOKEN_AGE_SECONDS}.
 *
 * Note: WA Web can instead issue tokens through a GraphQL mutation for projects
 * listed in the `acs_graphql_issuance_projects` AB prop. That path is not implemented here.
 */
exports.MAX_REDEEMS_PER_TOKEN = 50;
exports.MAX_TOKEN_AGE_SECONDS = 86400;
const TOKENS_PER_BATCH = 5;
const MAX_FETCH_ATTEMPTS = 3;
const RETRYABLE_ERROR_CODE = 500;
class WaAcsCredentialProvider {
    constructor(query, nowSeconds = () => Math.floor(Date.now() / 1000)) {
        this.query = query;
        this.nowSeconds = nowSeconds;
        this.tokens = new Map();
        this.inflight = new Map();
    }
    /** Returns an `acs_token` form value for `project`, fetching a fresh token batch when needed. */
    async getCredential(project, payload) {
        let stored = this.pickToken(project);
        if (!stored) {
            await this.refill(project);
            stored = this.pickToken(project);
        }
        if (!stored)
            throw new Error(`failed to obtain an ACS token for ${project}`);
        stored.redeemCount += 1;
        return (0, acs_crypto_1.buildAcsCredential)(stored.token, stored.sharedSecret, payload);
    }
    /** Drops cached tokens, e.g. after the server answered 401. */
    invalidate(project) {
        this.tokens.delete(project);
    }
    pickToken(project) {
        const now = this.nowSeconds();
        const valid = (this.tokens.get(project) ?? []).filter((token) => token.redeemCount < exports.MAX_REDEEMS_PER_TOKEN &&
            now - token.issuedAtSeconds < exports.MAX_TOKEN_AGE_SECONDS);
        this.tokens.set(project, valid);
        return valid[0];
    }
    refill(project) {
        const existing = this.inflight.get(project);
        if (existing)
            return existing;
        const task = this.fetchBatch(project).finally(() => this.inflight.delete(project));
        this.inflight.set(project, task);
        return task;
    }
    async fetchBatch(project) {
        const results = await Promise.allSettled(Array.from({ length: TOKENS_PER_BATCH }, () => this.fetchOne(project)));
        const fresh = [];
        let firstError;
        for (const result of results) {
            if (result.status === 'fulfilled')
                fresh.push(result.value);
            else
                firstError ?? (firstError = result.reason);
        }
        if (fresh.length === 0) {
            throw firstError instanceof Error ? firstError : new Error('acs token fetch failed');
        }
        this.tokens.set(project, [...(this.tokens.get(project) ?? []), ...fresh]);
    }
    async fetchOne(project) {
        let lastError;
        for (let attempt = 0; attempt < MAX_FETCH_ATTEMPTS; attempt += 1) {
            const blinded = (0, acs_crypto_1.createBlindedToken)();
            const response = await this.query((0, query_1.buildIqNode)(constants_1.WA_IQ_TYPES.GET, defaults_1.WA_DEFAULTS.HOST_DOMAIN, 'privatestats', [
                {
                    tag: 'sign_credential',
                    attrs: { version: '2' },
                    content: [
                        { tag: 'blinded_credential', attrs: {}, content: blinded.blindedToken },
                        { tag: 'project_name', attrs: {}, content: project }
                    ]
                }
            ]));
            if (response.attrs.type !== constants_1.WA_IQ_TYPES.RESULT) {
                const error = (0, query_1.parseIqError)(response);
                lastError = new Error(`acs sign_credential failed (${error.code}: ${error.text})`);
                if (error.numericCode !== RETRYABLE_ERROR_CODE)
                    throw lastError;
                continue;
            }
            const signCredential = (0, helpers_1.findNodeChild)(response, 'sign_credential');
            const signed = (0, helpers_1.getNodeBytesContent)((0, helpers_1.findNodeChild)(signCredential ?? response, 'signed_credential'));
            const publicKey = (0, helpers_1.getNodeBytesContent)((0, helpers_1.findNodeChild)(signCredential ?? response, 'acs_public_key'));
            if (!signCredential || !signed || !publicKey) {
                throw new Error('acs sign_credential response is missing credential fields');
            }
            const unblinded = (0, acs_crypto_1.unblindToken)(signed, blinded.blindingFactor, publicKey);
            if (!unblinded)
                throw new Error('acs signed credential is not a valid curve point');
            const issuedAt = Number(signCredential.attrs.t);
            return {
                token: blinded.token,
                sharedSecret: (0, acs_crypto_1.deriveSharedSecret)(blinded.token, unblinded),
                issuedAtSeconds: Number.isFinite(issuedAt) && issuedAt > 0 ? issuedAt : this.nowSeconds(),
                redeemCount: 0
            };
        }
        throw lastError instanceof Error ? lastError : new Error('acs sign_credential failed');
    }
}
exports.WaAcsCredentialProvider = WaAcsCredentialProvider;
