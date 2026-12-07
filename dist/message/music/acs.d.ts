import type { BinaryNode } from '../../transport/types.js';
/**
 * Fetches and caches ACS anonymous credentials ("privacy pass" tokens) over the
 * `privatestats` IQ, mirroring WA Web's `WAWebFetchACSTokens` +
 * `WAWebRedeemACSTokenFromStorage` legacy path. A signed token is redeemed at
 * most {@link MAX_REDEEMS_PER_TOKEN} times and lives {@link MAX_TOKEN_AGE_SECONDS}.
 *
 * Note: WA Web can instead issue tokens through a GraphQL mutation for projects
 * listed in the `acs_graphql_issuance_projects` AB prop. That path is not implemented here.
 */
export declare const MAX_REDEEMS_PER_TOKEN = 50;
export declare const MAX_TOKEN_AGE_SECONDS = 86400;
export type WaAcsQuery = (node: BinaryNode, timeoutMs?: number) => Promise<BinaryNode>;
export declare class WaAcsCredentialProvider {
    private readonly query;
    private readonly nowSeconds;
    private readonly tokens;
    private readonly inflight;
    constructor(query: WaAcsQuery, nowSeconds?: () => number);
    /** Returns an `acs_token` form value for `project`, fetching a fresh token batch when needed. */
    getCredential(project: string, payload?: Uint8Array): Promise<string>;
    /** Drops cached tokens, e.g. after the server answered 401. */
    invalidate(project: string): void;
    private pickToken;
    private refill;
    private fetchBatch;
    private fetchOne;
}
