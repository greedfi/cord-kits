export function caps(message, ruleConfig) {
  if (!ruleConfig?.enabled) return null
  const text = String(message?.content ?? '')
  if (text.length < ruleConfig.minLength) return null
  const letters = text.match(/\p{L}/gu) ?? []
  if (letters.length === 0) return null
  const upper = text.match(/\p{Lu}/gu) ?? []
  if (upper.length * 100 < letters.length * ruleConfig.percent) return null
  const percent = Math.round((upper.length / letters.length) * 100)
  return { rule: 'caps', detail: `${percent}%` }
}
