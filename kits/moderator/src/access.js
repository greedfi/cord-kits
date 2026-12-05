import { PermissionFlagsBits } from 'discord.js'

const LABELS = {
  ViewChannel: 'View Channel',
  SendMessages: 'Send Messages',
  EmbedLinks: 'Embed Links',
  ManageChannels: 'Manage Channels',
  ManageRoles: 'Manage Roles',
  AddReactions: 'Add Reactions',
  CreatePublicThreads: 'Create Public Threads',
  CreatePrivateThreads: 'Create Private Threads',
  SendMessagesInThreads: 'Send Messages in Threads',
  ManageMessages: 'Manage Messages',
  ReadMessageHistory: 'Read Message History',
}

export function permissionLabel(name) {
  return LABELS[name] ?? name
}

export function formatPermissionList(names) {
  const labels = names.map(permissionLabel)
  if (labels.length <= 1) return labels[0] ?? ''
  if (labels.length === 2) return `${labels[0]} and ${labels[1]}`
  return `${labels.slice(0, -1).join(', ')}, and ${labels.at(-1)}`
}

export function roleLabel(member) {
  const name = member?.roles?.highest?.name
  if (!name || name === '@everyone') return 'my role'
  return name
}

export function missingPermissionNames(permissions, names) {
  return names.filter((name) => !permissions?.has?.(PermissionFlagsBits[name]))
}

export function channelPermissionGuidance({ channel, member, missing, action }) {
  const where = channel?.name ? `#${channel.name}` : 'that channel'
  const who = roleLabel(member)
  const list = formatPermissionList(missing)
  const posting = missing.length > 0 && missing.every((name) => (
    name === 'ViewChannel' || name === 'SendMessages' || name === 'EmbedLinks'
  ))
  if (posting) return `I can't see or post in ${where}. Give ${who} ${list} there.`
  if (missing.length === 1 && action) return `I need ${list} in ${where} to ${action}.`
  const purpose = action ? ` to ${action}` : ''
  return `I need ${list} in ${where}${purpose}. Give ${who} those permissions.`
}

export function explainDiscordError(error, context) {
  const code = Number(error?.code ?? error?.rawError?.code)
  if (code !== 50001 && code !== 50013) return null
  return channelPermissionGuidance(context)
}
