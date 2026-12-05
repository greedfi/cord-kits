import { inspectLinks } from '../filters.js'

export function links(message, ruleConfig) {
  const hit = inspectLinks(message?.content, ruleConfig)
  if (!hit) return null
  return { rule: 'links', detail: hit.host }
}
