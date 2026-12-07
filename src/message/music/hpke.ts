import {
    type CipherGCM,
    createCipheriv,
    createDecipheriv,
    createHmac,
    type DecipherGCM
} from 'node:crypto'

import { X25519 } from '@crypto/curves/X25519'
import { concatBytes, TEXT_ENCODER } from '@util/bytes'

/**
 * Minimal RFC 9180 HPKE (base mode) for the single suite family WhatsApp's OHAI
 * gateway advertises: DHKEM(X25519, HKDF-SHA256) + HKDF-SHA256 with either
 * AES-128-GCM or ChaCha20-Poly1305. Mirrors the WA Web `Hpke` modules.
 */

export const HPKE_KEM_X25519_HKDF_SHA256 = 0x0020
export const HPKE_KDF_HKDF_SHA256 = 0x0001
export const HPKE_AEAD_AES_128_GCM = 0x0001
export const HPKE_AEAD_CHACHA20_POLY1305 = 0x0003

const HPKE_V1 = TEXT_ENCODER.encode('HPKE-v1')
const HASH_LENGTH = 32
const AEAD_NONCE_LENGTH = 12
const AEAD_TAG_LENGTH = 16

interface AeadParams {
    readonly algorithm: 'aes-128-gcm' | 'chacha20-poly1305'
    readonly keyLength: number
}

function aeadParams(aeadId: number): AeadParams {
    switch (aeadId) {
        case HPKE_AEAD_AES_128_GCM:
            return { algorithm: 'aes-128-gcm', keyLength: 16 }
        case HPKE_AEAD_CHACHA20_POLY1305:
            return { algorithm: 'chacha20-poly1305', keyLength: 32 }
        default:
            throw new Error(`unsupported HPKE aead id ${aeadId}`)
    }
}

function i2osp(value: number, length: number): Uint8Array {
    const out = new Uint8Array(length)
    let v = value
    for (let i = length - 1; i >= 0; i -= 1) {
        out[i] = v & 0xff
        v = Math.floor(v / 256)
    }
    return out
}

function hmacSha256(key: Uint8Array, data: Uint8Array): Uint8Array {
    return new Uint8Array(
        createHmac('sha256', key.length === 0 ? new Uint8Array(32) : key)
            .update(data)
            .digest()
    )
}

/** RFC 5869 HKDF-Extract (empty salt is treated as a block of zeros). */
export function hkdfExtract(salt: Uint8Array, ikm: Uint8Array): Uint8Array {
    return hmacSha256(salt, ikm)
}

/** RFC 5869 HKDF-Expand with SHA-256. */
export function hkdfExpand(prk: Uint8Array, info: Uint8Array, length: number): Uint8Array {
    if (length > 255 * HASH_LENGTH) throw new Error('hkdf expand: entropy limit reached')
    const out = new Uint8Array(length)
    let previous: Uint8Array = new Uint8Array(0)
    let written = 0
    for (let counter = 1; written < length; counter += 1) {
        previous = hmacSha256(prk, concatBytes([previous, info, new Uint8Array([counter])]))
        const take = Math.min(previous.length, length - written)
        out.set(previous.subarray(0, take), written)
        written += take
    }
    return out
}

function labeledExtract(
    salt: Uint8Array,
    label: string,
    ikm: Uint8Array,
    suiteId: Uint8Array
): Uint8Array {
    return hkdfExtract(salt, concatBytes([HPKE_V1, suiteId, TEXT_ENCODER.encode(label), ikm]))
}

function labeledExpand(
    prk: Uint8Array,
    label: string,
    info: Uint8Array,
    length: number,
    suiteId: Uint8Array
): Uint8Array {
    return hkdfExpand(
        prk,
        concatBytes([i2osp(length, 2), HPKE_V1, suiteId, TEXT_ENCODER.encode(label), info]),
        length
    )
}

/** `DeriveKeyPair` for DHKEM(X25519): deterministic key from input keying material. */
export function deriveX25519KeyPair(ikm: Uint8Array): { privKey: Uint8Array; pubKey: Uint8Array } {
    const suiteId = concatBytes([TEXT_ENCODER.encode('KEM'), i2osp(HPKE_KEM_X25519_HKDF_SHA256, 2)])
    const prk = labeledExtract(new Uint8Array(0), 'dkp_prk', ikm, suiteId)
    const privKey = labeledExpand(prk, 'sk', new Uint8Array(0), 32, suiteId)
    return { privKey, pubKey: X25519.keyPairFromPrivateKey(privKey).pubKey }
}

async function encap(
    recipientPublicKey: Uint8Array,
    ephemeralPrivateKey?: Uint8Array
): Promise<{ enc: Uint8Array; sharedSecret: Uint8Array }> {
    const ephemeral = ephemeralPrivateKey
        ? X25519.keyPairFromPrivateKey(ephemeralPrivateKey)
        : await X25519.generateKeyPair()
    const dh = await X25519.scalarMult(ephemeral.privKey, recipientPublicKey)
    const kemContext = concatBytes([ephemeral.pubKey, recipientPublicKey])
    const suiteId = concatBytes([TEXT_ENCODER.encode('KEM'), i2osp(HPKE_KEM_X25519_HKDF_SHA256, 2)])
    const eaePrk = labeledExtract(new Uint8Array(0), 'eae_prk', dh, suiteId)
    const sharedSecret = labeledExpand(eaePrk, 'shared_secret', kemContext, 32, suiteId)
    return { enc: ephemeral.pubKey, sharedSecret }
}

export class HpkeSenderContext {
    private sequence = 0n

    public constructor(
        private readonly key: Uint8Array,
        private readonly baseNonce: Uint8Array,
        private readonly exporterSecret: Uint8Array,
        private readonly suiteId: Uint8Array,
        private readonly aead: AeadParams
    ) {}

    /** AEAD-seals `plaintext` under the next sequence number. Returns `ciphertext || tag`. */
    public seal(aad: Uint8Array, plaintext: Uint8Array): Uint8Array {
        const nonce = this.nextNonce()
        const cipher = createCipheriv(this.aead.algorithm, this.key, nonce, {
            authTagLength: AEAD_TAG_LENGTH
        } as never) as unknown as CipherGCM
        cipher.setAAD(aad)
        const body = Buffer.concat([cipher.update(plaintext), cipher.final()])
        return new Uint8Array(Buffer.concat([body, cipher.getAuthTag()]))
    }

    /** HPKE secret export (`Context.Export`). */
    public export(exporterContext: Uint8Array, length: number): Uint8Array {
        return labeledExpand(this.exporterSecret, 'sec', exporterContext, length, this.suiteId)
    }

    private nextNonce(): Uint8Array {
        const nonce = Uint8Array.from(this.baseNonce)
        let seq = this.sequence
        for (let i = nonce.length - 1; i >= 0 && seq > 0n; i -= 1) {
            nonce[i] ^= Number(seq & 0xffn)
            seq >>= 8n
        }
        this.sequence += 1n
        return nonce
    }
}

export interface HpkeSuite {
    readonly kemId: number
    readonly kdfId: number
    readonly aeadId: number
}

export interface HpkeSenderSetup {
    readonly enc: Uint8Array
    readonly context: HpkeSenderContext
}

/**
 * `SetupBaseS`: encapsulates to `recipientPublicKey` and derives the sender context.
 * `ephemeralPrivateKey` exists for known-answer tests; leave it unset in production.
 */
export async function setupBaseSender(
    suite: HpkeSuite,
    recipientPublicKey: Uint8Array,
    info: Uint8Array,
    ephemeralPrivateKey?: Uint8Array
): Promise<HpkeSenderSetup> {
    if (suite.kemId !== HPKE_KEM_X25519_HKDF_SHA256) {
        throw new Error(`unsupported HPKE kem id ${suite.kemId}`)
    }
    if (suite.kdfId !== HPKE_KDF_HKDF_SHA256) {
        throw new Error(`unsupported HPKE kdf id ${suite.kdfId}`)
    }
    const aead = aeadParams(suite.aeadId)
    const { enc, sharedSecret } = await encap(recipientPublicKey, ephemeralPrivateKey)

    const suiteId = concatBytes([
        TEXT_ENCODER.encode('HPKE'),
        i2osp(suite.kemId, 2),
        i2osp(suite.kdfId, 2),
        i2osp(suite.aeadId, 2)
    ])
    const empty = new Uint8Array(0)
    const pskIdHash = labeledExtract(empty, 'psk_id_hash', empty, suiteId)
    const infoHash = labeledExtract(empty, 'info_hash', info, suiteId)
    const keyScheduleContext = concatBytes([new Uint8Array([0]), pskIdHash, infoHash])
    const secret = labeledExtract(sharedSecret, 'secret', empty, suiteId)
    const key = labeledExpand(secret, 'key', keyScheduleContext, aead.keyLength, suiteId)
    const baseNonce = labeledExpand(
        secret,
        'base_nonce',
        keyScheduleContext,
        AEAD_NONCE_LENGTH,
        suiteId
    )
    const exporterSecret = labeledExpand(secret, 'exp', keyScheduleContext, HASH_LENGTH, suiteId)
    return { enc, context: new HpkeSenderContext(key, baseNonce, exporterSecret, suiteId, aead) }
}

/** AEAD-opens `ciphertext || tag` with an explicit key and nonce (used for OHTTP responses). */
export function aeadOpen(
    aeadId: number,
    key: Uint8Array,
    nonce: Uint8Array,
    aad: Uint8Array,
    ciphertext: Uint8Array
): Uint8Array {
    if (ciphertext.length < AEAD_TAG_LENGTH) throw new Error('aead ciphertext too short')
    const params = aeadParams(aeadId)
    const body = ciphertext.subarray(0, ciphertext.length - AEAD_TAG_LENGTH)
    const tag = ciphertext.subarray(ciphertext.length - AEAD_TAG_LENGTH)
    const decipher = createDecipheriv(params.algorithm, key, nonce, {
        authTagLength: AEAD_TAG_LENGTH
    } as never) as unknown as DecipherGCM
    decipher.setAAD(aad)
    decipher.setAuthTag(tag)
    return new Uint8Array(Buffer.concat([decipher.update(body), decipher.final()]))
}

export function aeadKeyLength(aeadId: number): number {
    return aeadParams(aeadId).keyLength
}

export const HPKE_NONCE_LENGTH = AEAD_NONCE_LENGTH
