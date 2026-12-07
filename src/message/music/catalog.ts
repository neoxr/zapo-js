import { readGraphQLField as field } from '@message/music/graphql'

/** Parsing for the `xwa_music_picker` GraphQL payload (WA Web: `WAWebFetchMusicCatalog`). */

export const MUSIC_CATALOG_DOC_ID = '28486923140999264'
export const MUSIC_SONG_BATCH_DOC_ID = '25768196902809900'
export const MUSIC_CATALOG_PAGE_SIZE = 25
export const MUSIC_ARTWORK_SIZE = 150
/** Tag that WA Web browses when no search text, artist or tag is given. */
export const MUSIC_DEFAULT_TAG_ID = '1490318767758566'
const HIGHLIGHT_TAG_TYPE = 'HIGHLIGHT_TIME_IN_MS'
const ALLOWED_HOST_SUFFIXES = ['.fbcdn.net', '.whatsapp.net'] as const

export interface WaMusicTrack {
    readonly id: string
    /** Value to put in `embeddedMusic.songId`. */
    readonly songId: string
    readonly title: string
    readonly artist: string
    readonly durationMs: number
    /** Progressive-download preview URL (`musicMessage.songUri`). */
    readonly songUri: string
    readonly artworkUri: string | null
    readonly isExplicit: boolean
    /** Suggested clip start offsets in ms ("highlights"). */
    readonly highlightTimesMs: readonly number[]
    readonly isLyricsAvailable: boolean
}

export interface WaMusicTag {
    readonly id: string
    readonly name: string
}

export interface WaMusicArtist extends WaMusicTag {
    readonly artworkUri: string | null
}

export interface WaMusicSection {
    readonly tag: WaMusicTag
    readonly tracks: readonly WaMusicTrack[]
}

export interface WaMusicCatalogPage {
    readonly tracks: readonly WaMusicTrack[]
    readonly artists: readonly WaMusicArtist[]
    readonly tags: readonly WaMusicTag[]
    readonly sections: readonly WaMusicSection[]
    /** Pass as `cursor` to fetch the next page, `null` when exhausted. */
    readonly nextCursor: string | null
}

export interface WaMusicSearchOptions {
    /** Free-text query. Empty/undefined switches to browse mode. */
    readonly text?: string
    /** Restrict to one artist's tracks. */
    readonly artistId?: string
    /** Browse one tag/genre (ignored while searching text). */
    readonly tagId?: string
    /** `category_params.category_type` (ignored while searching text). */
    readonly category?: string
    readonly cursor?: string
    /** Groups the requests of one browsing session. Generated when omitted. */
    readonly browseSessionId?: string
}

function toAllowedUri(value: unknown): string | null {
    if (typeof value !== 'string') return null
    try {
        const url = new URL(value)
        if (
            url.protocol !== 'https:' ||
            !ALLOWED_HOST_SUFFIXES.some((suffix) => url.hostname.endsWith(suffix))
        ) {
            return null
        }
        return url.toString()
    } catch {
        return null
    }
}

function parseTag(item: unknown): WaMusicTag | null {
    const id = field(item, 'display_id')
    const name = field(field(item, 'display_title'), 'text')
    if (typeof id !== 'string' || id === '' || typeof name !== 'string') return null
    return { id, name }
}

function parseHighlights(tags: unknown): number[] {
    return (Array.isArray(tags) ? tags : [])
        .filter((tag) => field(tag, 'type') === HIGHLIGHT_TAG_TYPE)
        .map((tag) => Number(field(tag, 'name')))
        .filter((value) => Number.isInteger(value) && value >= 0)
}

function parseArtwork(item: unknown): string | null {
    return toAllowedUri(field(field(item, 'display_image'), 'downloadable_uri'))
}

function parseTrack(item: unknown): WaMusicTrack | null {
    const id = field(item, 'display_id')
    const songId = field(item, 'song_id')
    const title = field(field(item, 'display_title'), 'text')
    const artist = field(field(item, 'display_subtitle'), 'text')
    const durationMs = field(item, 'duration_in_ms')
    const downloads = field(item, 'progressive_download')
    const songUri = toAllowedUri(Array.isArray(downloads) ? field(downloads[0], 'url') : null)
    if (
        typeof id !== 'string' ||
        typeof songId !== 'string' ||
        songId === '' ||
        typeof title !== 'string' ||
        typeof durationMs !== 'number' ||
        !(durationMs > 0) ||
        songUri === null
    ) {
        return null
    }
    return {
        id,
        songId,
        title,
        artist: typeof artist === 'string' ? artist : '',
        durationMs,
        songUri,
        artworkUri: parseArtwork(item),
        isExplicit: field(item, 'is_explicit') === true,
        highlightTimesMs: parseHighlights(field(item, 'tags')),
        isLyricsAvailable: field(field(item, 'lyrics'), 'available') === true
    }
}

export function parseCatalogPage(picker: unknown): WaMusicCatalogPage {
    const tracks: WaMusicTrack[] = []
    const artists: WaMusicArtist[] = []
    const tags: WaMusicTag[] = []
    const sections: WaMusicSection[] = []
    const items = field(picker, 'items')
    for (const entry of Array.isArray(items) ? items : []) {
        const item = field(entry, 'item')
        const kind = `${String(field(entry, 'display_type'))}:${String(field(item, 'display_item_type'))}`
        if (kind === 'ROW:TRACK') {
            const track = parseTrack(item)
            if (track) tracks.push(track)
        } else if (kind === 'ROW:ARTIST') {
            const tag = parseTag(item)
            if (tag) artists.push({ ...tag, artworkUri: parseArtwork(item) })
        } else if (kind === 'ROW:TAG') {
            const tag = parseTag(item)
            if (tag) tags.push(tag)
        } else if (kind === 'SECTION:TAG') {
            const tag = parseTag(item)
            if (!tag) continue
            const subItems = field(entry, 'sub_items')
            const sectionTracks: WaMusicTrack[] = []
            for (const sub of Array.isArray(subItems) ? subItems : []) {
                if (field(sub, 'display_item_type') !== 'TRACK') continue
                const track = parseTrack(sub)
                if (track) sectionTracks.push(track)
            }
            sections.push({ tag, tracks: sectionTracks })
        }
    }
    const pageInfo = field(picker, 'page_info')
    const endCursor = field(pageInfo, 'end_cursor')
    return {
        tracks,
        artists,
        tags,
        sections,
        nextCursor:
            field(pageInfo, 'has_next_page') === true && typeof endCursor === 'string'
                ? endCursor
                : null
    }
}

export function buildCatalogVariables(
    options: WaMusicSearchOptions,
    country: string,
    locale: string,
    browseSessionId: string
): Record<string, unknown> {
    const searching = options.text !== undefined && options.text !== ''
    const resultTypes =
        options.artistId !== undefined
            ? ['TRACK']
            : searching
              ? ['TRACK', 'ARTIST', 'TAG']
              : ['TRACK', 'ARTIST']
    let constraint: { id: string; type: 'ARTIST' | 'TAG' } | null
    if (options.artistId !== undefined) constraint = { id: options.artistId, type: 'ARTIST' }
    else if (searching) constraint = null
    else constraint = { id: options.tagId ?? MUSIC_DEFAULT_TAG_ID, type: 'TAG' }

    const params: Record<string, unknown> = {
        available_countries: [country],
        search_text: searching ? options.text : null,
        first: MUSIC_CATALOG_PAGE_SIZE,
        product: 'WA_CHATS',
        result_types: resultTypes,
        browse_session_id: browseSessionId,
        locale
    }
    if (constraint) params.constraint = constraint
    if (options.category !== undefined && !searching) {
        params.category_params = { category_type: options.category }
    }
    if (options.cursor !== undefined) params.end_cursor = options.cursor
    return {
        params,
        artwork_width: MUSIC_ARTWORK_SIZE,
        artwork_height: MUSIC_ARTWORK_SIZE,
        browse_session_id: browseSessionId
    }
}
