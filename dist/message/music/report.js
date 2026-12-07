"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MUSIC_SONG_UNAVAILABLE_CODE = exports.MUSIC_CREATION_REPORT_DOC_ID = void 0;
exports.buildCreationReportVariables = buildCreationReportVariables;
exports.buildSongBatchVariables = buildSongBatchVariables;
exports.parseCreationReport = parseCreationReport;
exports.encodeCountryBlocklist = encodeCountryBlocklist;
const catalog_1 = require("../music/catalog");
const graphql_1 = require("../music/graphql");
/** Creation reporting (WA Web: `WAWebMusicCreationReporter`): registers a clip and yields its media id. */
exports.MUSIC_CREATION_REPORT_DOC_ID = '9431011343674518';
/** GraphQL error code meaning the song is not available to the account. */
exports.MUSIC_SONG_UNAVAILABLE_CODE = 4586008;
function buildCreationReportVariables(usage, country, locale, browseSessionId) {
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
    };
}
function buildSongBatchVariables(songId, country, locale) {
    return {
        params: { available_countries: [country], ids: [songId], locale, product: 'WA_CHATS' },
        artwork_edge_size: catalog_1.MUSIC_ARTWORK_SIZE
    };
}
function parseCreationReport(payload) {
    const mediaId = (0, graphql_1.readGraphQLField)(payload, 'music_content_media_id');
    if (typeof mediaId !== 'string' || mediaId === '')
        return null;
    const rawBlocklist = (0, graphql_1.readGraphQLField)(payload, 'country_blocklist');
    const countryBlocklist = new Set();
    for (const entry of Array.isArray(rawBlocklist) ? rawBlocklist : []) {
        if (typeof entry === 'string' && /^[A-Za-z]{2}$/.test(entry)) {
            countryBlocklist.add(entry.toUpperCase());
        }
    }
    return { type: 'reported', mediaId, countryBlocklist };
}
/** `embeddedMusic.countryBlocklist` wire form: concatenated ASCII ISO codes, two bytes each. */
function encodeCountryBlocklist(countries) {
    const bytes = [];
    for (const country of countries)
        bytes.push(country.charCodeAt(0), country.charCodeAt(1));
    return new Uint8Array(bytes);
}
