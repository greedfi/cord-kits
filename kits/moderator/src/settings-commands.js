import { channelPermissionGuidance, missingPermissionNames } from './access.js'
import { botMember, settingsFor } from './command-support.js'
import { sendModLog } from './log.js'
import {
  defaultGuildSettings,
  describeSettings,
  setDmOnAction,
  setFilterEnabled,
  setGuildExempt,
  setJoinGuard,
  setModLogChannel,
  setRaidChannel,
  setRaidHold,
  setRaidSlowmode,
} from './settings.js'

function changeFor(interaction) {
  const guildId = interaction.guild.id
  const sub = interaction.options.getSubcommand(true)
  if (sub === 'modlog') {
    const clear = interaction.options.getBoolean('clear') ?? false
    const channel = interaction.options.getChannel('channel')
    if (clear && channel) return { error: 'Pass either a channel or clear, not both.' }
    if (!clear && !channel) return { error: 'Pass a channel, or set clear to true.' }
    return {
      summary: clear ? 'Cleared the mod log channel.' : `Mod log channel set to #${channel.name}.`,
      mutator: (draft) => setModLogChannel(draft, guildId, clear ? null : channel.id),
    }
  }
  if (sub === 'filter') {
    const rule = interaction.options.getString('rule', true)
    const enabled = interaction.options.getBoolean('enabled', true)
    return {
      summary: `Filter ${rule} is ${enabled ? 'on' : 'off'}.`,
      mutator: (draft) => setFilterEnabled(draft, guildId, rule, enabled),
    }
  }
  if (sub === 'exempt-role' || sub === 'exempt-channel') {
    const kind = sub === 'exempt-role' ? 'role' : 'channel'
    const action = interaction.options.getString('action', true)
    const target = kind === 'role'
      ? interaction.options.getRole('role', true)
      : interaction.options.getChannel('channel', true)
    const verb = action === 'add' ? 'Added' : 'Removed'
    return {
      summary: `${verb} exempt ${kind} ${target.name}.`,
      mutator: (draft) => setGuildExempt(draft, guildId, kind, target.id, action),
    }
  }
  if (sub === 'dm') {
    const enabled = interaction.options.getBoolean('enabled', true)
    return {
      summary: `DM on action is ${enabled ? 'on' : 'off'}.`,
      mutator: (draft) => setDmOnAction(draft, guildId, enabled),
    }
  }
  if (sub === 'raid-channel') {
    const channel = interaction.options.getChannel('channel', true)
    const action = interaction.options.getString('action', true)
    const verb = action === 'add' ? 'Added' : 'Removed'
    return {
      summary: `${verb} <#${channel.id}> ${action === 'add' ? 'to' : 'from'} raid slowmode.`,
      mutator: (draft) => setRaidChannel(draft, guildId, channel.id, action),
    }
  }
  if (sub === 'raid-slowmode') {
    const seconds = interaction.options.getInteger('seconds', true)
    return {
      summary: `Raid slowmode is ${seconds}s.`,
      mutator: (draft) => setRaidSlowmode(draft, guildId, seconds),
    }
  }
  if (sub === 'raid-hold') {
    const type = interaction.options.getString('type', true)
    const role = interaction.options.getRole('role')
    if (type === 'role' && !role) return { error: 'Choose a role for the join hold.' }
    return {
      summary: `Join hold is ${type}.`,
      mutator: (draft) => setRaidHold(draft, guildId, {
        type,
        timeoutMinutes: interaction.options.getInteger('minutes'),
        roleId: role?.id ?? null,
      }),
    }
  }
  if (sub === 'joinguard') {
    const enabled = interaction.options.getBoolean('enabled', true)
    return {
      summary: `Join guard is ${enabled ? 'on' : 'off'}.`,
      mutator: (draft) => setJoinGuard(draft, guildId, {
        enabled,
        joins: interaction.options.getInteger('joins'),
        windowSeconds: interaction.options.getInteger('window'),
      }),
    }
  }
  return { error: 'Unknown settings command.' }
}

async function modlogChannelProblem(interaction) {
  if (interaction.options.getSubcommand(true) !== 'modlog') return null
  if (interaction.options.getBoolean('clear')) return null
  const channel = interaction.options.getChannel('channel')
  if (!channel) return null
  const bot = await botMember(interaction.guild)
  const permissions = channel.permissionsFor?.(bot)
  const missing = missingPermissionNames(permissions, ['ViewChannel', 'SendMessages', 'EmbedLinks'])
  if (missing.length === 0) return null
  return channelPermissionGuidance({ channel, member: bot, missing })
}

async function settings(interaction, ctx) {
  if (interaction.options.getSubcommand(true) === 'view') {
    const saved = settingsFor(ctx, interaction.guild.id)
    if (!saved) return `No saved settings for this server.\n${describeSettings(defaultGuildSettings())}`
    return describeSettings(saved)
  }
  const blocked = await modlogChannelProblem(interaction)
  if (blocked) return blocked
  const change = changeFor(interaction)
  if (change.error) return change.error
  const before = settingsFor(ctx, interaction.guild.id)
  let updated
  try {
    updated = ctx.configStore.update(change.mutator)
  } catch (error) {
    return error.message
  }
  const after = updated.config.guilds[interaction.guild.id]
  const logNote = await sendModLog(interaction.guild, after.modLogChannelId ? after : before, {
    action: 'settings',
    moderatorId: interaction.user.id,
    moderatorTag: interaction.user.tag,
    reason: change.summary,
    timestamp: new Date().toISOString(),
  })
  return logNote ? `${change.summary} ${logNote}` : change.summary
}

export const settingsHandlers = { settings }
