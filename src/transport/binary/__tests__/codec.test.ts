import assert from 'node:assert/strict'
import test from 'node:test'
import { gzipSync } from 'node:zlib'

import {
    decodeBinaryJid,
    decodeBinaryNode,
    decodeBinaryNodeStanza,
    encodeBinaryNode,
    encodeBinaryNodeStanza
} from '@transport/binary'
import { STREAM_END } from '@transport/binary/constants'
import type { BinaryNode } from '@transport/types'

test('binary encoder/decoder round-trip for nested node with binary payload', () => {
    const source: BinaryNode = {
        tag: 'iq',
        attrs: {
            id: '123',
            type: 'set',
            xmlns: 'w:test'
        },
        content: [
            {
                tag: 'sync',
                attrs: {},
                content: [
                    {
                        tag: 'collection',
                        attrs: { name: 'regular' },
                        content: new Uint8Array([1, 2, 3, 4])
                    }
                ]
            }
        ]
    }

    const encoded = encodeBinaryNode(source)
    const decoded = decodeBinaryNode(encoded)

    assert.equal(decoded.tag, source.tag)
    assert.equal(decoded.attrs.id, '123')
    const sync = Array.isArray(decoded.content) ? decoded.content[0] : null
    assert.ok(sync)
    const collection = Array.isArray(sync.content) ? sync.content[0] : null
    assert.ok(collection)
    assert.deepEqual(collection.content, new Uint8Array([1, 2, 3, 4]))
})

test('binary stanza codec prepends frame byte and decodes back', async () => {
    const node: BinaryNode = {
        tag: 'presence',
        attrs: { type: 'available' }
    }
    const stanza = encodeBinaryNodeStanza(node)

    assert.equal(stanza[0], 0)
    const decoded = await decodeBinaryNodeStanza(stanza)
    assert.equal(decoded.tag, 'presence')
    assert.equal(decoded.attrs.type, 'available')
})

test('decodeBinaryNodeStanza handles compressed payload', async () => {
    const node: BinaryNode = {
        tag: 'message',
        attrs: { id: 'm1', to: '123@s.whatsapp.net' },
        content: [{ tag: 'body', attrs: {}, content: new Uint8Array([9, 8, 7]) }]
    }
    const compressed = gzipSync(encodeBinaryNode(node))
    const stanza = new Uint8Array(1 + compressed.length)
    stanza[0] = 0x02
    stanza.set(compressed, 1)

    const decoded = await decodeBinaryNodeStanza(stanza)
    assert.equal(decoded.tag, 'message')
    assert.equal(decoded.attrs.id, 'm1')
})

test('decodeBinaryNodeStanza rejects stream end marker', async () => {
    await assert.rejects(
        () => decodeBinaryNodeStanza(new Uint8Array([STREAM_END])),
        /stream end stanza is not a binary node/
    )
})

test('decodeBinaryJid reads a standalone jid value', () => {
    // JID_U: domain type 1 (lid), device 0, NIBBLE_8 user with an odd digit count.
    const lid = Uint8Array.from([
        0xf7, 0x01, 0x00, 0xff, 0x88, 0x27, 0x59, 0x86, 0x81, 0x38, 0x41, 0x47, 0x7f
    ])
    assert.equal(decodeBinaryJid(lid), '275986813841477@lid')

    // Same shape on the phone-number server with a device suffix.
    const pn = Uint8Array.from([0xf7, 0x00, 0x05, 0xff, 0x06, 0x62, 0x85, 0x70, 0x35, 0x01, 0x74])
    assert.equal(decodeBinaryJid(pn), '628570350174:5@s.whatsapp.net')

    assert.equal(decodeBinaryJid(Uint8Array.from([0x00])), null)
    assert.throws(() => decodeBinaryJid(Uint8Array.from([0xf7, 0x01])))
})
