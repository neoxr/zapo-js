import { resolve } from 'node:path'

import { createSqliteStore } from '@zapo-js/store-sqlite'

import { createPinoLogger, createStore, WaClient } from '../src'

/**
 * Usage:
 *   EXAMPLE_JID=628xxxx@s.whatsapp.net EXAMPLE_QUERY="coldplay yellow" \
 *     node --import tsx examples/music.ts
 *
 * Requires an already paired session (run examples/example.ts first).
 */
async function main(): Promise<void> {
    const jid = process.env.EXAMPLE_JID
    if (!jid) {
        throw new Error('set EXAMPLE_JID to the chat that should receive the music message')
    }
    const query = process.env.EXAMPLE_QUERY ?? 'coldplay yellow'

    const store = createStore({
        backends: {
            sqlite: createSqliteStore({
                path: resolve(process.env.EXAMPLE_AUTH_PATH ?? '.auth/state.sqlite'),
                driver: 'auto'
            })
        },
        providers: {
            auth: 'sqlite',
            signal: 'sqlite',
            preKey: 'sqlite',
            session: 'sqlite',
            identity: 'sqlite',
            senderKey: 'sqlite',
            appState: 'sqlite',
            privacyToken: 'sqlite',
            messages: 'sqlite',
            threads: 'sqlite',
            contacts: 'sqlite'
        }
    })
    const client = new WaClient(
        { store, sessionId: process.env.EXAMPLE_SESSION_ID ?? 'default', connectTimeoutMs: 15_000 },
        await createPinoLogger({ level: 'info' })
    )

    await client.connect()
    try {
        const page = await client.music.search({ text: query })
        const track = page.tracks[0]
        if (!track) {
            console.log('no results for', query)
            return
        }
        console.log(`sending "${track.title}" - ${track.artist}`)
        // 15s clip from the first highlight; style: 'vinyl' | 'message_bubble'
        await client.music.send(jid, track, { durationMs: 15_000, style: 'vinyl' })
        console.log('sent')
    } finally {
        await client.disconnect().catch(() => undefined)
    }
}

main().catch((error: unknown) => {
    console.error(error)
    process.exitCode = 1
})
