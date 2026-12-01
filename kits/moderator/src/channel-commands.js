import { PermissionFlagsBits } from 'discord.js'
import { botMember, optionalReason, settingsFor } from './command-support.js'
import {
  ROLE_OVERWRITE,
  captureOverwrite,
  lockOverwriteOptions,
  restoreOverwriteOptions,
} from './lock.js'
import { selectPurgeMessages } from './purge.js'
import { writeCase } from './record.js'
import { setRaidEnabled } from './settings.js'

async function managedChannel(interaction, { text = false, slowmode = false } = {}) {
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
    return { error: 'I need Manage Channels in that channel.' }
  }
  return { channel }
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
  const picked = await managedChannel(interaction, { text: true })
  if (picked.error) return picked.error
  const { channel } = picked
  const reason = optionalReason(interaction, 'Channel locked.')
  const prior = ctx.locks.get(interaction.guild.id, channel.id)
  if (!prior) {
    const snapshot = captureOverwrite(channel.permissionOverwrites.cache.get(interaction.guild.id))
    ctx.locks.save(interaction.guild.id, channel.id, snapshot)
  }
  await channel.permissionOverwrites.edit(interaction.guild.id, lockOverwriteOptions(), {
    type: ROLE_OVERWRITE,
    reason,
  })
  if (prior) {
    return `That channel is already locked. I applied the lock again without changing the saved overwrite.`
  }
  const entry = await writeCase(ctx.cases, interaction.guild, settingsFor(ctx, interaction.guild.id), {
    type: 'lock',
    moderatorId: interaction.user.id,
    moderatorTag: interaction.user.tag,
    reason,
    extras: { channelId: channel.id },
  })
  return `Locked <#${channel.id}>. Case #${entry.id}.`
}

async function unlock(interaction, ctx) {
  const picked = await managedChannel(interaction, { text: true })
  if (picked.error) return picked.error
  const { channel } = picked
  const snapshot = ctx.locks.get(interaction.guild.id, channel.id)
  if (!snapshot) return 'That channel is not locked.'
  const reason = optionalReason(interaction, 'Channel unlocked.')
  if (!snapshot.existed) {
    await channel.permissionOverwrites.delete(interaction.guild.id, reason)
  } else {
    await channel.permissionOverwrites.edit(
      interaction.guild.id,
      restoreOverwriteOptions(snapshot),
      { type: ROLE_OVERWRITE, reason },
    )
  }
  ctx.locks.remove(interaction.guild.id, channel.id)
  const entry = await writeCase(ctx.cases, interaction.guild, settingsFor(ctx, interaction.guild.id), {
    type: 'unlock',
    moderatorId: interaction.user.id,
    moderatorTag: interaction.user.tag,
    reason,
    extras: { channelId: channel.id },
  })
  return `Unlocked <#${channel.id}>. Case #${entry.id}.`
}

async function slowmode(interaction, ctx) {
  const seconds = interaction.options.getInteger('seconds', true)
  const picked = await managedChannel(interaction, { slowmode: true })
  if (picked.error) return picked.error
  const { channel } = picked
  const reason = optionalReason(interaction, `Slowmode set to ${seconds}s.`)
  await channel.setRateLimitPerUser(seconds, reason)
  const entry = await writeCase(ctx.cases, interaction.guild, settingsFor(ctx, interaction.guild.id), {
    type: 'slowmode',
    moderatorId: interaction.user.id,
    moderatorTag: interaction.user.tag,
    reason,
    extras: { channelId: channel.id, slowmodeSeconds: seconds },
  })
  return `Slowmode in <#${channel.id}> is ${seconds}s. Case #${entry.id}.`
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
