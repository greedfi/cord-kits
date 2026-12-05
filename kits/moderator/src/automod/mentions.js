function addMatches(ids, content, pattern, prefix) {
  for (const match of String(content ?? '').matchAll(pattern)) ids.add(`${prefix}:${match[1]}`)
}

export function mentionIds(message) {
  const ids = new Set()
  const users = message?.mentions?.users
  if (users && typeof users.keys === 'function') {
    for (const id of users.keys()) ids.add(`user:${id}`)
  }
  const roles = message?.mentions?.roles
  if (roles && typeof roles.keys === 'function') {
    for (const id of roles.keys()) ids.add(`role:${id}`)
  }
  const content = String(message?.content ?? '')
  addMatches(ids, content, /<@!?(\d{17,20})>/g, 'user')
  addMatches(ids, content, /<@&(\d{17,20})>/g, 'role')
  let sawBroadcast = false
  if (/@everyone\b/i.test(content)) {
    ids.add('broadcast:everyone')
    sawBroadcast = true
  }
  if (/@here\b/i.test(content)) {
    ids.add('broadcast:here')
    sawBroadcast = true
  }
  if (message?.mentions?.everyone && !sawBroadcast) ids.add('broadcast')
  return ids
}

export function mentions(message, ruleConfig) {
  if (!ruleConfig?.enabled) return null
  const count = mentionIds(message).size
  if (count > ruleConfig.maxMentions) return { rule: 'mentions', detail: String(count) }
  return null
}
