import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { configuredSeconds, redact, requestChannelEnabled } from '../src/env.js'

describe('env', () => {
  test('redacts the bot token, the SoundCloud id, and client_id query values', () => {
    const previousToken = process.env.DISCORD_BOT_TOKEN
    const previousId = process.env.SOUNDCLOUD_CLIENT_ID
    process.env.DISCORD_BOT_TOKEN = 'secret-token'
    process.env.SOUNDCLOUD_CLIENT_ID = 'a'.repeat(32)
    try {
      const line = redact(`token secret-token id ${'a'.repeat(32)} https://api.example/x?client_id=${'b'.repeat(32)}&ok=1`)
      assert.equal(line.includes('secret-token'), false)
      assert.equal(line.includes('a'.repeat(32)), false)
      assert.equal(line.includes('b'.repeat(32)), false)
      assert.match(line, /client_id=\[redacted\]/)
    } finally {
      if (previousToken === undefined) delete process.env.DISCORD_BOT_TOKEN
      else process.env.DISCORD_BOT_TOKEN = previousToken
      if (previousId === undefined) delete process.env.SOUNDCLOUD_CLIENT_ID
      else process.env.SOUNDCLOUD_CLIENT_ID = previousId
    }
  })

  test('timeouts use the env value, then config, then the default', () => {
    assert.equal(configuredSeconds({ env: {}, name: 'ALONE_TIMEOUT_SECONDS', configured: undefined, fallback: 120 }), 120)
    assert.equal(configuredSeconds({ env: {}, name: 'ALONE_TIMEOUT_SECONDS', configured: 30, fallback: 120 }), 30)
    assert.equal(configuredSeconds({
      env: { ALONE_TIMEOUT_SECONDS: '45' },
      name: 'ALONE_TIMEOUT_SECONDS',
      configured: 30,
      fallback: 120,
    }), 45)
    assert.equal(configuredSeconds({
      env: { STATUS_DELETE_SECONDS: '0' },
      name: 'STATUS_DELETE_SECONDS',
      configured: 10,
      fallback: 10,
    }), 0)
    assert.equal(configuredSeconds({
      env: { STATUS_DELETE_SECONDS: 'nope' },
      name: 'STATUS_DELETE_SECONDS',
      configured: 10,
      fallback: 10,
    }), 10)
  })

  test('the request channel flag is opt-in', () => {
    assert.equal(requestChannelEnabled({}), false)
    assert.equal(requestChannelEnabled({ ENABLE_REQUEST_CHANNEL: 'true' }), true)
    assert.equal(requestChannelEnabled({ ENABLE_REQUEST_CHANNEL: '1' }), true)
    assert.equal(requestChannelEnabled({ ENABLE_REQUEST_CHANNEL: 'false' }), false)
  })
})
