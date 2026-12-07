/**
 * Deterministic map from arbitrary bytes to a prime-order-subgroup point:
 * SHA-512, take the low 32 bytes (top bit = sign of x), Elligator 2 onto
 * Curve25519, birational map to Ed25519, multiply by the cofactor (8).
 */
export declare function hashToPoint(input: Uint8Array): Uint8Array;
/** `H(token) + clamp(blindingFactor) * G`, 32-byte compressed point. */
export declare function blindToken(token: Uint8Array, blindingFactor: Uint8Array): Uint8Array;
/**
 * `signed - clamp(blindingFactor) * publicKey`. Returns `null` if either input
 * is not a valid curve point.
 */
export declare function unblindToken(signedToken: Uint8Array, blindingFactor: Uint8Array, publicKey: Uint8Array): Uint8Array | null;
export interface WaAcsBlindedToken {
    readonly token: Uint8Array;
    readonly blindingFactor: Uint8Array;
    readonly blindedToken: Uint8Array;
}
/** Fresh random token + blinding factor and the blinded element to send to the server. */
export declare function createBlindedToken(): WaAcsBlindedToken;
/** `SHA-512(token || unblindedSignedToken)`: the per-token HMAC key. */
export declare function deriveSharedSecret(token: Uint8Array, unblindedSignedToken: Uint8Array): Uint8Array;
/**
 * Builds the `acs_token` form value: `base64url(token) + '+' + base64url(HMAC-SHA256(secret, payload))`
 * (both padded, as WA Web does).
 */
export declare function buildAcsCredential(token: Uint8Array, sharedSecret: Uint8Array, payload?: Uint8Array): string;
