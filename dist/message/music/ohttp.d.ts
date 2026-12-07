import { type HpkeSenderContext } from '../music/hpke';
/**
 * Oblivious HTTP client used for WhatsApp's "OHAI" gateway: Binary HTTP
 * (RFC 9292, known-length) request/response framing + HPKE encapsulation
 * (RFC 9458). Mirrors WA Web's `OhaiClient`, `HttpRequestBinaryEncode` and
 * `HttpResponseBinaryDecode`.
 */
export declare const OHAI_REQUEST_LABEL = "message/bhttp request";
export declare const OHAI_RESPONSE_LABEL = "message/bhttp response";
export interface WaOhaiKeyConfig {
    readonly keyId: number;
    readonly kemId: number;
    readonly kdfId: number;
    readonly aeadId: number;
    readonly publicKey: Uint8Array;
    /** Unix seconds. */
    readonly expirationDate: number;
}
export interface WaBhttpRequest {
    readonly method: string;
    readonly url: string;
    /** Header pairs, sent in the given order. */
    readonly headers: readonly (readonly [string, string])[];
    readonly body: Uint8Array;
}
export interface WaBhttpResponse {
    readonly status: number;
    readonly headers: readonly (readonly [string, string])[];
    readonly body: Uint8Array;
}
/** QUIC variable-length integer (RFC 9000 §16), as used by Binary HTTP. */
export declare function encodeQuicInt(value: number): Uint8Array;
export declare function decodeQuicInt(bytes: Uint8Array, offset: number): readonly [number, number];
/** Known-length Binary HTTP request (framing indicator 0, empty trailers). */
export declare function encodeBhttpRequest(request: WaBhttpRequest): Uint8Array;
/** Known-length Binary HTTP response (framing indicator 1). */
export declare function decodeBhttpResponse(bytes: Uint8Array): WaBhttpResponse;
export interface WaOhttpEncapsulation {
    readonly encapsulatedRequest: Uint8Array;
    readonly context: HpkeSenderContext;
    readonly enc: Uint8Array;
}
/**
 * Encapsulates a BHTTP request: `hdr || enc || AEAD(hdr as AAD, request)`.
 * Like WA Web, HPKE `info` is just the request label (no `0x00 || hdr` suffix).
 */
export declare function encapsulateRequest(config: WaOhaiKeyConfig, bhttpRequest: Uint8Array, ephemeralPrivateKey?: Uint8Array): Promise<WaOhttpEncapsulation>;
/** Decrypts an encapsulated response and decodes the inner BHTTP response. */
export declare function decapsulateResponse(config: Pick<WaOhaiKeyConfig, 'aeadId'>, context: HpkeSenderContext, enc: Uint8Array, encapsulatedResponse: Uint8Array): WaBhttpResponse;
