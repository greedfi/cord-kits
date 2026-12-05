import { cleanText } from './text.js'

export function actionDmText({ lead, reason, minutes }) {
  const lines = [cleanText(lead, 300)]
  if (minutes) lines.push(`Duration: ${minutes} minute(s).`)
  lines.push(`Reason: ${cleanText(reason, 400)}`)
  return cleanText(lines.join('\n'), 1900)
}

export async function deliverDm(target, text) {
  const user = target?.user ?? target
  if (!user || typeof user.send !== 'function') return { ok: false }
  try {
    await user.send(text)
    return { ok: true }
  } catch (error) {
    console.error(`Could not DM ${user.id ?? 'user'}: ${error.message}`)
    return { ok: false }
  }
}

export async function maybeDm({ enabled, target, lead, reason, minutes }) {
  if (!enabled) return { ok: true, skipped: true }
  if (!target) return { ok: false }
  return deliverDm(target, actionDmText({ lead, reason, minutes }))
}

export function dmNote(dm) {
  if (!dm || dm.skipped || dm.ok) return ''
  return ' DM failed.'
}
