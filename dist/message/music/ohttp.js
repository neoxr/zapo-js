"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.OHAI_RESPONSE_LABEL = exports.OHAI_REQUEST_LABEL = void 0;
exports.encodeQuicInt = encodeQuicInt;
exports.decodeQuicInt = decodeQuicInt;
exports.encodeBhttpRequest = encodeBhttpRequest;
exports.decodeBhttpResponse = decodeBhttpResponse;
exports.encapsulateRequest = encapsulateRequest;
exports.decapsulateResponse = decapsulateResponse;
const hpke_1 = require("../music/hpke");
const bytes_1 = require("../../util/bytes");
/**
 * Oblivious HTTP client used for WhatsApp's "OHAI" gateway: Binary HTTP
 * (RFC 9292, known-length) request/response framing + HPKE encapsulation
 * (RFC 9458). Mirrors WA Web's `OhaiClient`, `HttpRequestBinaryEncode` and
 * `HttpResponseBinaryDecode`.
 */
exports.OHAI_REQUEST_LABEL = 'message/bhttp request';
exports.OHAI_RESPONSE_LABEL = 'message/bhttp response';
/** QUIC variable-length integer (RFC 9000 §16), as used by Binary HTTP. */
function encodeQuicInt(value) {
    if (!Number.isSafeInteger(value) || value < 0)
        throw new Error('invalid varint');
    if (value < 0x40)
        return new Uint8Array([value]);
    if (value < 0x4000)
        return new Uint8Array([0x40 | (value >> 8), value & 0xff]);
    if (value < 0x40000000) {
        return new Uint8Array([
            0x80 | (value >>> 24),
            (value >>> 16) & 0xff,
            (value >>> 8) & 0xff,
            value & 0xff
        ]);
    }
    const out = new Uint8Array(8);
    let rest = value;
    for (let i = 7; i >= 0; i -= 1) {
        out[i] = rest % 256;
        rest = Math.floor(rest / 256);
    }
    out[0] |= 0xc0;
    return out;
}
function decodeQuicInt(bytes, offset) {
    const first = bytes[offset];
    if (first === undefined)
        throw new Error('varint out of range');
    const length = 1 << (first >> 6);
    if (offset + length > bytes.length)
        throw new Error('varint out of range');
    let value = first & 0x3f;
    for (let i = 1; i < length; i += 1) {
        value = value * 256 + bytes[offset + i];
    }
    if (!Number.isSafeInteger(value))
        throw new Error('varint too large');
    return [value, offset + length];
}
function lengthPrefixed(bytes) {
    return (0, bytes_1.concatBytes)([encodeQuicInt(bytes.length), bytes]);
}
/** Known-length Binary HTTP request (framing indicator 0, empty trailers). */
function encodeBhttpRequest(request) {
    const url = new URL(request.url);
    const control = (0, bytes_1.concatBytes)([
        lengthPrefixed(bytes_1.TEXT_ENCODER.encode(request.method)),
        lengthPrefixed(bytes_1.TEXT_ENCODER.encode(url.protocol.replace(':', ''))),
        lengthPrefixed(bytes_1.TEXT_ENCODER.encode(url.host)),
        lengthPrefixed(bytes_1.TEXT_ENCODER.encode(url.pathname + url.search))
    ]);
    const fields = (0, bytes_1.concatBytes)(request.headers.flatMap(([name, value]) => [
        lengthPrefixed(bytes_1.TEXT_ENCODER.encode(name)),
        lengthPrefixed(bytes_1.TEXT_ENCODER.encode(value))
    ]));
    return (0, bytes_1.concatBytes)([
        new Uint8Array([0]),
        control,
        lengthPrefixed(fields),
        lengthPrefixed(request.body),
        new Uint8Array([0])
    ]);
}
/** Known-length Binary HTTP response (framing indicator 1). */
function decodeBhttpResponse(bytes) {
    if (bytes[0] !== 1)
        throw new Error(`bhttp framing indicator must be 1, got ${bytes[0]}`);
    const decoder = new TextDecoder();
    const [status, afterStatus] = decodeQuicInt(bytes, 1);
    let offset = afterStatus;
    const headers = [];
    if (offset < bytes.length) {
        const [fieldsLength, fieldsStart] = decodeQuicInt(bytes, offset);
        const fieldsEnd = fieldsStart + fieldsLength;
        offset = fieldsStart;
        while (offset < fieldsEnd) {
            const [nameLength, nameStart] = decodeQuicInt(bytes, offset);
            const name = decoder.decode(bytes.subarray(nameStart, nameStart + nameLength));
            const [valueLength, valueStart] = decodeQuicInt(bytes, nameStart + nameLength);
            const value = decoder.decode(bytes.subarray(valueStart, valueStart + valueLength));
            headers.push([name, value]);
            offset = valueStart + valueLength;
        }
        if (offset !== fieldsEnd)
            throw new Error('bhttp header length mismatch');
    }
    let body = new Uint8Array(0);
    if (offset < bytes.length) {
        const [bodyLength, bodyStart] = decodeQuicInt(bytes, offset);
        body = bytes.slice(bodyStart, bodyStart + bodyLength);
    }
    return { status, headers, body };
}
function u16(value) {
    return new Uint8Array([(value >> 8) & 0xff, value & 0xff]);
}
/**
 * Encapsulates a BHTTP request: `hdr || enc || AEAD(hdr as AAD, request)`.
 * Like WA Web, HPKE `info` is just the request label (no `0x00 || hdr` suffix).
 */
async function encapsulateRequest(config, bhttpRequest, ephemeralPrivateKey) {
    const header = (0, bytes_1.concatBytes)([
        new Uint8Array([config.keyId & 0xff]),
        u16(config.kemId),
        u16(config.kdfId),
        u16(config.aeadId)
    ]);
    const { enc, context } = await (0, hpke_1.setupBaseSender)(config, config.publicKey, bytes_1.TEXT_ENCODER.encode(exports.OHAI_REQUEST_LABEL), ephemeralPrivateKey);
    const ciphertext = context.seal(header, bhttpRequest);
    return { encapsulatedRequest: (0, bytes_1.concatBytes)([header, enc, ciphertext]), context, enc };
}
/** Decrypts an encapsulated response and decodes the inner BHTTP response. */
function decapsulateResponse(config, context, enc, encapsulatedResponse) {
    const keyLength = (0, hpke_1.aeadKeyLength)(config.aeadId);
    const nonceLength = Math.max(hpke_1.HPKE_NONCE_LENGTH, keyLength);
    if (encapsulatedResponse.length <= nonceLength)
        throw new Error('ohttp response too short');
    const responseNonce = encapsulatedResponse.subarray(0, nonceLength);
    const ciphertext = encapsulatedResponse.subarray(nonceLength);
    const secret = context.export(bytes_1.TEXT_ENCODER.encode(exports.OHAI_RESPONSE_LABEL), keyLength);
    const prk = (0, hpke_1.hkdfExtract)((0, bytes_1.concatBytes)([enc, responseNonce]), secret);
    const key = (0, hpke_1.hkdfExpand)(prk, bytes_1.TEXT_ENCODER.encode('key'), keyLength);
    const nonce = (0, hpke_1.hkdfExpand)(prk, bytes_1.TEXT_ENCODER.encode('nonce'), hpke_1.HPKE_NONCE_LENGTH);
    const plaintext = (0, hpke_1.aeadOpen)(config.aeadId, key, nonce, new Uint8Array(0), ciphertext);
    return decodeBhttpResponse(plaintext);
}
