import assert from 'node:assert/strict'
import { type CipherGCM, createCipheriv } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import {
    deriveX25519KeyPair,
    hkdfExpand,
    hkdfExtract,
    HPKE_AEAD_AES_128_GCM,
    HPKE_AEAD_CHACHA20_POLY1305,
    HPKE_KDF_HKDF_SHA256,
    HPKE_KEM_X25519_HKDF_SHA256,
    setupBaseSender
} from '@message/music/hpke'
import {
    decapsulateResponse,
    decodeBhttpResponse,
    decodeQuicInt,
    encapsulateRequest,
    encodeBhttpRequest,
    encodeQuicInt,
    OHAI_RESPONSE_LABEL,
    type WaOhaiKeyConfig
} from '@message/music/ohttp'
import { bytesToHex, concatBytes, hexToBytes, TEXT_ENCODER } from '@util/bytes'

interface Kat {
    readonly ikmR: string
    readonly ikmE: string
    readonly pkR: string
    readonly enc: string
    readonly aad: string
    readonly pt: string
    readonly ct: string
    readonly exported: string
    readonly info: string
}

// Known answer produced by @hpke/core (DHKEM X25519 / HKDF-SHA256 / AES-128-GCM) with a fixed ephemeral key.
const kat = JSON.parse(readFileSync(join(__dirname, 'hpke-kat.json'), 'utf8')) as Kat

const AES_SUITE = {
    kemId: HPKE_KEM_X25519_HKDF_SHA256,
    kdfId: HPKE_KDF_HKDF_SHA256,
    aeadId: HPKE_AEAD_AES_128_GCM
}

test('deriveX25519KeyPair matches @hpke/core', () => {
    assert.equal(bytesToHex(deriveX25519KeyPair(hexToBytes(kat.ikmR)).pubKey), kat.pkR)
})

test('HPKE base-mode sender reproduces the known answer', async () => {
    const ephemeral = deriveX25519KeyPair(hexToBytes(kat.ikmE))
    const { enc, context } = await setupBaseSender(
        AES_SUITE,
        hexToBytes(kat.pkR),
        hexToBytes(kat.info),
        ephemeral.privKey
    )
    assert.equal(bytesToHex(enc), kat.enc)
    assert.equal(bytesToHex(context.seal(hexToBytes(kat.aad), hexToBytes(kat.pt))), kat.ct)
    assert.equal(
        bytesToHex(context.export(TEXT_ENCODER.encode(OHAI_RESPONSE_LABEL), 16)),
        kat.exported
    )
})

test('QUIC varints round-trip across all length classes', () => {
    for (const value of [0, 1, 63, 64, 16383, 16384, 1073741823, 1073741824, 2 ** 40]) {
        const encoded = encodeQuicInt(value)
        const [decoded, next] = decodeQuicInt(encoded, 0)
        assert.equal(decoded, value)
        assert.equal(next, encoded.length)
    }
})

test('BHTTP request uses known-length framing with empty trailers', () => {
    const encoded = encodeBhttpRequest({
        method: 'POST',
        url: 'https://acs.whatsapp.com/graphql',
        headers: [['x-acs-project-name', 'WA_ChatsMusic']],
        body: new Uint8Array([1, 2, 3])
    })
    assert.equal(encoded[0], 0)
    assert.equal(encoded[encoded.length - 1], 0)
    const text = Buffer.from(encoded).toString('latin1')
    assert.ok(text.includes('POST'))
    assert.ok(text.includes('acs.whatsapp.com'))
    assert.ok(text.includes('/graphql'))
    assert.ok(text.includes('x-acs-project-name'))
})

test('BHTTP response decoder reads status, headers and body', () => {
    const body = TEXT_ENCODER.encode('{"ok":true}')
    const name = TEXT_ENCODER.encode('content-type')
    const value = TEXT_ENCODER.encode('application/json')
    const fields = concatBytes([
        encodeQuicInt(name.length),
        name,
        encodeQuicInt(value.length),
        value
    ])
    const frame = concatBytes([
        new Uint8Array([1]),
        encodeQuicInt(200),
        encodeQuicInt(fields.length),
        fields,
        encodeQuicInt(body.length),
        body,
        new Uint8Array([0])
    ])
    const decoded = decodeBhttpResponse(frame)
    assert.equal(decoded.status, 200)
    assert.deepEqual(decoded.headers, [['content-type', 'application/json']])
    assert.equal(Buffer.from(decoded.body).toString(), '{"ok":true}')
})

for (const [label, aeadId, keyLength] of [
    ['AES-128-GCM', HPKE_AEAD_AES_128_GCM, 16],
    ['ChaCha20-Poly1305', HPKE_AEAD_CHACHA20_POLY1305, 32]
] as const) {
    test(`OHTTP request/response round-trips with ${label}`, async () => {
        const recipient = deriveX25519KeyPair(new Uint8Array(32).fill(5))
        const config: WaOhaiKeyConfig = {
            keyId: 7,
            kemId: HPKE_KEM_X25519_HKDF_SHA256,
            kdfId: HPKE_KDF_HKDF_SHA256,
            aeadId,
            publicKey: recipient.pubKey,
            expirationDate: 0
        }
        const request = encodeBhttpRequest({
            method: 'GET',
            url: 'https://example.com/x',
            headers: [],
            body: new Uint8Array(0)
        })
        const { encapsulatedRequest, context, enc } = await encapsulateRequest(config, request)
        assert.equal(encapsulatedRequest[0], 7)
        assert.equal(encapsulatedRequest.length, 7 + 32 + request.length + 16)

        // Server side of RFC 9458 §4.4, built from the same HPKE exporter.
        const nonceLength = Math.max(12, keyLength)
        const responseNonce = new Uint8Array(nonceLength).fill(9)
        const secret = context.export(TEXT_ENCODER.encode(OHAI_RESPONSE_LABEL), keyLength)
        const prk = hkdfExtract(concatBytes([enc, responseNonce]), secret)
        const key = hkdfExpand(prk, TEXT_ENCODER.encode('key'), keyLength)
        const nonce = hkdfExpand(prk, TEXT_ENCODER.encode('nonce'), 12)
        const inner = concatBytes([
            new Uint8Array([1]),
            encodeQuicInt(204),
            encodeQuicInt(0),
            encodeQuicInt(0),
            new Uint8Array([0])
        ])
        const cipher = createCipheriv(
            aeadId === HPKE_AEAD_AES_128_GCM ? 'aes-128-gcm' : 'chacha20-poly1305',
            key,
            nonce,
            { authTagLength: 16 } as never
        ) as unknown as CipherGCM
        const sealed = Buffer.concat([cipher.update(inner), cipher.final(), cipher.getAuthTag()])
        const response = decapsulateResponse(
            config,
            context,
            enc,
            concatBytes([responseNonce, new Uint8Array(sealed)])
        )
        assert.equal(response.status, 204)
    })
}
