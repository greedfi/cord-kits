import { EmbedBuilder } from 'discord.js'
import { safeLabel } from './queue.js'
import { SAFE_MENTIONS } from './nowplaying.js'

const LYRICS_URL = 'https://lrclib.net/api/search'
const CHUNK = 4000
const DEFAULT_TIMEOUT_MS = 8_000

export function cleanLyricText(value) {
  return String(value ?? '')
    .replace(/\[[^\]]*]/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b(feat|ft|featuring)\.?\s+.+$/i, ' ')
    .replace(/\b(official|audio|lyric|lyrics|video|music video|visualizer|hd|hq|mv|topic)\b/gi, ' ')
    .replace(/[|–—]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function lyricQuery(track) {
  let title = String(track?.title ?? '')
  let artist = String(track?.artist ?? '')
  if (!artist.trim() && title.includes(' - ')) {
    const parts = title.split(' - ')
    artist = parts.shift() ?? ''
    title = parts.join(' - ')
  }
  return { title: cleanLyricText(title), artist: cleanLyricText(artist) }
}

export function lyricsMessage({ title, artist, lyrics }) {
  const text = String(lyrics ?? '').trim()
  const chunks = []
  for (let index = 0; index < text.length && chunks.length < 10; index += CHUNK) {
    chunks.push(text.slice(index, index + CHUNK))
  }
  if (chunks.length === 0) chunks.push('No lyrics found.')
  if (text.length > CHUNK * 10) chunks[chunks.length - 1] = `${chunks.at(-1).slice(0, CHUNK - 1)}…`
  const who = artist ? ` — ${safeLabel(artist, 80)}` : ''
  return {
    content: `Lyrics for **${safeLabel(title || 'Untitled', 80)}**${who}`.slice(0, 2000),
    embeds: chunks.map((chunk, index) => {
      const embed = new EmbedBuilder().setDescription(chunk.slice(0, 4096))
      if (chunks.length > 1) embed.setFooter({ text: `${index + 1}/${chunks.length}` })
      return embed
    }),
    allowedMentions: SAFE_MENTIONS,
  }
}

export async function fetchLyrics(track, { fetchImpl = fetch, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const query = lyricQuery(track)
  if (!query.title) return { ok: false, message: 'No lyrics found.' }
  const endpoint = new URL(LYRICS_URL)
  endpoint.searchParams.set('track_name', query.title.slice(0, 200))
  if (query.artist) endpoint.searchParams.set('artist_name', query.artist.slice(0, 200))
  const wait = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : DEFAULT_TIMEOUT_MS
  const controller = new AbortController()
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort()
      reject(Object.assign(new Error('timeout'), { name: 'AbortError' }))
    }, wait)
  })
  timeout.catch(() => {})
  try {
    const response = await Promise.race([
      fetchImpl(endpoint, {
        signal: controller.signal,
        headers: {
          accept: 'application/json',
          'user-agent': 'cord-kits-music',
        },
      }),
      timeout,
    ])
    if (!response?.ok) return { ok: false, message: 'No lyrics found.' }
    const body = await response.json()
    const list = Array.isArray(body) ? body : []
    const hit = list.find((item) => item && item.instrumental !== true && String(item.plainLyrics ?? '').trim())
    if (!hit) return { ok: false, message: 'No lyrics found.' }
    return {
      ok: true,
      lyrics: String(hit.plainLyrics).trim(),
      title: hit.trackName || query.title,
      artist: hit.artistName || query.artist,
    }
  } catch {
    return { ok: false, message: 'No lyrics found.' }
  } finally {
    clearTimeout(timer)
  }
}
