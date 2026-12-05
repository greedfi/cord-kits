import { PermissionFlagsBits } from 'discord.js'
import {
  channelPermissionGuidance,
  explainDiscordError,
  formatPermissionList,
  missingPermissionNames,
  roleLabel,
} from './access.js'
import { botMember, optionalReason, settingsFor } from './command-support.js'
import {
  ROLE_OVERWRITE,
  captureOverwrite,
  selectLockDenies,
  selectUnlockOptions,
} from './lock.js'
import { selectPurgeMessages } from './purge.js'
import { appendLog, writeCase } from './record.js'
import { setRaidEnabled } from './settings.js'

const LOCK_REQUIRED = ['ViewChannel', 'SendMessages', 'ManageRoles']

async function managedChannel(interaction, { text = false, slowmode = false, action } = {}) {
  const channel = interaction.options.getChannel('channel') ?? interaction.channel
  if (!channel || channel.isDMBased?.() || channel.isThread?.()) {
    return { error: text ? 'Pick a server text channel.' : 'Pick a server channel.' }
  }
  if (text && (!channel.isTextBased?.() || !channel.permissionOverwrites)) {
    return { error: 'Pick a server text channel.' }
  }
  if (slowmode && typeof channel.setRateLimitPerUser !== 'function') {
    return { error: 'That channel does not support slowmode.' }
  }
  const bot = await botMember(interaction.guild)
  const permissions = channel.permissionsFor?.(bot)
  if (!permissions?.has(PermissionFlagsBits.ManageChannels)) {
    return {
      error: channelPermissionGuidance({
        channel,
        member: bot,
        missing: ['ManageChannels'],
        action,
      }),
    }
  }
  return { channel, bot, permissions }
}

function lockAccessError(channel, bot, permissions, action) {
  const missing = missingPermissionNames(permissions, LOCK_REQUIRED)
  if (missing.length === 0) return null
  return channelPermissionGuidance({ channel, member: bot, missing, action })
}

async function discordCall(work, context) {
  try {
    await work()
    return null
  } catch (error) {
    const text = explainDiscordError(error, context)
    if (text) return text
    throw error
  }
}

function skippedNote(bot, skipped) {
  if (skipped.length === 0) return ''
  return ` Skipped ${formatPermissionList(skipped)} because ${roleLabel(bot)} doesn't have them here.`
}

function raidReply(settings, enabled) {
  if (!enabled) return 'Raid mode is off. Slowmode on channels this bot changed is restored.'
  const lines = ['Raid mode is on.']
  if (settings.raidMode.channelIds.length === 0) {
    lines.push('channelIds is empty, so no slowmode was applied.')
  } else {
    lines.push(`Slowmode is ${settings.raidMode.slowmodeSeconds}s on ${settings.raidMode.channelIds.length} channel(s).`)
  }
  const hold = settings.raidMode.joinHold
  if (hold.type === 'timeout') lines.push(`New joins are timed out for ${hold.timeoutMinutes} minute(s).`)
  else if (hold.type === 'role' && hold.roleId) lines.push(`New joins receive the role <@&${hold.roleId}>.`)
  else if (hold.type === 'role') lines.push('Join hold is set to a role, but roleId is missing.')
  else lines.push('Join hold is off.')
  return lines.join(' ')
}

async function purge(interaction, ctx) {
  const count = interaction.options.getInteger('count', true)
  const user = interaction.options.getUser('user')
  const channel = interaction.channel
  if (!channel || typeof channel.bulkDelete !== 'function' || channel.isDMBased?.()) {
    return 'I can only purge messages in a server text channel.'
  }
  const bot = await botMember(interaction.guild)
  const permissions = channel.permissionsFor(bot)
  if (!permissions?.has(PermissionFlagsBits.ManageMessages) || !permissions.has(PermissionFlagsBits.ReadMessageHistory)) {
    return 'I need Manage Messages and Read Message History in this channel.'
  }
  const fetched = await channel.messages.fetch({ limit: user ? 100 : count })
  const selected = selectPurgeMessages(
    [...fetched.values()].map((message) => ({
      id: message.id,
      authorId: message.author.id,
      createdAt: message.createdTimestamp,
    })),
    { userId: user?.id, now: Date.now(), limit: count },
  )
  const ids = new Set(selected.map((message) => message.id))
  const batch = fetched.filter((message) => ids.has(message.id))
  if (batch.size === 0) return 'No matching messages younger than 14 days.'
  const deleted = await channel.bulkDelete(batch, true)
  const reason = `Deleted ${deleted.size} message(s).`
  const entry = await writeCase(ctx.cases, interaction.guild, settingsFor(ctx, interaction.guild.id), {
    type: 'purge',
    targetId: user?.id ?? null,
    targetTag: user?.tag,
    moderatorId: interaction.user.id,
    moderatorTag: interaction.user.tag,
    reason,
    extras: { channelId: channel.id, count: deleted.size },
  })
  return `${reason} Case #${entry.id}.`
}

async function lock(interaction, ctx) {
  const picked = await managedChannel(interaction, { text: true, action: 'lock it' })
  if (picked.error) return picked.error
  const { channel, bot, permissions } = picked
  const blocked = lockAccessError(channel, bot, permissions, 'lock it')
  if (blocked) return blocked
  const reason = optionalReason(interaction, 'Channel locked.')
  const prior = ctx.locks.get(interaction.guild.id, channel.id)
  const snapshot = prior ?? captureOverwrite(channel.permissionOverwrites.cache.get(interaction.guild.id))
  const { options, skipped } = selectLockDenies((bit) => permissions.has(bit))
  const failed = await discordCall(
    () => channel.permissionOverwrites.edit(interaction.guild.id, options, { type: ROLE_OVERWRITE, reason }),
    { channel, member: bot, missing: ['ManageRoles', 'ManageChannels', 'SendMessages'], action: 'lock it' },
  )
  if (failed) return failed
  if (!prior) ctx.locks.save(interaction.guild.id, channel.id, snapshot)
  const note = skippedNote(bot, skipped)
  if (prior) {
    return `That channel is already locked. I applied the lock again without changing the saved overwrite.${note}`
  }
  const entry = await writeCase(ctx.cases, interaction.guild, settingsFor(ctx, interaction.guild.id), {
    type: 'lock',
    moderatorId: interaction.user.id,
    moderatorTag: interaction.user.tag,
    reason,
    extras: { channelId: channel.id, skipped },
  })
  return appendLog(`Locked <#${channel.id}>. Case #${entry.id}.${note}`, entry)
}

async function unlock(interaction, ctx) {
  const picked = await managedChannel(interaction, { text: true, action: 'unlock it' })
  if (picked.error) return picked.error
  const { channel, bot, permissions } = picked
  const blocked = lockAccessError(channel, bot, permissions, 'unlock it')
  if (blocked) return blocked
  const snapshot = ctx.locks.get(interaction.guild.id, channel.id)
  if (!snapshot) return 'That channel is not locked.'
  const reason = optionalReason(interaction, 'Channel unlocked.')
  const has = (bit) => permissions.has(bit)
  const failed = await discordCall(
    () => {
      if (!snapshot.existed) return channel.permissionOverwrites.delete(interaction.guild.id, reason)
      return channel.permissionOverwrites.edit(
        interaction.guild.id,
        selectUnlockOptions(snapshot, has),
        { type: ROLE_OVERWRITE, reason },
      )
    },
    { channel, member: bot, missing: ['ManageRoles', 'ManageChannels'], action: 'unlock it' },
  )
  if (failed) return failed
  ctx.locks.remove(interaction.guild.id, channel.id)
  const entry = await writeCase(ctx.cases, interaction.guild, settingsFor(ctx, interaction.guild.id), {
    type: 'unlock',
    moderatorId: interaction.user.id,
    moderatorTag: interaction.user.tag,
    reason,
    extras: { channelId: channel.id },
  })
  return appendLog(`Unlocked <#${channel.id}>. Case #${entry.id}.`, entry)
}

async function slowmode(interaction, ctx) {
  const seconds = interaction.options.getInteger('seconds', true)
  const picked = await managedChannel(interaction, { slowmode: true, action: 'set slowmode' })
  if (picked.error) return picked.error
  const { channel, bot } = picked
  const reason = optionalReason(interaction, `Slowmode set to ${seconds}s.`)
  const failed = await discordCall(
    () => channel.setRateLimitPerUser(seconds, reason),
    { channel, member: bot, missing: ['ManageChannels', 'SendMessages'], action: 'set slowmode' },
  )
  if (failed) return failed
  const entry = await writeCase(ctx.cases, interaction.guild, settingsFor(ctx, interaction.guild.id), {
    type: 'slowmode',
    moderatorId: interaction.user.id,
    moderatorTag: interaction.user.tag,
    reason,
    extras: { channelId: channel.id, slowmodeSeconds: seconds },
  })
  return appendLog(`Slowmode in <#${channel.id}> is ${seconds}s. Case #${entry.id}.`, entry)
}

async function raid(interaction, ctx) {
  const enabled = interaction.options.getString('state', true) === 'on'
  const updated = ctx.configStore.update((draft) => setRaidEnabled(draft, interaction.guild.id, enabled))
  const settings = updated.config.guilds[interaction.guild.id]
  const reason = `Raid mode ${enabled ? 'on' : 'off'}.`
  const entry = await writeCase(ctx.cases, interaction.guild, settings, {
    type: 'raid',
    moderatorId: interaction.user.id,
    moderatorTag: interaction.user.tag,
    reason,
    extras: { enabled },
  })
  return `${raidReply(settings, enabled)} Case #${entry.id}.`
}

export const channelHandlers = {
  purge,
  lock,
  unlock,
  slowmode,
  raid,
}
