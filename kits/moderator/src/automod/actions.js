import { moderationBlock } from '../hierarchy.js'

export function normalizeActions(ruleConfig) {
  const names = Array.isArray(ruleConfig?.actions) ? ruleConfig.actions : ['delete']
  const timeout = names.includes('timeout') && Number.isInteger(ruleConfig?.timeoutMinutes)
  return {
    delete: names.includes('delete'),
    warn: names.includes('warn'),
    timeoutMinutes: timeout ? ruleConfig.timeoutMinutes : null,
  }
}

export function combineHits(hits) {
  let deleteMessage = false
  let warn = false
  let timeoutMinutes = null
  for (const hit of hits) {
    const actions = hit.actions ?? normalizeActions(hit)
    if (actions.delete) deleteMessage = true
    if (actions.warn) warn = true
    if (Number.isInteger(actions.timeoutMinutes)) {
      timeoutMinutes = timeoutMinutes == null
        ? actions.timeoutMinutes
        : Math.max(timeoutMinutes, actions.timeoutMinutes)
    }
  }
  return {
    delete: deleteMessage,
    warn,
    timeoutMinutes,
    rules: hits.map((hit) => hit.rule),
  }
}

export function planPunishment(combined, block) {
  if (!block) return { ...combined, block: null }
  return {
    ...combined,
    warn: false,
    timeoutMinutes: null,
    block,
  }
}

export function automodPunishmentBlock({ member, me, ownerId }) {
  if (!member || !me?.id || me.roles?.highest?.position == null) return 'bot_hierarchy'
  return moderationBlock({
    actorId: me.id,
    targetId: member.id,
    ownerId,
    botId: me.id,
    actorHighest: me.roles.highest.position,
    targetHighest: member.roles?.highest?.position ?? 0,
    botHighest: me.roles.highest.position,
  })
}

export async function applyMessageActions(message, plan, reason, member = message.member) {
  const notes = []
  if (plan.delete) {
    if (typeof message.delete === 'function' && message.deletable !== false) {
      try {
        await message.delete()
      } catch (error) {
        notes.push(`delete failed: ${error.message}`)
      }
    } else {
      notes.push('delete skipped')
    }
  }
  if (plan.timeoutMinutes && member && typeof member.timeout === 'function') {
    try {
      await member.timeout(plan.timeoutMinutes * 60 * 1000, reason)
    } catch (error) {
      notes.push(`timeout failed: ${error.message}`)
    }
  }
  return notes
}
