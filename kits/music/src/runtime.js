import fs from 'node:fs'
import path from 'node:path'
import { ChannelType, Events } from 'discord.js'
import { dataDir, redact } from './env.js'
import { createApp } from './handlers.js'
import {
  disablePanelButtons,
  editDecision,
  isMissingMessage,
  MIN_EDIT_GAP_MS,
  nowPlayingPayload,
  PROGRESS_INTERVAL_MS,
  SAFE_MENTIONS,
} from './nowplaying.js'
import { createMusic } from './player.js'
import { createPlaylistStore } from './playlists.js'
import { createStateStore } from './sessions.js'
import { pushVoiceStatus } from './voice-status.js'

export const PANEL_REPOST_MS = 1_600

function missingPanel(error) {
  return isMissingMessage(error)
}

function panelKey(payload) {
  const embed = payload.embeds?.[0]?.toJSON?.() ?? payload.embeds?.[0] ?? {}
  const rows = (payload.components ?? []).map((row) => row.toJSON?.() ?? row)
  return JSON.stringify({ embed, rows })
}

function logError(error) {
  const text = error instanceof Error ? error.stack ?? error.message : error
  console.error(redact(text))
}

function defaultSchedule(fn, ms) {
  const id = setTimeout(() => {
    Promise.resolve(fn()).catch(logError)
  }, ms)
  return { cancel() { clearTimeout(id) } }
}

function defaultInterval(fn, ms) {
  const id = setInterval(() => {
    Promise.resolve(fn()).catch(logError)
  }, ms)
  return { cancel() { clearInterval(id) } }
}

export function createPanels({ store, editMessage, sendMessage, deleteMessage }) {
  return {
    get(guildId) {
      const row = store.get(guildId)
      if (!row?.panelMessageId || !row.panelChannelId) return null
      return { channelId: row.panelChannelId, messageId: row.panelMessageId }
    },
    ids() {
      return Object.keys(store.all()).filter((guildId) => this.get(guildId))
    },
    async save(guildId, target) {
      store.put(guildId, { panelChannelId: target.channelId, panelMessageId: target.messageId })
    },
    async edit(target, body) {
      await editMessage(target, { ...body, allowedMentions: SAFE_MENTIONS })
    },
    forget(guildId) {
      store.put(guildId, { panelChannelId: null, panelMessageId: null })
    },
    async show(guildId, channel, body) {
      const current = this.get(guildId)
      if (current?.channelId === channel.id) {
        try {
          await this.edit(current, body)
          return current
        } catch (error) {
          if (!missingPanel(error)) throw error
        }
      }
      const sent = await sendMessage(channel, { ...body, allowedMentions: SAFE_MENTIONS })
      const target = { channelId: channel.id, messageId: sent.id }
      await this.save(guildId, target)
      return target
    },
    async repost(guildId, channel, body) {
      const previous = this.get(guildId)
      const sent = await sendMessage(channel, { ...body, allowedMentions: SAFE_MENTIONS })
      const target = { channelId: channel.id, messageId: sent.id }
      await this.save(guildId, target)
      if (!previous || previous.messageId === target.messageId) return target
      await silence(previous, body, { deleteMessage, edit: (panel, next) => this.edit(panel, next) })
      return target
    },
    async retire(guildId, body) {
      const current = this.get(guildId)
      this.forget(guildId)
      if (!current) return
      await silence(current, body, { deleteMessage, edit: (panel, next) => editMessage(panel, next) })
    },
  }
}

async function silence(target, body, { deleteMessage, edit }) {
  if (deleteMessage) {
    try {
      await deleteMessage(target)
      return
    } catch (error) {
      if (!body) {
        if (!missingPanel(error)) logError(error)
        return
      }
    }
  }
  if (!body) return
  try {
    await edit(target, disablePanelButtons(body))
  } catch (error) {
    if (!missingPanel(error)) logError(error)
  }
}

export function createPanelPoster({
  panels,
  music,
  now = () => Date.now(),
  schedule = defaultSchedule,
  delay = PANEL_REPOST_MS,
  fetchChannel,
}) {
  const channels = new Map()
  const timers = new Map()
  const inflight = new Map()
  const again = new Set()
  const epochs = new Map()

  function request(guildId, channel) {
    if (channel) channels.set(guildId, channel)
    if (inflight.has(guildId)) {
      again.add(guildId)
      return
    }
    if (timers.has(guildId)) return
    timers.set(guildId, schedule(() => {
      timers.delete(guildId)
      return flush(guildId)
    }, delay))
  }

  async function resolveChannel(guildId) {
    const remembered = channels.get(guildId)
    if (remembered) return remembered
    const saved = panels.get(guildId)
    if (!saved || !fetchChannel) return null
    const channel = await fetchChannel(saved.channelId)
    if (channel) channels.set(guildId, channel)
    return channel ?? null
  }

  async function flush(guildId) {
    if (inflight.has(guildId)) {
      again.add(guildId)
      return inflight.get(guildId)
    }
    const epoch = epochs.get(guildId) ?? 0
    const job = (async () => {
      const channel = await resolveChannel(guildId)
      if (!channel || (epochs.get(guildId) ?? 0) !== epoch) return
      const body = nowPlayingPayload(music.snapshot(guildId), now())
      await panels.repost(guildId, channel, body)
      if ((epochs.get(guildId) ?? 0) !== epoch) await panels.retire(guildId, body)
    })()
    inflight.set(guildId, job)
    try {
      await job
    } finally {
      inflight.delete(guildId)
    }
    if ((epochs.get(guildId) ?? 0) !== epoch) return
    if (!again.has(guildId)) return
    again.delete(guildId)
    await flush(guildId)
  }

  return {
    request,
    cancel(guildId) {
      timers.get(guildId)?.cancel()
      timers.delete(guildId)
      again.delete(guildId)
      channels.delete(guildId)
      epochs.set(guildId, (epochs.get(guildId) ?? 0) + 1)
    },
    stop() {
      for (const guildId of new Set([...timers.keys(), ...channels.keys(), ...again])) this.cancel(guildId)
    },
  }
}

export function createProgressLoop({
  music,
  panels,
  now = () => Date.now(),
  schedule = defaultSchedule,
  interval = defaultInterval,
}) {
  const last = new Map()
  const sent = new Map()
  const trailing = new Map()
  let timer = null

  async function push(guildId, reason) {
    const target = panels.get(guildId)
    if (!target) return
    const clock = now()
    const snapshot = music.snapshot(guildId)
    if (reason === 'progress' && !snapshot.current) return
    const decision = editDecision({ now: clock, lastEditAt: last.get(guildId) ?? 0, reason })
    if (decision === 'wait') return
    if (decision === 'trail') {
      if (trailing.has(guildId)) return
      trailing.set(guildId, schedule(() => {
        trailing.delete(guildId)
        push(guildId, 'progress').catch(logError)
      }, MIN_EDIT_GAP_MS))
      return
    }
    const body = nowPlayingPayload(snapshot, clock)
    const key = panelKey(body)
    if (key === sent.get(guildId)) return
    sent.set(guildId, key)
    last.set(guildId, clock)
    try {
      await panels.edit(target, body)
    } catch (error) {
      if (!missingPanel(error)) throw error
      const current = panels.get(guildId)
      if (current?.messageId !== target.messageId || current?.channelId !== target.channelId) return
      panels.forget?.(guildId)
      sent.delete(guildId)
    }
  }

  return {
    push,
    mark(guildId) {
      last.set(guildId, now())
    },
    start() {
      timer ??= interval(() => {
        for (const guildId of panels.ids()) push(guildId, 'progress').catch(logError)
      }, PROGRESS_INTERVAL_MS)
    },
    drop(guildId) {
      trailing.get(guildId)?.cancel()
      trailing.delete(guildId)
      last.delete(guildId)
      sent.delete(guildId)
    },
    stop() {
      timer?.cancel()
      timer = null
      for (const handle of trailing.values()) handle.cancel()
      trailing.clear()
    },
  }
}

async function fetchVoiceChannel(client, guildId, channelId) {
  const guild = client.guilds.cache.get(guildId) ?? await client.guilds.fetch(guildId)
  const channel = guild.channels.cache.get(channelId) ?? await guild.channels.fetch(channelId)
  if (!channel || channel.type !== ChannelType.GuildVoice) return null
  return channel
}

export function createRuntime({
  config,
  client,
  requestChannel,
  dataPath = dataDir(),
  fsImpl = fs,
  now,
  schedule,
  resolveTracks,
  music: musicOverride,
}) {
  fsImpl.mkdirSync(dataPath, { recursive: true })
  const store = createStateStore(path.join(dataPath, 'state.json'), fsImpl)
  const playlists = createPlaylistStore({
    file: path.join(dataPath, 'playlists.json'),
    fsImpl,
    now,
  })
  let progress
  let poster
  const panels = createPanels({
    store,
    editMessage: async (target, body) => {
      const channel = await client.channels.fetch(target.channelId)
      await channel.messages.edit(target.messageId, body)
    },
    sendMessage: (channel, body) => channel.send(body),
    deleteMessage: async (target) => {
      const channel = await client.channels.fetch(target.channelId)
      await channel.messages.delete(target.messageId)
    },
  })
  const music = musicOverride ?? createMusic(config, {
    stateStore: store,
    now,
    schedule,
    fetchChannel: (guildId, channelId) => fetchVoiceChannel(client, guildId, channelId),
    setVoiceStatus: (channel, text) => pushVoiceStatus({ rest: client.rest, channel, text }),
    onPlaybackChange: (guildId) => progress?.push(guildId, 'action'),
    onTrackChange: (guildId) => poster?.request(guildId),
    onSessionEnd: async (guildId) => {
      poster?.cancel(guildId)
      progress?.drop(guildId)
      const body = nowPlayingPayload(music.snapshot(guildId), now?.() ?? Date.now())
      await panels.retire(guildId, body)
    },
  })
  poster = createPanelPoster({
    panels,
    music,
    now,
    schedule,
    fetchChannel: async (channelId) => {
      const channel = await client.channels.fetch(channelId)
      return typeof channel?.send === 'function' ? channel : null
    },
  })
  progress = createProgressLoop({ music, panels, now, schedule })
  const app = createApp({
    config,
    music,
    playlists,
    panels,
    progress,
    poster,
    requestChannel,
    now,
    schedule,
    resolveTracks,
  })
  progress.start()
  return {
    music,
    playlists,
    store,
    panels,
    progress,
    poster,
    app,
    requestChannel: Boolean(requestChannel),
    restore: () => music.restore(),
    shutdown() {
      progress.stop()
      poster.stop()
      app.stop?.()
      music.destroy()
    },
  }
}

export function voiceUpdateMatters(botChannelId, botId, oldState, newState) {
  const memberId = newState?.member?.id ?? newState?.id ?? oldState?.member?.id ?? oldState?.id
  if (botId && memberId === botId) return true
  if (!botChannelId) return false
  const oldId = oldState?.channelId ?? null
  const newId = newState?.channelId ?? null
  return oldId === botChannelId || newId === botChannelId
}

export function attachClient(client, runtime) {
  client.on(Events.InteractionCreate, (interaction) => {
    runtime.app.handleInteraction(interaction).catch(logError)
  })
  if (runtime.requestChannel) {
    client.on(Events.MessageCreate, (message) => {
      runtime.app.handleMessage(message).catch(logError)
    })
  }
  client.on(Events.VoiceStateUpdate, (oldState, newState) => {
    const guildId = newState?.guild?.id ?? oldState?.guild?.id
    if (!guildId || !runtime.music?.notePresence) return
    const botId = newState?.guild?.members?.me?.id
      ?? oldState?.guild?.members?.me?.id
      ?? newState?.client?.user?.id
      ?? oldState?.client?.user?.id
      ?? null
    const botChannelId = runtime.music.voiceChannelId?.(guildId) ?? null
    if (!voiceUpdateMatters(botChannelId, botId, oldState, newState)) return
    try {
      runtime.music.notePresence(guildId)
    } catch (error) {
      logError(error)
    }
  })
}
