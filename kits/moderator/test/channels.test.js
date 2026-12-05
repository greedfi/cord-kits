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

  test('lock denies only bits the bot holds and unlock restores that snapshot', async () => {
    const dir = tempDir()
    try {
      const edits = []
      const held = new Set([
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ManageRoles,
        PermissionFlagsBits.ManageChannels,
      ])
      const channel = {
        id: channelId,
        name: 'general',
        isDMBased: () => false,
        isThread: () => false,
        isTextBased: () => true,
        permissionOverwrites: {
          cache: new Map([[
            guildId,
            { allow: { bitfield: PermissionFlagsBits.ViewChannel }, deny: { bitfield: 0n } },
          ]]),
          edit: async (_id, options) => edits.push(options),
        },
        permissionsFor: () => ({ has: (bit) => held.has(bit) }),
      }
      const cases = createCaseStore({ filePath: dir.path('cases.json') })
      const locks = createLockStore({ filePath: dir.path('locks.json') })
      const ctx = {
        cases,
        locks,
        configStore: { get: () => ({ guilds: { [guildId]: defaultGuildSettings() } }) },
      }
      const reply = await handlers.lock(interactionFor(channel, { commandName: 'lock' }), ctx)
      assert.deepEqual(Object.keys(edits[0]), ['SendMessages'])
      assert.equal(edits[0].SendMessages, false)
      assert.match(reply, /Skipped Add Reactions, Create Public Threads, Create Private Threads, and Send Messages in Threads/)
      const unlocked = await handlers.unlock(interactionFor(channel, { commandName: 'unlock' }), ctx)
      assert.match(unlocked, /Unlocked/)
      assert.equal(edits.at(-1).SendMessages, null)
      assert.equal(edits.at(-1).ViewChannel, true)
      assert.equal(Object.hasOwn(edits.at(-1), 'AddReactions'), false)
      assert.equal(locks.get(guildId, channelId), null)
    } finally {
      dir.remove()
    }
  })

  test('lock refuses when Manage Roles is missing and does not save a snapshot', async () => {
    const dir = tempDir()
    try {
      const edits = []
      const held = new Set([
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ManageChannels,
      ])
      const channel = {
        id: channelId,
        name: 'general',
        isDMBased: () => false,
        isThread: () => false,
        isTextBased: () => true,
        permissionOverwrites: { cache: new Map(), edit: async (_id, options) => edits.push(options) },
        permissionsFor: () => ({ has: (bit) => held.has(bit) }),
      }
      const locks = createLockStore({ filePath: dir.path('locks.json') })
      const reply = await handlers.lock(interactionFor(channel, { commandName: 'lock' }), {
        cases: createCaseStore({ filePath: dir.path('cases.json') }),
        locks,
        configStore: { get: () => ({ guilds: {} }) },
      })
      assert.equal(reply, 'I need Manage Roles in #general to lock it.')
      assert.equal(edits.length, 0)
      assert.equal(locks.get(guildId, channelId), null)
    } finally {
      dir.remove()
    }
  })

  test('slowmode explains a missing-permissions error', async () => {
    const dir = tempDir()
    try {
      const channel = {
        id: channelId,
        name: 'general',
        isDMBased: () => false,
        isThread: () => false,
        setRateLimitPerUser: async () => {
          const error = new Error('Missing Permissions')
          error.code = 50013
          throw error
        },
        permissionsFor: () => ({ has: () => true }),
      }
      const reply = await handlers.slowmode(interactionFor(channel, { commandName: 'slowmode' }), {
        cases: createCaseStore({ filePath: dir.path('cases.json') }),
        locks: createLockStore({}),
        configStore: { get: () => ({ guilds: { [guildId]: defaultGuildSettings() } }) },
      })
      assert.match(reply, /I need Manage Channels and Send Messages in #general to set slowmode/)
    } finally {
      dir.remove()
    }
  })

  test('missing Manage Channels uses the command that was run', async () => {
    const dir = tempDir()
    try {
      const channel = {
        id: channelId,
        name: 'general',
        isDMBased: () => false,
        isThread: () => false,
        isTextBased: () => true,
        permissionOverwrites: { cache: new Map() },
        setRateLimitPerUser() {},
        permissionsFor: () => ({ has: () => false }),
      }
      const ctx = {
        cases: createCaseStore({ filePath: dir.path('cases.json') }),
        locks: createLockStore({}),
        configStore: { get: () => ({ guilds: {} }) },
      }
      const unlock = await handlers.unlock(interactionFor(channel, { commandName: 'unlock' }), ctx)
      assert.equal(unlock, 'I need Manage Channels in #general to unlock it.')
      const slow = await handlers.slowmode(interactionFor(channel, { commandName: 'slowmode' }), ctx)
      assert.equal(slow, 'I need Manage Channels in #general to set slowmode.')
    } finally {
      dir.remove()
    }
  })
})
