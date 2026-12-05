import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { buildLogEmbed, buildLogText, sendModLog } from '../src/log.js'

const entry = {
  caseId: 4,
  action: 'ban',
  targetId: 'user',
  targetTag: 'User#0001',
  moderatorId: 'mod',
  moderatorTag: 'Mod#0001',
  reason: 'spam',
  timestamp: '2026-12-01T00:00:00.000Z',
  extras: { deleteDays: 1 },
  dmFailed: true,
}

describe('mod log', () => {
  test('embed and plain text include the case, and embeds fall back to text', async () => {
    const embed = buildLogEmbed(entry)
    assert.equal(embed.title, 'Case 4')
    assert.equal(embed.fields.find((field) => field.name === 'Action').value, 'ban')
    assert.match(embed.fields.find((field) => field.name === 'Reason').value, /spam/)
    assert.match(embed.fields.find((field) => field.name === 'Details').value, /DM failed/)
    assert.match(buildLogText(entry), /case 4: ban/)
    const sent = []
    const channel = {
      isTextBased: () => true,
      async send(payload) {
        sent.push(payload)
        if (payload?.embeds) throw new Error('missing embed permission')
      },
    }
    const guild = {
      channels: {
        cache: new Map([['222222222222222222', channel]]),
        fetch: async () => null,
      },
    }
    await sendModLog(guild, { modLogChannelId: '222222222222222222' }, entry)
    assert.equal(sent.length, 2)
    assert.equal(typeof sent[1], 'string')
    assert.match(sent[1], /case 4/)
    await sendModLog(guild, { modLogChannelId: null }, entry)
    assert.equal(sent.length, 2)
  })

  test('a missing-access error names the channel and the log permissions', async () => {
    const channel = {
      name: 'mod-log',
      isTextBased: () => true,
      async send() {
        const error = new Error('Missing Access')
        error.code = 50001
        throw error
      },
    }
    const note = await sendModLog({
      channels: { cache: new Map([['222222222222222222', channel]]), fetch: async () => null },
    }, { modLogChannelId: '222222222222222222' }, entry)
    assert.equal(
      note,
      "I can't see or post in #mod-log. Give my role View Channel, Send Messages, and Embed Links there.",
    )
  })

  test('missing Embed Links posts plain text and notes that', async () => {
    const sent = []
    const channel = {
      name: 'mod-log',
      isTextBased: () => true,
      async send(payload) {
        sent.push(payload)
        if (payload?.embeds) {
          const error = new Error('Missing Permissions')
          error.code = 50013
          throw error
        }
      },
    }
    const note = await sendModLog({
      channels: { cache: new Map([['222222222222222222', channel]]), fetch: async () => null },
    }, { modLogChannelId: '222222222222222222' }, entry)
    assert.equal(sent.length, 2)
    assert.equal(typeof sent[1], 'string')
    assert.match(sent[1], /case 4/)
    assert.equal(
      note,
      'Embed Links is missing in #mod-log, so the log was plain text. Give my role Embed Links there.',
    )
  })
})
