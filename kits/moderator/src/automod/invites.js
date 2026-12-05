import { extractUrls, hostOf } from '../filters.js'

function inviteDetail(raw, host) {
  if (host === 'discord.gg' || host.endsWith('.discord.gg')) return host
  const onDiscord = host === 'discord.com'
    || host === 'discordapp.com'
    || host.endsWith('.discord.com')
    || host.endsWith('.discordapp.com')
  if (onDiscord && /discord(?:app)?\.com\/invite\//i.test(raw)) return `${host}/invite`
  return null
}

export function invites(message, ruleConfig) {
  if (!ruleConfig?.enabled) return null
  for (const raw of extractUrls(message?.content)) {
    const host = hostOf(raw)
    const detail = host ? inviteDetail(raw, host) : null
    if (detail) return { rule: 'invites', detail }
  }
  return null
}
