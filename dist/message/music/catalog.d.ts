/** Parsing for the `xwa_music_picker` GraphQL payload (WA Web: `WAWebFetchMusicCatalog`). */
export declare const MUSIC_CATALOG_DOC_ID = "28486923140999264";
export declare const MUSIC_SONG_BATCH_DOC_ID = "25768196902809900";
export declare const MUSIC_CATALOG_PAGE_SIZE = 25;
export declare const MUSIC_ARTWORK_SIZE = 150;
/** Tag that WA Web browses when no search text, artist or tag is given. */
export declare const MUSIC_DEFAULT_TAG_ID = "1490318767758566";
export interface WaMusicTrack {
    readonly id: string;
    /** Value to put in `embeddedMusic.songId`. */
    readonly songId: string;
    readonly title: string;
    readonly artist: string;
    readonly durationMs: number;
    /** Progressive-download preview URL (`musicMessage.songUri`). */
    readonly songUri: string;
    readonly artworkUri: string | null;
    readonly isExplicit: boolean;
    /** Suggested clip start offsets in ms ("highlights"). */
    readonly highlightTimesMs: readonly number[];
    readonly isLyricsAvailable: boolean;
}
export interface WaMusicTag {
    readonly id: string;
    readonly name: string;
}
export interface WaMusicArtist extends WaMusicTag {
    readonly artworkUri: string | null;
}
export interface WaMusicSection {
    readonly tag: WaMusicTag;
    readonly tracks: readonly WaMusicTrack[];
}
export interface WaMusicCatalogPage {
    readonly tracks: readonly WaMusicTrack[];
    readonly artists: readonly WaMusicArtist[];
    readonly tags: readonly WaMusicTag[];
    readonly sections: readonly WaMusicSection[];
    /** Pass as `cursor` to fetch the next page, `null` when exhausted. */
    readonly nextCursor: string | null;
}
export interface WaMusicSearchOptions {
    /** Free-text query. Empty/undefined switches to browse mode. */
    readonly text?: string;
    /** Restrict to one artist's tracks. */
    readonly artistId?: string;
    /** Browse one tag/genre (ignored while searching text). */
    readonly tagId?: string;
    /** `category_params.category_type` (ignored while searching text). */
    readonly category?: string;
    readonly cursor?: string;
    /** Groups the requests of one browsing session. Generated when omitted. */
    readonly browseSessionId?: string;
}
export declare function parseCatalogPage(picker: unknown): WaMusicCatalogPage;
export declare function buildCatalogVariables(options: WaMusicSearchOptions, country: string, locale: string, browseSessionId: string): Record<string, unknown>;
