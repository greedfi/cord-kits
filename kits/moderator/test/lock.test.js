import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { PermissionFlagsBits } from 'discord.js'
import {
  LOCK_NAMES,
  applyLockBits,
  captureOverwrite,
  createLockStore,
  lockOverwriteOptions,
  restoreOverwriteOptions,
} from '../src/lock.js'
import { tempDir } from './helpers.js'

describe('lock snapshots', () => {
  test('deny bits cover send, reactions, and threads and never Administrator', () => {
    const options = lockOverwriteOptions()
    assert.equal(options.SendMessages, false)
    assert.equal(options.AddReactions, false)
    assert.equal(options.CreatePublicThreads, false)
    assert.equal(options.CreatePrivateThreads, false)
    assert.equal(options.SendMessagesInThreads, false)
    assert.equal(Object.hasOwn(options, 'Administrator'), false)
    assert.deepEqual(LOCK_NAMES.includes('Administrator'), false)
    const snapshot = captureOverwrite({
      allow: { bitfield: PermissionFlagsBits.ViewChannel | PermissionFlagsBits.SendMessages },
      deny: { bitfield: 0n },
    })
    const locked = applyLockBits(snapshot)
    assert.equal((BigInt(locked.allow) & PermissionFlagsBits.ViewChannel) === PermissionFlagsBits.ViewChannel, true)
    assert.equal((BigInt(locked.allow) & PermissionFlagsBits.SendMessages) === 0n, true)
    for (const name of LOCK_NAMES) {
      assert.equal((BigInt(locked.deny) & PermissionFlagsBits[name]) === PermissionFlagsBits[name], true, name)
    }
    const restored = restoreOverwriteOptions(snapshot)
    assert.equal(restored.ViewChannel, true)
    assert.equal(restored.SendMessages, true)
    assert.equal(restored.AddReactions, null)
    assert.equal(restored.Administrator, null)
    assert.deepEqual(captureOverwrite(null), { existed: false, allow: '0', deny: '0' })
  })

  test('the store keeps the first snapshot across a restart', () => {
    const dir = tempDir()
    try {
      const filePath = dir.path('lock-snapshots.json')
      const store = createLockStore({ filePath })
      const snapshot = { existed: true, allow: '1024', deny: '0' }
      assert.equal(store.save('g', 'c', snapshot).created, true)
      assert.equal(store.save('g', 'c', { existed: false, allow: '9', deny: '9' }).created, false)
      assert.equal(store.get('g', 'c').allow, '1024')
      const again = createLockStore({ filePath })
      assert.equal(again.get('g', 'c').deny, '0')
      again.remove('g', 'c')
      assert.equal(again.get('g', 'c'), null)
      assert.deepEqual(JSON.parse(readFileSync(filePath, 'utf8')), {})
    } finally {
      dir.remove()
    }
  })
})
