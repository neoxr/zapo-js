import { type WaAcsQuery } from '../music/acs';
import { type WaMusicCatalogPage, type WaMusicSearchOptions, type WaMusicTrack } from '../music/catalog';
import { type WaMusicTransportOptions } from '../music/graphql';
import type { WaOhaiKeyConfig } from '../music/ohttp';
import { type WaMusicClipUsage, type WaMusicCreationReport } from '../music/report';
import { type Proto } from '../../proto';
export declare const WA_MUSIC_PROJECT = "WA_ChatsMusic";
export declare const WA_MUSIC_REPORTING_PROJECT = "WA_ChatsMusicReporting";
export declare const MIN_CLIP_MS = 5000;
export declare const MAX_CLIP_MS = 30000;
export declare const DEFAULT_CLIP_MS = 15000;
export type WaMusicStyle = 'vinyl' | 'message_bubble';
export declare class WaMusicError extends Error {
    readonly reason: string;
    constructor(reason: string, message?: string);
}
export interface WaMusicClientOptions extends Pick<WaMusicTransportOptions, 'httpFetch' | 'isBusiness' | 'ohaiProxyUrl' | 'ohaiNewVipHeader'> {
    /** Sends an IQ (used for the `privatestats` ACS token exchange). */
    readonly query: WaAcsQuery;
    /** Loads the OHAI key config (MEX `FetchOHAIKeyConfig`); only needed for creation reports. */
    readonly fetchOhaiKeyConfig: () => Promise<WaOhaiKeyConfig | null>;
    /** Own phone number (digits), used to derive the catalog country when `country` is not set. */
    readonly getPhoneNumber: () => string | null;
    /** ISO-3166 alpha-2 override for the catalog/report country. */
    readonly country?: string;
    /** Locale such as `en_US` / `id_ID`. */
    readonly locale?: string;
    readonly nowSeconds?: () => number;
}
export interface WaMusicClipOptions {
    /** Clip start in ms. Defaults to the song's first highlight (or 0). */
    readonly startMs?: number;
    /** Clip length: 5000-30000 and a multiple of 1000. Default 15000. */
    readonly durationMs?: number;
    /** `vinyl` (default) or `message_bubble`. */
    readonly style?: WaMusicStyle;
}
export interface WaMusicClip {
    readonly startMs: number;
    readonly durationMs: number;
}
/** Resolves and validates the clip window the way WA Web's `WAWebMusicClip` does. */
export declare function resolveMusicClip(track: WaMusicTrack, options?: WaMusicClipOptions): WaMusicClip;
/**
 * Talks to WhatsApp's music backend: catalog search/browse, creation reporting
 * and construction of `musicMessage` payloads. Ports WA Web's
 * `WAWebFetchMusicCatalog`, `WAWebMusicCreationReporter` and
 * `WAWebMusicGenerateMusicMessageProto`.
 */
export declare class WaMusicClient {
    private readonly options;
    private readonly transport;
    private readonly acs;
    private ohaiKeyConfig;
    private readonly nowSeconds;
    constructor(options: WaMusicClientOptions);
    /** Searches the catalog (`text`) or browses it (no `text`). */
    search(options?: WaMusicSearchOptions): Promise<WaMusicCatalogPage>;
    /** Registers a clip with the backend and returns the media id needed to send it. */
    reportCreation(usage: WaMusicClipUsage): Promise<WaMusicCreationReport>;
    /**
     * Builds a ready-to-send `Message` for `track`: reports the clip (obtaining the
     * media id), then assembles `musicMessage` the way WA Web does.
     */
    buildMusicMessage(track: WaMusicTrack, options?: WaMusicClipOptions): Promise<Proto.IMessage>;
    private checkSongAvailability;
    private getOhaiKeyConfig;
    private resolveCountry;
    private locale;
}
