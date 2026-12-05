import { writeFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { createConfigStore, loadSchema, parseConfigText, createValidator } from '../src/config.js'
import { handlers } from '../src/handlers.js'
import {
  describeSettings,
  setDmOnAction,
  setFilterEnabled,
  setGuildExempt,
  setJoinGuard,
  setRaidHold,
} from '../src/settings.js'
import { silentLogger, tempDir } from './helpers.js'
import { readFileSync } from 'node:fs'

const schemaPath = fileURLToPath(new URL('../config.schema.json', import.meta.url))
const example = JSON.parse(readFileSync(new URL('../config.example.json', import.meta.url), 'utf8'))
const guildId = '111111111111111111'

function openStore() {
  const dir = tempDir()
  const filePath = dir.path('config.json')
  writeFileSync(filePath, JSON.stringify(example))
  const store = createConfigStore({
    filePath,
    schema: loadSchema(schemaPath),
    logger: silentLogger,
    watch: false,
  })
  return { dir, store }
}

describe('settings mutations', () => {
  test('filter, dm, exempt, raid hold, and join guard stay schema-valid', () => {
    const { dir, store } = openStore()
    const validate = createValidator(loadSchema(schemaPath))
    try {
      const enabled = store.update((draft) => setFilterEnabled(draft, guildId, 'caps', true))
      assert.equal(enabled.config.guilds[guildId].capsFilter.enabled, true)
      assert.deepEqual(enabled.config.guilds[guildId].capsFilter.actions, ['delete'])
      assert.equal(enabled.config.guilds[guildId].wordFilter.words[0], 'placeholder')
      const dm = store.update((draft) => setDmOnAction(draft, guildId, false))
      assert.equal(dm.config.guilds[guildId].dmOnAction, false)
      const role = '444444444444444444'
      const exempt = store.update((draft) => setGuildExempt(draft, guildId, 'role', role, 'add'))
      assert.deepEqual(exempt.config.guilds[guildId].exemptRoleIds, [role])
      const again = store.update((draft) => setGuildExempt(draft, guildId, 'role', role, 'add'))
      assert.equal(again.config.guilds[guildId].exemptRoleIds.length, 1)
      const guard = store.update((draft) => setJoinGuard(draft, guildId, {
        enabled: true,
        joins: 4,
        windowSeconds: 20,
      }))
      assert.equal(guard.config.guilds[guildId].joinGuard.action, 'raid_mode')
      assert.equal(guard.config.guilds[guildId].joinGuard.joins, 4)
      const hold = store.update((draft) => setRaidHold(draft, guildId, {
        type: 'role',
        roleId: '555555555555555555',
      }))
      assert.equal(parseConfigText(JSON.stringify(hold.config), validate).ok, true)
      assert.match(describeSettings(hold.config.guilds[guildId]), /Filter caps: on/)
      assert.match(describeSettings(hold.config.guilds[guildId]), /Join guard: on/)
      assert.throws(() => setFilterEnabled(example, guildId, 'softban', true), /Unknown filter/)
      assert.throws(() => setRaidHold(example, guildId, { type: 'role' }), /snowflake/)
      assert.throws(() => setJoinGuard(example, guildId, { joins: 1 }), /2 to 100/)
    } finally {
      store.close()
      dir.remove()
    }
  })

  test('the settings command writes dmOnAction through the config store', async () => {
    const { dir, store } = openStore()
    try {
      const guild = {
        id: guildId,
        channels: { cache: new Map(), fetch: async () => null },
      }
      const interaction = {
        guild,
        user: { id: 'mod', tag: 'Mod#0001' },
        options: {
          getSubcommand: () => 'dm',
          getBoolean: () => false,
          getString: () => null,
          getInteger: () => null,
          getChannel: () => null,
          getRole: () => null,
        },
      }
      const reply = await handlers.settings(interaction, { configStore: store })
      assert.match(reply, /DM on action is off/)
      assert.equal(store.get().guilds[guildId].dmOnAction, false)
      assert.equal(store.get().guilds[guildId].wordFilter.enabled, false)
    } finally {
      store.close()
      dir.remove()
    }
  })

  test('modlog refuses a channel the bot cannot post in', async () => {
    const { dir, store } = openStore()
    try {
      const before = store.get().guilds[guildId].modLogChannelId
      const channel = {
        id: '555555555555555555',
        name: 'logs',
        permissionsFor: () => ({ has: () => false }),
      }
      const interaction = {
        guild: {
          id: guildId,
          members: { me: { id: 'bot', roles: { highest: { name: 'ModBot' } } } },
          channels: { cache: new Map() },
        },
        user: { id: 'mod', tag: 'Mod#0001' },
        options: {
          getSubcommand: () => 'modlog',
          getBoolean: () => false,
          getString: () => null,
          getInteger: () => null,
          getChannel: () => channel,
          getRole: () => null,
        },
      }
      const reply = await handlers.settings(interaction, { configStore: store })
      assert.equal(
        reply,
        "I can't see or post in #logs. Give ModBot View Channel, Send Messages, and Embed Links there.",
      )
      assert.equal(store.get().guilds[guildId].modLogChannelId, before)
    } finally {
      store.close()
      dir.remove()
    }
  })
})
