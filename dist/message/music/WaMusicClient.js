"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.WaMusicClient = exports.WaMusicError = exports.DEFAULT_CLIP_MS = exports.MAX_CLIP_MS = exports.MIN_CLIP_MS = exports.WA_MUSIC_REPORTING_PROJECT = exports.WA_MUSIC_PROJECT = void 0;
exports.resolveMusicClip = resolveMusicClip;
const node_crypto_1 = require("node:crypto");
const acs_1 = require("../music/acs");
const catalog_1 = require("../music/catalog");
const country_1 = require("../music/country");
const graphql_1 = require("../music/graphql");
const report_1 = require("../music/report");
const _proto_1 = require("../../proto");
exports.WA_MUSIC_PROJECT = 'WA_ChatsMusic';
exports.WA_MUSIC_REPORTING_PROJECT = 'WA_ChatsMusicReporting';
exports.MIN_CLIP_MS = 5000;
exports.MAX_CLIP_MS = 30000;
exports.DEFAULT_CLIP_MS = 15000;
const OHAI_KEY_REFRESH_MARGIN_SECONDS = 3600;
const DEFAULT_LOCALE = 'en_US';
// Older proto bundles can miss `MusicMessage`; fall back to the protocol
// enum values (VINYL = 1, MESSAGE_BUBBLE = 2) when the chain is unavailable.
const STYLE_VALUES = {
    vinyl: _proto_1.proto.Message.MusicMessage?.MusicMessageStyle?.VINYL ?? 1,
    message_bubble: _proto_1.proto.Message.MusicMessage?.MusicMessageStyle?.MESSAGE_BUBBLE ?? 2
};
class WaMusicError extends Error {
    constructor(reason, message) {
        super(message ?? `music: ${reason}`);
        this.reason = reason;
        this.name = 'WaMusicError';
    }
}
exports.WaMusicError = WaMusicError;
function floorToSecond(ms) {
    return Math.floor(ms / 1000) * 1000;
}
/** Resolves and validates the clip window the way WA Web's `WAWebMusicClip` does. */
function resolveMusicClip(track, options = {}) {
    const available = floorToSecond(track.durationMs);
    if (available < exports.MIN_CLIP_MS)
        throw new WaMusicError('song_too_short');
    let durationMs = exports.DEFAULT_CLIP_MS;
    if (options.durationMs !== undefined) {
        const valid = Number.isInteger(options.durationMs) &&
            options.durationMs % 1000 === 0 &&
            options.durationMs >= exports.MIN_CLIP_MS &&
            options.durationMs <= exports.MAX_CLIP_MS;
        if (!valid)
            throw new WaMusicError('invalid_clip_duration');
        durationMs = options.durationMs;
    }
    durationMs = Math.min(durationMs, available);
    const requestedStart = options.startMs ?? track.highlightTimesMs[0] ?? 0;
    const startMs = Math.min(Math.max(requestedStart, 0), Math.max(track.durationMs - durationMs, 0));
    return { startMs, durationMs };
}
function describeGraphQLError(error) {
    switch (error.type) {
        case 'http':
            return `http_${error.status}`;
        case 'graphql':
            return `graphql_${error.code ?? 'unknown'}`;
        default:
            return error.type;
    }
}
/**
 * Talks to WhatsApp's music backend: catalog search/browse, creation reporting
 * and construction of `musicMessage` payloads. Ports WA Web's
 * `WAWebFetchMusicCatalog`, `WAWebMusicCreationReporter` and
 * `WAWebMusicGenerateMusicMessageProto`.
 */
class WaMusicClient {
    constructor(options) {
        this.options = options;
        this.ohaiKeyConfig = null;
        this.nowSeconds = options.nowSeconds ?? (() => Math.floor(Date.now() / 1000));
        this.acs = new acs_1.WaAcsCredentialProvider(options.query, this.nowSeconds);
        this.transport = new graphql_1.WaMusicTransport({
            acs: this.acs,
            getOhaiKeyConfig: () => this.getOhaiKeyConfig(),
            httpFetch: options.httpFetch,
            isBusiness: options.isBusiness,
            ohaiProxyUrl: options.ohaiProxyUrl,
            ohaiNewVipHeader: options.ohaiNewVipHeader
        });
    }
    /** Searches the catalog (`text`) or browses it (no `text`). */
    async search(options = {}) {
        const country = this.resolveCountry();
        const result = await this.transport.request({
            docId: catalog_1.MUSIC_CATALOG_DOC_ID,
            project: exports.WA_MUSIC_PROJECT,
            variables: (0, catalog_1.buildCatalogVariables)(options, country, this.locale(), options.browseSessionId ?? (0, node_crypto_1.randomUUID)()),
            viaOhai: false
        });
        if (!result.ok)
            throw new WaMusicError(describeGraphQLError(result.error));
        const picker = (0, graphql_1.readGraphQLField)(result.data, 'xwa_music_picker');
        if (picker === null || typeof picker !== 'object')
            throw new WaMusicError('invalid_response');
        return (0, catalog_1.parseCatalogPage)(picker);
    }
    /** Registers a clip with the backend and returns the media id needed to send it. */
    async reportCreation(usage) {
        const country = this.resolveCountry();
        const result = await this.transport.request({
            docId: report_1.MUSIC_CREATION_REPORT_DOC_ID,
            project: exports.WA_MUSIC_REPORTING_PROJECT,
            variables: (0, report_1.buildCreationReportVariables)(usage, country, this.locale(), (0, node_crypto_1.randomUUID)()),
            viaOhai: true
        });
        if (!result.ok) {
            if (result.error.type === 'graphql' &&
                result.error.code === report_1.MUSIC_SONG_UNAVAILABLE_CODE) {
                return { type: 'song_unavailable' };
            }
            return { type: 'failed', reason: describeGraphQLError(result.error) };
        }
        const report = (0, report_1.parseCreationReport)((0, graphql_1.readGraphQLField)(result.data, 'xwa_music_creation_reporting'));
        const firstError = result.errors.at(0);
        if (firstError && (report === null || firstError.code === report_1.MUSIC_SONG_UNAVAILABLE_CODE)) {
            return firstError.code === report_1.MUSIC_SONG_UNAVAILABLE_CODE
                ? { type: 'song_unavailable' }
                : { type: 'failed', reason: `graphql_${firstError.code ?? 'unknown'}` };
        }
        if (report)
            return report;
        return this.checkSongAvailability(usage.songId, country);
    }
    /**
     * Builds a ready-to-send `Message` for `track`: reports the clip (obtaining the
     * media id), then assembles `musicMessage` the way WA Web does.
     */
    async buildMusicMessage(track, options = {}) {
        const clip = resolveMusicClip(track, options);
        const report = await this.reportCreation({
            songId: track.songId,
            songStartTimeMs: clip.startMs,
            clipDurationMs: clip.durationMs
        });
        if (report.type === 'song_unavailable')
            throw new WaMusicError('song_unavailable');
        if (report.type === 'failed')
            throw new WaMusicError(report.reason);
        return {
            musicMessage: {
                embeddedMusic: {
                    musicContentMediaId: report.mediaId,
                    songId: track.songId,
                    author: track.artist,
                    title: track.title,
                    countryBlocklist: (0, report_1.encodeCountryBlocklist)(report.countryBlocklist),
                    isExplicit: track.isExplicit,
                    musicSongStartTimeInMs: clip.startMs,
                    derivedContentStartTimeInMs: 0,
                    overlapDurationInMs: clip.durationMs
                },
                songUri: track.songUri,
                ...(track.artworkUri !== null ? { artworkUri: track.artworkUri } : {}),
                style: STYLE_VALUES[options.style ?? 'vinyl']
            }
        };
    }
    async checkSongAvailability(songId, country) {
        const result = await this.transport.request({
            docId: catalog_1.MUSIC_SONG_BATCH_DOC_ID,
            project: exports.WA_MUSIC_PROJECT,
            variables: (0, report_1.buildSongBatchVariables)(songId, country, this.locale()),
            viaOhai: false
        });
        const batch = result.ok && result.errors.length === 0
            ? (0, graphql_1.readGraphQLField)(result.data, 'music_song_batch')
            : null;
        return Array.isArray(batch) && batch.length === 0
            ? { type: 'song_unavailable' }
            : { type: 'failed', reason: 'empty_media_id' };
    }
    async getOhaiKeyConfig() {
        const cached = this.ohaiKeyConfig;
        if (cached && cached.expirationDate - OHAI_KEY_REFRESH_MARGIN_SECONDS > this.nowSeconds()) {
            return cached;
        }
        const fresh = await this.options.fetchOhaiKeyConfig();
        if (!fresh)
            throw new WaMusicError('no_ohai_key_config');
        this.ohaiKeyConfig = fresh;
        return fresh;
    }
    resolveCountry() {
        const explicit = this.options.country?.toUpperCase();
        if (explicit)
            return explicit;
        const phone = this.options.getPhoneNumber();
        const derived = phone ? (0, country_1.getCountryForPhoneNumber)(phone) : null;
        if (!derived) {
            throw new WaMusicError('no_country', 'music: could not derive the country, pass `country`');
        }
        return derived;
    }
    locale() {
        return this.options.locale ?? DEFAULT_LOCALE;
    }
}
exports.WaMusicClient = WaMusicClient;
