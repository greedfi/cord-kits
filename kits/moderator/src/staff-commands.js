import { PermissionFlagsBits } from 'discord.js'
import {
  absentBlock,
  blockReason,
  botMember,
  dmEnabled,
  hierarchyBlock,
  requireReason,
  settingsFor,
} from './command-support.js'
import { formatCase, formatCaseList, formatWarnings } from './cases.js'
import { dmNote, maybeDm } from './dm.js'
import { appendLog, writeCase } from './record.js'

async function prepareMember(interaction, permission) {
  const user = interaction.options.getUser('user', true)
  const member = await interaction.guild.members.fetch(user.id).catch(() => null)
  if (!member) return { error: 'That user is not in this server.' }
  const actor = await interaction.guild.members.fetch(interaction.user.id)
  const bot = await botMember(interaction.guild)
  if (permission && !bot.permissions.has(permission.flag)) {
    return { error: `I need the ${permission.label} permission.` }
  }
  const blocked = hierarchyBlock(actor, member, bot, interaction.guild.ownerId)
  if (blocked) return { error: blockReason(blocked) }
  return { user, member, actor, bot }
}

async function actorAndBot(interaction) {
  const actor = await interaction.guild.members.fetch(interaction.user.id)
  const bot = await botMember(interaction.guild)
  return { actor, bot }
}

async function record(interaction, ctx, input) {
  const settings = input.settings ?? settingsFor(ctx, interaction.guild.id)
  return writeCase(ctx.cases, interaction.guild, settings, input)
}

function done(text, entry, dm) {
  return appendLog(`${text} Case #${entry.id}.${dmNote(dm)}`, entry)
}

async function warn(interaction, ctx) {
  const reason = requireReason(interaction)
  if (!reason) return 'A reason is required.'
  const prepared = await prepareMember(interaction)
  if (prepared.error) return prepared.error
  const { user, actor } = prepared
  const settings = settingsFor(ctx, interaction.guild.id)
  const dm = await maybeDm({
    enabled: dmEnabled(settings),
    target: user,
    lead: `You were warned in ${interaction.guild.name}.`,
    reason,
  })
  const entry = await record(interaction, ctx, {
    settings,
    type: 'warn',
    targetId: user.id,
    targetTag: user.tag,
    moderatorId: actor.id,
    moderatorTag: actor.user.tag,
    reason,
    dmFailed: dm.ok === false,
  })
  const count = ctx.cases.warnings(interaction.guild.id, user.id).length
  return done(`Warned ${user.tag}. They have ${count} warning(s) in this server.`, entry, dm)
}

async function warnings(interaction, ctx) {
  const user = interaction.options.getUser('user', true)
  const entries = ctx.cases.warnings(interaction.guild.id, user.id)
  return formatWarnings(user.tag, entries)
}

async function caseLookup(interaction, ctx) {
  const id = interaction.options.getInteger('id', true)
  return formatCase(ctx.cases.get(interaction.guild.id, id))
}

async function cases(interaction, ctx) {
  const user = interaction.options.getUser('user', true)
  return formatCaseList(user.tag, ctx.cases.list(interaction.guild.id, { userId: user.id, limit: 10 }))
}

async function unwarn(interaction, ctx) {
  const reason = requireReason(interaction)
  if (!reason) return 'A reason is required.'
  const user = interaction.options.getUser('user', true)
  const clear = interaction.options.getBoolean('clear') ?? false
  const caseId = interaction.options.getInteger('case')
  if (clear && caseId != null) return 'Use either a case id or clear, not both.'
  if (!clear && caseId == null) return 'Provide a case id, or set clear to true.'
  const { actor, bot } = await actorAndBot(interaction)
  const member = await interaction.guild.members.fetch(user.id).catch(() => null)
  const blocked = member
    ? hierarchyBlock(actor, member, bot, interaction.guild.ownerId)
    : absentBlock(user, actor, bot, interaction.guild.ownerId)
  if (blocked) return blockReason(blocked)
  let removedIds
  try {
    if (clear) {
      removedIds = ctx.cases.clear(interaction.guild.id, user.id).map((entry) => entry.id)
    } else {
      ctx.cases.revoke(interaction.guild.id, caseId, user.id)
      removedIds = [caseId]
    }
  } catch (error) {
    return error.message
  }
  const settings = settingsFor(ctx, interaction.guild.id)
  const dm = await maybeDm({
    enabled: dmEnabled(settings),
    target: member ?? user,
    lead: clear
      ? `Your warnings in ${interaction.guild.name} were cleared.`
      : `A warning in ${interaction.guild.name} was removed.`,
    reason,
  })
  const entry = await record(interaction, ctx, {
    settings,
    type: clear ? 'clear' : 'unwarn',
    targetId: user.id,
    targetTag: user.tag,
    moderatorId: actor.id,
    moderatorTag: actor.user.tag,
    reason,
    extras: { caseIds: removedIds },
    dmFailed: dm.ok === false,
  })
  const text = clear
    ? `Cleared ${removedIds.length} warning(s) for ${user.tag}.`
    : `Removed warning #${caseId} for ${user.tag}.`
  return done(text, entry, dm)
}

async function timeout(interaction, ctx) {
  const reason = requireReason(interaction)
  if (!reason) return 'A reason is required.'
  const minutes = interaction.options.getInteger('minutes', true)
  const prepared = await prepareMember(interaction, {
    flag: PermissionFlagsBits.ModerateMembers,
    label: 'Moderate Members',
  })
  if (prepared.error) return prepared.error
  const { user, member, actor } = prepared
  const settings = settingsFor(ctx, interaction.guild.id)
  const dm = await maybeDm({
    enabled: dmEnabled(settings),
    target: user,
    lead: `You were timed out in ${interaction.guild.name}.`,
    reason,
    minutes,
  })
  await member.timeout(minutes * 60 * 1000, reason)
  const entry = await record(interaction, ctx, {
    settings,
    type: 'timeout',
    targetId: user.id,
    targetTag: user.tag,
    moderatorId: actor.id,
    moderatorTag: actor.user.tag,
    reason,
    extras: { minutes },
    dmFailed: dm.ok === false,
  })
  return done(`Timed out ${user.tag} for ${minutes} minute(s).`, entry, dm)
}

async function untimeout(interaction, ctx) {
  const reason = requireReason(interaction)
  if (!reason) return 'A reason is required.'
  const prepared = await prepareMember(interaction, {
    flag: PermissionFlagsBits.ModerateMembers,
    label: 'Moderate Members',
  })
  if (prepared.error) return prepared.error
  const { user, member, actor } = prepared
  const settings = settingsFor(ctx, interaction.guild.id)
  const dm = await maybeDm({
    enabled: dmEnabled(settings),
    target: user,
    lead: `Your timeout in ${interaction.guild.name} was removed.`,
    reason,
  })
  await member.timeout(null, reason)
  const entry = await record(interaction, ctx, {
    settings,
    type: 'untimeout',
    targetId: user.id,
    targetTag: user.tag,
    moderatorId: actor.id,
    moderatorTag: actor.user.tag,
    reason,
    dmFailed: dm.ok === false,
  })
  return done(`Removed the timeout for ${user.tag}.`, entry, dm)
}

async function kick(interaction, ctx) {
  const reason = requireReason(interaction)
  if (!reason) return 'A reason is required.'
  const prepared = await prepareMember(interaction, {
    flag: PermissionFlagsBits.KickMembers,
    label: 'Kick Members',
  })
  if (prepared.error) return prepared.error
  const { user, member, actor } = prepared
  const settings = settingsFor(ctx, interaction.guild.id)
  const dm = await maybeDm({
    enabled: dmEnabled(settings),
    target: user,
    lead: `You were kicked from ${interaction.guild.name}.`,
    reason,
  })
  await member.kick(reason)
  const entry = await record(interaction, ctx, {
    settings,
    type: 'kick',
    targetId: user.id,
    targetTag: user.tag,
    moderatorId: actor.id,
    moderatorTag: actor.user.tag,
    reason,
    dmFailed: dm.ok === false,
  })
  return done(`Kicked ${user.tag}.`, entry, dm)
}

async function ban(interaction, ctx) {
  const reason = requireReason(interaction)
  if (!reason) return 'A reason is required.'
  const days = interaction.options.getInteger('delete_days') ?? 0
  const user = interaction.options.getUser('user', true)
  const { actor, bot } = await actorAndBot(interaction)
  if (!bot.permissions.has(PermissionFlagsBits.BanMembers)) return 'I need the Ban Members permission.'
  const member = await interaction.guild.members.fetch(user.id).catch(() => null)
  const blocked = member
    ? hierarchyBlock(actor, member, bot, interaction.guild.ownerId)
    : absentBlock(user, actor, bot, interaction.guild.ownerId)
  if (blocked) return blockReason(blocked)
  const settings = settingsFor(ctx, interaction.guild.id)
  const dm = await maybeDm({
    enabled: dmEnabled(settings),
    target: user,
    lead: `You were banned from ${interaction.guild.name}.`,
    reason,
  })
  await interaction.guild.members.ban(user.id, {
    deleteMessageSeconds: days * 24 * 60 * 60,
    reason,
  })
  const entry = await record(interaction, ctx, {
    settings,
    type: 'ban',
    targetId: user.id,
    targetTag: user.tag,
    moderatorId: actor.id,
    moderatorTag: actor.user.tag,
    reason,
    extras: { deleteDays: days },
    dmFailed: dm.ok === false,
  })
  return done(`Banned ${user.tag}.`, entry, dm)
}

async function unban(interaction, ctx) {
  const reason = requireReason(interaction)
  if (!reason) return 'A reason is required.'
  const raw = interaction.options.getString('user', true).trim()
  if (!/^\d{17,20}$/.test(raw)) return 'Provide a user id.'
  const { actor, bot } = await actorAndBot(interaction)
  if (!bot.permissions.has(PermissionFlagsBits.BanMembers)) return 'I need the Ban Members permission.'
  const member = await interaction.guild.members.fetch(raw).catch(() => null)
  const target = member?.user ?? { id: raw, tag: raw }
  const blocked = member
    ? hierarchyBlock(actor, member, bot, interaction.guild.ownerId)
    : absentBlock(target, actor, bot, interaction.guild.ownerId)
  if (blocked) return blockReason(blocked)
  const settings = settingsFor(ctx, interaction.guild.id)
  let dm = { ok: true, skipped: true }
  if (dmEnabled(settings)) {
    const fetched = await interaction.client.users.fetch(raw).catch(() => null)
    dm = await maybeDm({
      enabled: true,
      target: fetched,
      lead: `Your ban in ${interaction.guild.name} was removed.`,
      reason,
    })
  }
  await interaction.guild.members.unban(raw, reason)
  const entry = await record(interaction, ctx, {
    settings,
    type: 'unban',
    targetId: raw,
    targetTag: target.tag,
    moderatorId: actor.id,
    moderatorTag: actor.user.tag,
    reason,
    dmFailed: dm.ok === false,
  })
  return done(`Unbanned ${raw}.`, entry, dm)
}

export const staffHandlers = {
  warn,
  warnings,
  case: caseLookup,
  cases,
  unwarn,
  timeout,
  untimeout,
  kick,
  ban,
  unban,
}
