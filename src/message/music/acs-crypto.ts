import { createHash, createHmac, randomBytes } from 'node:crypto'

/**
 * Blinded-token primitives behind WhatsApp's "ACS" anonymous credentials
 * (privacy-pass style, Ed25519 group). Ported from the WA Web modules
 * `WAWamPrivateStatsToken` / `WACryptoEd25519` / `WAACSTokenUtils`:
 *
 * - `blindToken`:   B = H(token) + r*G, with H = hash-to-point (SHA-512 +
 *   Elligator 2 + cofactor clearing) and r the clamped blinding factor.
 * - `unblindToken`: U = S - r*PK where S = k*B is the server's evaluation.
 * - shared secret = SHA-512(token || U); credential = token + HMAC(secret, payload).
 */

const P = (1n << 255n) - 19n
const L_MASK_255 = (1n << 255n) - 1n
const MONT_A = 486662n

function mod(value: bigint): bigint {
    const out = value % P
    return out >= 0n ? out : out + P
}

function pow(base: bigint, exponent: bigint): bigint {
    let result = 1n
    let b = mod(base)
    let e = exponent
    while (e > 0n) {
        if (e & 1n) result = (result * b) % P
        b = (b * b) % P
        e >>= 1n
    }
    return result
}

function inv(value: bigint): bigint {
    return pow(value, P - 2n)
}

const D = mod(-121665n * inv(121666n))
const TWO_D = mod(2n * D)
const SQRT_M1 = pow(2n, (P - 1n) / 4n)

interface Point {
    readonly x: bigint
    readonly y: bigint
    readonly z: bigint
    readonly t: bigint
}

const IDENTITY: Point = { x: 0n, y: 1n, z: 1n, t: 0n }

function leToBigInt(bytes: Uint8Array): bigint {
    let out = 0n
    for (let i = bytes.length - 1; i >= 0; i -= 1) {
        out = (out << 8n) | BigInt(bytes[i])
    }
    return out
}

function bigIntToLe32(value: bigint): Uint8Array {
    const out = new Uint8Array(32)
    let v = value
    for (let i = 0; i < 32; i += 1) {
        out[i] = Number(v & 0xffn)
        v >>= 8n
    }
    return out
}

function addPoints(a: Point, b: Point): Point {
    const aTerm = mod((a.y - a.x) * (b.y - b.x))
    const bTerm = mod((a.y + a.x) * (b.y + b.x))
    const cTerm = mod(mod(TWO_D * a.t) * b.t)
    const dTerm = mod(2n * a.z * b.z)
    const e = mod(bTerm - aTerm)
    const f = mod(dTerm - cTerm)
    const g = mod(dTerm + cTerm)
    const h = mod(bTerm + aTerm)
    return { x: mod(e * f), y: mod(g * h), z: mod(f * g), t: mod(e * h) }
}

function negatePoint(point: Point): Point {
    return { x: mod(-point.x), y: point.y, z: point.z, t: mod(-point.t) }
}

function scalarMult(point: Point, scalar: bigint): Point {
    let result = IDENTITY
    for (let bit = scalar.toString(2).length - 1; bit >= 0; bit -= 1) {
        result = addPoints(result, result)
        if ((scalar >> BigInt(bit)) & 1n) {
            result = addPoints(result, point)
        }
    }
    return result
}

function mulCofactor(point: Point): Point {
    let out = point
    for (let i = 0; i < 3; i += 1) out = addPoints(out, out)
    return out
}

function encodePoint(point: Point): Uint8Array {
    const zInv = inv(point.z)
    const x = mod(point.x * zInv)
    const y = mod(point.y * zInv)
    const out = bigIntToLe32(y)
    out[31] = (out[31] & 0x7f) | (Number(x & 1n) << 7)
    return out
}

/** Standard Ed25519 point decompression. Returns `null` when `bytes` is not a curve point. */
function decodePoint(bytes: Uint8Array): Point | null {
    if (bytes.length !== 32) return null
    const sign = bytes[31] >> 7
    const y = mod(leToBigInt(bytes) & L_MASK_255)
    const y2 = mod(y * y)
    const numerator = mod(y2 - 1n)
    const denominator = mod(D * y2 + 1n)
    const x2 = mod(numerator * inv(denominator))
    let x = pow(x2, (P + 3n) / 8n)
    if (mod(x * x) !== x2) x = mod(x * SQRT_M1)
    if (mod(x * x) !== x2) return null
    if (Number(x & 1n) !== sign) x = mod(-x)
    return { x, y, z: 1n, t: mod(x * y) }
}

const BASE_POINT: Point = (() => {
    const y = mod(4n * inv(5n))
    const encoded = bigIntToLe32(y)
    const point = decodePoint(encoded)
    if (!point) throw new Error('invalid ed25519 base point')
    return point
})()

function clampScalar(bytes: Uint8Array): bigint {
    const copy = Uint8Array.from(bytes)
    copy[0] &= 248
    copy[31] &= 127
    copy[31] |= 64
    return leToBigInt(copy)
}

/**
 * Deterministic map from arbitrary bytes to a prime-order-subgroup point:
 * SHA-512, take the low 32 bytes (top bit = sign of x), Elligator 2 onto
 * Curve25519, birational map to Ed25519, multiply by the cofactor (8).
 */
export function hashToPoint(input: Uint8Array): Uint8Array {
    const hash = Uint8Array.from(createHash('sha512').update(input).digest())
    const sign = hash[31] >> 7
    hash[31] &= 0x7f
    const r = mod(leToBigInt(hash.subarray(0, 32)))

    const x1 = mod(-MONT_A * inv(1n + mod(2n * r * r)))
    const rhs = mod(mod(x1 * x1) * x1 + MONT_A * mod(x1 * x1) + x1)
    const isSquare = pow(rhs, (P - 1n) / 2n) !== P - 1n
    const u = isSquare ? x1 : mod(-x1 - MONT_A)

    const y = mod((u - 1n) * inv(u + 1n))
    const encoded = bigIntToLe32(y)
    encoded[31] |= sign << 7
    const point = decodePoint(encoded)
    if (!point) throw new Error('hashToPoint: elligator output is not on the curve')
    return encodePoint(mulCofactor(point))
}

/** `H(token) + clamp(blindingFactor) * G`, 32-byte compressed point. */
export function blindToken(token: Uint8Array, blindingFactor: Uint8Array): Uint8Array {
    const hashed = decodePoint(hashToPoint(token))
    if (!hashed) throw new Error('blindToken: invalid hashed point')
    const blind = scalarMult(BASE_POINT, clampScalar(blindingFactor))
    return encodePoint(addPoints(hashed, blind))
}

/**
 * `signed - clamp(blindingFactor) * publicKey`. Returns `null` if either input
 * is not a valid curve point.
 */
export function unblindToken(
    signedToken: Uint8Array,
    blindingFactor: Uint8Array,
    publicKey: Uint8Array
): Uint8Array | null {
    const signed = decodePoint(signedToken)
    const pk = decodePoint(publicKey)
    if (!signed || !pk) return null
    const shift = scalarMult(negatePoint(pk), clampScalar(blindingFactor))
    return encodePoint(addPoints(signed, shift))
}

export interface WaAcsBlindedToken {
    readonly token: Uint8Array
    readonly blindingFactor: Uint8Array
    readonly blindedToken: Uint8Array
}

/** Fresh random token + blinding factor and the blinded element to send to the server. */
export function createBlindedToken(): WaAcsBlindedToken {
    const token = new Uint8Array(randomBytes(32))
    const blindingFactor = new Uint8Array(randomBytes(32))
    return { token, blindingFactor, blindedToken: blindToken(token, blindingFactor) }
}

/** `SHA-512(token || unblindedSignedToken)`: the per-token HMAC key. */
export function deriveSharedSecret(
    token: Uint8Array,
    unblindedSignedToken: Uint8Array
): Uint8Array {
    return new Uint8Array(createHash('sha512').update(token).update(unblindedSignedToken).digest())
}

function base64UrlPadded(bytes: Uint8Array): string {
    const encoded = Buffer.from(bytes).toString('base64url')
    return encoded + '='.repeat((4 - (encoded.length % 4)) % 4)
}

/**
 * Builds the `acs_token` form value: `base64url(token) + '+' + base64url(HMAC-SHA256(secret, payload))`
 * (both padded, as WA Web does).
 */
export function buildAcsCredential(
    token: Uint8Array,
    sharedSecret: Uint8Array,
    payload: Uint8Array = new Uint8Array(0)
): string {
    const tag = createHmac('sha256', sharedSecret).update(payload).digest()
    return `${base64UrlPadded(token)}+${base64UrlPadded(tag)}`
}
