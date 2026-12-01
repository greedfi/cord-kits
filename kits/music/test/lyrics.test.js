import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { cleanLyricText, fetchLyrics, lyricQuery, lyricsMessage } from '../src/lyrics.js'

describe('lyrics', () => {
  test('cleans the title and artist before the lookup', () => {
    assert.equal(cleanLyricText('Song (Official Audio) [HD]'), 'Song')
    const query = lyricQuery({ title: 'Ada - Night Drive (Official Video)', artist: '' })
    assert.equal(query.artist, 'Ada')
    assert.equal(query.title, 'Night Drive')
    const named = lyricQuery({ title: 'Song (Lyric Video)', artist: 'Bea feat. Cam' })
    assert.equal(named.artist, 'Bea')
    assert.equal(named.title, 'Song')
  })

  test('returns lyrics, a miss, and a timeout', async () => {
    const found = await fetchLyrics({ title: 'Song', artist: 'Ada' }, {
      fetchImpl: async (url) => {
        assert.match(String(url), /lrclib\.net\/api\/search/)
        assert.match(String(url), /track_name=Song/)
        assert.match(String(url), /artist_name=Ada/)
        return {
          ok: true,
          async json() {
            return [
              { instrumental: true, plainLyrics: '' },
              { trackName: 'Song', artistName: 'Ada', plainLyrics: 'line one\nline two' },
            ]
          },
        }
      },
    })
    assert.equal(found.ok, true)
    assert.match(found.lyrics, /line one/)
    const message = lyricsMessage(found)
    assert.match(message.content, /Song/)
    assert.ok(message.embeds[0].toJSON().description.length <= 4096)

    const missing = await fetchLyrics({ title: 'Song', artist: 'Ada' }, {
      fetchImpl: async () => ({ ok: true, async json() { return [] } }),
    })
    assert.equal(missing.ok, false)
    assert.equal(missing.message, 'No lyrics found.')

    const timed = await fetchLyrics({ title: 'Song', artist: 'Ada' }, {
      timeoutMs: 20,
      fetchImpl: (_url, { signal }) => new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
        })
      }),
    })
    assert.equal(timed.ok, false)
    assert.equal(timed.message, 'No lyrics found.')
  })

  test('long lyrics stay inside Discord embed limits', () => {
    const payload = lyricsMessage({ title: 'Song', artist: 'Ada', lyrics: 'x'.repeat(9000) })
    assert.equal(payload.embeds.length, 3)
    for (const embed of payload.embeds) {
      assert.ok(embed.toJSON().description.length <= 4096)
    }
  })
})
