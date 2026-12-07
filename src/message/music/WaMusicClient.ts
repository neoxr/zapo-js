import { randomUUID } from 'node:crypto'

import { WaAcsCredentialProvider, type WaAcsQuery } from '@message/music/acs'
import {
    buildCatalogVariables,
    MUSIC_CATALOG_DOC_ID,
    MUSIC_SONG_BATCH_DOC_ID,
    parseCatalogPage,
    type WaMusicCatalogPage,
    type WaMusicSearchOptions,
    type WaMusicTrack
} from '@message/music/catalog'
import { getCountryForPhoneNumber } from '@message/music/country'
import {
    readGraphQLField,
    type WaMusicGraphQLError,
    WaMusicTransport,
    type WaMusicTransportOptions
} from '@message/music/graphql'
import type { WaOhaiKeyConfig } from '@message/music/ohttp'
import {
    buildCreationReportVariables,
    buildSongBatchVariables,
    encodeCountryBlocklist,
    MUSIC_CREATION_REPORT_DOC_ID,
    MUSIC_SONG_UNAVAILABLE_CODE,
    parseCreationReport,
    type WaMusicClipUsage,
    type WaMusicCreationReport
} from '@message/music/report'
import { proto, type Proto } from '@proto'

export const WA_MUSIC_PROJECT = 'WA_ChatsMusic'
export const WA_MUSIC_REPORTING_PROJECT = 'WA_ChatsMusicReporting'
export const MIN_CLIP_MS = 5_000
export const MAX_CLIP_MS = 30_000
export const DEFAULT_CLIP_MS = 15_000
const OHAI_KEY_REFRESH_MARGIN_SECONDS = 3_600
const DEFAULT_LOCALE = 'en_US'

export type WaMusicStyle = 'vinyl' | 'message_bubble'

// Older proto bundles can miss `MusicMessage`; fall back to the protocol
// enum values (VINYL = 1, MESSAGE_BUBBLE = 2) when the chain is unavailable.
const STYLE_VALUES: Readonly<Record<WaMusicStyle, number>> = {
    vinyl: proto.Message.MusicMessage?.MusicMessageStyle?.VINYL ?? 1,
    message_bubble: proto.Message.MusicMessage?.MusicMessageStyle?.MESSAGE_BUBBLE ?? 2
}

export class WaMusicError extends Error {
    public constructor(
        public readonly reason: string,
        message?: string
    ) {
        super(message ?? `music: ${reason}`)
        this.name = 'WaMusicError'
    }
}

export interface WaMusicClientOptions extends Pick<
    WaMusicTransportOptions,
    'httpFetch' | 'isBusiness' | 'ohaiProxyUrl' | 'ohaiNewVipHeader'
> {
    /** Sends an IQ (used for the `privatestats` ACS token exchange). */
    readonly query: WaAcsQuery
    /** Loads the OHAI key config (MEX `FetchOHAIKeyConfig`); only needed for creation reports. */
    readonly fetchOhaiKeyConfig: () => Promise<WaOhaiKeyConfig | null>
    /** Own phone number (digits), used to derive the catalog country when `country` is not set. */
    readonly getPhoneNumber: () => string | null
    /** ISO-3166 alpha-2 override for the catalog/report country. */
    readonly country?: string
    /** Locale such as `en_US` / `id_ID`. */
    readonly locale?: string
    readonly nowSeconds?: () => number
}

export interface WaMusicClipOptions {
    /** Clip start in ms. Defaults to the song's first highlight (or 0). */
    readonly startMs?: number
    /** Clip length: 5000-30000 and a multiple of 1000. Default 15000. */
    readonly durationMs?: number
    /** `vinyl` (default) or `message_bubble`. */
    readonly style?: WaMusicStyle
}

export interface WaMusicClip {
    readonly startMs: number
    readonly durationMs: number
}

function floorToSecond(ms: number): number {
    return Math.floor(ms / 1000) * 1000
}

/** Resolves and validates the clip window the way WA Web's `WAWebMusicClip` does. */
export function resolveMusicClip(
    track: WaMusicTrack,
    options: WaMusicClipOptions = {}
): WaMusicClip {
    const available = floorToSecond(track.durationMs)
    if (available < MIN_CLIP_MS) throw new WaMusicError('song_too_short')
    let durationMs = DEFAULT_CLIP_MS
    if (options.durationMs !== undefined) {
        const valid =
            Number.isInteger(options.durationMs) &&
            options.durationMs % 1000 === 0 &&
            options.durationMs >= MIN_CLIP_MS &&
            options.durationMs <= MAX_CLIP_MS
        if (!valid) throw new WaMusicError('invalid_clip_duration')
        durationMs = options.durationMs
    }
    durationMs = Math.min(durationMs, available)
    const requestedStart = options.startMs ?? track.highlightTimesMs[0] ?? 0
    const startMs = Math.min(
        Math.max(requestedStart, 0),
        Math.max(track.durationMs - durationMs, 0)
    )
    return { startMs, durationMs }
}

function describeGraphQLError(error: WaMusicGraphQLError): string {
    switch (error.type) {
        case 'http':
            return `http_${error.status}`
        case 'graphql':
            return `graphql_${error.code ?? 'unknown'}`
        default:
            return error.type
    }
}

/**
 * Talks to WhatsApp's music backend: catalog search/browse, creation reporting
 * and construction of `musicMessage` payloads. Ports WA Web's
 * `WAWebFetchMusicCatalog`, `WAWebMusicCreationReporter` and
 * `WAWebMusicGenerateMusicMessageProto`.
 */
export class WaMusicClient {
    private readonly transport: WaMusicTransport
    private readonly acs: WaAcsCredentialProvider
    private ohaiKeyConfig: WaOhaiKeyConfig | null = null
    private readonly nowSeconds: () => number

    public constructor(private readonly options: WaMusicClientOptions) {
        this.nowSeconds = options.nowSeconds ?? (() => Math.floor(Date.now() / 1000))
        this.acs = new WaAcsCredentialProvider(options.query, this.nowSeconds)
        this.transport = new WaMusicTransport({
            acs: this.acs,
            getOhaiKeyConfig: () => this.getOhaiKeyConfig(),
            httpFetch: options.httpFetch,
            isBusiness: options.isBusiness,
            ohaiProxyUrl: options.ohaiProxyUrl,
            ohaiNewVipHeader: options.ohaiNewVipHeader
        })
    }

    /** Searches the catalog (`text`) or browses it (no `text`). */
    public async search(options: WaMusicSearchOptions = {}): Promise<WaMusicCatalogPage> {
        const country = this.resolveCountry()
        const result = await this.transport.request({
            docId: MUSIC_CATALOG_DOC_ID,
            project: WA_MUSIC_PROJECT,
            variables: buildCatalogVariables(
                options,
                country,
                this.locale(),
                options.browseSessionId ?? randomUUID()
            ),
            viaOhai: false
        })
        if (!result.ok) throw new WaMusicError(describeGraphQLError(result.error))
        const picker = readGraphQLField(result.data, 'xwa_music_picker')
        if (picker === null || typeof picker !== 'object')
            throw new WaMusicError('invalid_response')
        return parseCatalogPage(picker)
    }

    /** Registers a clip with the backend and returns the media id needed to send it. */
    public async reportCreation(usage: WaMusicClipUsage): Promise<WaMusicCreationReport> {
        const country = this.resolveCountry()
        const result = await this.transport.request({
            docId: MUSIC_CREATION_REPORT_DOC_ID,
            project: WA_MUSIC_REPORTING_PROJECT,
            variables: buildCreationReportVariables(usage, country, this.locale(), randomUUID()),
            viaOhai: true
        })
        if (!result.ok) {
            if (
                result.error.type === 'graphql' &&
                result.error.code === MUSIC_SONG_UNAVAILABLE_CODE
            ) {
                return { type: 'song_unavailable' }
            }
            return { type: 'failed', reason: describeGraphQLError(result.error) }
        }
        const report = parseCreationReport(
            readGraphQLField(result.data, 'xwa_music_creation_reporting')
        )
        const firstError = result.errors.at(0)
        if (firstError && (report === null || firstError.code === MUSIC_SONG_UNAVAILABLE_CODE)) {
            return firstError.code === MUSIC_SONG_UNAVAILABLE_CODE
                ? { type: 'song_unavailable' }
                : { type: 'failed', reason: `graphql_${firstError.code ?? 'unknown'}` }
        }
        if (report) return report
        return this.checkSongAvailability(usage.songId, country)
    }

    /**
     * Builds a ready-to-send `Message` for `track`: reports the clip (obtaining the
     * media id), then assembles `musicMessage` the way WA Web does.
     */
    public async buildMusicMessage(
        track: WaMusicTrack,
        options: WaMusicClipOptions = {}
    ): Promise<Proto.IMessage> {
        const clip = resolveMusicClip(track, options)
        const report = await this.reportCreation({
            songId: track.songId,
            songStartTimeMs: clip.startMs,
            clipDurationMs: clip.durationMs
        })
        if (report.type === 'song_unavailable') throw new WaMusicError('song_unavailable')
        if (report.type === 'failed') throw new WaMusicError(report.reason)
        return {
            musicMessage: {
                embeddedMusic: {
                    musicContentMediaId: report.mediaId,
                    songId: track.songId,
                    author: track.artist,
                    title: track.title,
                    countryBlocklist: encodeCountryBlocklist(report.countryBlocklist),
                    isExplicit: track.isExplicit,
                    musicSongStartTimeInMs: clip.startMs,
                    derivedContentStartTimeInMs: 0,
                    overlapDurationInMs: clip.durationMs
                },
                songUri: track.songUri,
                ...(track.artworkUri !== null ? { artworkUri: track.artworkUri } : {}),
                style: STYLE_VALUES[options.style ?? 'vinyl']
            }
        }
    }

    private async checkSongAvailability(
        songId: string,
        country: string
    ): Promise<WaMusicCreationReport> {
        const result = await this.transport.request({
            docId: MUSIC_SONG_BATCH_DOC_ID,
            project: WA_MUSIC_PROJECT,
            variables: buildSongBatchVariables(songId, country, this.locale()),
            viaOhai: false
        })
        const batch =
            result.ok && result.errors.length === 0
                ? readGraphQLField(result.data, 'music_song_batch')
                : null
        return Array.isArray(batch) && batch.length === 0
            ? { type: 'song_unavailable' }
            : { type: 'failed', reason: 'empty_media_id' }
    }

    private async getOhaiKeyConfig(): Promise<WaOhaiKeyConfig> {
        const cached = this.ohaiKeyConfig
        if (cached && cached.expirationDate - OHAI_KEY_REFRESH_MARGIN_SECONDS > this.nowSeconds()) {
            return cached
        }
        const fresh = await this.options.fetchOhaiKeyConfig()
        if (!fresh) throw new WaMusicError('no_ohai_key_config')
        this.ohaiKeyConfig = fresh
        return fresh
    }

    private resolveCountry(): string {
        const explicit = this.options.country?.toUpperCase()
        if (explicit) return explicit
        const phone = this.options.getPhoneNumber()
        const derived = phone ? getCountryForPhoneNumber(phone) : null
        if (!derived) {
            throw new WaMusicError(
                'no_country',
                'music: could not derive the country, pass `country`'
            )
        }
        return derived
    }

    private locale(): string {
        return this.options.locale ?? DEFAULT_LOCALE
    }
}
