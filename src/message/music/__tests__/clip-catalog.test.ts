import assert from 'node:assert/strict'
import test from 'node:test'

import { parseCatalogPage ,type  WaMusicTrack } from '@message/music/catalog'
import { encodeCountryBlocklist } from '@message/music/report'
import { resolveMusicClip, WaMusicError } from '@message/music/WaMusicClient'

const track = (over: Partial<WaMusicTrack> = {}): WaMusicTrack => ({
    id: '1',
    songId: '1',
    title: 't',
    artist: 'a',
    durationMs: 200_000,
    songUri: 'https://x.fbcdn.net/s.mp4',
    artworkUri: null,
    isExplicit: false,
    highlightTimesMs: [42_000],
    isLyricsAvailable: false,
    ...over
})

test('clip defaults to 15s from the first highlight', () => {
    assert.deepEqual(resolveMusicClip(track()), { startMs: 42_000, durationMs: 15_000 })
})

test('clip start is clamped so the clip fits the song', () => {
    assert.deepEqual(resolveMusicClip(track(), { startMs: 999_000, durationMs: 30_000 }), {
        startMs: 170_000,
        durationMs: 30_000
    })
    assert.equal(resolveMusicClip(track(), { startMs: -5 }).startMs, 0)
})

test('clip rejects invalid durations and too-short songs', () => {
    for (const durationMs of [4000, 31_000, 10_500]) {
        assert.throws(() => resolveMusicClip(track(), { durationMs }), WaMusicError)
    }
    assert.throws(() => resolveMusicClip(track({ durationMs: 4500 })), WaMusicError)
})

test('country blocklist is two ASCII bytes per country', () => {
    assert.deepEqual([...encodeCountryBlocklist(new Set(['ID', 'US']))], [73, 68, 85, 83])
})

test('parseCatalogPage ignores unknown input and reads pagination', () => {
    const empty = parseCatalogPage(null)
    assert.deepEqual(empty.tracks, [])
    assert.equal(empty.nextCursor, null)
    const page = parseCatalogPage({
        items: [{ display_type: 'X' }],
        page_info: { has_next_page: true, end_cursor: 'abc' }
    })
    assert.equal(page.nextCursor, 'abc')
})
