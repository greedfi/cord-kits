import fs from 'node:fs'
import { readJson, writeJsonAtomic } from './json-file.js'
import { clip } from './text.js'

function guildCases(data, guildId) {
  const guild = data[guildId]
  return Array.isArray(guild) ? guild : []
}

function requireReason(reason) {
  const value = String(reason ?? '').trim().slice(0, 512)
  if (!value) throw new Error('Case reason is required.')
  return value
}

export function migrateWarnings(warnings) {
  if (!warnings || typeof warnings !== 'object' || Array.isArray(warnings)) {
    throw new Error('Warning store is not a JSON object.')
  }
  const data = {}
  for (const [guildId, list] of Object.entries(warnings)) {
    if (!Array.isArray(list)) continue
    const cases = []
    for (const item of list) {
      if (!item || typeof item !== 'object') continue
      const id = Number(item.id)
      if (!Number.isInteger(id) || id < 1) continue
      const reason = String(item.reason ?? '').trim().slice(0, 512)
      if (!reason || !item.userId) continue
      cases.push({
        id,
        type: 'warn',
        guildId,
        targetId: String(item.userId),
        moderatorId: item.moderatorId ? String(item.moderatorId) : 'unknown',
        reason,
        timestamp: item.at ?? item.timestamp ?? new Date(0).toISOString(),
        extras: { migrated: true },
        active: true,
      })
    }
    if (cases.length > 0) data[guildId] = cases
  }
  return data
}

export function addCase(data, input) {
  const reason = requireReason(input.reason)
  const type = String(input.type ?? '').trim()
  if (!type) throw new Error('Case type is required.')
  if (!input.guildId) throw new Error('Case guild id is required.')
  if (!input.moderatorId) throw new Error('Case moderator is required.')
  const guild = [...guildCases(data, input.guildId)]
  const id = guild.reduce((max, entry) => Math.max(max, entry.id ?? 0), 0) + 1
  const entry = {
    id,
    type,
    guildId: input.guildId,
    targetId: input.targetId ?? null,
    moderatorId: String(input.moderatorId),
    reason,
    timestamp: input.timestamp ?? new Date().toISOString(),
    extras: { ...(input.extras ?? {}) },
  }
  if (type === 'warn') entry.active = true
  guild.push(entry)
  return { data: { ...data, [input.guildId]: guild }, entry }
}

export function activeWarnings(data, guildId, userId) {
  return guildCases(data, guildId).filter((entry) => (
    entry.type === 'warn' && entry.targetId === userId && entry.active !== false
  ))
}

export function getCase(data, guildId, id) {
  return guildCases(data, guildId).find((entry) => entry.id === id) ?? null
}

export function listCases(data, guildId, { userId, limit = 10 } = {}) {
  const guild = guildCases(data, guildId)
  const filtered = userId ? guild.filter((entry) => entry.targetId === userId) : guild
  const entries = limit > 0 ? filtered.slice(-limit).reverse() : []
  return { total: filtered.length, entries }
}

export function revokeWarning(data, guildId, caseId, userId) {
  const guild = guildCases(data, guildId)
  const current = guild.find((entry) => entry.id === caseId)
  if (!current || current.type !== 'warn' || current.targetId !== userId) {
    throw new Error('That warning was not found for this user.')
  }
  if (current.active === false) throw new Error('That warning is already removed.')
  const entry = { ...current, active: false }
  return {
    data: { ...data, [guildId]: guild.map((item) => (item.id === caseId ? entry : item)) },
    entry,
  }
}

export function clearWarnings(data, guildId, userId) {
  const removed = []
  const next = guildCases(data, guildId).map((entry) => {
    if (entry.type !== 'warn' || entry.targetId !== userId || entry.active === false) return entry
    const updated = { ...entry, active: false }
    removed.push(updated)
    return updated
  })
  if (removed.length === 0) throw new Error('That user has no warnings to clear.')
  return { data: { ...data, [guildId]: next }, removed }
}

function actorLabel(id) {
  if (id === 'automod' || id === 'system') return id
  return `<@${id}>`
}

export function formatWarnings(tag, entries) {
  if (entries.length === 0) return `${tag} has no warnings.`
  const shown = entries.slice(-10)
  const lines = [`Warnings for ${tag} (${entries.length}):`]
  for (const entry of shown) {
    const count = entries.indexOf(entry) + 1
    lines.push(`#${entry.id} · ${count} · ${entry.timestamp} · ${actorLabel(entry.moderatorId)} — ${entry.reason}`)
  }
  if (entries.length > shown.length) lines.push(`Showing ${shown.length} of ${entries.length}.`)
  return clip(lines.join('\n'))
}

export function formatCase(entry) {
  if (!entry) return 'That case was not found.'
  const lines = [
    `Case #${entry.id} (${entry.type})`,
    `User: ${entry.targetId ? `<@${entry.targetId}>` : '—'}`,
    `Moderator: ${actorLabel(entry.moderatorId)}`,
    `When: ${entry.timestamp}`,
    `Reason: ${entry.reason}`,
  ]
  if (entry.type === 'warn') lines.push(`Active: ${entry.active === false ? 'no' : 'yes'}`)
  const extras = entry.extras ?? {}
  const details = Object.entries(extras)
    .filter(([key, value]) => key !== 'migrated' && value != null && value !== false)
    .map(([key, value]) => `${key}: ${Array.isArray(value) ? value.join(', ') : value}`)
  if (details.length > 0) lines.push(`Details: ${details.join('; ')}`)
  return clip(lines.join('\n'))
}

export function formatCaseList(tag, { total, entries }) {
  if (total === 0) return `${tag} has no cases.`
  const lines = [`Cases for ${tag} (${total}):`]
  for (const entry of entries) {
    lines.push(`#${entry.id} · ${entry.type} · ${entry.timestamp} · ${actorLabel(entry.moderatorId)} — ${entry.reason}`)
  }
  if (total > entries.length) lines.push(`Showing ${entries.length} of ${total}.`)
  return clip(lines.join('\n'))
}

function assertStore(value, filePath) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`Case store ${filePath} is not a JSON object.`)
  }
  return value
}

export function createCaseStore({ filePath, warningsPath, fsImpl = fs } = {}) {
  if (!filePath) throw new Error('Case store path is required.')
  let data = {}
  const existing = readJson(filePath, fsImpl)
  if (existing.ok) {
    data = assertStore(existing.value, filePath)
  } else if (!existing.missing) {
    throw new Error(
      `Case store ${filePath} is corrupt (${existing.error?.message ?? 'unreadable'}). It was not changed.`,
    )
  } else if (warningsPath) {
    const warnings = readJson(warningsPath, fsImpl)
    if (warnings.ok) {
      try {
        data = migrateWarnings(warnings.value)
        writeJsonAtomic(filePath, data, fsImpl)
      } catch (error) {
        console.error(
          `Warning store ${warningsPath} is corrupt (${error.message}). Starting with no cases. The file was left in place.`,
        )
        data = {}
      }
    } else if (!warnings.missing) {
      console.error(
        `Warning store ${warningsPath} is corrupt (${warnings.error?.message ?? 'unreadable'}). Starting with no cases. The file was left in place.`,
      )
    }
  }

  function persist() {
    writeJsonAtomic(filePath, data, fsImpl)
  }

  return {
    add(input) {
      const result = addCase(data, input)
      data = result.data
      persist()
      return result.entry
    },
    get(guildId, id) {
      return getCase(data, guildId, id)
    },
    list(guildId, options) {
      return listCases(data, guildId, options)
    },
    warnings(guildId, userId) {
      return activeWarnings(data, guildId, userId)
    },
    revoke(guildId, caseId, userId) {
      const result = revokeWarning(data, guildId, caseId, userId)
      data = result.data
      persist()
      return result.entry
    },
    clear(guildId, userId) {
      const result = clearWarnings(data, guildId, userId)
      data = result.data
      persist()
      return result.removed
    },
  }
}
