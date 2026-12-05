import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { PermissionFlagsBits } from 'discord.js'
import { commandData } from '../src/commands.js'

describe('moderator commands', () => {
  test('sets moderation permissions and never Administrator', () => {
    const commands = commandData()
    assert.deepEqual(
      commands.map((command) => command.name),
      [
        'warn', 'warnings', 'case', 'cases', 'unwarn',
        'timeout', 'untimeout', 'kick', 'ban', 'unban',
        'purge', 'lock', 'unlock', 'slowmode', 'raid', 'settings',
      ],
    )
    assert.equal(commands.some((command) => command.name === 'softban'), false)
    const byName = Object.fromEntries(commands.map((command) => [command.name, command]))
    const moderate = PermissionFlagsBits.ModerateMembers
    const expected = {
      warn: moderate,
      warnings: moderate,
      case: moderate,
      cases: moderate,
      unwarn: moderate,
      timeout: moderate,
      untimeout: moderate,
      kick: PermissionFlagsBits.KickMembers,
      ban: PermissionFlagsBits.BanMembers,
      unban: PermissionFlagsBits.BanMembers,
      purge: PermissionFlagsBits.ManageMessages,
      lock: PermissionFlagsBits.ManageChannels,
      unlock: PermissionFlagsBits.ManageChannels,
      slowmode: PermissionFlagsBits.ManageChannels,
      raid: moderate,
      settings: PermissionFlagsBits.ManageGuild,
    }
    for (const [name, bits] of Object.entries(expected)) {
      const command = byName[name]
      const permissions = BigInt(command.default_member_permissions)
      assert.equal(permissions, bits, name)
      assert.equal(command.dm_permission, false, name)
      assert.equal((permissions & PermissionFlagsBits.Administrator) === 0n, true, name)
      if (name !== 'settings') {
        assert.equal((permissions & PermissionFlagsBits.ManageGuild) === 0n, true, name)
      }
    }
    const subs = byName.settings.options.map((option) => option.name)
    assert.deepEqual(subs, [
      'view', 'modlog', 'filter', 'exempt-role', 'exempt-channel', 'dm',
      'raid-channel', 'raid-slowmode', 'raid-hold', 'joinguard',
    ])
    assert.equal(subs.includes('warnthreshold'), false)
    const slowmode = byName.slowmode.options.find((option) => option.name === 'seconds')
    assert.equal(slowmode.min_value, 0)
    assert.equal(slowmode.max_value, 21600)
    const unbanUser = byName.unban.options.find((option) => option.name === 'user')
    assert.equal(unbanUser.type, 3)
    assert.equal(unbanUser.min_length, 17)
    assert.equal(unbanUser.max_length, 20)
  })

  test('stays inside Discord command payload limits', () => {
    const commands = commandData()
    assert.ok(commands.length <= 100)
    for (const command of commands) assertCommandNode(command, command.name)
  })
})

function assertCommandNode(node, label) {
  assert.ok(node.name.length >= 1 && node.name.length <= 32, label)
  assert.match(node.name, /^[\w-]{1,32}$/, label)
  if (node.description != null) {
    assert.ok(node.description.length >= 1 && node.description.length <= 100, `${label} description`)
  }
  const options = node.options ?? []
  assert.ok(options.length <= 25, `${label} options`)
  const subcommands = options.filter((option) => option.type === 1 || option.type === 2)
  assert.ok(subcommands.length <= 25, `${label} subcommands`)
  for (const option of options) {
    const choices = option.choices ?? []
    assert.ok(choices.length <= 25, `${label} ${option.name} choices`)
    for (const choice of choices) {
      assert.ok(choice.name.length >= 1 && choice.name.length <= 100, choice.name)
    }
    assertCommandNode(option, `${label} ${option.name}`)
  }
}
