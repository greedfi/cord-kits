import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { createCaseStore } from '../src/cases.js'
import { execute } from '../src/dispatch.js'
import { defaultGuildSettings } from '../src/settings.js'
import { MODERATION_BLOCK_REASON } from '../src/hierarchy.js'
import { tempDir } from './helpers.js'

const guildId = '111111111111111111'

function harness({ commandName, ownerIsTarget = false, dmError = false, targetId = 'user' } = {}) {
  const order = []
  const replies = []
  const user = {
    id: targetId,
    tag: 'Target#0001',
    send: async () => {
      order.push('dm')
      if (dmError) throw new Error('Cannot send messages to this user')
    },
  }
  const target = {
    id: targetId,
    user,
    roles: { highest: { position: 1 } },
    kick: async () => order.push('kick'),
    timeout: async () => order.push('timeout'),
  }
  const actor = {
    id: 'mod',
    user: { id: 'mod', tag: 'Mod#0001' },
    roles: { highest: { position: 10 } },
  }
  const bot = {
    id: 'bot',
    user: { id: 'bot', tag: 'Bot#0001' },
    roles: { highest: { position: 20 } },
    permissions: { has: () => true },
  }
  const guild = {
    id: guildId,
    name: 'Server',
    ownerId: ownerIsTarget ? targetId : 'owner',
    members: {
      me: bot,
      fetch: async (id) => {
        if (id === actor.id) return actor
        if (id === targetId) return target
        return null
      },
      fetchMe: async () => bot,
      ban: async () => order.push('ban'),
      unban: async () => order.push('unban'),
    },
    channels: { cache: new Map() },
  }
  const interaction = {
    commandName,
    deferred: false,
    replied: false,
    user: { id: 'mod', tag: 'Mod#0001' },
    guild,
    client: { users: { fetch: async () => user } },
    options: {
      getUser: () => user,
      getString: (name) => {
        if (name === 'reason') return 'because'
        if (name === 'user') return '555555555555555555'
        return null
      },
      getInteger: (name) => (name === 'minutes' ? 5 : null),
      getBoolean: () => null,
      getChannel: () => null,
      getSubcommand: () => 'view',
    },
    isChatInputCommand: () => true,
    inGuild: () => true,
    async deferReply() {
      this.deferred = true
    },
    async editReply(content) {
      replies.push(content)
    },
    async reply() {
      throw new Error('should defer')
    },
  }
  return { interaction, order, replies, guild }
}

describe('dispatch', () => {
  test('warn refuses the owner and does not store a case', async () => {
    const dir = tempDir()
    try {
      const cases = createCaseStore({ filePath: dir.path('cases.json') })
      const { interaction, order, replies } = harness({ commandName: 'warn', ownerIsTarget: true })
      await execute(interaction, {
        cases,
        locks: {},
        configStore: { get: () => ({ guilds: { [guildId]: defaultGuildSettings() } }) },
      })
      assert.match(replies[0], /server owner/)
      assert.equal(replies[0], MODERATION_BLOCK_REASON.owner)
      assert.equal(cases.list(guildId).total, 0)
      assert.deepEqual(order, [])
    } finally {
      dir.remove()
    }
  })

  test('kick and ban DM before the API call, and a closed DM still punishes', async () => {
    const dir = tempDir()
    try {
      const cases = createCaseStore({ filePath: dir.path('cases.json') })
      const ctx = {
        cases,
        locks: {},
        configStore: { get: () => ({ guilds: { [guildId]: defaultGuildSettings() } }) },
      }
      const kick = harness({ commandName: 'kick' })
      await execute(kick.interaction, ctx)
      assert.deepEqual(kick.order, ['dm', 'kick'])
      assert.match(kick.replies[0], /Kicked/)
      assert.equal(cases.list(guildId).entries[0].type, 'kick')

      const banned = harness({ commandName: 'ban', dmError: true })
      await execute(banned.interaction, ctx)
      assert.deepEqual(banned.order, ['dm', 'ban'])
      assert.match(banned.replies[0], /DM failed/)
      const banCase = cases.list(guildId).entries.find((entry) => entry.type === 'ban')
      assert.equal(banCase.extras.dmFailed, true)
      assert.equal(banCase.extras.deleteDays, 0)
    } finally {
      dir.remove()
    }
  })

  test('unban accepts a raw user id and DMs before unban', async () => {
    const dir = tempDir()
    try {
      const cases = createCaseStore({ filePath: dir.path('cases.json') })
      const { interaction, order, replies } = harness({ commandName: 'unban', targetId: '555555555555555555' })
      interaction.guild.members.fetch = async (id) => {
        if (id === 'mod') {
          return {
            id: 'mod',
            user: { id: 'mod', tag: 'Mod#0001' },
            roles: { highest: { position: 10 } },
          }
        }
        return null
      }
      await execute(interaction, {
        cases,
        locks: {},
        configStore: { get: () => ({ guilds: { [guildId]: defaultGuildSettings() } }) },
      })
      assert.deepEqual(order, ['dm', 'unban'])
      assert.match(replies[0], /Unbanned 555555555555555555/)
      assert.equal(cases.list(guildId).entries[0].type, 'unban')
    } finally {
      dir.remove()
    }
  })

  test('unwarn refuses the owner and keeps the warning', async () => {
    const dir = tempDir()
    try {
      const cases = createCaseStore({ filePath: dir.path('cases.json') })
      cases.add({
        guildId,
        type: 'warn',
        targetId: 'user',
        moderatorId: 'mod',
        reason: 'spam',
        timestamp: 't',
      })
      const { interaction, order, replies } = harness({ commandName: 'unwarn', ownerIsTarget: true })
      interaction.options.getBoolean = (name) => name === 'clear'
      await execute(interaction, {
        cases,
        locks: {},
        configStore: { get: () => ({ guilds: { [guildId]: defaultGuildSettings() } }) },
      })
      assert.equal(replies[0], MODERATION_BLOCK_REASON.owner)
      assert.equal(cases.warnings(guildId, 'user').length, 1)
      assert.deepEqual(order, [])
    } finally {
      dir.remove()
    }
  })
})
