/**
 * Minimal RFC 9180 HPKE (base mode) for the single suite family WhatsApp's OHAI
 * gateway advertises: DHKEM(X25519, HKDF-SHA256) + HKDF-SHA256 with either
 * AES-128-GCM or ChaCha20-Poly1305. Mirrors the WA Web `Hpke` modules.
 */
export declare const HPKE_KEM_X25519_HKDF_SHA256 = 32;
export declare const HPKE_KDF_HKDF_SHA256 = 1;
export declare const HPKE_AEAD_AES_128_GCM = 1;
export declare const HPKE_AEAD_CHACHA20_POLY1305 = 3;
interface AeadParams {
    readonly algorithm: 'aes-128-gcm' | 'chacha20-poly1305';
    readonly keyLength: number;
}
/** RFC 5869 HKDF-Extract (empty salt is treated as a block of zeros). */
export declare function hkdfExtract(salt: Uint8Array, ikm: Uint8Array): Uint8Array;
/** RFC 5869 HKDF-Expand with SHA-256. */
export declare function hkdfExpand(prk: Uint8Array, info: Uint8Array, length: number): Uint8Array;
/** `DeriveKeyPair` for DHKEM(X25519): deterministic key from input keying material. */
export declare function deriveX25519KeyPair(ikm: Uint8Array): {
    privKey: Uint8Array;
    pubKey: Uint8Array;
};
export declare class HpkeSenderContext {
    private readonly key;
    private readonly baseNonce;
    private readonly exporterSecret;
    private readonly suiteId;
    private readonly aead;
    private sequence;
    constructor(key: Uint8Array, baseNonce: Uint8Array, exporterSecret: Uint8Array, suiteId: Uint8Array, aead: AeadParams);
    /** AEAD-seals `plaintext` under the next sequence number. Returns `ciphertext || tag`. */
    seal(aad: Uint8Array, plaintext: Uint8Array): Uint8Array;
    /** HPKE secret export (`Context.Export`). */
    export(exporterContext: Uint8Array, length: number): Uint8Array;
    private nextNonce;
}
export interface HpkeSuite {
    readonly kemId: number;
    readonly kdfId: number;
    readonly aeadId: number;
}
export interface HpkeSenderSetup {
    readonly enc: Uint8Array;
    readonly context: HpkeSenderContext;
}
/**
 * `SetupBaseS`: encapsulates to `recipientPublicKey` and derives the sender context.
 * `ephemeralPrivateKey` exists for known-answer tests; leave it unset in production.
 */
export declare function setupBaseSender(suite: HpkeSuite, recipientPublicKey: Uint8Array, info: Uint8Array, ephemeralPrivateKey?: Uint8Array): Promise<HpkeSenderSetup>;
/** AEAD-opens `ciphertext || tag` with an explicit key and nonce (used for OHTTP responses). */
export declare function aeadOpen(aeadId: number, key: Uint8Array, nonce: Uint8Array, aad: Uint8Array, ciphertext: Uint8Array): Uint8Array;
export declare function aeadKeyLength(aeadId: number): number;
export declare const HPKE_NONCE_LENGTH = 12;
export {};
