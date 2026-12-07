"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.HPKE_NONCE_LENGTH = exports.HpkeSenderContext = exports.HPKE_AEAD_CHACHA20_POLY1305 = exports.HPKE_AEAD_AES_128_GCM = exports.HPKE_KDF_HKDF_SHA256 = exports.HPKE_KEM_X25519_HKDF_SHA256 = void 0;
exports.hkdfExtract = hkdfExtract;
exports.hkdfExpand = hkdfExpand;
exports.deriveX25519KeyPair = deriveX25519KeyPair;
exports.setupBaseSender = setupBaseSender;
exports.aeadOpen = aeadOpen;
exports.aeadKeyLength = aeadKeyLength;
const node_crypto_1 = require("node:crypto");
const X25519_1 = require("../../crypto/curves/X25519.js");
const bytes_1 = require("../../util/bytes.js");
/**
 * Minimal RFC 9180 HPKE (base mode) for the single suite family WhatsApp's OHAI
 * gateway advertises: DHKEM(X25519, HKDF-SHA256) + HKDF-SHA256 with either
 * AES-128-GCM or ChaCha20-Poly1305. Mirrors the WA Web `Hpke` modules.
 */
exports.HPKE_KEM_X25519_HKDF_SHA256 = 0x0020;
exports.HPKE_KDF_HKDF_SHA256 = 0x0001;
exports.HPKE_AEAD_AES_128_GCM = 0x0001;
exports.HPKE_AEAD_CHACHA20_POLY1305 = 0x0003;
const HPKE_V1 = bytes_1.TEXT_ENCODER.encode('HPKE-v1');
const HASH_LENGTH = 32;
const AEAD_NONCE_LENGTH = 12;
const AEAD_TAG_LENGTH = 16;
function aeadParams(aeadId) {
    switch (aeadId) {
        case exports.HPKE_AEAD_AES_128_GCM:
            return { algorithm: 'aes-128-gcm', keyLength: 16 };
        case exports.HPKE_AEAD_CHACHA20_POLY1305:
            return { algorithm: 'chacha20-poly1305', keyLength: 32 };
        default:
            throw new Error(`unsupported HPKE aead id ${aeadId}`);
    }
}
function i2osp(value, length) {
    const out = new Uint8Array(length);
    let v = value;
    for (let i = length - 1; i >= 0; i -= 1) {
        out[i] = v & 0xff;
        v = Math.floor(v / 256);
    }
    return out;
}
function hmacSha256(key, data) {
    return new Uint8Array((0, node_crypto_1.createHmac)('sha256', key.length === 0 ? new Uint8Array(32) : key)
        .update(data)
        .digest());
}
/** RFC 5869 HKDF-Extract (empty salt is treated as a block of zeros). */
function hkdfExtract(salt, ikm) {
    return hmacSha256(salt, ikm);
}
/** RFC 5869 HKDF-Expand with SHA-256. */
function hkdfExpand(prk, info, length) {
    if (length > 255 * HASH_LENGTH)
        throw new Error('hkdf expand: entropy limit reached');
    const out = new Uint8Array(length);
    let previous = new Uint8Array(0);
    let written = 0;
    for (let counter = 1; written < length; counter += 1) {
        previous = hmacSha256(prk, (0, bytes_1.concatBytes)([previous, info, new Uint8Array([counter])]));
        const take = Math.min(previous.length, length - written);
        out.set(previous.subarray(0, take), written);
        written += take;
    }
    return out;
}
function labeledExtract(salt, label, ikm, suiteId) {
    return hkdfExtract(salt, (0, bytes_1.concatBytes)([HPKE_V1, suiteId, bytes_1.TEXT_ENCODER.encode(label), ikm]));
}
function labeledExpand(prk, label, info, length, suiteId) {
    return hkdfExpand(prk, (0, bytes_1.concatBytes)([i2osp(length, 2), HPKE_V1, suiteId, bytes_1.TEXT_ENCODER.encode(label), info]), length);
}
/** `DeriveKeyPair` for DHKEM(X25519): deterministic key from input keying material. */
function deriveX25519KeyPair(ikm) {
    const suiteId = (0, bytes_1.concatBytes)([bytes_1.TEXT_ENCODER.encode('KEM'), i2osp(exports.HPKE_KEM_X25519_HKDF_SHA256, 2)]);
    const prk = labeledExtract(new Uint8Array(0), 'dkp_prk', ikm, suiteId);
    const privKey = labeledExpand(prk, 'sk', new Uint8Array(0), 32, suiteId);
    return { privKey, pubKey: X25519_1.X25519.keyPairFromPrivateKey(privKey).pubKey };
}
async function encap(recipientPublicKey, ephemeralPrivateKey) {
    const ephemeral = ephemeralPrivateKey
        ? X25519_1.X25519.keyPairFromPrivateKey(ephemeralPrivateKey)
        : await X25519_1.X25519.generateKeyPair();
    const dh = await X25519_1.X25519.scalarMult(ephemeral.privKey, recipientPublicKey);
    const kemContext = (0, bytes_1.concatBytes)([ephemeral.pubKey, recipientPublicKey]);
    const suiteId = (0, bytes_1.concatBytes)([bytes_1.TEXT_ENCODER.encode('KEM'), i2osp(exports.HPKE_KEM_X25519_HKDF_SHA256, 2)]);
    const eaePrk = labeledExtract(new Uint8Array(0), 'eae_prk', dh, suiteId);
    const sharedSecret = labeledExpand(eaePrk, 'shared_secret', kemContext, 32, suiteId);
    return { enc: ephemeral.pubKey, sharedSecret };
}
class HpkeSenderContext {
    constructor(key, baseNonce, exporterSecret, suiteId, aead) {
        this.key = key;
        this.baseNonce = baseNonce;
        this.exporterSecret = exporterSecret;
        this.suiteId = suiteId;
        this.aead = aead;
        this.sequence = 0n;
    }
    /** AEAD-seals `plaintext` under the next sequence number. Returns `ciphertext || tag`. */
    seal(aad, plaintext) {
        const nonce = this.nextNonce();
        const cipher = (0, node_crypto_1.createCipheriv)(this.aead.algorithm, this.key, nonce, {
            authTagLength: AEAD_TAG_LENGTH
        });
        cipher.setAAD(aad);
        const body = Buffer.concat([cipher.update(plaintext), cipher.final()]);
        return new Uint8Array(Buffer.concat([body, cipher.getAuthTag()]));
    }
    /** HPKE secret export (`Context.Export`). */
    export(exporterContext, length) {
        return labeledExpand(this.exporterSecret, 'sec', exporterContext, length, this.suiteId);
    }
    nextNonce() {
        const nonce = Uint8Array.from(this.baseNonce);
        let seq = this.sequence;
        for (let i = nonce.length - 1; i >= 0 && seq > 0n; i -= 1) {
            nonce[i] ^= Number(seq & 0xffn);
            seq >>= 8n;
        }
        this.sequence += 1n;
        return nonce;
    }
}
exports.HpkeSenderContext = HpkeSenderContext;
/**
 * `SetupBaseS`: encapsulates to `recipientPublicKey` and derives the sender context.
 * `ephemeralPrivateKey` exists for known-answer tests; leave it unset in production.
 */
async function setupBaseSender(suite, recipientPublicKey, info, ephemeralPrivateKey) {
    if (suite.kemId !== exports.HPKE_KEM_X25519_HKDF_SHA256) {
        throw new Error(`unsupported HPKE kem id ${suite.kemId}`);
    }
    if (suite.kdfId !== exports.HPKE_KDF_HKDF_SHA256) {
        throw new Error(`unsupported HPKE kdf id ${suite.kdfId}`);
    }
    const aead = aeadParams(suite.aeadId);
    const { enc, sharedSecret } = await encap(recipientPublicKey, ephemeralPrivateKey);
    const suiteId = (0, bytes_1.concatBytes)([
        bytes_1.TEXT_ENCODER.encode('HPKE'),
        i2osp(suite.kemId, 2),
        i2osp(suite.kdfId, 2),
        i2osp(suite.aeadId, 2)
    ]);
    const empty = new Uint8Array(0);
    const pskIdHash = labeledExtract(empty, 'psk_id_hash', empty, suiteId);
    const infoHash = labeledExtract(empty, 'info_hash', info, suiteId);
    const keyScheduleContext = (0, bytes_1.concatBytes)([new Uint8Array([0]), pskIdHash, infoHash]);
    const secret = labeledExtract(sharedSecret, 'secret', empty, suiteId);
    const key = labeledExpand(secret, 'key', keyScheduleContext, aead.keyLength, suiteId);
    const baseNonce = labeledExpand(secret, 'base_nonce', keyScheduleContext, AEAD_NONCE_LENGTH, suiteId);
    const exporterSecret = labeledExpand(secret, 'exp', keyScheduleContext, HASH_LENGTH, suiteId);
    return { enc, context: new HpkeSenderContext(key, baseNonce, exporterSecret, suiteId, aead) };
}
/** AEAD-opens `ciphertext || tag` with an explicit key and nonce (used for OHTTP responses). */
function aeadOpen(aeadId, key, nonce, aad, ciphertext) {
    if (ciphertext.length < AEAD_TAG_LENGTH)
        throw new Error('aead ciphertext too short');
    const params = aeadParams(aeadId);
    const body = ciphertext.subarray(0, ciphertext.length - AEAD_TAG_LENGTH);
    const tag = ciphertext.subarray(ciphertext.length - AEAD_TAG_LENGTH);
    const decipher = (0, node_crypto_1.createDecipheriv)(params.algorithm, key, nonce, {
        authTagLength: AEAD_TAG_LENGTH
    });
    decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    return new Uint8Array(Buffer.concat([decipher.update(body), decipher.final()]));
}
function aeadKeyLength(aeadId) {
    return aeadParams(aeadId).keyLength;
}
exports.HPKE_NONCE_LENGTH = AEAD_NONCE_LENGTH;
