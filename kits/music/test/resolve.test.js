import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { isSoundCloudCollectionUrl, resolveTracks } from '../src/resolve.js'

function hits(count) {
  return Array.from({ length: count }, (_item, index) => ({
    kind: 'soundcloud',
    title: `Track ${index + 1}`,
    url: `https://soundcloud.com/artist/track-${index + 1}`,
    soundcloudId: String(index + 1),
  }))
}

function mocks(searchCount = 8, pageCount = 6) {
  const calls = { search: [], page: [] }
  return {
    calls,
    searchSoundCloud: async (_query, options) => {
      calls.search.push(options)
      return hits(searchCount)
    },
    resolveSoundCloud: async (_url, options) => {
      calls.page.push(options)
      return hits(pageCount)
    },
  }
}

describe('resolveTracks', () => {
  test('honors mode and limit on the input, on the second argument, and prefers the second', async () => {
    const fromInput = mocks()
    const searched = await resolveTracks(
      { query: 'calm song', mode: 'search', limit: 4 },
      { searchSoundCloud: fromInput.searchSoundCloud, resolveSoundCloud: fromInput.resolveSoundCloud },
    )
    assert.deepEqual(searched.map((track) => track.title), ['Track 1', 'Track 2', 'Track 3', 'Track 4'])
    assert.equal(fromInput.calls.search[0].limit, 4)

    const fromOptions = mocks()
    const capped = await resolveTracks(
      { query: 'calm song' },
      {
        mode: 'search',
        limit: 3,
        searchSoundCloud: fromOptions.searchSoundCloud,
        resolveSoundCloud: fromOptions.resolveSoundCloud,
      },
    )
    assert.equal(capped.length, 3)
    assert.equal(fromOptions.calls.search[0].limit, 3)

    const conflict = mocks()
    const chosen = await resolveTracks(
      { query: 'calm song', mode: 'search', limit: 10 },
      {
        mode: 'one',
        limit: 10,
        searchSoundCloud: conflict.searchSoundCloud,
        resolveSoundCloud: conflict.resolveSoundCloud,
      },
    )
    assert.deepEqual(chosen.map((track) => track.title), ['Track 1'])
    assert.equal(conflict.calls.search[0].limit, 1)

    const wide = mocks(12)
    const listed = await resolveTracks(
      { query: 'calm song', mode: 'search', limit: 50 },
      { searchSoundCloud: wide.searchSoundCloud, resolveSoundCloud: wide.resolveSoundCloud },
    )
    assert.equal(listed.length, 10)
    assert.equal(wide.calls.search[0].limit, 10)
  })

  test('a set url returns the first track in one mode and the list in play mode', async () => {
    const one = mocks(8, 6)
    const first = await resolveTracks(
      { query: 'https://soundcloud.com/artist/sets/night', mode: 'one', limit: 100 },
      { searchSoundCloud: one.searchSoundCloud, resolveSoundCloud: one.resolveSoundCloud },
    )
    assert.deepEqual(first.map((track) => track.title), ['Track 1'])
    assert.equal(one.calls.page[0].maxTracks, 1)
    assert.equal(one.calls.search.length, 0)

    const many = mocks(8, 6)
    const list = await resolveTracks(
      { query: 'https://soundcloud.com/artist/sets/night' },
      {
        mode: 'play',
        limit: 100,
        searchSoundCloud: many.searchSoundCloud,
        resolveSoundCloud: many.resolveSoundCloud,
      },
    )
    assert.equal(list.length, 6)
    assert.equal(many.calls.page[0].maxTracks, 100)

    const over = mocks(8, 120)
    const capped = await resolveTracks(
      { query: 'https://soundcloud.com/artist/albums/night', mode: 'play', limit: 1000 },
      { searchSoundCloud: over.searchSoundCloud, resolveSoundCloud: over.resolveSoundCloud },
    )
    assert.equal(capped.length, 100)
    assert.equal(over.calls.page[0].maxTracks, 100)
    assert.equal(isSoundCloudCollectionUrl('https://soundcloud.com/artist/song'), false)
    assert.equal(isSoundCloudCollectionUrl('calm song'), false)
  })

  test('a song name is one track unless the mode is search, even when the lookup returns many', async () => {
    const playback = mocks()
    const track = await resolveTracks(
      { query: 'calm song', mode: 'play', limit: 10 },
      { searchSoundCloud: playback.searchSoundCloud, resolveSoundCloud: playback.resolveSoundCloud },
    )
    assert.deepEqual(track.map((item) => item.title), ['Track 1'])
    assert.equal(playback.calls.search[0].limit, 1)
  })
})
