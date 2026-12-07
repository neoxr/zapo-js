import type { WaMusicCatalogPage, WaMusicSearchOptions, WaMusicTrack } from '@message/music/catalog'
import type { WaOhaiKeyConfig } from '@message/music/ohttp'
import type { WaMusicClipUsage, WaMusicCreationReport } from '@message/music/report'
import {
    WaMusicClient,
    type WaMusicClientOptions,
    type WaMusicClipOptions
} from '@message/music/WaMusicClient'
import type { Proto } from '@proto'
import { runMexQuery, type WaMexQuerySocket } from '@transport/node/mex/client'

export interface WaMusicCoordinatorOptions extends Pick<
    WaMusicClientOptions,
    'query' | 'country' | 'locale' | 'httpFetch' | 'isBusiness' | 'ohaiProxyUrl'
> {
    readonly mexSocket: WaMexQuerySocket
    /** Current own JID (`meJid`), used to derive the country when `country` is unset. */
    readonly getMeJid: () => string | undefined
    /** Sends a built message (`client.message.send`). */
    readonly sendMessage: (jid: string, content: Proto.IMessage) => Promise<unknown>
    /** Reads the `wa_ohai_new_vip_header_enabled` AB prop. */
    readonly isOhaiNewVipHeaderEnabled?: () => boolean | undefined
}

export interface WaMusicCoordinator {
    /** Searches (`text`) or browses WhatsApp's music catalog. */
    readonly search: (options?: WaMusicSearchOptions) => Promise<WaMusicCatalogPage>
    /** Registers a clip and returns the `musicContentMediaId` the message needs. */
    readonly reportCreation: (usage: WaMusicClipUsage) => Promise<WaMusicCreationReport>
    /** Builds a `Message` carrying a `musicMessage` for `track` without sending it. */
    readonly buildMessage: (
        track: WaMusicTrack,
        options?: WaMusicClipOptions
    ) => Promise<Proto.IMessage>
    /** Builds and sends a `musicMessage` for `track` to `jid`. */
    readonly send: (
        jid: string,
        track: WaMusicTrack,
        options?: WaMusicClipOptions
    ) => Promise<unknown>
}

function phoneFromJid(jid: string | undefined): string | null {
    if (!jid) return null
    const user = jid.split('@')[0]?.split(':')[0] ?? ''
    return /^\d+$/.test(user) ? user : null
}

async function loadOhaiKeyConfig(mexSocket: WaMexQuerySocket): Promise<WaOhaiKeyConfig | null> {
    const data = await runMexQuery(mexSocket, 'FetchOHAIKeyConfig', {})
    const configs = data?.xwa2_ohai_configurations?.ohai_configs ?? []
    let best: WaOhaiKeyConfig | null = null
    for (const config of configs) {
        const expiration = Number.parseInt(config.expiration_date ?? '', 10)
        const updated = Number.parseInt(config.last_updated_time ?? '', 10)
        if (!Number.isSafeInteger(expiration) || !Number.isSafeInteger(updated)) continue
        if (best && best.expirationDate > expiration) continue
        if (
            config.aead_id === undefined ||
            config.kdf_id === undefined ||
            config.kem_id === undefined ||
            config.key_id === undefined ||
            !config.public_key
        ) {
            continue
        }
        best = {
            aeadId: config.aead_id,
            kdfId: config.kdf_id,
            kemId: config.kem_id,
            keyId: config.key_id,
            expirationDate: expiration,
            publicKey: new Uint8Array(Buffer.from(config.public_key, 'hex'))
        }
    }
    return best
}

export function createMusicCoordinator(options: WaMusicCoordinatorOptions): WaMusicCoordinator {
    const { mexSocket, getMeJid, sendMessage, isOhaiNewVipHeaderEnabled, ...clientOptions } =
        options
    const client = new WaMusicClient({
        ...clientOptions,
        fetchOhaiKeyConfig: () => loadOhaiKeyConfig(mexSocket),
        getPhoneNumber: () => phoneFromJid(getMeJid()),
        ohaiNewVipHeader: isOhaiNewVipHeaderEnabled?.() ?? true
    })
    const buildMessage = (track: WaMusicTrack, clip?: WaMusicClipOptions) =>
        client.buildMusicMessage(track, clip)
    return {
        search: (searchOptions) => client.search(searchOptions),
        reportCreation: (usage) => client.reportCreation(usage),
        buildMessage,
        send: async (jid, track, clip) => sendMessage(jid, await buildMessage(track, clip))
    }
}
