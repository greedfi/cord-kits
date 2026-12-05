import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  activeWarnings,
  addCase,
  clearWarnings,
  createCaseStore,
  formatCase,
  formatWarnings,
  getCase,
  listCases,
  migrateWarnings,
  revokeWarning,
} from '../src/cases.js'
import { tempDir } from './helpers.js'

describe('cases', () => {
  test('ids are per guild and reasons are required and truncated', () => {
    let data = {}
    const first = addCase(data, {
      guildId: 'g',
      type: 'warn',
      targetId: 'u',
      moderatorId: 'm',
      reason: 'spam',
      timestamp: 't1',
    })
    assert.equal(first.entry.id, 1)
    assert.equal(first.entry.active, true)
    const second = addCase(first.data, {
      guildId: 'g',
      type: 'kick',
      targetId: 'u',
      moderatorId: 'm',
      reason: 'x'.repeat(600),
      timestamp: 't2',
    })
    assert.equal(second.entry.id, 2)
    assert.equal(second.entry.reason.length, 512)
    assert.equal(second.entry.active, undefined)
    const other = addCase(second.data, {
      guildId: 'g2',
      type: 'warn',
      targetId: 'u',
      moderatorId: 'm',
      reason: 'other',
      timestamp: 't3',
    })
    assert.equal(other.entry.id, 1)
    assert.equal(activeWarnings(other.data, 'g', 'u').length, 1)
    assert.throws(() => addCase(data, {
      guildId: 'g',
      type: 'warn',
      targetId: 'u',
      moderatorId: 'm',
      reason: '   ',
    }), /reason/)
  })

  test('migrates warnings.json once and keeps the old ids', () => {
    const warnings = {
      g: [
        { id: 2, userId: 'u', moderatorId: 'm', reason: 'first', at: 't1' },
        { id: 5, userId: 'u', moderatorId: 'm', reason: 'second', at: 't2' },
      ],
      g2: [
        { id: 1, userId: 'other', moderatorId: 'm', reason: 'elsewhere', at: 't3' },
      ],
    }
    const migrated = migrateWarnings(warnings)
    assert.equal(migrated.g[0].id, 2)
    assert.equal(migrated.g[0].type, 'warn')
    assert.equal(migrated.g[0].targetId, 'u')
    assert.equal(migrated.g[0].timestamp, 't1')
    assert.equal(migrated.g[1].id, 5)
    assert.deepEqual(activeWarnings(migrated, 'g', 'u').map((entry) => entry.id), [2, 5])

    const dir = tempDir()
    try {
      const warningsPath = dir.path('warnings.json')
      const filePath = dir.path('cases.json')
      writeFileSync(warningsPath, `${JSON.stringify(warnings)}\n`)
      const store = createCaseStore({ filePath, warningsPath })
      assert.equal(store.warnings('g', 'u').length, 2)
      assert.equal(store.get('g', 5).reason, 'second')
      const added = store.add({
        guildId: 'g',
        type: 'ban',
        targetId: 'u',
        moderatorId: 'm',
        reason: 'next',
        timestamp: 't4',
      })
      assert.equal(added.id, 6)
      assert.equal(readFileSync(warningsPath, 'utf8').includes('first'), true)
      const again = createCaseStore({ filePath, warningsPath })
      assert.equal(again.list('g').total, 3)
      assert.equal(again.warnings('g', 'u').length, 2)
    } finally {
      dir.remove()
    }
  })

  test('unwarn and clear keep history and drop active warnings', () => {
    let data = {}
    data = addCase(data, {
      guildId: 'g', type: 'warn', targetId: 'u', moderatorId: 'm', reason: 'one', timestamp: 't1',
    }).data
    data = addCase(data, {
      guildId: 'g', type: 'warn', targetId: 'u', moderatorId: 'automod', reason: 'two', timestamp: 't2',
    }).data
    data = addCase(data, {
      guildId: 'g', type: 'warn', targetId: 'other', moderatorId: 'm', reason: 'keep', timestamp: 't3',
    }).data
    const revoked = revokeWarning(data, 'g', 1, 'u')
    assert.equal(revoked.entry.active, false)
    assert.equal(getCase(revoked.data, 'g', 1).reason, 'one')
    assert.equal(activeWarnings(revoked.data, 'g', 'u').length, 1)
    assert.throws(() => revokeWarning(revoked.data, 'g', 1, 'u'), /already removed/)
    assert.throws(() => revokeWarning(revoked.data, 'g', 3, 'u'), /not found/)
    const cleared = clearWarnings(revoked.data, 'g', 'u')
    assert.equal(cleared.removed.length, 1)
    assert.equal(activeWarnings(cleared.data, 'g', 'u').length, 0)
    assert.equal(activeWarnings(cleared.data, 'g', 'other').length, 1)
    const recent = listCases(cleared.data, 'g', { userId: 'u', limit: 10 })
    assert.equal(recent.total, 2)
    assert.equal(recent.entries[0].id, 2)
    assert.match(formatCase(getCase(cleared.data, 'g', 1)), /Active: no/)
    assert.match(formatWarnings('User', activeWarnings(data, 'g', 'u')), /#1 · 1/)
    assert.throws(() => clearWarnings(cleared.data, 'g', 'u'), /no warnings/)
  })

  test('a corrupt cases file stops startup and is not replaced or migrated', () => {
    const dir = tempDir()
    try {
      const filePath = dir.path('cases.json')
      const warningsPath = dir.path('warnings.json')
      writeFileSync(filePath, '{')
      writeFileSync(warningsPath, JSON.stringify({
        g: [{ id: 1, userId: 'u', moderatorId: 'm', reason: 'keep', at: 't' }],
      }))
      assert.throws(() => createCaseStore({ filePath, warningsPath }), /cases\.json/)
      assert.equal(readFileSync(filePath, 'utf8'), '{')
      assert.match(readFileSync(warningsPath, 'utf8'), /keep/)
    } finally {
      dir.remove()
    }
  })

  test('a corrupt warnings file is left in place and cases start empty', () => {
    const dir = tempDir()
    try {
      const filePath = dir.path('cases.json')
      const warningsPath = dir.path('warnings.json')
      writeFileSync(warningsPath, '{')
      const store = createCaseStore({ filePath, warningsPath })
      assert.equal(store.list('g').total, 0)
      assert.equal(readFileSync(warningsPath, 'utf8'), '{')
      assert.equal(existsSync(filePath), false)
    } finally {
      dir.remove()
    }
  })
})
