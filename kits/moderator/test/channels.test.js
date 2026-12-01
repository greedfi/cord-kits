import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { PermissionFlagsBits } from 'discord.js'
import { createCaseStore } from '../src/cases.js'
import { handlers } from '../src/handlers.js'
import { createLockStore } from '../src/lock.js'
import { defaultGuildSettings } from '../src/settings.js'
import { tempDir } from './helpers.js'

const guildId = '111111111111111111'
const channelId = '333333333333333333'

function interactionFor(channel, { commandName, seconds = 15 } = {}) {
  return {
    commandName,
    guild: {
      id: guildId,
      channels: { cache: new Map() },
      members: {
        me: { id: 'bot', permissions: { has: () => true } },
      },
    },
    user: { id: 'mod', tag: 'Mod#0001' },
    channel,
    options: {
      getChannel: () => null,
      getInteger: (name) => (name === 'seconds' ? seconds : null),
      getString: () => null,
      getUser: () => null,
    },
  }
}

describe('channel commands', () => {
  test('lock saves the overwrite and unlock restores it', async () => {
    const dir = tempDir()
    try {
      const edits = []
      const deletes = []
      const channel = {
        id: channelId,
        isDMBased: () => false,
        isThread: () => false,
        isTextBased: () => true,
        permissionOverwrites: {
          cache: new Map([[
            guildId,
            { allow: { bitfield: PermissionFlagsBits.ViewChannel }, deny: { bitfield: 0n } },
          ]]),
          edit: async (_id, options) => edits.push(options),
          delete: async () => deletes.push(true),
        },
        permissionsFor: () => ({ has: () => true }),
      }
      const cases = createCaseStore({ filePath: dir.path('cases.json') })
      const locks = createLockStore({ filePath: dir.path('locks.json') })
      const ctx = {
        cases,
        locks,
        configStore: { get: () => ({ guilds: { [guildId]: defaultGuildSettings() } }) },
      }
      const first = await handlers.lock(interactionFor(channel, { commandName: 'lock' }), ctx)
      assert.match(first, /Locked/)
      assert.equal(edits[0].SendMessages, false)
      assert.equal(edits[0].AddReactions, false)
      assert.equal(locks.get(guildId, channelId).allow, PermissionFlagsBits.ViewChannel.toString())
      channel.permissionOverwrites.cache.get(guildId).allow.bitfield = 0n
      const second = await handlers.lock(interactionFor(channel, { commandName: 'lock' }), ctx)
      assert.match(second, /already locked/)
      assert.equal(locks.get(guildId, channelId).allow, PermissionFlagsBits.ViewChannel.toString())
      const unlocked = await handlers.unlock(interactionFor(channel, { commandName: 'unlock' }), ctx)
      assert.match(unlocked, /Unlocked/)
      assert.equal(edits.at(-1).ViewChannel, true)
      assert.equal(edits.at(-1).SendMessages, null)
      assert.equal(locks.get(guildId, channelId), null)
      assert.equal(deletes.length, 0)
      assert.equal(cases.list(guildId).entries.some((entry) => entry.type === 'lock'), true)
      assert.equal(cases.list(guildId).entries.some((entry) => entry.type === 'unlock'), true)
    } finally {
      dir.remove()
    }
  })

  test('slowmode sets one channel and does not write config', async () => {
    const dir = tempDir()
    try {
      let seconds = null
      const channel = {
        id: channelId,
        isDMBased: () => false,
        isThread: () => false,
        isTextBased: () => true,
        setRateLimitPerUser: async (value) => {
          seconds = value
        },
        permissionsFor: () => ({ has: () => true }),
      }
      const cases = createCaseStore({ filePath: dir.path('cases.json') })
      const reply = await handlers.slowmode(interactionFor(channel, { commandName: 'slowmode', seconds: 15 }), {
        cases,
        locks: createLockStore({}),
        configStore: {
          get: () => ({ guilds: { [guildId]: defaultGuildSettings() } }),
          update() {
            throw new Error('slowmode must not write config')
          },
        },
      })
      assert.equal(seconds, 15)
      assert.match(reply, /15s/)
      assert.equal(cases.list(guildId).entries[0].type, 'slowmode')
      assert.equal(cases.list(guildId).entries[0].extras.slowmodeSeconds, 15)
    } finally {
      dir.remove()
    }
  })
})
