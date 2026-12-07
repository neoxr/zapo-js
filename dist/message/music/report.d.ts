/** Creation reporting (WA Web: `WAWebMusicCreationReporter`): registers a clip and yields its media id. */
export declare const MUSIC_CREATION_REPORT_DOC_ID = "9431011343674518";
/** GraphQL error code meaning the song is not available to the account. */
export declare const MUSIC_SONG_UNAVAILABLE_CODE = 4586008;
export interface WaMusicClipUsage {
    readonly songId: string;
    /** Clip start inside the song, in ms. */
    readonly songStartTimeMs: number;
    /** Clip length in ms (5000-30000, multiple of 1000). */
    readonly clipDurationMs: number;
    readonly lyrics?: boolean;
}
export type WaMusicCreationReport = {
    readonly type: 'reported';
    /** `embeddedMusic.musicContentMediaId`. */
    readonly mediaId: string;
    /** ISO country codes where the song may not be played. */
    readonly countryBlocklist: ReadonlySet<string>;
} | {
    readonly type: 'song_unavailable';
} | {
    readonly type: 'failed';
    readonly reason: string;
};
export declare function buildCreationReportVariables(usage: WaMusicClipUsage, country: string, locale: string, browseSessionId: string): Record<string, unknown>;
export declare function buildSongBatchVariables(songId: string, country: string, locale: string): Record<string, unknown>;
export declare function parseCreationReport(payload: unknown): WaMusicCreationReport | null;
/** `embeddedMusic.countryBlocklist` wire form: concatenated ASCII ISO codes, two bytes each. */
export declare function encodeCountryBlocklist(countries: ReadonlySet<string>): Uint8Array;
