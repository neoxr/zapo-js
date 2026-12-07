import { readGraphQLField as field } from '../music/graphql.js';
/** Parsing for the `xwa_music_picker` GraphQL payload (WA Web: `WAWebFetchMusicCatalog`). */
export const MUSIC_CATALOG_DOC_ID = '28486923140999264';
export const MUSIC_SONG_BATCH_DOC_ID = '25768196902809900';
export const MUSIC_CATALOG_PAGE_SIZE = 25;
export const MUSIC_ARTWORK_SIZE = 150;
/** Tag that WA Web browses when no search text, artist or tag is given. */
export const MUSIC_DEFAULT_TAG_ID = '1490318767758566';
const HIGHLIGHT_TAG_TYPE = 'HIGHLIGHT_TIME_IN_MS';
const ALLOWED_HOST_SUFFIXES = ['.fbcdn.net', '.whatsapp.net'];
function toAllowedUri(value) {
    if (typeof value !== 'string')
        return null;
    try {
        const url = new URL(value);
        if (url.protocol !== 'https:' ||
            !ALLOWED_HOST_SUFFIXES.some((suffix) => url.hostname.endsWith(suffix))) {
            return null;
        }
        return url.toString();
    }
    catch {
        return null;
    }
}
function parseTag(item) {
    const id = field(item, 'display_id');
    const name = field(field(item, 'display_title'), 'text');
    if (typeof id !== 'string' || id === '' || typeof name !== 'string')
        return null;
    return { id, name };
}
function parseHighlights(tags) {
    return (Array.isArray(tags) ? tags : [])
        .filter((tag) => field(tag, 'type') === HIGHLIGHT_TAG_TYPE)
        .map((tag) => Number(field(tag, 'name')))
        .filter((value) => Number.isInteger(value) && value >= 0);
}
function parseArtwork(item) {
    return toAllowedUri(field(field(item, 'display_image'), 'downloadable_uri'));
}
function parseTrack(item) {
    const id = field(item, 'display_id');
    const songId = field(item, 'song_id');
    const title = field(field(item, 'display_title'), 'text');
    const artist = field(field(item, 'display_subtitle'), 'text');
    const durationMs = field(item, 'duration_in_ms');
    const downloads = field(item, 'progressive_download');
    const songUri = toAllowedUri(Array.isArray(downloads) ? field(downloads[0], 'url') : null);
    if (typeof id !== 'string' ||
        typeof songId !== 'string' ||
        songId === '' ||
        typeof title !== 'string' ||
        typeof durationMs !== 'number' ||
        !(durationMs > 0) ||
        songUri === null) {
        return null;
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
    };
}
export function parseCatalogPage(picker) {
    const tracks = [];
    const artists = [];
    const tags = [];
    const sections = [];
    const items = field(picker, 'items');
    for (const entry of Array.isArray(items) ? items : []) {
        const item = field(entry, 'item');
        const kind = `${String(field(entry, 'display_type'))}:${String(field(item, 'display_item_type'))}`;
        if (kind === 'ROW:TRACK') {
            const track = parseTrack(item);
            if (track)
                tracks.push(track);
        }
        else if (kind === 'ROW:ARTIST') {
            const tag = parseTag(item);
            if (tag)
                artists.push({ ...tag, artworkUri: parseArtwork(item) });
        }
        else if (kind === 'ROW:TAG') {
            const tag = parseTag(item);
            if (tag)
                tags.push(tag);
        }
        else if (kind === 'SECTION:TAG') {
            const tag = parseTag(item);
            if (!tag)
                continue;
            const subItems = field(entry, 'sub_items');
            const sectionTracks = [];
            for (const sub of Array.isArray(subItems) ? subItems : []) {
                if (field(sub, 'display_item_type') !== 'TRACK')
                    continue;
                const track = parseTrack(sub);
                if (track)
                    sectionTracks.push(track);
            }
            sections.push({ tag, tracks: sectionTracks });
        }
    }
    const pageInfo = field(picker, 'page_info');
    const endCursor = field(pageInfo, 'end_cursor');
    return {
        tracks,
        artists,
        tags,
        sections,
        nextCursor: field(pageInfo, 'has_next_page') === true && typeof endCursor === 'string'
            ? endCursor
            : null
    };
}
export function buildCatalogVariables(options, country, locale, browseSessionId) {
    const searching = options.text !== undefined && options.text !== '';
    const resultTypes = options.artistId !== undefined
        ? ['TRACK']
        : searching
            ? ['TRACK', 'ARTIST', 'TAG']
            : ['TRACK', 'ARTIST'];
    let constraint;
    if (options.artistId !== undefined)
        constraint = { id: options.artistId, type: 'ARTIST' };
    else if (searching)
        constraint = null;
    else
        constraint = { id: options.tagId ?? MUSIC_DEFAULT_TAG_ID, type: 'TAG' };
    const params = {
        available_countries: [country],
        search_text: searching ? options.text : null,
        first: MUSIC_CATALOG_PAGE_SIZE,
        product: 'WA_CHATS',
        result_types: resultTypes,
        browse_session_id: browseSessionId,
        locale
    };
    if (constraint)
        params.constraint = constraint;
    if (options.category !== undefined && !searching) {
        params.category_params = { category_type: options.category };
    }
    if (options.cursor !== undefined)
        params.end_cursor = options.cursor;
    return {
        params,
        artwork_width: MUSIC_ARTWORK_SIZE,
        artwork_height: MUSIC_ARTWORK_SIZE,
        browse_session_id: browseSessionId
    };
}
