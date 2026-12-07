"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MUSIC_DEFAULT_TAG_ID = exports.MUSIC_ARTWORK_SIZE = exports.MUSIC_CATALOG_PAGE_SIZE = exports.MUSIC_SONG_BATCH_DOC_ID = exports.MUSIC_CATALOG_DOC_ID = void 0;
exports.parseCatalogPage = parseCatalogPage;
exports.buildCatalogVariables = buildCatalogVariables;
const graphql_1 = require("../music/graphql");
/** Parsing for the `xwa_music_picker` GraphQL payload (WA Web: `WAWebFetchMusicCatalog`). */
exports.MUSIC_CATALOG_DOC_ID = '28486923140999264';
exports.MUSIC_SONG_BATCH_DOC_ID = '25768196902809900';
exports.MUSIC_CATALOG_PAGE_SIZE = 25;
exports.MUSIC_ARTWORK_SIZE = 150;
/** Tag that WA Web browses when no search text, artist or tag is given. */
exports.MUSIC_DEFAULT_TAG_ID = '1490318767758566';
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
    const id = (0, graphql_1.readGraphQLField)(item, 'display_id');
    const name = (0, graphql_1.readGraphQLField)((0, graphql_1.readGraphQLField)(item, 'display_title'), 'text');
    if (typeof id !== 'string' || id === '' || typeof name !== 'string')
        return null;
    return { id, name };
}
function parseHighlights(tags) {
    return (Array.isArray(tags) ? tags : [])
        .filter((tag) => (0, graphql_1.readGraphQLField)(tag, 'type') === HIGHLIGHT_TAG_TYPE)
        .map((tag) => Number((0, graphql_1.readGraphQLField)(tag, 'name')))
        .filter((value) => Number.isInteger(value) && value >= 0);
}
function parseArtwork(item) {
    return toAllowedUri((0, graphql_1.readGraphQLField)((0, graphql_1.readGraphQLField)(item, 'display_image'), 'downloadable_uri'));
}
function parseTrack(item) {
    const id = (0, graphql_1.readGraphQLField)(item, 'display_id');
    const songId = (0, graphql_1.readGraphQLField)(item, 'song_id');
    const title = (0, graphql_1.readGraphQLField)((0, graphql_1.readGraphQLField)(item, 'display_title'), 'text');
    const artist = (0, graphql_1.readGraphQLField)((0, graphql_1.readGraphQLField)(item, 'display_subtitle'), 'text');
    const durationMs = (0, graphql_1.readGraphQLField)(item, 'duration_in_ms');
    const downloads = (0, graphql_1.readGraphQLField)(item, 'progressive_download');
    const songUri = toAllowedUri(Array.isArray(downloads) ? (0, graphql_1.readGraphQLField)(downloads[0], 'url') : null);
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
        isExplicit: (0, graphql_1.readGraphQLField)(item, 'is_explicit') === true,
        highlightTimesMs: parseHighlights((0, graphql_1.readGraphQLField)(item, 'tags')),
        isLyricsAvailable: (0, graphql_1.readGraphQLField)((0, graphql_1.readGraphQLField)(item, 'lyrics'), 'available') === true
    };
}
function parseCatalogPage(picker) {
    const tracks = [];
    const artists = [];
    const tags = [];
    const sections = [];
    const items = (0, graphql_1.readGraphQLField)(picker, 'items');
    for (const entry of Array.isArray(items) ? items : []) {
        const item = (0, graphql_1.readGraphQLField)(entry, 'item');
        const kind = `${String((0, graphql_1.readGraphQLField)(entry, 'display_type'))}:${String((0, graphql_1.readGraphQLField)(item, 'display_item_type'))}`;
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
            const subItems = (0, graphql_1.readGraphQLField)(entry, 'sub_items');
            const sectionTracks = [];
            for (const sub of Array.isArray(subItems) ? subItems : []) {
                if ((0, graphql_1.readGraphQLField)(sub, 'display_item_type') !== 'TRACK')
                    continue;
                const track = parseTrack(sub);
                if (track)
                    sectionTracks.push(track);
            }
            sections.push({ tag, tracks: sectionTracks });
        }
    }
    const pageInfo = (0, graphql_1.readGraphQLField)(picker, 'page_info');
    const endCursor = (0, graphql_1.readGraphQLField)(pageInfo, 'end_cursor');
    return {
        tracks,
        artists,
        tags,
        sections,
        nextCursor: (0, graphql_1.readGraphQLField)(pageInfo, 'has_next_page') === true && typeof endCursor === 'string'
            ? endCursor
            : null
    };
}
function buildCatalogVariables(options, country, locale, browseSessionId) {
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
        constraint = { id: options.tagId ?? exports.MUSIC_DEFAULT_TAG_ID, type: 'TAG' };
    const params = {
        available_countries: [country],
        search_text: searching ? options.text : null,
        first: exports.MUSIC_CATALOG_PAGE_SIZE,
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
        artwork_width: exports.MUSIC_ARTWORK_SIZE,
        artwork_height: exports.MUSIC_ARTWORK_SIZE,
        browse_session_id: browseSessionId
    };
}
