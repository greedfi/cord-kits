import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { PermissionFlagsBits } from 'discord.js'
import { BOT_PERMISSION_NAMES, BOT_PERMISSIONS, inviteUrl } from '../src/permissions.js'

describe('moderator permissions', () => {
  test('invite bits match discord.js and exclude Administrator', () => {
    let expected = 0n
    for (const name of BOT_PERMISSION_NAMES) {
      expected |= PermissionFlagsBits[name]
    }
    assert.equal(BOT_PERMISSIONS, expected)
    assert.equal(BOT_PERMISSIONS, 1477737278550n)
    assert.equal(
      BOT_PERMISSIONS,
      1099780156438n
        | PermissionFlagsBits.AddReactions
        | PermissionFlagsBits.CreatePublicThreads
        | PermissionFlagsBits.CreatePrivateThreads
        | PermissionFlagsBits.SendMessagesInThreads,
    )
    assert.equal(BOT_PERMISSIONS, 1099780140054n + PermissionFlagsBits.EmbedLinks
      | PermissionFlagsBits.AddReactions
      | PermissionFlagsBits.CreatePublicThreads
      | PermissionFlagsBits.CreatePrivateThreads
      | PermissionFlagsBits.SendMessagesInThreads)
    assert.equal(PermissionFlagsBits.EmbedLinks, 16384n)
    assert.equal((BOT_PERMISSIONS & PermissionFlagsBits.Administrator) === 0n, true)
    assert.equal((BOT_PERMISSIONS & PermissionFlagsBits.ManageGuild) === 0n, true)
    assert.equal((BOT_PERMISSIONS & PermissionFlagsBits.EmbedLinks) === PermissionFlagsBits.EmbedLinks, true)
    assert.equal(BOT_PERMISSION_NAMES.includes('Administrator'), false)
    assert.equal(BOT_PERMISSION_NAMES.includes('ManageGuild'), false)
    assert.equal(BOT_PERMISSION_NAMES.includes('EmbedLinks'), true)
    assert.equal(
      inviteUrl('<CLIENT_ID>'),
      'https://discord.com/oauth2/authorize?client_id=<CLIENT_ID>&scope=bot%20applications.commands&permissions=1477737278550',
    )
  })

  test('kit and root READMEs document the invite and intents', () => {
    const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8')
    const root = readFileSync(new URL('../../../README.md', import.meta.url), 'utf8')
    const url = inviteUrl('<CLIENT_ID>')
    assert.ok(readme.includes(url))
    assert.ok(root.includes(url))
    for (const intent of ['Guilds', 'GuildMessages', 'MessageContent', 'GuildMembers']) {
      assert.match(readme, new RegExp(intent))
      assert.match(root, new RegExp(intent))
    }
    assert.match(readme, /1477737278550/)
    assert.match(root, /1477737278550/)
    assert.doesNotMatch(readme, /1099780140054/)
    assert.doesNotMatch(root, /1099780140054/)
    assert.match(readme, /starting point/i)
    assert.match(readme, /Customize or add a rule/)
    assert.match(readme, /warnings\.json/)
    assert.match(readme, /cases\.json/)
    assert.match(readme, /Manage Guild is not included/)
  })
})
