import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { Events } from 'discord.js'
import { attachClient, createPanelPoster, createPanels, createProgressLoop, voiceUpdateMatters } from '../src/runtime.js'
import { PROGRESS_INTERVAL_MS } from '../src/nowplaying.js'

function store() {
  const guilds = {}
  return {
    get(id) { return guilds[id] ?? null },
    put(id, patch) { guilds[id] = { ...guilds[id], ...patch } },
    all() { return guilds },
  }
}

function snapshot(current) {
  return {
    current,
    tracks: [],
    history: [],
    volume: 40,
    loop: 'off',
    filter: 'off',
    paused: false,
    connected: Boolean(current),
    offsetMs: 0,
    startedAt: null,
  }
}

describe('player panel', () => {
  test('does not edit while idle or when the panel is unchanged, and forgets a deleted message', async () => {
    const saved = store()
    saved.put('111111111111111111', {
      panelChannelId: '222222222222222222',
      panelMessageId: '333333333333333333',
    })
    const edits = []
    const panels = createPanels({
      store: saved,
      editMessage: async (_target, body) => { edits.push(body) },
      sendMessage: async () => ({ id: 'new' }),
    })
    let now = 0
    let current = null
    const loop = createProgressLoop({
      music: { snapshot: () => snapshot(current) },
      panels,
      now: () => now,
      schedule: () => ({ cancel() {} }),
      interval: () => ({ cancel() {} }),
    })
    await loop.push('111111111111111111', 'progress')
    assert.equal(edits.length, 0)

    now = PROGRESS_INTERVAL_MS
    current = { title: 'Song', durationMs: 60_000, requestedByTag: 'ada' }
    await loop.push('111111111111111111', 'progress')
    await loop.push('111111111111111111', 'progress')
    assert.equal(edits.length, 1)

    let release
    const gate = new Promise((resolve) => { release = resolve })
    const slowEdits = []
    const slow = createProgressLoop({
      music: {
        snapshot: () => ({ ...snapshot(current), offsetMs: now }),
      },
      panels: {
        get: () => ({ channelId: '222222222222222222', messageId: '333333333333333333' }),
        async edit() {
          slowEdits.push(now)
          now += PROGRESS_INTERVAL_MS
          await gate
        },
        forget() {},
      },
      now: () => now,
      schedule: () => ({ cancel() {} }),
      interval: () => ({ cancel() {} }),
    })
    const pending = slow.push('111111111111111111', 'progress')
    release()
    await pending
    await slow.push('111111111111111111', 'progress')
    assert.equal(slowEdits.length, 2)

    const gone = Object.assign(new Error('missing'), { code: 10008 })
    const forgetting = createProgressLoop({
      music: { snapshot: () => snapshot(current) },
      panels: {
        get: () => panels.get('111111111111111111'),
        edit: async () => { throw gone },
        forget: (id) => panels.forget(id),
      },
      now: () => PROGRESS_INTERVAL_MS,
      schedule: () => ({ cancel() {} }),
      interval: () => ({ cancel() {} }),
    })
    await forgetting.push('111111111111111111', 'action')
    assert.equal(panels.get('111111111111111111'), null)

    const idleEdits = []
    const idlePanels = createPanels({
      store: saved,
      editMessage: async (_target, body) => { idleEdits.push(body) },
      sendMessage: async () => ({ id: 'idle' }),
    })
    saved.put('111111111111111111', {
      panelChannelId: '222222222222222222',
      panelMessageId: '333333333333333333',
    })
    const idleLoop = createProgressLoop({
      music: { snapshot: () => snapshot(null) },
      panels: idlePanels,
      now: () => PROGRESS_INTERVAL_MS,
      schedule: () => ({ cancel() {} }),
      interval: () => ({ cancel() {} }),
    })
    await idleLoop.push('111111111111111111', 'action')
    await idleLoop.push('111111111111111111', 'progress')
    assert.equal(idleEdits.length, 1)
    assert.match(idleEdits[0].embeds[0].toJSON().title, /Nothing playing/)
  })

  test('forgets the panel on unknown channel and missing access too', async () => {
    for (const code of [10003, 50001]) {
      const saved = store()
      saved.put('111111111111111111', { panelChannelId: '1', panelMessageId: '2' })
      const panels = createPanels({
        store: saved,
        editMessage: async () => { throw Object.assign(new Error('no'), { code }) },
        sendMessage: async () => ({ id: '3' }),
      })
      const loop = createProgressLoop({
        music: { snapshot: () => snapshot({ title: 'Song', durationMs: 1000 }) },
        panels,
        now: () => PROGRESS_INTERVAL_MS,
        schedule: () => ({ cancel() {} }),
        interval: () => ({ cancel() {} }),
      })
      await loop.push('111111111111111111', 'action')
      assert.equal(panels.get('111111111111111111'), null)
    }
  })

  test('a late edit of the old panel does not forget the panel that replaced it', async () => {
    const guild = '111111111111111111'
    const saved = store()
    saved.put(guild, { panelChannelId: '222222222222222222', panelMessageId: 'old' })
    const panels = createPanels({
      store: saved,
      editMessage: async () => { throw Object.assign(new Error('old'), { code: 10008 }) },
      sendMessage: async () => ({ id: 'unused' }),
    })
    const loop = createProgressLoop({
      music: { snapshot: () => snapshot({ title: 'Song', durationMs: 1000 }) },
      panels: {
        get: () => panels.get(guild),
        async edit() {
          saved.put(guild, { panelChannelId: '222222222222222222', panelMessageId: 'new' })
          throw Object.assign(new Error('old'), { code: 10008 })
        },
        forget: (id) => panels.forget(id),
      },
      now: () => PROGRESS_INTERVAL_MS,
      schedule: () => ({ cancel() {} }),
      interval: () => ({ cancel() {} }),
    })
    await loop.push(guild, 'action')
    assert.equal(panels.get(guild).messageId, 'new')
  })

  test('voice updates outside the bot channel do not reset alone tracking', () => {
    const botChannel = '444444444444444444'
    const botId = '999999999999999999'
    const guild = {
      id: '111111111111111111',
      members: { me: { id: botId } },
    }
    assert.equal(voiceUpdateMatters(botChannel, botId, { channelId: 'other', id: 'human' }, { channelId: 'other', id: 'human' }), false)
    assert.equal(voiceUpdateMatters(botChannel, botId, { channelId: botChannel, id: 'human' }, { channelId: botChannel, id: 'human' }), true)
    assert.equal(voiceUpdateMatters(botChannel, botId, { channelId: 'other', id: botId }, { channelId: 'stage', id: botId }), true)
    const calls = []
    const client = {
      events: {},
      on(name, fn) { this.events[name] = fn },
    }
    attachClient(client, {
      requestChannel: false,
      app: { handleInteraction() {} },
      music: {
        voiceChannelId: () => botChannel,
        notePresence(id) { calls.push(id) },
      },
    })
    const update = client.events[Events.VoiceStateUpdate]
    update(
      { guild, channelId: '555555555555555555', id: 'human' },
      { guild, channelId: '555555555555555555', id: 'human' },
    )
    update(
      { guild, channelId: botChannel, id: 'human', mute: false },
      { guild, channelId: botChannel, id: 'human', mute: true },
    )
    assert.deepEqual(calls, [guild.id])
  })

  test('repost deletes the previous panel and falls back to disabled buttons', async () => {
    const guild = '111111111111111111'
    const saved = store()
    saved.put(guild, { panelChannelId: '222222222222222222', panelMessageId: 'old' })
    const deleted = []
    const edits = []
    let next = 0
    const channel = { id: '222222222222222222' }
    const body = {
      components: [{
        type: 1,
        components: [{ type: 2, custom_id: 'np:stop', label: 'Stop', style: 4 }],
      }],
    }
    const panels = createPanels({
      store: saved,
      editMessage: async (target, payload) => { edits.push({ target, payload }) },
      sendMessage: async () => ({ id: `new-${next += 1}` }),
      deleteMessage: async (target) => { deleted.push(target.messageId) },
    })
    await panels.repost(guild, channel, body)
    assert.deepEqual(deleted, ['old'])
    assert.equal(edits.length, 0)
    assert.equal(panels.get(guild).messageId, 'new-1')

    const denied = []
    const fallback = createPanels({
      store: saved,
      editMessage: async (target, payload) => { denied.push({ target, payload }) },
      sendMessage: async () => ({ id: 'new-2' }),
      deleteMessage: async () => { throw Object.assign(new Error('missing'), { code: 50013 }) },
    })
    await fallback.repost(guild, channel, body)
    assert.equal(denied.length, 1)
    assert.equal(denied[0].target.messageId, 'new-1')
    assert.equal(denied[0].payload.components[0].components[0].disabled, true)
    assert.equal(fallback.get(guild).messageId, 'new-2')

    const unknown = createPanels({
      store: saved,
      editMessage: async () => { throw Object.assign(new Error('gone'), { code: 10008 }) },
      sendMessage: async () => ({ id: 'new-3' }),
      deleteMessage: async () => { throw Object.assign(new Error('gone'), { code: 10008 }) },
    })
    await unknown.repost(guild, channel, body)
    assert.equal(unknown.get(guild).messageId, 'new-3')

    const progressEdits = []
    const watching = createPanels({
      store: saved,
      editMessage: async (target, payload) => { progressEdits.push({ target, payload }) },
      sendMessage: async () => ({ id: 'unused' }),
    })
    const loop = createProgressLoop({
      music: { snapshot: () => snapshot({ title: 'Song', durationMs: 60_000, requestedByTag: 'ada' }) },
      panels: watching,
      now: () => PROGRESS_INTERVAL_MS,
      schedule: () => ({ cancel() {} }),
      interval: () => ({ cancel() {} }),
    })
    await loop.push(guild, 'progress')
    assert.equal(progressEdits[0].target.messageId, 'new-3')
  })

  test('a burst of panel reposts becomes one send, and concurrent triggers do not overlap', async () => {
    const guild = '111111111111111111'
    const saved = store()
    const channel = { id: '222222222222222222' }
    const timers = []
    let next = 0
    const burst = []
    const panels = createPanels({
      store: saved,
      editMessage: async () => {},
      sendMessage: async () => {
        const id = `burst-${next += 1}`
        burst.push(id)
        return { id }
      },
      deleteMessage: async () => {},
    })
    const poster = createPanelPoster({
      panels,
      music: {
        snapshot: () => snapshot({ title: 'Song', durationMs: 10_000, requestedByTag: 'ada' }),
      },
      now: () => 0,
      schedule(fn, ms) {
        const timer = { fn, ms, cancelled: false, cancel() { this.cancelled = true } }
        timers.push(timer)
        return timer
      },
      delay: 1_600,
    })
    for (let count = 0; count < 5; count += 1) poster.request(guild, channel)
    assert.equal(timers.length, 1)
    assert.equal(timers[0].ms, 1_600)
    await timers[0].fn()
    assert.equal(burst.length, 1)
    assert.equal(panels.get(guild).messageId, 'burst-1')

    const gates = []
    let active = 0
    let max = 0
    let live = 0
    const concurrentSaved = store()
    const concurrent = createPanels({
      store: concurrentSaved,
      editMessage: async () => {},
      sendMessage: async () => {
        active += 1
        max = Math.max(max, active)
        live += 1
        const id = `live-${live}`
        await new Promise((resolve) => { gates.push(resolve) })
        active -= 1
        return { id }
      },
      deleteMessage: async () => {},
    })
    const timers2 = []
    const second = createPanelPoster({
      panels: concurrent,
      music: {
        snapshot: () => snapshot({ title: 'Song', durationMs: 10_000, requestedByTag: 'ada' }),
      },
      now: () => 0,
      schedule(fn, ms) {
        const timer = { fn, ms, cancelled: false, cancel() { this.cancelled = true } }
        timers2.push(timer)
        return timer
      },
    })
    second.request(guild, channel)
    const pending = timers2[0].fn()
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(live, 1)
    second.request(guild, channel)
    second.request(guild, channel)
    assert.equal(live, 1)
    assert.equal(max, 1)
    gates.shift()()
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(live, 2)
    assert.equal(max, 1)
    gates.shift()()
    await pending
    assert.equal(max, 1)
    assert.equal(concurrent.get(guild).messageId, 'live-2')
    assert.equal(timers2.length, 1)
  })
})
