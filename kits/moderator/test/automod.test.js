import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { GatewayIntentBits, Partials } from 'discord.js'
import {
  applyMessageActions,
  automodPunishmentBlock,
  combineHits,
  planPunishment,
} from '../src/automod/actions.js'
import { caps } from '../src/automod/caps.js'
import { createAutomod } from '../src/automod/index.js'
import { invites } from '../src/automod/invites.js'
import { mentions } from '../src/automod/mentions.js'
import { createSpamTracker } from '../src/automod/spam.js'
import { word } from '../src/automod/word.js'
import { handleAutoMod, handleMessageUpdate } from '../src/automod/run.js'
import { clientOptions } from '../src/index.js'
import { createCaseStore } from '../src/cases.js'
import { FILTER_KEYS } from '../src/settings.js'
import { defaultGuildSettings } from '../src/settings.js'
import { tempDir } from './helpers.js'

const guildId = '111111111111111111'

function message(content, extra = {}) {
  return {
    content,
    guild: { id: guildId },
    channel: { id: '333333333333333333' },
    channelId: '333333333333333333',
    author: { id: 'user', bot: false, tag: 'User#0001' },
    member: { roles: { cache: new Map() } },
    ...extra,
  }
}

function enable(settings, rule, patch = {}) {
  const filter = settings[FILTER_KEYS[rule]]
  Object.assign(filter, { enabled: true, ...patch })
  return settings
}

describe('auto-mod rules', () => {
  test('registers one check per rule and keeps word and link matching', () => {
    const automod = createAutomod()
    assert.deepEqual(
      automod.rules.map((rule) => rule.key),
      Object.values(FILTER_KEYS),
    )
    assert.equal(word(message('classic class'), { enabled: true, match: 'word', words: ['ass'] }), null)
    assert.equal(word(message('classic class'), { enabled: true, match: 'contains', words: ['ass'] }).detail, 'ass')
    const settings = enable(defaultGuildSettings(), 'word', { words: ['spam'] })
    enable(settings, 'links', { mode: 'blocklist', domains: ['evil.com'] })
    const both = automod.evaluate(message('this is spam https://evil.com'), settings)
    assert.deepEqual(both.combined.rules, ['word', 'links'])
    assert.equal(automod.evaluate(message('https://evil.com'), settings).hits[0].rule, 'links')
    assert.equal(automod.evaluate(message('hello'), settings), null)
    assert.equal(automod.evaluate(message('spam'), null), null)
  })

  test('invites, mentions, and caps use their own thresholds', () => {
    const inviteRule = { enabled: true }
    assert.equal(invites(message('join discord.gg/abc'), inviteRule).detail, 'discord.gg')
    assert.equal(invites(message('https://discord.com/invite/abc'), inviteRule).detail, 'discord.com/invite')
    assert.equal(invites(message('https://discordapp.com/invite/abc'), inviteRule).detail, 'discordapp.com/invite')
    assert.equal(invites(message('https://discord.com/channels/1/2'), inviteRule), null)
    assert.equal(invites(message('https://discord.gg.evil.com/abc'), inviteRule), null)
    assert.equal(invites(message('discord.gg/abc'), { enabled: false }), null)

    const mentionRule = { enabled: true, maxMentions: 5 }
    const five = Array.from({ length: 5 }, (_, index) => `<@${String(10n ** 17n + BigInt(index))}>`).join(' ')
    const six = `${five} <@&${String(10n ** 17n + 9n)}>`
    assert.equal(mentions(message(five), mentionRule), null)
    assert.equal(mentions(message(six), mentionRule).detail, '6')
    const same = '1'.repeat(18)
    const other = '2'.repeat(18)
    assert.equal(mentions(message(`<@${same}> <@!${same}>`), { enabled: true, maxMentions: 1 }), null)
    assert.equal(mentions(message(`<@${same}> <@${other}>`), { enabled: true, maxMentions: 1 }).detail, '2')
    const cached = message('hello', {
      mentions: {
        users: new Map([['1'.repeat(18), {}], ['2'.repeat(18), {}]]),
        roles: new Map(),
      },
    })
    assert.equal(mentions(cached, { enabled: true, maxMentions: 1 }).detail, '2')
    assert.equal(mentions(message(`${five} @everyone`, { mentions: { everyone: true } }), mentionRule).detail, '6')
    assert.equal(mentions(message('@here'), { enabled: true, maxMentions: 0 }).detail, '1')
    assert.equal(mentions(message('ping', { mentions: { everyone: true } }), { enabled: true, maxMentions: 0 }).detail, '1')
    assert.equal(mentions(message('@everyone @here'), { enabled: true, maxMentions: 1 }).detail, '2')

    const capsRule = { enabled: true, percent: 70, minLength: 8 }
    assert.equal(caps(message('HELLO!!'), capsRule), null)
    assert.equal(caps(message('HELLO THERE'), capsRule).detail, '100%')
    assert.equal(caps(message('HELLO there'), capsRule), null)
    assert.equal(caps(message('12345678'), capsRule), null)
    assert.equal(caps(message('ÉÉÉÉÉÉÉÉ'), capsRule).detail, '100%')
    assert.equal(caps(message('éééééééé'), capsRule), null)
  })

  test('spam counts a sliding window per member and ignores disabled checks', () => {
    const tracker = createSpamTracker()
    const rule = { enabled: true, threshold: 5, windowSeconds: 5 }
    const base = {
      guild: { id: 'g' },
      channel: { id: 'c' },
      author: { id: 'u' },
    }
    for (let stamp = 0; stamp < 4; stamp += 1) {
      assert.equal(tracker.hit({ ...base, createdTimestamp: stamp * 1000 }, rule, stamp * 1000), null)
    }
    assert.equal(tracker.hit(base, rule, 4000).rule, 'spam')
    assert.equal(tracker.hit({ ...base, author: { id: 'other' } }, rule, 4100), null)
    assert.equal(tracker.hit({ ...base, channel: { id: 'other' } }, rule, 4200), null)
    assert.equal(tracker.hit(base, { ...rule, enabled: false }, 4300), null)
    const later = createSpamTracker()
    later.hit(base, rule, 0)
    assert.equal(later.hit(base, rule, 5000), null)
    const idle = createSpamTracker()
    const person = (id) => ({ guild: { id: 'g' }, channel: { id: 'c' }, author: { id } })
    idle.hit(person('idle'), rule, 0)
    assert.equal(idle.size(), 1)
    idle.hit(person('active'), rule, 5000)
    assert.equal(idle.size(), 1)
    const disabled = createSpamTracker()
    disabled.hit(person('idle'), rule, 0)
    assert.equal(disabled.hit(person('idle'), { ...rule, enabled: false }, 5000), null)
    assert.equal(disabled.size(), 0)
  })

  test('exemptions, edits, and combined actions', () => {
    const automod = createAutomod()
    const settings = defaultGuildSettings()
    enable(settings, 'word', { words: ['spam'], actions: ['delete', 'warn'], timeoutMinutes: 10 })
    enable(settings, 'caps', { actions: ['delete', 'timeout'], timeoutMinutes: 30 })
    const roleId = '444444444444444444'
    const channelId = '333333333333333333'
    const noisy = message('SPAM SPAM', {
      member: { roles: { cache: new Map([[roleId, {}]]) } },
    })
    settings.exemptRoleIds = [roleId]
    assert.equal(automod.evaluate(noisy, settings), null)
    settings.exemptRoleIds = []
    settings.wordFilter.exemptChannelIds = [channelId]
    const hit = automod.evaluate(noisy, settings)
    assert.deepEqual(hit.combined.rules, ['caps'])
    settings.wordFilter.exemptChannelIds = []
    settings.exemptChannelIds = [channelId]
    assert.equal(automod.evaluate(noisy, settings), null)
    settings.exemptChannelIds = []
    const parent = message('SPAM SPAM', { channel: { id: 'thread', parentId: channelId }, channelId: 'thread' })
    settings.exemptChannelIds = [channelId]
    assert.equal(automod.evaluate(parent, settings), null)
    settings.exemptChannelIds = []

    const combined = automod.evaluate(message('SPAM SPAM'), settings)
    assert.equal(combined.combined.delete, true)
    assert.equal(combined.combined.warn, true)
    assert.equal(combined.combined.timeoutMinutes, 30)
    assert.deepEqual(combined.combined.rules, ['word', 'caps'])
    const merged = combineHits([
      { rule: 'word', actions: { delete: true, warn: true, timeoutMinutes: 10 } },
      { rule: 'caps', actions: { delete: true, warn: false, timeoutMinutes: 60 } },
    ])
    assert.equal(merged.timeoutMinutes, 60)
    assert.equal(merged.warn, true)
    assert.equal(merged.delete, true)

    const editedWord = automod.evaluate(message('spam here'), settings, { edited: true })
    assert.equal(editedWord.hits.some((hit) => hit.rule === 'word'), true)
    enable(settings, 'spam', { threshold: 2, windowSeconds: 10, actions: ['delete', 'timeout'], timeoutMinutes: 60 })
    const spamMessage = message('hello', { createdTimestamp: 1000, author: { id: 'spammer', bot: false, tag: 'S' } })
    assert.equal(automod.evaluate(spamMessage, settings), null)
    assert.equal(automod.evaluate({ ...spamMessage, createdTimestamp: 2000 }, settings).combined.rules.includes('spam'), true)
    const before = automod.evaluate({ ...spamMessage, createdTimestamp: 3000 }, settings, { edited: true })
    assert.equal(before?.combined.rules.includes('spam') ?? false, false)
    assert.equal(automod.evaluate(message('spam', { author: { id: 'bot', bot: true } }), settings), null)
  })

  test('hierarchy blocks auto-mod warn and timeout and still deletes', async () => {
    const blocked = planPunishment(
      { delete: true, warn: true, timeoutMinutes: 10, rules: ['word'] },
      'owner',
    )
    assert.equal(blocked.warn, false)
    assert.equal(blocked.timeoutMinutes, null)
    assert.equal(blocked.delete, true)
    const me = { id: 'bot', roles: { highest: { position: 10 } } }
    assert.equal(automodPunishmentBlock({
      member: { id: 'owner', roles: { highest: { position: 1 } } },
      me,
      ownerId: 'owner',
    }), 'owner')
    assert.equal(automodPunishmentBlock({
      member: { id: 'user', roles: { highest: { position: 10 } } },
      me,
      ownerId: 'owner',
    }), 'bot_hierarchy')
    assert.equal(automodPunishmentBlock({
      member: { id: 'user', roles: { highest: { position: 2 } } },
      me,
      ownerId: 'owner',
    }), null)

    const calls = []
    await applyMessageActions({
      deletable: true,
      delete: async () => calls.push('delete'),
      member: { timeout: async (ms) => calls.push(['timeout', ms]) },
    }, blocked, 'reason')
    assert.deepEqual(calls, ['delete'])

    const dir = tempDir()
    try {
      const cases = createCaseStore({ filePath: dir.path('cases.json') })
      const settings = enable(defaultGuildSettings(), 'word', {
        words: ['spam'],
        actions: ['delete', 'warn', 'timeout'],
        timeoutMinutes: 5,
      })
      const deleted = []
      const config = { get: () => ({ guilds: { [guildId]: settings } }) }
      const ownerMessage = {
        content: 'spam',
        guild: {
          id: guildId,
          name: 'Server',
          ownerId: 'owner',
          members: { me },
          channels: { cache: new Map() },
        },
        author: { id: 'owner', bot: false, tag: 'Owner#0001', send: async () => deleted.push('dm') },
        member: { id: 'owner', roles: { highest: { position: 1 } }, timeout: async () => deleted.push('timeout') },
        channelId: '333333333333333333',
        deletable: true,
        delete: async () => deleted.push('delete'),
      }
      const outcome = await handleAutoMod(ownerMessage, {
        automod: createAutomod(),
        cases,
        config,
      })
      assert.deepEqual(deleted, ['delete'])
      assert.equal(outcome.entry.type, 'automod')
      assert.equal(outcome.entry.extras.block, 'owner')
      assert.equal(cases.warnings(guildId, 'owner').length, 0)
    } finally {
      dir.remove()
    }
  })

  test('the client loads uncached messages and a partial edit is evaluated', async () => {
    assert.deepEqual(clientOptions.partials, [Partials.Message, Partials.Channel])
    assert.deepEqual(clientOptions.intents, [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
      GatewayIntentBits.GuildMembers,
    ])
    const dir = tempDir()
    try {
      const cases = createCaseStore({ filePath: dir.path('cases.json') })
      const settings = enable(defaultGuildSettings(), 'word', { words: ['spam'], actions: ['delete'] })
      const config = { get: () => ({ guilds: { [guildId]: settings } }) }
      const deleted = []
      const full = {
        content: 'spam',
        guild: {
          id: guildId,
          name: 'Server',
          ownerId: 'owner',
          members: { me: { id: 'bot', roles: { highest: { position: 10 } } } },
          channels: { cache: new Map() },
        },
        author: { id: 'user', bot: false, tag: 'User#0001' },
        member: { id: 'user', roles: { cache: new Map(), highest: { position: 1 } } },
        channelId: '333333333333333333',
        deletable: true,
        delete: async () => deleted.push('delete'),
      }
      const outcome = await handleMessageUpdate({}, {
        partial: true,
        content: null,
        author: null,
        fetch: async () => full,
      }, { automod: createAutomod(), cases, config })
      assert.deepEqual(deleted, ['delete'])
      assert.equal(outcome.entry.type, 'automod')
      const unchanged = await handleMessageUpdate({ content: 'spam' }, { ...full, partial: false }, {
        automod: createAutomod(),
        cases,
        config,
      })
      assert.equal(unchanged, null)
      const missing = await handleMessageUpdate({}, {
        partial: true,
        fetch: async () => {
          const error = new Error('Unknown Message')
          error.code = 10008
          throw error
        },
      }, { automod: createAutomod(), cases, config })
      assert.equal(missing, null)
    } finally {
      dir.remove()
    }
  })

  test('a partial new message is fetched before auto-mod', async () => {
    const dir = tempDir()
    try {
      const cases = createCaseStore({ filePath: dir.path('cases.json') })
      const settings = enable(defaultGuildSettings(), 'word', { words: ['spam'], actions: ['delete'] })
      const deleted = []
      const full = {
        content: 'spam',
        guild: {
          id: guildId,
          name: 'Server',
          ownerId: 'owner',
          members: { me: { id: 'bot', roles: { highest: { position: 10 } } } },
          channels: { cache: new Map() },
        },
        author: { id: 'user', bot: false, tag: 'User#0001' },
        member: { id: 'user', roles: { cache: new Map(), highest: { position: 1 } } },
        channelId: '333333333333333333',
        deletable: true,
        delete: async () => deleted.push('delete'),
      }
      const outcome = await handleAutoMod({
        partial: true,
        content: null,
        author: null,
        fetch: async () => full,
      }, {
        automod: createAutomod(),
        cases,
        config: { get: () => ({ guilds: { [guildId]: settings } }) },
      })
      assert.deepEqual(deleted, ['delete'])
      assert.equal(outcome.entry.type, 'automod')
      const gone = await handleAutoMod({
        partial: true,
        fetch: async () => {
          const error = new Error('Unknown Message')
          error.code = 10008
          throw error
        },
      }, {
        automod: createAutomod(),
        cases,
        config: { get: () => ({ guilds: { [guildId]: settings } }) },
      })
      assert.equal(gone, null)
    } finally {
      dir.remove()
    }
  })

  test('a missing member is fetched before role exemptions are applied', async () => {
    const dir = tempDir()
    try {
      const cases = createCaseStore({ filePath: dir.path('cases.json') })
      const roleId = '444444444444444444'
      const settings = enable(defaultGuildSettings(), 'word', { words: ['spam'], actions: ['delete'] })
      settings.exemptRoleIds = [roleId]
      const deleted = []
      let fetched = false
      const outcome = await handleAutoMod({
        content: 'spam',
        guild: {
          id: guildId,
          name: 'Server',
          ownerId: 'owner',
          members: {
            me: { id: 'bot', roles: { highest: { position: 10 } } },
            fetch: async () => {
              fetched = true
              return {
                id: 'user',
                roles: { cache: new Map([[roleId, {}]]), highest: { position: 1 } },
              }
            },
          },
          channels: { cache: new Map() },
        },
        author: { id: 'user', bot: false, tag: 'User#0001' },
        channelId: '333333333333333333',
        deletable: true,
        delete: async () => deleted.push('delete'),
      }, {
        automod: createAutomod(),
        cases,
        config: { get: () => ({ guilds: { [guildId]: settings } }) },
      })
      assert.equal(fetched, true)
      assert.equal(outcome, null)
      assert.deepEqual(deleted, [])
      assert.equal(cases.list(guildId).total, 0)
    } finally {
      dir.remove()
    }
  })
})
