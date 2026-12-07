import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'

import {
    blindToken,
    buildAcsCredential,
    createBlindedToken,
    deriveSharedSecret,
    hashToPoint,
    unblindToken
} from '@message/music/acs-crypto'
import { bytesToHex, hexToBytes } from '@util/bytes'

interface Vectors {
    readonly hashToPoint: readonly { input: string; point: string }[]
    readonly blind: readonly { token: string; blindingFactor: string; blinded: string }[]
    readonly unblind: readonly {
        signed: string
        blindingFactor: string
        publicKey: string
        unblinded: string
        token: string
    }[]
}

// Ground truth produced by running the real WA Web modules (WACryptoEd25519 /
// WAWamPrivateStatsToken) against deterministic inputs.
const vectors = JSON.parse(readFileSync(join(__dirname, 'acs-vectors.json'), 'utf8')) as Vectors

test('hashToPoint matches the WA Web implementation', () => {
    for (const vector of vectors.hashToPoint) {
        assert.equal(bytesToHex(hashToPoint(hexToBytes(vector.input))), vector.point)
    }
})

test('blindToken matches the WA Web implementation', () => {
    for (const vector of vectors.blind) {
        const blinded = blindToken(hexToBytes(vector.token), hexToBytes(vector.blindingFactor))
        assert.equal(bytesToHex(blinded), vector.blinded)
    }
})

test('unblindToken matches the WA Web implementation', () => {
    for (const vector of vectors.unblind) {
        const unblinded = unblindToken(
            hexToBytes(vector.signed),
            hexToBytes(vector.blindingFactor),
            hexToBytes(vector.publicKey)
        )
        assert.ok(unblinded)
        assert.equal(bytesToHex(unblinded), vector.unblinded)
    }
})

test('unblindToken rejects bytes that are not curve points', () => {
    const garbage = new Uint8Array(32).fill(0xff)
    garbage[0] = 2
    const bf = new Uint8Array(32).fill(7)
    const valid = hexToBytes(vectors.unblind[0].publicKey)
    assert.equal(unblindToken(garbage, bf, valid), null)
    assert.equal(unblindToken(valid, bf, garbage), null)
})

test('createBlindedToken produces a 32-byte blinded element', () => {
    const blinded = createBlindedToken()
    assert.equal(blinded.blindedToken.length, 32)
    assert.equal(blinded.token.length, 32)
    assert.equal(blinded.blindingFactor.length, 32)
})

test('buildAcsCredential is base64url(token)+base64url(hmac) with padding', () => {
    const token = new Uint8Array(32).fill(1)
    const secret = deriveSharedSecret(token, new Uint8Array(32).fill(2))
    assert.equal(secret.length, 64)
    const credential = buildAcsCredential(token, secret)
    const [tokenPart, tagPart] = credential.split('+')
    assert.equal(tokenPart.length, 44)
    assert.equal(tagPart.length, 44)
    assert.match(credential, /^[A-Za-z0-9_-]+=?\+[A-Za-z0-9_-]+=?$/)
})
