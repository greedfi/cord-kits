import { sendModLog } from './log.js'

export async function writeCase(cases, guild, settings, input) {
  const extras = { ...(input.extras ?? {}) }
  if (input.dmFailed) extras.dmFailed = true
  const entry = cases.add({
    guildId: guild.id,
    type: input.type,
    targetId: input.targetId ?? null,
    moderatorId: input.moderatorId,
    reason: input.reason,
    timestamp: input.timestamp,
    extras,
  })
  await sendModLog(guild, settings, {
    caseId: entry.id,
    action: input.action ?? entry.type,
    targetId: entry.targetId,
    targetTag: input.targetTag,
    moderatorId: entry.moderatorId,
    moderatorTag: input.moderatorTag,
    reason: entry.reason,
    timestamp: entry.timestamp,
    extras: entry.extras,
    dmFailed: Boolean(input.dmFailed),
  })
  return entry
}
