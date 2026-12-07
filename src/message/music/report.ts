import { MUSIC_ARTWORK_SIZE } from '@message/music/catalog'
import { readGraphQLField as field } from '@message/music/graphql'

/** Creation reporting (WA Web: `WAWebMusicCreationReporter`): registers a clip and yields its media id. */

export const MUSIC_CREATION_REPORT_DOC_ID = '9431011343674518'
/** GraphQL error code meaning the song is not available to the account. */
export const MUSIC_SONG_UNAVAILABLE_CODE = 4586008

export interface WaMusicClipUsage {
    readonly songId: string
    /** Clip start inside the song, in ms. */
    readonly songStartTimeMs: number
    /** Clip length in ms (5000-30000, multiple of 1000). */
    readonly clipDurationMs: number
    readonly lyrics?: boolean
}

export type WaMusicCreationReport =
    | {
          readonly type: 'reported'
          /** `embeddedMusic.musicContentMediaId`. */
          readonly mediaId: string
          /** ISO country codes where the song may not be played. */
          readonly countryBlocklist: ReadonlySet<string>
      }
    | { readonly type: 'song_unavailable' }
    | { readonly type: 'failed'; readonly reason: string }

export function buildCreationReportVariables(
    usage: WaMusicClipUsage,
    country: string,
    locale: string,
    browseSessionId: string
): Record<string, unknown> {
    return {
        music_song_usage: {
            music_song_id: usage.songId,
            music_song_start_time_in_ms: usage.songStartTimeMs,
            derived_content_start_time_in_ms: 0,
            overlap_duration_in_ms: usage.clipDurationMs,
            lyrics_usage_type: usage.lyrics ? 'LYRICS_STICKER' : 'NO_USAGE'
        },
        country,
        language_code: locale.split('_')[0],
        product: 'WA_CHATS',
        browse_session_id: browseSessionId
    }
}

export function buildSongBatchVariables(
    songId: string,
    country: string,
    locale: string
): Record<string, unknown> {
    return {
        params: { available_countries: [country], ids: [songId], locale, product: 'WA_CHATS' },
        artwork_edge_size: MUSIC_ARTWORK_SIZE
    }
}

export function parseCreationReport(payload: unknown): WaMusicCreationReport | null {
    const mediaId = field(payload, 'music_content_media_id')
    if (typeof mediaId !== 'string' || mediaId === '') return null
    const rawBlocklist = field(payload, 'country_blocklist')
    const countryBlocklist = new Set<string>()
    for (const entry of Array.isArray(rawBlocklist) ? rawBlocklist : []) {
        if (typeof entry === 'string' && /^[A-Za-z]{2}$/.test(entry)) {
            countryBlocklist.add(entry.toUpperCase())
        }
    }
    return { type: 'reported', mediaId, countryBlocklist }
}

/** `embeddedMusic.countryBlocklist` wire form: concatenated ASCII ISO codes, two bytes each. */
export function encodeCountryBlocklist(countries: ReadonlySet<string>): Uint8Array {
    const bytes: number[] = []
    for (const country of countries) bytes.push(country.charCodeAt(0), country.charCodeAt(1))
    return new Uint8Array(bytes)
}
