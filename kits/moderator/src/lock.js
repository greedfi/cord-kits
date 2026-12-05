import fs from 'node:fs'
import { PermissionFlagsBits } from 'discord.js'
import { readJson, writeJsonAtomic } from './json-file.js'

/** Discord API overwrite type for a role. @everyone is a role. */
export const ROLE_OVERWRITE = 0

export const LOCK_NAMES = [
  'SendMessages',
  'AddReactions',
  'CreatePublicThreads',
  'CreatePrivateThreads',
  'SendMessagesInThreads',
]

export function lockOverwriteOptions() {
  return selectLockDenies(() => true).options
}

export function selectLockDenies(has) {
  const options = {}
  const skipped = []
  for (const name of LOCK_NAMES) {
    if (has(PermissionFlagsBits[name])) options[name] = false
    else skipped.push(name)
  }
  return { options, skipped }
}

export function selectUnlockOptions(snapshot, has) {
  const full = restoreOverwriteOptions(snapshot)
  const options = {}
  for (const [name, value] of Object.entries(full)) {
    const bit = PermissionFlagsBits[name]
    if (typeof bit !== 'bigint' || !has(bit)) continue
    options[name] = value
  }
  return options
}

export function captureOverwrite(overwrite) {
  if (!overwrite) return { existed: false, allow: '0', deny: '0' }
  const allow = overwrite.allow?.bitfield ?? overwrite.allow ?? 0n
  const deny = overwrite.deny?.bitfield ?? overwrite.deny ?? 0n
  return {
    existed: true,
    allow: BigInt(allow).toString(),
    deny: BigInt(deny).toString(),
  }
}

export function restoreOverwriteOptions(snapshot) {
  const allow = BigInt(snapshot.allow)
  const deny = BigInt(snapshot.deny)
  const options = {}
  for (const [name, bit] of Object.entries(PermissionFlagsBits)) {
    if (typeof bit !== 'bigint') continue
    if ((deny & bit) === bit) options[name] = false
    else if ((allow & bit) === bit) options[name] = true
    else options[name] = null
  }
  return options
}

function cleanSnapshot(entry) {
  if (!entry || typeof entry !== 'object') return null
  if (typeof entry.existed !== 'boolean') return null
  if (!/^\d+$/.test(String(entry.allow ?? '')) || !/^\d+$/.test(String(entry.deny ?? ''))) return null
  return {
    existed: entry.existed,
    allow: String(entry.allow),
    deny: String(entry.deny),
  }
}

function quarantineLockFile(filePath, fsImpl, reason) {
  const dest = `${filePath}.corrupt-${Date.now()}-${process.pid}`
  try {
    fsImpl.renameSync(filePath, dest)
    console.error(`Lock snapshots ${filePath} are corrupt (${reason}). Renamed to ${dest} and starting with no locks.`)
    return true
  } catch (error) {
    console.error(
      `Lock snapshots ${filePath} are corrupt (${reason}). Left in place because rename failed: ${error.message}`,
    )
    return false
  }
}

export function createLockStore({ filePath, fsImpl = fs } = {}) {
  const states = new Map()
  let canPersist = true
  if (filePath) {
    const stored = readJson(filePath, fsImpl)
    const usable = stored.ok && stored.value && typeof stored.value === 'object' && !Array.isArray(stored.value)
    if (!stored.missing && !usable) {
      const reason = stored.error?.message ?? 'file is not a JSON object'
      canPersist = quarantineLockFile(filePath, fsImpl, reason)
    } else if (usable) {
      for (const [guildId, channels] of Object.entries(stored.value)) {
        if (!channels || typeof channels !== 'object') continue
        const map = new Map()
        for (const [channelId, entry] of Object.entries(channels)) {
          const clean = cleanSnapshot(entry)
          if (clean) map.set(channelId, clean)
        }
        if (map.size > 0) states.set(guildId, map)
      }
    }
  }

  function persist() {
    if (!filePath || !canPersist) return
    const out = {}
    for (const [guildId, map] of states) {
      if (map.size === 0) continue
      out[guildId] = Object.fromEntries(map)
    }
    writeJsonAtomic(filePath, out, fsImpl)
  }

  return {
    get(guildId, channelId) {
      return states.get(guildId)?.get(channelId) ?? null
    },
    entries() {
      return [...states.entries()].map(([guildId, map]) => [guildId, [...map.entries()]])
    },
    save(guildId, channelId, snapshot) {
      const existing = states.get(guildId)?.get(channelId)
      if (existing) return { created: false, snapshot: existing }
      let map = states.get(guildId)
      if (!map) {
        map = new Map()
        states.set(guildId, map)
      }
      map.set(channelId, snapshot)
      persist()
      return { created: true, snapshot }
    },
    remove(guildId, channelId) {
      const map = states.get(guildId)
      if (!map?.has(channelId)) return null
      const snapshot = map.get(channelId)
      map.delete(channelId)
      if (map.size === 0) states.delete(guildId)
      persist()
      return snapshot
    },
  }
}

export async function reapplyLocks(client, store) {
  for (const [guildId, channels] of store.entries()) {
    const guild = client.guilds.cache.get(guildId)
      ?? await client.guilds.fetch(guildId).catch(() => null)
    if (!guild) continue
    for (const [channelId] of channels) {
      const channel = guild.channels.cache.get(channelId)
        ?? await guild.channels.fetch(channelId).catch(() => null)
      if (!channel?.permissionOverwrites) {
        console.error(`Lock restore: channel ${channelId} is not available.`)
        continue
      }
      const me = guild.members.me ?? await guild.members.fetchMe().catch(() => null)
      const permissions = me ? channel.permissionsFor(me) : null
      if (!permissions?.has(PermissionFlagsBits.SendMessages)) {
        console.error(`Lock restore: I need Send Messages in channel ${channelId}.`)
        continue
      }
      const { options } = selectLockDenies((bit) => permissions.has(bit))
      await channel.permissionOverwrites.edit(guild.id, options, {
        type: ROLE_OVERWRITE,
        reason: 'Restore channel lock',
      }).catch((error) => {
        console.error(`Lock restore failed for ${channelId}: ${error.message}`)
      })
    }
  }
}
