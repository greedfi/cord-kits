export function createJoinWindow() {
  const guilds = new Map()
  return {
    record(guildId, now, windowMs) {
      const recent = (guilds.get(guildId) ?? []).filter((stamp) => now - stamp < windowMs)
      recent.push(now)
      guilds.set(guildId, recent)
      return recent.length
    },
  }
}

export function joinGuardTripped({ enabled, count, joins, raidEnabled }) {
  return enabled === true && raidEnabled !== true && count >= joins
}
