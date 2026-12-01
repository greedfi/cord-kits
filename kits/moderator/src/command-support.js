import { MODERATION_BLOCK_REASON, moderationBlock } from './hierarchy.js'
import { cleanText } from './text.js'

export async function botMember(guild) {
  return guild.members.me ?? guild.members.fetchMe()
}

export function hierarchyBlock(actor, target, bot, ownerId) {
  return moderationBlock({
    actorId: actor.id,
    targetId: target.id,
    ownerId,
    botId: bot.id,
    actorHighest: actor.roles.highest.position,
    targetHighest: target.roles.highest.position,
    botHighest: bot.roles.highest.position,
  })
}

export function blockReason(code) {
  return code ? MODERATION_BLOCK_REASON[code] : null
}

export function settingsFor(ctx, guildId) {
  return ctx.configStore.get().guilds?.[guildId] ?? null
}

export function dmEnabled(settings) {
  return settings?.dmOnAction !== false
}

export function requireReason(interaction) {
  const reason = cleanText(interaction.options.getString('reason', true))
  return reason || null
}

export function optionalReason(interaction, fallback) {
  const raw = interaction.options.getString('reason')
  if (!raw) return fallback
  const reason = cleanText(raw)
  return reason || fallback
}

export function absentBlock(user, actor, bot, ownerId) {
  if (user.id === actor.id) return 'self'
  if (user.id === bot.id) return 'bot'
  if (user.id === ownerId) return 'owner'
  return null
}
