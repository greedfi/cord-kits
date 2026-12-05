import { explainDiscordError, roleLabel } from './access.js'
import { cleanText } from './text.js'

const COLORS = {
  warn: 0xfee75c,
  unwarn: 0x57f287,
  clear: 0x57f287,
  timeout: 0xfee75c,
  untimeout: 0x57f287,
  kick: 0xed4245,
  ban: 0xed4245,
  unban: 0x57f287,
  lock: 0xed4245,
  unlock: 0x57f287,
  purge: 0x5865f2,
  slowmode: 0x5865f2,
  raid: 0xed4245,
  'join-hold': 0xfee75c,
  automod: 0xed4245,
  settings: 0x5865f2,
}

function actorValue(entry) {
  if (entry.moderatorId === 'automod' || entry.moderatorId === 'system') return entry.moderatorId
  const tag = entry.moderatorTag ? `${cleanText(entry.moderatorTag, 80)} ` : ''
  return `${tag}(<@${entry.moderatorId}>)`
}

function targetValue(entry) {
  if (!entry.targetId) return '—'
  const tag = entry.targetTag ? `${cleanText(entry.targetTag, 80)} ` : ''
  return `${tag}(<@${entry.targetId}>)`
}

export function extrasText(entry) {
  const extras = entry.extras ?? {}
  const parts = []
  const minutes = extras.minutes ?? extras.timeoutMinutes
  if (minutes) parts.push(`${minutes} minute(s)`)
  if (extras.channelId) parts.push(`<#${extras.channelId}>`)
  if (extras.deleteDays != null) parts.push(`delete ${extras.deleteDays} day(s)`)
  if (extras.slowmodeSeconds != null) parts.push(`slowmode ${extras.slowmodeSeconds}s`)
  if (Array.isArray(extras.details) && extras.details.length > 0) parts.push(extras.details.join('; '))
  else if (Array.isArray(extras.rules) && extras.rules.length > 0) parts.push(extras.rules.join(', '))
  if (extras.enabled != null && (entry.action === 'raid' || entry.type === 'raid')) {
    parts.push(extras.enabled ? 'on' : 'off')
  }
  if (extras.automatic) parts.push('automatic')
  if (extras.block) parts.push(`punishment skipped: ${extras.block}`)
  if (Array.isArray(extras.notes) && extras.notes.length > 0) parts.push(extras.notes.join('; '))
  if (entry.dmFailed || extras.dmFailed) parts.push('DM failed')
  if (parts.length === 0) return null
  return cleanText(parts.join(' · '), 1000)
}

export function buildLogEmbed(entry) {
  const action = entry.action ?? entry.type
  const fields = [
    { name: 'Action', value: cleanText(action, 200) || '—', inline: true },
    { name: 'Target', value: targetValue(entry), inline: true },
    { name: 'Moderator', value: actorValue(entry), inline: true },
    { name: 'Reason', value: cleanText(entry.reason, 1000) || '—' },
  ]
  const extra = extrasText(entry)
  if (extra) fields.push({ name: 'Details', value: extra })
  const embed = {
    title: entry.caseId ? `Case ${entry.caseId}` : 'Mod log',
    color: COLORS[action] ?? 0x5865f2,
    fields,
  }
  if (entry.timestamp) embed.timestamp = entry.timestamp
  return embed
}

export function buildLogText(entry) {
  const action = entry.action ?? entry.type
  const caseLabel = entry.caseId ? `case ${entry.caseId}: ` : ''
  const target = entry.targetId ? ` target ${entry.targetTag ?? entry.targetId}` : ''
  const actor = entry.moderatorTag ?? entry.moderatorId ?? 'unknown'
  const extra = extrasText(entry)
  return cleanText(
    `${caseLabel}${action} by ${actor}${target} — ${entry.reason}${extra ? ` (${extra})` : ''}`,
    1900,
  )
}

export async function sendModLog(guild, settings, entry) {
  const channelId = settings?.modLogChannelId
  if (!channelId || !guild) return
  const channel = guild.channels?.cache?.get(channelId)
    ?? await guild.channels?.fetch(channelId).catch(() => null)
  if (!channel?.isTextBased?.()) {
    console.error(`Mod log channel ${channelId} is not a text channel.`)
    return
  }
  const context = {
    channel,
    member: guild.members?.me,
    missing: ['ViewChannel', 'SendMessages', 'EmbedLinks'],
  }
  try {
    await channel.send({ embeds: [buildLogEmbed(entry)] })
    return null
  } catch (error) {
    const code = Number(error?.code ?? error?.rawError?.code)
    if (code === 50001) {
      const denied = explainDiscordError(error, context)
      console.error(denied)
      return denied
    }
    if (code !== 50013) console.error(`Mod log embed failed: ${error.message}`)
    try {
      await channel.send(buildLogText(entry))
      if (code !== 50013) return null
      const where = channel.name ? `#${channel.name}` : 'that channel'
      return `Embed Links is missing in ${where}, so the log was plain text. Give ${roleLabel(guild.members?.me)} Embed Links there.`
    } catch (textError) {
      const textDenied = explainDiscordError(textError, context)
      console.error(textDenied ?? `Mod log failed: ${textError.message}`)
      return textDenied
    }
  }
}
