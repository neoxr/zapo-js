import {
    buildAcsCredential,
    createBlindedToken,
    deriveSharedSecret,
    unblindToken
} from '@message/music/acs-crypto'
import { WA_IQ_TYPES } from '@protocol/constants'
import { WA_DEFAULTS } from '@protocol/defaults'
import { findNodeChild, getNodeBytesContent } from '@transport/node/helpers'
import { buildIqNode, parseIqError } from '@transport/node/query'
import type { BinaryNode } from '@transport/types'

/**
 * Fetches and caches ACS anonymous credentials ("privacy pass" tokens) over the
 * `privatestats` IQ, mirroring WA Web's `WAWebFetchACSTokens` +
 * `WAWebRedeemACSTokenFromStorage` legacy path. A signed token is redeemed at
 * most {@link MAX_REDEEMS_PER_TOKEN} times and lives {@link MAX_TOKEN_AGE_SECONDS}.
 *
 * Note: WA Web can instead issue tokens through a GraphQL mutation for projects
 * listed in the `acs_graphql_issuance_projects` AB prop. That path is not implemented here.
 */

export const MAX_REDEEMS_PER_TOKEN = 50
export const MAX_TOKEN_AGE_SECONDS = 86_400
const TOKENS_PER_BATCH = 5
const MAX_FETCH_ATTEMPTS = 3
const RETRYABLE_ERROR_CODE = 500

export type WaAcsQuery = (node: BinaryNode, timeoutMs?: number) => Promise<BinaryNode>

interface StoredToken {
    readonly token: Uint8Array
    readonly sharedSecret: Uint8Array
    readonly issuedAtSeconds: number
    redeemCount: number
}

export class WaAcsCredentialProvider {
    private readonly tokens = new Map<string, StoredToken[]>()
    private readonly inflight = new Map<string, Promise<void>>()

    public constructor(
        private readonly query: WaAcsQuery,
        private readonly nowSeconds: () => number = () => Math.floor(Date.now() / 1000)
    ) {}

    /** Returns an `acs_token` form value for `project`, fetching a fresh token batch when needed. */
    public async getCredential(project: string, payload?: Uint8Array): Promise<string> {
        let stored = this.pickToken(project)
        if (!stored) {
            await this.refill(project)
            stored = this.pickToken(project)
        }
        if (!stored) throw new Error(`failed to obtain an ACS token for ${project}`)
        stored.redeemCount += 1
        return buildAcsCredential(stored.token, stored.sharedSecret, payload)
    }

    /** Drops cached tokens, e.g. after the server answered 401. */
    public invalidate(project: string): void {
        this.tokens.delete(project)
    }

    private pickToken(project: string): StoredToken | undefined {
        const now = this.nowSeconds()
        const valid = (this.tokens.get(project) ?? []).filter(
            (token) =>
                token.redeemCount < MAX_REDEEMS_PER_TOKEN &&
                now - token.issuedAtSeconds < MAX_TOKEN_AGE_SECONDS
        )
        this.tokens.set(project, valid)
        return valid[0]
    }

    private refill(project: string): Promise<void> {
        const existing = this.inflight.get(project)
        if (existing) return existing
        const task = this.fetchBatch(project).finally(() => this.inflight.delete(project))
        this.inflight.set(project, task)
        return task
    }

    private async fetchBatch(project: string): Promise<void> {
        const results = await Promise.allSettled(
            Array.from({ length: TOKENS_PER_BATCH }, () => this.fetchOne(project))
        )
        const fresh: StoredToken[] = []
        let firstError: unknown
        for (const result of results) {
            if (result.status === 'fulfilled') fresh.push(result.value)
            else firstError ??= result.reason
        }
        if (fresh.length === 0) {
            throw firstError instanceof Error ? firstError : new Error('acs token fetch failed')
        }
        this.tokens.set(project, [...(this.tokens.get(project) ?? []), ...fresh])
    }

    private async fetchOne(project: string): Promise<StoredToken> {
        let lastError: unknown
        for (let attempt = 0; attempt < MAX_FETCH_ATTEMPTS; attempt += 1) {
            const blinded = createBlindedToken()
            const response = await this.query(
                buildIqNode(WA_IQ_TYPES.GET, WA_DEFAULTS.HOST_DOMAIN, 'privatestats', [
                    {
                        tag: 'sign_credential',
                        attrs: { version: '2' },
                        content: [
                            { tag: 'blinded_credential', attrs: {}, content: blinded.blindedToken },
                            { tag: 'project_name', attrs: {}, content: project }
                        ]
                    }
                ])
            )
            if (response.attrs.type !== WA_IQ_TYPES.RESULT) {
                const error = parseIqError(response)
                lastError = new Error(`acs sign_credential failed (${error.code}: ${error.text})`)
                if (error.numericCode !== RETRYABLE_ERROR_CODE) throw lastError
                continue
            }
            const signCredential = findNodeChild(response, 'sign_credential')
            const signed = getNodeBytesContent(
                findNodeChild(signCredential ?? response, 'signed_credential')
            )
            const publicKey = getNodeBytesContent(
                findNodeChild(signCredential ?? response, 'acs_public_key')
            )
            if (!signCredential || !signed || !publicKey) {
                throw new Error('acs sign_credential response is missing credential fields')
            }
            const unblinded = unblindToken(signed, blinded.blindingFactor, publicKey)
            if (!unblinded) throw new Error('acs signed credential is not a valid curve point')
            const issuedAt = Number(signCredential.attrs.t)
            return {
                token: blinded.token,
                sharedSecret: deriveSharedSecret(blinded.token, unblinded),
                issuedAtSeconds:
                    Number.isFinite(issuedAt) && issuedAt > 0 ? issuedAt : this.nowSeconds(),
                redeemCount: 0
            }
        }
        throw lastError instanceof Error ? lastError : new Error('acs sign_credential failed')
    }
}
