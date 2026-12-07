import type { WaMusicCatalogPage, WaMusicSearchOptions, WaMusicTrack } from '../../message/music/catalog.js';
import type { WaMusicClipUsage, WaMusicCreationReport } from '../../message/music/report.js';
import { type WaMusicClientOptions, type WaMusicClipOptions } from '../../message/music/WaMusicClient.js';
import type { Proto } from '../../proto.js';
import { type WaMexQuerySocket } from '../../transport/node/mex/client.js';
export interface WaMusicCoordinatorOptions extends Pick<WaMusicClientOptions, 'query' | 'country' | 'locale' | 'httpFetch' | 'isBusiness' | 'ohaiProxyUrl'> {
    readonly mexSocket: WaMexQuerySocket;
    /** Current own JID (`meJid`), used to derive the country when `country` is unset. */
    readonly getMeJid: () => string | undefined;
    /** Sends a built message (`client.message.send`). */
    readonly sendMessage: (jid: string, content: Proto.IMessage) => Promise<unknown>;
    /** Reads the `wa_ohai_new_vip_header_enabled` AB prop. */
    readonly isOhaiNewVipHeaderEnabled?: () => boolean | undefined;
}
export interface WaMusicCoordinator {
    /** Searches (`text`) or browses WhatsApp's music catalog. */
    readonly search: (options?: WaMusicSearchOptions) => Promise<WaMusicCatalogPage>;
    /** Registers a clip and returns the `musicContentMediaId` the message needs. */
    readonly reportCreation: (usage: WaMusicClipUsage) => Promise<WaMusicCreationReport>;
    /** Builds a `Message` carrying a `musicMessage` for `track` without sending it. */
    readonly buildMessage: (track: WaMusicTrack, options?: WaMusicClipOptions) => Promise<Proto.IMessage>;
    /** Builds and sends a `musicMessage` for `track` to `jid`. */
    readonly send: (jid: string, track: WaMusicTrack, options?: WaMusicClipOptions) => Promise<unknown>;
}
export declare function createMusicCoordinator(options: WaMusicCoordinatorOptions): WaMusicCoordinator;
