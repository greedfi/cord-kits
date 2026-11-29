import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { ChannelType, MessageFlags, PermissionFlagsBits } from 'discord.js'
import { createApp } from '../src/handlers.js'
import { createPlaylistStore } from '../src/playlists.js'
import { gatewayIntents } from '../src/permissions.js'
import { resolveTracks } from '../src/resolve.js'
import { attachClient } from '../src/runtime.js'
import { tempDir } from './helpers.js'
import { baseConfig, memoryConfig, mockInteraction, stubMusic } from './mock.js'

function appFor(extra = {}) {
  const music = extra.music ?? stubMusic()
  const config = extra.config ?? memoryConfig(structuredClone(baseConfig))
  const panels = extra.panels ?? {
    async show() { return { channelId: '222222222222222222', messageId: '1' } },
    async save() {},
    get() { return null },
    ids() { return [] },
  }
  const progress = extra.progress ?? { async push() {}, mark() {}, stop() {} }
  const sent = []
  const app = createApp({
    config,
    music,
    playlists: extra.playlists,
    panels,
    progress,
    requestChannel: extra.requestChannel ?? false,
    now: extra.now ?? (() => 5_000),
    schedule: extra.schedule,
    statusDeleteMs: extra.statusDeleteMs,
    fetchImpl: extra.fetchImpl,
    poster: extra.poster,
    env: extra.env,
    resolveTracks: extra.resolveTracks ?? (async () => [{
      kind: 'direct',
      title: 'Song',
      url: 'https://cdn.example.com/song.mp3',
      durationMs: 10_000,
    }]),
  })
  return { app, music, config, sent, panels, progress }
}

describe('interaction routing', () => {
  test('a search menu plays the chosen track and ignores an expired menu', async () => {
    let now = 5_000
    const music = stubMusic()
    const { app } = appFor({
      music,
      now: () => now,
      resolveTracks: async () => [
        { kind: 'soundcloud', title: 'First', url: 'https://soundcloud.com/a/first' },
        { kind: 'soundcloud', title: 'Second', url: 'https://soundcloud.com/a/second' },
      ],
    })
    const search = mockInteraction({
      commandName: 'search',
      options: { query: 'song' },
      botChannelId: null,
    })
    await app.handleInteraction(search.interaction)
    const pick = mockInteraction({
      kind: 'select',
      customId: 'search:pick',
      values: ['1'],
      botChannelId: null,
    })
    await app.handleInteraction(pick.interaction)
    const played = music.calls.find((call) => call[0] === 'play')
    assert.equal(played[3][0].title, 'Second')
    now = 5_000 + 6 * 60 * 1000
    const late = mockInteraction({
      kind: 'select',
      customId: 'search:pick',
      values: ['0'],
      botChannelId: null,
    })
    const before = music.calls.length
    await app.handleInteraction(late.interaction)
    assert.equal(music.calls.length, before)
    assert.match(late.replies[0].payload.content, /expired/)
  })

  test('defers a play before the resolver finishes and keeps guilds apart', async () => {
    let release
    const pending = new Promise((resolve) => { release = resolve })
    const { app, music } = appFor({ resolveTracks: () => pending })
    const first = mockInteraction({ commandName: 'play', options: { query: 'calm song' }, botChannelId: null })
    const run = app.handleInteraction(first.interaction)
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(first.interaction.deferred, true)
    assert.equal(music.calls.length, 0)
    release([{ kind: 'direct', title: 'Song', url: 'https://cdn.example.com/song.mp3' }])
    await run
    assert.equal(music.calls[0][0], 'play')
    assert.equal(music.calls[0][1], '111111111111111111')

    const second = mockInteraction({
      commandName: 'play',
      guildId: '222222222222222222',
      options: { query: 'other' },
      botChannelId: null,
    })
    const other = appFor({ music })
    await other.app.handleInteraction(second.interaction)
    assert.equal(music.calls.at(-1)[1], '222222222222222222')
  })

  test('DJ, text, voice, and button checks reject before changing playback', async () => {
    const { app, music } = appFor()
    const member = mockInteraction({
      commandName: 'skip',
      botChannelId: '444444444444444444',
    })
    await app.handleInteraction(member.interaction)
    assert.equal(music.calls.length, 0)
    assert.match(member.replies[0].payload.content, /DJ role/)

    const button = mockInteraction({
      kind: 'button',
      customId: 'np:skip',
      botChannelId: '444444444444444444',
    })
    await app.handleInteraction(button.interaction)
    assert.equal(music.calls.length, 0)
    assert.equal(button.interaction.deferred, false)
    assert.match(button.replies[0].payload.content, /DJ role/)

    const manager = mockInteraction({
      kind: 'button',
      customId: 'np:skip',
      botChannelId: '444444444444444444',
      permissions: [PermissionFlagsBits.ManageGuild, PermissionFlagsBits.Connect],
    })
    await app.handleInteraction(manager.interaction)
    assert.equal(music.calls.at(-1)[0], 'skip')

    const config = memoryConfig(structuredClone(baseConfig))
    config.update((draft) => {
      draft.guilds['111111111111111111'].textChannels = ['222222222222222222']
      draft.guilds['111111111111111111'].voiceChannels = ['454444444444444444']
    })
    const limited = appFor({ config, music })
    const wrongText = mockInteraction({ commandName: 'queue', channelId: '666666666666666666' })
    await limited.app.handleInteraction(wrongText.interaction)
    assert.match(wrongText.replies[0].payload.content, /text channel/)
    const wrongVoice = mockInteraction({
      commandName: 'play',
      options: { query: 'song' },
      botChannelId: null,
    })
    await limited.app.handleInteraction(wrongVoice.interaction)
    assert.match(wrongVoice.replies[0].payload.content, /voice channel/)
    const settings = mockInteraction({
      commandName: 'setdj',
      options: { clear: true },
      permissions: [PermissionFlagsBits.ManageGuild],
    })
    await limited.app.handleInteraction(settings.interaction)
    assert.equal(config.get().guilds['111111111111111111'].djRoleId, null)
  })

  test('the request channel does nothing until the flag is on, then gates messages and commands', async () => {
    const config = memoryConfig(structuredClone(baseConfig))
    config.update((draft) => {
      draft.guilds['111111111111111111'].requestChannelId = '222222222222222222'
      draft.guilds['111111111111111111'].requestCommandsOnly = true
      draft.guilds['111111111111111111'].requestAutoDelete = true
    })
    const music = stubMusic()
    const off = appFor({ config, music, requestChannel: false })
    const setup = mockInteraction({
      commandName: 'setup',
      permissions: [PermissionFlagsBits.ManageGuild],
      options: { channel: { id: '222222222222222222' } },
    })
    await off.app.handleInteraction(setup.interaction)
    assert.match(setup.replies[0].payload.content, /ENABLE_REQUEST_CHANNEL/)
    const ignored = {
      guildId: '111111111111111111',
      channelId: '222222222222222222',
      author: { id: '333333333333333333', bot: false, username: 'ada' },
      member: { voice: { channel: { id: '444444444444444444', type: 2 } }, permissions: { has: () => false }, roles: { cache: { has: () => false } } },
      content: 'secret-song-name',
      guild: { members: { me: {} } },
      channel: { id: '222222222222222222', type: ChannelType.GuildText, send: async () => {}, permissionsFor: () => ({ has: () => false }) },
      delete: async () => { throw new Error('deleted while disabled') },
    }
    await off.app.handleMessage(ignored)
    assert.equal(music.calls.length, 0)

    let deleted = false
    const on = appFor({ config, music, requestChannel: true })
    const message = {
      ...ignored,
      delete: async () => { deleted = true },
      channel: {
        id: '222222222222222222',
        type: ChannelType.GuildText,
        send: async (body) => body,
        permissionsFor: () => ({ has: () => true }),
      },
      guild: { members: { me: { id: 'bot' } } },
    }
    await on.app.handleMessage(message)
    assert.equal(music.calls.at(-1)[0], 'play')
    assert.equal(deleted, true)
    const notices = []
    const yanked = {
      ...message,
      delete: async () => { throw new Error('should not delete') },
      member: {
        ...message.member,
        voice: { channel: { id: '454444444444444444', type: 2, permissionsFor: () => ({ has: () => true }) } },
      },
      guild: { members: { me: { id: 'bot', voice: { channelId: '444444444444444444' } } } },
      channel: {
        ...message.channel,
        send: async (body) => { notices.push(body); return body },
      },
    }
    const before = music.calls.length
    await on.app.handleMessage(yanked)
    assert.equal(music.calls.length, before)
    assert.match(notices.at(-1).content, /another voice channel/)
    const elsewhere = mockInteraction({
      commandName: 'play',
      channelId: '666666666666666666',
      options: { query: 'song' },
      botChannelId: null,
    })
    await on.app.handleInteraction(elsewhere.interaction)
    assert.match(elsewhere.replies[0].payload.content, /request channel/)
    assert.equal(gatewayIntents(false).some((bit) => bit === 32768), false)
    const client = { events: {}, on(name, fn) { this.events[name] = fn } }
    attachClient(client, { app: on.app, requestChannel: false })
    assert.equal(client.events.messageCreate, undefined)
    attachClient(client, { app: on.app, requestChannel: true })
    assert.equal(typeof client.events.messageCreate, 'function')
  })

  test('a failed resolver after defer is acknowledged with a safe error', async () => {
    const errors = []
    const original = console.error
    console.error = (line) => errors.push(String(line))
    try {
      const { app } = appFor({
        resolveTracks: async () => {
          throw new Error('https://api.example/secret?client_id=abcdef')
        },
      })
      const { interaction, replies } = mockInteraction({
        commandName: 'play',
        options: { query: 'secret-song-name' },
        botChannelId: null,
      })
      await app.handleInteraction(interaction)
      assert.equal(interaction.deferred, true)
      assert.equal(replies.at(-1).payload.content, 'Command failed.')
      assert.equal(errors.join('\n').includes('secret-song-name'), false)
    } finally {
      console.error = original
    }
  })

  test('play is refused when View Channel, Connect, or Speak is missing', async () => {
    const cases = [
      ['View Channel', PermissionFlagsBits.ViewChannel, 'play'],
      ['Connect', PermissionFlagsBits.Connect, 'play'],
      ['Speak', PermissionFlagsBits.Speak, 'join'],
    ]
    for (const [label, bit, commandName] of cases) {
      const { app, music } = appFor()
      const command = mockInteraction({
        commandName,
        options: { query: 'song' },
        botChannelId: null,
        voiceChannel: {
          id: '444444444444444444',
          type: 2,
          permissionsFor() {
            return { has: (flag) => flag !== bit }
          },
        },
      })
      await app.handleInteraction(command.interaction)
      assert.equal(music.calls.length, 0, label)
      assert.equal(command.replies[0].type, 'reply')
      assert.equal(command.replies[0].payload.flags, MessageFlags.Ephemeral)
      assert.match(command.replies[0].payload.content, new RegExp(`I need ${label} in <#444444444444444444>`))
      assert.match(command.replies[0].payload.content, /category permissions/)
    }
  })

  test('a category overwrite that denies View Channel blocks the join', async () => {
    const { app, music } = appFor()
    const command = mockInteraction({
      commandName: 'play',
      options: { query: 'song' },
      botChannelId: null,
      permissions: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect, PermissionFlagsBits.Speak],
      voiceChannel: {
        id: '444444444444444444',
        type: 2,
        permissionsFor() {
          return { has: (flag) => flag !== PermissionFlagsBits.ViewChannel }
        },
      },
    })
    await app.handleInteraction(command.interaction)
    assert.equal(music.calls.length, 0)
    assert.equal(command.replies[0].payload.flags, MessageFlags.Ephemeral)
    assert.match(command.replies[0].payload.content, /I need View Channel in <#444444444444444444>/)
  })

  test('an announcement channel can take requests, the player panel, and a text limit', async () => {
    const music = stubMusic()
    const shown = []
    const { app, config } = appFor({
      music,
      requestChannel: true,
      panels: {
        async show(_guildId, channel, body) {
          shown.push({ channel, body })
          return { channelId: channel.id, messageId: 'panel' }
        },
        async save() {},
        get() { return null },
        ids() { return [] },
      },
    })
    const channelId = '777777777777777777'
    let crossposts = 0
    const channel = {
      id: channelId,
      type: ChannelType.GuildAnnouncement,
      permissionsFor: () => ({ has: () => true }),
      send: async (body) => body,
      crosspost: async () => { crossposts += 1 },
    }
    const setup = mockInteraction({
      commandName: 'setup',
      permissions: [PermissionFlagsBits.ManageGuild],
      options: { channel, autodelete: true, commandsonly: true },
    })
    await app.handleInteraction(setup.interaction)
    assert.equal(config.get().guilds['111111111111111111'].requestChannelId, channelId)
    assert.equal(config.get().guilds['111111111111111111'].requestCommandsOnly, true)
    assert.equal(shown.length, 1)
    assert.equal(shown[0].channel.id, channelId)
    assert.ok(shown[0].body.embeds)
    assert.equal(crossposts, 0)

    let deleted = false
    await app.handleMessage({
      guildId: '111111111111111111',
      channelId,
      author: { id: '333333333333333333', bot: false, username: 'ada' },
      member: {
        voice: { channel: { id: '444444444444444444', type: ChannelType.GuildVoice, permissionsFor: () => ({ has: () => true }) } },
        permissions: { has: () => false },
        roles: { cache: { has: () => false } },
      },
      content: 'hello song',
      guild: { members: { me: { id: 'bot' } } },
      channel,
      delete: async () => { deleted = true },
    })
    assert.equal(music.calls.at(-1)[0], 'play')
    assert.equal(deleted, true)
    assert.equal(shown.length, 2)
    assert.equal(crossposts, 0)

    const here = mockInteraction({
      commandName: 'play',
      channelId,
      options: { query: 'song' },
      botChannelId: null,
    })
    await app.handleInteraction(here.interaction)
    assert.equal(here.replies.some((entry) => /request channel/.test(entry.payload?.content ?? '')), false)

    const elsewhere = mockInteraction({
      commandName: 'play',
      channelId: '666666666666666666',
      options: { query: 'song' },
      botChannelId: null,
    })
    await app.handleInteraction(elsewhere.interaction)
    assert.match(elsewhere.replies[0].payload.content, /request channel/)

    const toggle = mockInteraction({
      commandName: 'texttoggle',
      permissions: [PermissionFlagsBits.ManageGuild],
      options: { channel },
    })
    await app.handleInteraction(toggle.interaction)
    assert.deepEqual(config.get().guilds['111111111111111111'].textChannels, [channelId])

    const before = music.calls.length
    await app.handleMessage({
      guildId: '111111111111111111',
      channelId,
      author: { id: '333333333333333333', bot: false, username: 'ada' },
      member: { voice: { channel: { id: '444444444444444444', type: ChannelType.GuildVoice } } },
      content: 'thread song',
      guild: { members: { me: { id: 'bot' } } },
      channel: { id: channelId, type: ChannelType.AnnouncementThread, crosspost: async () => { crossposts += 1 } },
      delete: async () => { throw new Error('should not delete a thread') },
    })
    assert.equal(music.calls.length, before)
    assert.equal(crossposts, 0)

    for (const type of [ChannelType.GuildForum, ChannelType.PublicThread, ChannelType.GuildVoice]) {
      const rejected = mockInteraction({
        commandName: 'texttoggle',
        permissions: [PermissionFlagsBits.ManageGuild],
        options: { channel: { id: '888888888888888888', type } },
      })
      await app.handleInteraction(rejected.interaction)
      assert.match(rejected.replies.at(-1).payload.content, /not supported/, String(type))
    }
    assert.deepEqual(config.get().guilds['111111111111111111'].textChannels, [channelId])

    const forum = mockInteraction({
      commandName: 'setup',
      permissions: [PermissionFlagsBits.ManageGuild],
      options: { channel: { id: '888888888888888888', type: ChannelType.GuildForum } },
    })
    await app.handleInteraction(forum.interaction)
    assert.match(forum.replies.at(-1).payload.content, /not supported/)
    assert.equal(config.get().guilds['111111111111111111'].requestChannelId, channelId)
  })

  test('short confirmations delete themselves and errors stay', async () => {
    const timers = []
    const deleted = []
    const message = {
      id: '888888888888888888',
      async delete() { deleted.push(this.id) },
    }
    const music = stubMusic()
    music.pause = async () => ({ ok: true, message: 'Paused.' })
    const poster = { request() {} }
    const { app } = appFor({
      music,
      poster,
      statusDeleteMs: 10_000,
      schedule(fn, ms) {
        const timer = { fn, ms, cancelled: false, cancel() { this.cancelled = true } }
        timers.push(timer)
        return timer
      },
    })
    const channel = { id: '222222222222222222', send: async (body) => body }
    const paused = mockInteraction({
      commandName: 'pause',
      botChannelId: '444444444444444444',
      permissions: [PermissionFlagsBits.Connect, PermissionFlagsBits.ManageGuild],
    })
    paused.interaction.channel = channel
    paused.interaction.fetchReply = async () => message
    await app.handleInteraction(paused.interaction)
    assert.match(paused.replies.at(-1).payload.content, /Paused/)
    assert.equal(timers.length, 1)
    assert.equal(timers[0].ms, 10_000)
    app.stop()
    assert.equal(timers[0].cancelled, true)

    const live = appFor({
      music,
      poster,
      statusDeleteMs: 10_000,
      schedule(fn, ms) {
        const timer = { fn, ms, cancelled: false, cancel() { this.cancelled = true } }
        timers.push(timer)
        return timer
      },
    })
    const deleting = mockInteraction({
      commandName: 'pause',
      botChannelId: '444444444444444444',
      permissions: [PermissionFlagsBits.Connect, PermissionFlagsBits.ManageGuild],
    })
    deleting.interaction.channel = channel
    deleting.interaction.fetchReply = async () => message
    await live.app.handleInteraction(deleting.interaction)
    await timers.at(-1).fn()
    assert.deepEqual(deleted, ['888888888888888888'])

    const gone = {
      id: '888888888888888889',
      async delete() { throw Object.assign(new Error('unknown'), { code: 10008 }) },
    }
    const again = mockInteraction({
      commandName: 'pause',
      botChannelId: '444444444444444444',
      permissions: [PermissionFlagsBits.Connect, PermissionFlagsBits.ManageGuild],
    })
    again.interaction.channel = channel
    again.interaction.fetchReply = async () => gone
    await live.app.handleInteraction(again.interaction)
    await timers.at(-1).fn()

    music.pause = async () => ({ ok: false, message: 'Playback is already paused.' })
    const before = timers.length
    const failed = mockInteraction({
      commandName: 'pause',
      botChannelId: '444444444444444444',
      permissions: [PermissionFlagsBits.Connect, PermissionFlagsBits.ManageGuild],
    })
    failed.interaction.channel = channel
    await app.handleInteraction(failed.interaction)
    assert.match(failed.replies.at(-1).payload.content, /already paused/)
    assert.equal(timers.length, before)

    const kept = mockInteraction({
      commandName: 'pause',
      botChannelId: '444444444444444444',
      permissions: [PermissionFlagsBits.Connect, PermissionFlagsBits.ManageGuild],
    })
    music.pause = async () => ({ ok: true, message: 'Paused.' })
    const quiet = appFor({
      music,
      poster,
      statusDeleteMs: 0,
      schedule() { throw new Error('disabled deletes should not schedule') },
    })
    kept.interaction.channel = channel
    kept.interaction.fetchReply = async () => message
    await quiet.app.handleInteraction(kept.interaction)
    assert.match(kept.replies.at(-1).payload.content, /Paused/)
  })

  test('duplicates are blocked unless allow_duplicate is set, and a request warns', async () => {
    const music = stubMusic()
    const { app } = appFor({ music })
    const blocked = mockInteraction({
      commandName: 'play',
      options: { query: 'song' },
      botChannelId: null,
    })
    music.play = async (...args) => {
      music.calls.push(['play', ...args])
      return { ok: false, duplicate: true, message: 'Already in the queue: **Song**.' }
    }
    await app.handleInteraction(blocked.interaction)
    assert.equal(music.calls.at(-1)[5].allowDuplicate, false)
    assert.match(blocked.replies.at(-1).payload.content, /Already in the queue/)

    const allowed = mockInteraction({
      commandName: 'playskip',
      options: { query: 'song', allow_duplicate: true },
      botChannelId: null,
    })
    music.play = async (...args) => {
      music.calls.push(['play', ...args])
      return { ok: true, message: 'Playing **Song**.' }
    }
    await app.handleInteraction(allowed.interaction)
    assert.equal(music.calls.at(-1)[5].allowDuplicate, true)

    const notices = []
    const config = memoryConfig(structuredClone(baseConfig))
    config.update((draft) => {
      draft.guilds['111111111111111111'].requestChannelId = '222222222222222222'
    })
    const request = appFor({ config, music, requestChannel: true })
    music.play = async () => ({ ok: false, duplicate: true, message: 'Already in the queue: **Song**.' })
    await request.app.handleMessage({
      guildId: '111111111111111111',
      channelId: '222222222222222222',
      author: { id: '333333333333333333', bot: false, username: 'ada' },
      member: {
        voice: { channel: { id: '444444444444444444', type: ChannelType.GuildVoice, permissionsFor: () => ({ has: () => true }) } },
        permissions: { has: () => false },
        roles: { cache: { has: () => false } },
      },
      content: 'song',
      guild: { members: { me: { id: 'bot' } } },
      channel: {
        id: '222222222222222222',
        type: ChannelType.GuildText,
        send: async (body) => {
          notices.push(body)
          return body
        },
        permissionsFor: () => ({ has: () => false }),
      },
      delete: async () => {},
    })
    assert.match(notices.at(-1).content, /Already in the queue/)
  })

  test('lyrics are ephemeral and a missing panel click does not throw', async () => {
    let requested = ''
    const { app } = appFor({
      fetchImpl: async (url) => {
        requested = String(url)
        return { ok: true, async json() { return [{ plainLyrics: 'hello', trackName: 'Song', artistName: 'ada' }] } }
      },
    })
    const button = mockInteraction({
      kind: 'button',
      customId: 'np:lyrics',
      botChannelId: '444444444444444444',
      permissions: [PermissionFlagsBits.Connect, PermissionFlagsBits.ManageGuild],
    })
    await app.handleInteraction(button.interaction)
    assert.match(requested, /lrclib\.net/)
    assert.equal(button.interaction.deferred, true)
    assert.equal(button.replies.some((entry) => entry.type === 'deferUpdate'), false)
    assert.match(JSON.stringify(button.replies), /hello/)

    const stale = mockInteraction({
      kind: 'button',
      customId: 'np:skip',
      botChannelId: '444444444444444444',
      permissions: [PermissionFlagsBits.Connect, PermissionFlagsBits.ManageGuild],
    })
    stale.interaction.deferUpdate = async () => {
      throw Object.assign(new Error('unknown'), { code: 10008 })
    }
    await app.handleInteraction(stale.interaction)
    assert.match(stale.replies.at(-1).payload.content, /gone/)
  })

  test('autoplay toggles from the command and the button, and the DJ role still applies', async () => {
    const config = memoryConfig(structuredClone(baseConfig))
    const state = {
      current: { title: 'Song', url: 'https://cdn.example.com/a.mp3', durationMs: 1000 },
      tracks: [],
      history: [],
      volume: 40,
      loop: 'off',
      filter: 'off',
      paused: false,
      connected: true,
      autoplay: false,
    }
    const music = stubMusic()
    music.snapshot = () => ({ ...state, autoplay: Boolean(config.get().guilds['111111111111111111'].autoplay) })
    const { app } = appFor({ config, music })
    const command = mockInteraction({
      commandName: 'autoplay',
      botChannelId: '444444444444444444',
      permissions: [PermissionFlagsBits.Connect],
    })
    await app.handleInteraction(command.interaction)
    assert.equal(config.get().guilds['111111111111111111'].autoplay, true)
    assert.match(command.replies.at(-1).payload.content, /Autoplay is on/)

    config.update((draft) => {
      draft.guilds['111111111111111111'].djOnly = ['autoplay']
    })
    const denied = mockInteraction({
      kind: 'button',
      customId: 'np:autoplay',
      botChannelId: '444444444444444444',
    })
    await app.handleInteraction(denied.interaction)
    assert.match(denied.replies[0].payload.content, /DJ role/)
    assert.equal(config.get().guilds['111111111111111111'].autoplay, true)

    const allowed = mockInteraction({
      kind: 'button',
      customId: 'np:autoplay',
      botChannelId: '444444444444444444',
      roles: ['555555555555555555'],
    })
    await app.handleInteraction(allowed.interaction)
    assert.equal(config.get().guilds['111111111111111111'].autoplay, false)
    assert.match(JSON.stringify(allowed.replies), /Autoplay off/)
  })

  test('a search pick posts a panel and its confirmation deletes itself', async () => {
    const requests = []
    const timers = []
    const deleted = []
    const channel = { id: '222222222222222222', send: async (body) => body }
    const message = { id: 'confirm', async delete() { deleted.push(this.id) } }
    const { app } = appFor({
      poster: { request(guildId, textChannel) { requests.push({ guildId, textChannel }) } },
      statusDeleteMs: 10_000,
      schedule(fn, ms) {
        const timer = { fn, ms, cancelled: false, cancel() { this.cancelled = true } }
        timers.push(timer)
        return timer
      },
      resolveTracks: async () => [{
        kind: 'soundcloud',
        title: 'First',
        url: 'https://soundcloud.com/a/first',
      }],
    })
    const search = mockInteraction({
      commandName: 'search',
      options: { query: 'song' },
      botChannelId: null,
    })
    search.interaction.channel = channel
    await app.handleInteraction(search.interaction)
    const pick = mockInteraction({
      kind: 'select',
      customId: 'search:pick',
      values: ['0'],
      botChannelId: null,
    })
    pick.interaction.channel = channel
    pick.interaction.fetchReply = async () => message
    await app.handleInteraction(pick.interaction)
    assert.equal(requests.length, 1)
    assert.equal(requests[0].textChannel.id, channel.id)
    assert.match(pick.replies.at(-1).payload.content, /Playing/)
    assert.equal(timers[0].ms, 10_000)
    await timers[0].fn()
    assert.deepEqual(deleted, ['confirm'])
  })

  test('a stale panel button updates the live panel and does not say it is gone', async () => {
    const edits = []
    const panels = {
      get: () => ({ channelId: '222222222222222222', messageId: 'current' }),
      async edit(target, body) { edits.push({ target, body }) },
      async show() {},
      async save() {},
      ids() { return [] },
    }
    const { app, music } = appFor({ panels })
    const button = mockInteraction({
      kind: 'button',
      customId: 'np:skip',
      botChannelId: '444444444444444444',
      permissions: [PermissionFlagsBits.Connect, PermissionFlagsBits.ManageGuild],
    })
    button.interaction.message = {
      id: 'stale',
      async edit(body) { edits.push({ stale: body }) },
    }
    await app.handleInteraction(button.interaction)
    assert.equal(music.calls.at(-1)[0], 'skip')
    const disabled = edits.find((entry) => entry.stale).stale.components[0].components
    assert.equal(disabled.every((component) => component.disabled), true)
    assert.equal(edits.some((entry) => entry.target?.messageId === 'current'), true)
    assert.equal(JSON.stringify(button.replies).includes('gone'), false)
  })

  test('a deleted stale panel does not leave the ephemeral acknowledgement thinking', async () => {
    const edits = []
    const deleted = []
    const panels = {
      get: () => ({ channelId: '222222222222222222', messageId: 'current' }),
      async edit(target, body) { edits.push({ target, body }) },
      async show() {},
      async save() {},
      ids() { return [] },
    }
    const { app, music } = appFor({ panels })
    const button = mockInteraction({
      kind: 'button',
      customId: 'np:skip',
      botChannelId: '444444444444444444',
      permissions: [PermissionFlagsBits.Connect, PermissionFlagsBits.ManageGuild],
    })
    button.interaction.deferUpdate = async () => {
      throw Object.assign(new Error('unknown'), { code: 10008 })
    }
    button.interaction.deleteReply = async () => { deleted.push('ack') }
    button.interaction.message = {
      id: 'stale',
      async edit() { throw Object.assign(new Error('unknown'), { code: 10008 }) },
    }
    await app.handleInteraction(button.interaction)
    assert.equal(music.calls.at(-1)[0], 'skip')
    assert.equal(edits.some((entry) => entry.target?.messageId === 'current'), true)
    assert.deepEqual(deleted, ['ack'])
    assert.equal(button.replies.some((entry) => entry.type === 'defer'), true)
    assert.equal(JSON.stringify(button.replies).includes('gone'), false)
  })

  test('settings autoplay refreshes the panel button', async () => {
    const pushes = []
    const config = memoryConfig(structuredClone(baseConfig))
    const { app } = appFor({
      config,
      progress: {
        async push(...args) { pushes.push(args) },
        mark() {},
        stop() {},
      },
    })
    const command = mockInteraction({
      commandName: 'settings',
      options: { subcommand: 'autoplay', enabled: true },
      permissions: [PermissionFlagsBits.ManageGuild],
    })
    await app.handleInteraction(command.interaction)
    assert.equal(config.get().guilds['111111111111111111'].autoplay, true)
    assert.deepEqual(pushes, [['111111111111111111', 'action']])
  })

  test('a guild status delay wins over the root value, and the env value wins over both', async () => {
    const config = memoryConfig(structuredClone(baseConfig))
    config.update((draft) => {
      draft.statusDeleteSeconds = 10
      draft.guilds['111111111111111111'].statusDeleteSeconds = 3
    })
    const timers = []
    function remember(fn, ms) {
      const timer = { fn, ms, cancelled: false, cancel() { this.cancelled = true } }
      timers.push(timer)
      return timer
    }
    const music = stubMusic()
    music.pause = async () => ({ ok: true, message: 'Paused.' })
    const channel = { id: '222222222222222222', send: async (body) => body }
    const guildApp = appFor({
      config,
      music,
      poster: { request() {} },
      schedule: remember,
    })
    const paused = mockInteraction({
      commandName: 'pause',
      botChannelId: '444444444444444444',
    })
    paused.interaction.channel = channel
    paused.interaction.fetchReply = async () => ({ async delete() {} })
    await guildApp.app.handleInteraction(paused.interaction)
    assert.equal(timers.at(-1).ms, 3_000)

    const envApp = appFor({
      config,
      music,
      poster: { request() {} },
      schedule: remember,
      env: { STATUS_DELETE_SECONDS: '7' },
    })
    const again = mockInteraction({
      commandName: 'pause',
      botChannelId: '444444444444444444',
    })
    again.interaction.channel = channel
    again.interaction.fetchReply = async () => ({ async delete() {} })
    await envApp.app.handleInteraction(again.interaction)
    assert.equal(timers.at(-1).ms, 7_000)
  })

  test('setdjonly matches the command name without case', async () => {
    const config = memoryConfig(structuredClone(baseConfig))
    const { app } = appFor({ config })
    const command = mockInteraction({
      commandName: 'setdjonly',
      options: { command: 'PlayFile', enabled: true },
      permissions: [PermissionFlagsBits.ManageGuild],
    })
    await app.handleInteraction(command.interaction)
    assert.match(command.replies.at(-1).payload.content, /\/playfile/)
    assert.equal(config.get().guilds['111111111111111111'].djOnly.includes('playfile'), true)
    const unknown = mockInteraction({
      commandName: 'setdjonly',
      options: { command: 'nope', enabled: true },
      permissions: [PermissionFlagsBits.ManageGuild],
    })
    await app.handleInteraction(unknown.interaction)
    assert.match(unknown.replies.at(-1).payload.content, /Unknown command/)
  })

  test('a request queues one track, and a set url queues its first track', async () => {
    const config = memoryConfig(structuredClone(baseConfig))
    config.update((draft) => {
      draft.autoplay = true
      draft.guilds['111111111111111111'].requestChannelId = '222222222222222222'
      draft.guilds['111111111111111111'].autoplay = true
    })
    const music = stubMusic()
    const catalog = Array.from({ length: 8 }, (_item, index) => ({
      kind: 'soundcloud',
      title: `Track ${index + 1}`,
      url: `https://soundcloud.com/artist/track-${index + 1}`,
      soundcloudId: String(index + 1),
      artist: 'Artist',
      durationMs: 1_000,
    }))
    const { app } = appFor({
      config,
      music,
      requestChannel: true,
      resolveTracks: (input, options) => resolveTracks(input, {
        ...options,
        searchSoundCloud: async () => catalog,
        resolveSoundCloud: async () => catalog,
      }),
    })
    const message = {
      guildId: '111111111111111111',
      channelId: '222222222222222222',
      author: { id: '333333333333333333', bot: false, username: 'ada' },
      member: {
        voice: { channel: { id: '444444444444444444', type: ChannelType.GuildVoice } },
        permissions: { has: () => false },
        roles: { cache: { has: () => false } },
      },
      content: 'calm song',
      guild: { members: { me: { id: 'bot' } } },
      channel: {
        id: '222222222222222222',
        type: ChannelType.GuildText,
        send: async (body) => body,
        permissionsFor: () => ({ has: () => false }),
      },
      delete: async () => {},
    }
    await app.handleMessage(message)
    const named = music.calls.filter((call) => call[0] === 'play')
    assert.equal(named.length, 1)
    assert.equal(named[0][3].length, 1)
    assert.equal(named[0][3][0].title, 'Track 1')

    await app.handleMessage({
      ...message,
      content: 'https://soundcloud.com/artist/sets/night',
    })
    const set = music.calls.filter((call) => call[0] === 'play')
    assert.equal(set.length, 2)
    assert.equal(set[1][3].length, 1)
    assert.equal(set[1][3][0].title, 'Track 1')
  })

  test('play, playtop, and playskip each queue one search hit or the first set track', async () => {
    const catalog = Array.from({ length: 8 }, (_item, index) => ({
      kind: 'soundcloud',
      title: `Track ${index + 1}`,
      url: `https://soundcloud.com/artist/track-${index + 1}`,
      soundcloudId: String(index + 1),
    }))
    const music = stubMusic()
    const config = memoryConfig(structuredClone(baseConfig))
    config.update((draft) => {
      draft.autoplay = false
    })
    const { app } = appFor({
      config,
      music,
      resolveTracks: (input, options) => resolveTracks(input, {
        ...options,
        searchSoundCloud: async () => catalog,
        resolveSoundCloud: async () => catalog,
      }),
    })
    for (const commandName of ['play', 'playtop', 'playskip']) {
      const command = mockInteraction({
        commandName,
        options: { query: 'calm song' },
        botChannelId: null,
      })
      await app.handleInteraction(command.interaction)
    }
    const named = music.calls.filter((call) => call[0] === 'play')
    assert.deepEqual(named.map((call) => call[3].map((track) => track.title)), [
      ['Track 1'],
      ['Track 1'],
      ['Track 1'],
    ])
    const set = mockInteraction({
      commandName: 'play',
      options: { query: 'https://soundcloud.com/artist/sets/night' },
      botChannelId: null,
    })
    await app.handleInteraction(set.interaction)
    assert.deepEqual(music.calls.at(-1)[3].map((track) => track.title), ['Track 1'])
  })

  test('search lists up to 10 and the pick queues that one track', async () => {
    const catalog = Array.from({ length: 12 }, (_item, index) => ({
      kind: 'soundcloud',
      title: `Track ${index + 1}`,
      url: `https://soundcloud.com/artist/track-${index + 1}`,
      soundcloudId: String(index + 1),
      artist: 'Artist',
    }))
    const music = stubMusic()
    const { app } = appFor({
      music,
      resolveTracks: (input, options) => resolveTracks(input, {
        ...options,
        searchSoundCloud: async () => catalog,
        resolveSoundCloud: async () => catalog,
      }),
    })
    const search = mockInteraction({
      commandName: 'search',
      options: { query: 'calm song' },
      botChannelId: null,
    })
    await app.handleInteraction(search.interaction)
    const menu = search.replies.at(-1).payload.components[0].toJSON().components[0]
    assert.equal(menu.options.length, 10)
    assert.equal(menu.options[0].label, 'Track 1')
    const pick = mockInteraction({
      kind: 'select',
      customId: 'search:pick',
      values: ['3'],
      botChannelId: null,
    })
    await app.handleInteraction(pick.interaction)
    assert.deepEqual(music.calls.at(-1)[3].map((track) => track.title), ['Track 4'])
  })

  test('playlist add keeps a set, including a short link, and one result for a name or a single track', async () => {
    const dir = tempDir()
    const playlists = createPlaylistStore({ file: dir.path('playlists.json') })
    const clientId = 'a'.repeat(32)
    function rawTracks(prefix, count) {
      return Array.from({ length: count }, (_item, index) => ({
        id: index + 1,
        title: `${prefix} ${index + 1}`,
        permalink_url: `https://soundcloud.com/artist/${prefix.toLowerCase()}-${index + 1}`,
        user: { username: 'Artist' },
      }))
    }
    function jsonResponse(body) {
      return {
        ok: true,
        status: 200,
        async json() { return body },
        async text() { return JSON.stringify(body) },
      }
    }
    const { app } = appFor({
      playlists,
      resolveTracks: (input, options) => resolveTracks(input, {
        ...options,
        clientId,
        fetchImpl: async (url) => {
          const href = String(url)
          if (href.includes('/search/tracks')) {
            return jsonResponse({ collection: rawTracks('Hit', 8) })
          }
          const page = new URL(href).searchParams.get('url') ?? ''
          if (page.startsWith('https://on.soundcloud.com/set')) {
            return jsonResponse({ kind: 'playlist', tracks: rawTracks('Set', 4) })
          }
          if (page.startsWith('https://on.soundcloud.com/one')) {
            return jsonResponse({
              kind: 'track',
              id: 42,
              title: 'Only',
              permalink_url: 'https://soundcloud.com/artist/only',
              user: { username: 'Artist' },
            })
          }
          if (page.includes('/sets/')) {
            return jsonResponse({ kind: 'playlist', tracks: rawTracks('Canon', 5) })
          }
          return jsonResponse({
            kind: 'track',
            id: 7,
            title: 'Fallback',
            permalink_url: 'https://soundcloud.com/artist/fallback',
            user: { username: 'Artist' },
          })
        },
      }),
    })
    async function run(name, sub, query) {
      const command = mockInteraction({
        commandName: 'playlist',
        options: { subcommand: sub, name, query },
      })
      await app.handleInteraction(command.interaction)
      return command
    }
    try {
      await run('Night', 'create')
      const shortSet = await run('Night', 'add', 'https://on.soundcloud.com/setshort')
      assert.equal(playlists.find('111111111111111111', 'Night').tracks.length, 4)
      assert.match(shortSet.replies.at(-1).payload.content, /Added 4 tracks/)

      await run('Single', 'create')
      const shortTrack = await run('Single', 'add', 'https://on.soundcloud.com/oneshort')
      assert.equal(playlists.find('111111111111111111', 'Single').tracks.length, 1)
      assert.equal(playlists.find('111111111111111111', 'Single').tracks[0].title, 'Only')
      assert.match(shortTrack.replies.at(-1).payload.content, /Added 1 track/)

      await run('Words', 'create')
      await run('Words', 'add', 'calm song')
      assert.equal(playlists.find('111111111111111111', 'Words').tracks.length, 1)

      await run('Canon', 'create')
      const canonical = await run('Canon', 'add', 'https://soundcloud.com/artist/sets/night')
      assert.equal(playlists.find('111111111111111111', 'Canon').tracks.length, 5)
      assert.match(canonical.replies.at(-1).payload.content, /Added 5 tracks/)

      const oneMore = await run('Words', 'addtrack', 'https://soundcloud.com/artist/sets/night')
      assert.equal(playlists.find('111111111111111111', 'Words').tracks.length, 2)
      assert.match(oneMore.replies.at(-1).payload.content, /Added 1 track/)
    } finally {
      dir.remove()
    }
  })
})
