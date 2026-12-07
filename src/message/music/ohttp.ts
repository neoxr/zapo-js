import {
    aeadKeyLength,
    aeadOpen,
    hkdfExpand,
    hkdfExtract,
    HPKE_NONCE_LENGTH,
    type HpkeSenderContext,
    setupBaseSender
} from '@message/music/hpke'
import { concatBytes, TEXT_ENCODER } from '@util/bytes'

/**
 * Oblivious HTTP client used for WhatsApp's "OHAI" gateway: Binary HTTP
 * (RFC 9292, known-length) request/response framing + HPKE encapsulation
 * (RFC 9458). Mirrors WA Web's `OhaiClient`, `HttpRequestBinaryEncode` and
 * `HttpResponseBinaryDecode`.
 */

export const OHAI_REQUEST_LABEL = 'message/bhttp request'
export const OHAI_RESPONSE_LABEL = 'message/bhttp response'

export interface WaOhaiKeyConfig {
    readonly keyId: number
    readonly kemId: number
    readonly kdfId: number
    readonly aeadId: number
    readonly publicKey: Uint8Array
    /** Unix seconds. */
    readonly expirationDate: number
}

export interface WaBhttpRequest {
    readonly method: string
    readonly url: string
    /** Header pairs, sent in the given order. */
    readonly headers: readonly (readonly [string, string])[]
    readonly body: Uint8Array
}

export interface WaBhttpResponse {
    readonly status: number
    readonly headers: readonly (readonly [string, string])[]
    readonly body: Uint8Array
}

/** QUIC variable-length integer (RFC 9000 §16), as used by Binary HTTP. */
export function encodeQuicInt(value: number): Uint8Array {
    if (!Number.isSafeInteger(value) || value < 0) throw new Error('invalid varint')
    if (value < 0x40) return new Uint8Array([value])
    if (value < 0x4000) return new Uint8Array([0x40 | (value >> 8), value & 0xff])
    if (value < 0x40000000) {
        return new Uint8Array([
            0x80 | (value >>> 24),
            (value >>> 16) & 0xff,
            (value >>> 8) & 0xff,
            value & 0xff
        ])
    }
    const out = new Uint8Array(8)
    let rest = value
    for (let i = 7; i >= 0; i -= 1) {
        out[i] = rest % 256
        rest = Math.floor(rest / 256)
    }
    out[0] |= 0xc0
    return out
}

export function decodeQuicInt(bytes: Uint8Array, offset: number): readonly [number, number] {
    const first = bytes[offset]
    if (first === undefined) throw new Error('varint out of range')
    const length = 1 << (first >> 6)
    if (offset + length > bytes.length) throw new Error('varint out of range')
    let value = first & 0x3f
    for (let i = 1; i < length; i += 1) {
        value = value * 256 + bytes[offset + i]
    }
    if (!Number.isSafeInteger(value)) throw new Error('varint too large')
    return [value, offset + length]
}

function lengthPrefixed(bytes: Uint8Array): Uint8Array {
    return concatBytes([encodeQuicInt(bytes.length), bytes])
}

/** Known-length Binary HTTP request (framing indicator 0, empty trailers). */
export function encodeBhttpRequest(request: WaBhttpRequest): Uint8Array {
    const url = new URL(request.url)
    const control = concatBytes([
        lengthPrefixed(TEXT_ENCODER.encode(request.method)),
        lengthPrefixed(TEXT_ENCODER.encode(url.protocol.replace(':', ''))),
        lengthPrefixed(TEXT_ENCODER.encode(url.host)),
        lengthPrefixed(TEXT_ENCODER.encode(url.pathname + url.search))
    ])
    const fields = concatBytes(
        request.headers.flatMap(([name, value]) => [
            lengthPrefixed(TEXT_ENCODER.encode(name)),
            lengthPrefixed(TEXT_ENCODER.encode(value))
        ])
    )
    return concatBytes([
        new Uint8Array([0]),
        control,
        lengthPrefixed(fields),
        lengthPrefixed(request.body),
        new Uint8Array([0])
    ])
}

/** Known-length Binary HTTP response (framing indicator 1). */
export function decodeBhttpResponse(bytes: Uint8Array): WaBhttpResponse {
    if (bytes[0] !== 1) throw new Error(`bhttp framing indicator must be 1, got ${bytes[0]}`)
    const decoder = new TextDecoder()
    const [status, afterStatus] = decodeQuicInt(bytes, 1)
    let offset = afterStatus
    const headers: [string, string][] = []
    if (offset < bytes.length) {
        const [fieldsLength, fieldsStart] = decodeQuicInt(bytes, offset)
        const fieldsEnd = fieldsStart + fieldsLength
        offset = fieldsStart
        while (offset < fieldsEnd) {
            const [nameLength, nameStart] = decodeQuicInt(bytes, offset)
            const name = decoder.decode(bytes.subarray(nameStart, nameStart + nameLength))
            const [valueLength, valueStart] = decodeQuicInt(bytes, nameStart + nameLength)
            const value = decoder.decode(bytes.subarray(valueStart, valueStart + valueLength))
            headers.push([name, value])
            offset = valueStart + valueLength
        }
        if (offset !== fieldsEnd) throw new Error('bhttp header length mismatch')
    }
    let body = new Uint8Array(0)
    if (offset < bytes.length) {
        const [bodyLength, bodyStart] = decodeQuicInt(bytes, offset)
        body = bytes.slice(bodyStart, bodyStart + bodyLength)
    }
    return { status, headers, body }
}

export interface WaOhttpEncapsulation {
    readonly encapsulatedRequest: Uint8Array
    readonly context: HpkeSenderContext
    readonly enc: Uint8Array
}

function u16(value: number): Uint8Array {
    return new Uint8Array([(value >> 8) & 0xff, value & 0xff])
}

/**
 * Encapsulates a BHTTP request: `hdr || enc || AEAD(hdr as AAD, request)`.
 * Like WA Web, HPKE `info` is just the request label (no `0x00 || hdr` suffix).
 */
export async function encapsulateRequest(
    config: WaOhaiKeyConfig,
    bhttpRequest: Uint8Array,
    ephemeralPrivateKey?: Uint8Array
): Promise<WaOhttpEncapsulation> {
    const header = concatBytes([
        new Uint8Array([config.keyId & 0xff]),
        u16(config.kemId),
        u16(config.kdfId),
        u16(config.aeadId)
    ])
    const { enc, context } = await setupBaseSender(
        config,
        config.publicKey,
        TEXT_ENCODER.encode(OHAI_REQUEST_LABEL),
        ephemeralPrivateKey
    )
    const ciphertext = context.seal(header, bhttpRequest)
    return { encapsulatedRequest: concatBytes([header, enc, ciphertext]), context, enc }
}

/** Decrypts an encapsulated response and decodes the inner BHTTP response. */
export function decapsulateResponse(
    config: Pick<WaOhaiKeyConfig, 'aeadId'>,
    context: HpkeSenderContext,
    enc: Uint8Array,
    encapsulatedResponse: Uint8Array
): WaBhttpResponse {
    const keyLength = aeadKeyLength(config.aeadId)
    const nonceLength = Math.max(HPKE_NONCE_LENGTH, keyLength)
    if (encapsulatedResponse.length <= nonceLength) throw new Error('ohttp response too short')
    const responseNonce = encapsulatedResponse.subarray(0, nonceLength)
    const ciphertext = encapsulatedResponse.subarray(nonceLength)
    const secret = context.export(TEXT_ENCODER.encode(OHAI_RESPONSE_LABEL), keyLength)
    const prk = hkdfExtract(concatBytes([enc, responseNonce]), secret)
    const key = hkdfExpand(prk, TEXT_ENCODER.encode('key'), keyLength)
    const nonce = hkdfExpand(prk, TEXT_ENCODER.encode('nonce'), HPKE_NONCE_LENGTH)
    const plaintext = aeadOpen(config.aeadId, key, nonce, new Uint8Array(0), ciphertext)
    return decodeBhttpResponse(plaintext)
}
