import type { WaAcsCredentialProvider } from '../music/acs';
import { type WaOhaiKeyConfig } from '../music/ohttp';
/**
 * GraphQL transport for WhatsApp's music backend (`acs.whatsapp.com/graphql`),
 * mirroring WA Web's `WAWebMusicGraphQLRequest`. Requests carry an ACS credential
 * and travel either directly or through the OHAI (Oblivious HTTP) relay.
 */
export declare const MUSIC_GRAPHQL_URL = "https://acs.whatsapp.com/graphql";
export declare const OHAI_DEFAULT_PROXY_URL = "https://meta-ohttp-relay-prod.fastly-edge.com/";
export declare const OHAI_USER_AGENT = "WhatsApp/Web";
export type WaMusicGraphQLError = {
    readonly type: 'network';
} | {
    readonly type: 'invalid_response';
} | {
    readonly type: 'http';
    readonly status: number;
} | {
    readonly type: 'graphql';
    readonly code: number | null;
};
export type WaMusicGraphQLResult = {
    readonly ok: true;
    readonly data: Readonly<Record<string, unknown>>;
    readonly errors: readonly {
        readonly code: number | null;
    }[];
} | {
    readonly ok: false;
    readonly error: WaMusicGraphQLError;
};
export interface WaMusicGraphQLRequest {
    readonly docId: string;
    readonly project: string;
    readonly variables: Readonly<Record<string, unknown>>;
    readonly viaOhai: boolean;
}
export interface WaMusicTransportOptions {
    readonly acs: WaAcsCredentialProvider;
    /** Resolves the current OHAI key config (WA Web: MEX `FetchOHAIKeyConfig`, cached until 1h before expiry). */
    readonly getOhaiKeyConfig: () => Promise<WaOhaiKeyConfig>;
    readonly httpFetch?: typeof fetch;
    /** Use the WhatsApp Business `app_id`. */
    readonly isBusiness?: boolean;
    /** Only `https://meta-ohttp-relay-prod.fastly-edge.com/` is accepted, like WA Web. */
    readonly ohaiProxyUrl?: string;
    /**
     * WA Web gates the `x-ohttp-new-vip` header and the forced `WhatsApp/Web`
     * user agent behind the `wa_ohai_new_vip_header_enabled` AB prop. Default: on.
     */
    readonly ohaiNewVipHeader?: boolean;
}
declare function readField(value: unknown, key: string): unknown;
export declare class WaMusicTransport {
    private readonly options;
    private readonly httpFetch;
    private readonly proxyUrl;
    constructor(options: WaMusicTransportOptions);
    request(request: WaMusicGraphQLRequest): Promise<WaMusicGraphQLResult>;
    private buildForm;
    private send;
    private sendViaOhai;
    private parse;
}
export { readField as readGraphQLField };
