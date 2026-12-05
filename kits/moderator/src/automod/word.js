import { inspectWords } from '../filters.js'

export function word(message, ruleConfig) {
  const hit = inspectWords(message?.content, ruleConfig)
  if (!hit) return null
  return { rule: 'word', detail: hit.word }
}
