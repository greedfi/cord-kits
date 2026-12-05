// Counters live in this process only. A second bot process does not see them.

export function createSpamTracker() {
  const buckets = new Map()

  function sweep(now) {
    for (const [key, bucket] of buckets) {
      const fresh = bucket.stamps.filter((stamp) => now - stamp < bucket.windowMs)
      if (fresh.length === 0) buckets.delete(key)
      else bucket.stamps = fresh
    }
  }

  return {
    size() {
      return buckets.size
    },
    hit(message, ruleConfig, now = Date.now()) {
      if (!ruleConfig?.enabled) {
        sweep(now)
        return null
      }
      const guildId = message.guildId ?? message.guild?.id
      const channelId = message.channelId ?? message.channel?.id
      const userId = message.author?.id
      if (!guildId || !channelId || !userId) return null
      const windowMs = ruleConfig.windowSeconds * 1000
      sweep(now)
      const key = `${guildId}:${channelId}:${userId}`
      const recent = (buckets.get(key)?.stamps ?? []).filter((stamp) => now - stamp < windowMs)
      recent.push(now)
      buckets.set(key, { stamps: recent, windowMs })
      if (recent.length >= ruleConfig.threshold) {
        return { rule: 'spam', detail: `${recent.length} in ${ruleConfig.windowSeconds}s` }
      }
      return null
    },
  }
}

export function createSpamRule(tracker = createSpamTracker()) {
  return function spam(message, ruleConfig) {
    const now = Number.isFinite(message?.createdTimestamp) ? message.createdTimestamp : Date.now()
    return tracker.hit(message, ruleConfig, now)
  }
}
