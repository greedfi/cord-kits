import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { createCaseStore } from '../src/cases.js'
import { createConfigStore, loadSchema } from '../src/config.js'
import { createJoinWindow, joinGuardTripped } from '../src/join-guard.js'
import { onMemberJoin } from '../src/joins.js'
import { defaultGuildSettings } from '../src/settings.js'
import { silentLogger, tempDir } from './helpers.js'
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const schemaPath = fileURLToPath(new URL('../config.schema.json', import.meta.url))
const guildId = '111111111111111111'

describe('join guard', () => {
  test('counts joins in a window and only trips when raid mode is off', () => {
    const window = createJoinWindow()
    assert.equal(window.record('g', 0, 30_000), 1)
    assert.equal(window.record('g', 10_000, 30_000), 2)
    assert.equal(window.record('g', 40_000, 30_000), 1)
    assert.equal(joinGuardTripped({ enabled: true, count: 10, joins: 10, raidEnabled: false }), true)
    assert.equal(joinGuardTripped({ enabled: true, count: 9, joins: 10, raidEnabled: false }), false)
    assert.equal(joinGuardTripped({ enabled: false, count: 10, joins: 10, raidEnabled: false }), false)
    assert.equal(joinGuardTripped({ enabled: true, count: 10, joins: 10, raidEnabled: true }), false)
  })

  test('a spike enables raid mode once and writes a system case', async () => {
    const dir = tempDir()
    try {
      const settings = defaultGuildSettings()
      settings.modLogChannelId = null
      settings.joinGuard = { enabled: true, joins: 2, windowSeconds: 30, action: 'raid_mode' }
      settings.raidMode.joinHold.type = 'off'
      const filePath = dir.path('config.json')
      writeFileSync(filePath, JSON.stringify({ guilds: { [guildId]: settings } }))
      const configStore = createConfigStore({
        filePath,
        schema: loadSchema(schemaPath),
        logger: silentLogger,
        watch: false,
      })
      const cases = createCaseStore({ filePath: dir.path('cases.json') })
      const joinWindow = createJoinWindow()
      const guild = { id: guildId, channels: { cache: new Map() } }
      const join = (id, bot = false) => onMemberJoin({
        id,
        user: { id, bot, tag: 'User' },
        guild,
      }, { configStore, cases, joinWindow, now: id === 'a' ? 1000 : id === 'b' ? 2000 : 3000 })
      await join('bot', true)
      await join('a')
      assert.equal(configStore.get().guilds[guildId].raidMode.enabled, false)
      await join('b')
      assert.equal(configStore.get().guilds[guildId].raidMode.enabled, true)
      await join('c')
      const raids = cases.list(guildId).entries.filter((entry) => entry.type === 'raid')
      assert.equal(raids.length, 1)
      assert.equal(raids[0].moderatorId, 'system')
      assert.equal(raids[0].extras.automatic, true)
      assert.equal(raids[0].targetId, null)
      configStore.close()
    } finally {
      dir.remove()
    }
  })

  test('join hold still times out or assigns a role when raid mode is on', async () => {
    const dir = tempDir()
    try {
      const settings = defaultGuildSettings()
      settings.modLogChannelId = null
      settings.raidMode.enabled = true
      settings.raidMode.joinHold = { type: 'timeout', timeoutMinutes: 5, roleId: null }
      const calls = []
      const me = {
        permissions: { has: () => true },
        roles: { highest: { position: 5 } },
      }
      const guild = {
        id: guildId,
        channels: { cache: new Map() },
        members: { me },
        roles: { fetch: async () => ({ id: '333333333333333333', name: 'Hold', position: 1 }) },
      }
      const cases = createCaseStore({ filePath: dir.path('cases.json') })
      const configStore = {
        get: () => ({ guilds: { [guildId]: settings } }),
      }
      await onMemberJoin({
        id: 'user',
        user: { id: 'user', bot: false, tag: 'User' },
        timeout: async (ms, reason) => calls.push(['timeout', ms, reason]),
        roles: { add: async () => calls.push('role') },
        guild,
      }, { configStore, cases, joinWindow: createJoinWindow(), now: 0 })
      assert.deepEqual(calls, [['timeout', 300_000, 'Raid mode join hold']])
      assert.equal(cases.list(guildId).entries[0].type, 'join-hold')

      calls.length = 0
      me.permissions.has = () => false
      await onMemberJoin({
        id: 'user2',
        user: { id: 'user2', bot: false, tag: 'User' },
        timeout: async () => calls.push('timeout'),
        guild,
      }, { configStore, cases, joinWindow: createJoinWindow(), now: 0 })
      assert.deepEqual(calls, [])

      settings.raidMode.joinHold = { type: 'role', timeoutMinutes: 5, roleId: '333333333333333333' }
      me.permissions.has = () => true
      await onMemberJoin({
        id: 'user3',
        user: { id: 'user3', bot: false, tag: 'User' },
        roles: { add: async (role) => calls.push(['role', role.id]) },
        guild,
      }, { configStore, cases, joinWindow: createJoinWindow(), now: 0 })
      assert.deepEqual(calls, [['role', '333333333333333333']])
    } finally {
      dir.remove()
    }
  })
})
