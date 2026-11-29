import { resolveSoundCloud, searchSoundCloud } from './soundcloud.js'
import { SourceError, classifySource, identifyStream } from './sources.js'

const SEARCH_CAP = 10
const COLLECTION_CAP = 100

function provided(value) {
  return value != null
}

function pick(primary, fallback, key) {
  if (provided(primary?.[key])) return primary[key]
  if (provided(fallback?.[key])) return fallback[key]
  return undefined
}

function positiveInt(value, fallback) {
  const number = Number(value)
  if (!Number.isInteger(number) || number < 1) return fallback
  return number
}

export function isSoundCloudCollectionUrl(value) {
  let url
  try {
    url = new URL(String(value ?? '').trim())
  } catch {
    return false
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  if (host !== 'soundcloud.com' && !host.endsWith('.soundcloud.com')) return false
  return /\/(sets|albums|playlists)(\/|$)/i.test(url.pathname)
}

export async function resolveTracks(input, options = {}) {
  const source = input ?? {}
  const fetchImpl = options.fetchImpl ?? fetch
  const clientId = options.clientId
  const mode = pick(options, source, 'mode') ?? 'one'
  const requested = positiveInt(
    pick(options, source, 'limit'),
    mode === 'search' ? SEARCH_CAP : 1,
  )
  const searchLimit = Math.min(requested, SEARCH_CAP)
  const collectionLimit = Math.min(requested, COLLECTION_CAP)
  const search = options.searchSoundCloud ?? searchSoundCloud
  const resolvePage = options.resolveSoundCloud ?? resolveSoundCloud

  if (source.attachment) return [classifySource(null, { attachment: source.attachment })]
  const classified = classifySource(source.query)
  if (classified.kind === 'probe') return [await identifyStream(classified.url, options)]
  if (classified.kind === 'search') {
    const found = await search(classified.query, {
      fetchImpl,
      clientId,
      limit: mode === 'search' ? searchLimit : 1,
    })
    if (found.length === 0) {
      throw new SourceError('not_found', 'No SoundCloud results for that search.')
    }
    return mode === 'search' ? found.slice(0, searchLimit) : found.slice(0, 1)
  }
  if (classified.kind === 'soundcloud') {
    const maxTracks = mode === 'play' ? collectionLimit : 1
    const tracks = await resolvePage(classified.url, {
      fetchImpl,
      clientId,
      maxTracks,
    })
    return tracks.slice(0, maxTracks)
  }
  return [classified]
}
