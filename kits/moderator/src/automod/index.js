import { FILTER_KEYS } from '../settings.js'
import { word } from './word.js'
import { links } from './links.js'
import { invites } from './invites.js'
import { mentions } from './mentions.js'
import { caps } from './caps.js'
import { createSpamRule } from './spam.js'
import { combineHits, normalizeActions } from './actions.js'

export function createRuleList(spamRule = createSpamRule()) {
  return [
    { name: 'word', key: 'wordFilter', check: word, onEdit: true },
    { name: 'links', key: 'linkFilter', check: links, onEdit: true },
    { name: 'invites', key: 'inviteFilter', check: invites, onEdit: true },
    { name: 'spam', key: 'spamFilter', check: spamRule, onEdit: false },
    { name: 'mentions', key: 'mentionFilter', check: mentions, onEdit: true },
    { name: 'caps', key: 'capsFilter', check: caps, onEdit: true },
  ]
}

export function memberRoleIds(message, member = message?.member) {
  const cache = member?.roles?.cache
  if (!cache) return []
  if (typeof cache.keys === 'function') return [...cache.keys()].map(String)
  if (Array.isArray(cache)) return cache.map(String)
  return []
}

export function exemptRolesConfigured(settings) {
  if (!settings) return false
  if (settings.exemptRoleIds?.length) return true
  return Object.values(FILTER_KEYS).some((key) => settings[key]?.exemptRoleIds?.length)
}

export function isExempt(message, roleIds = [], channelIds = [], member = message?.member) {
  const roles = roleIds ?? []
  const channels = channelIds ?? []
  const channelId = message.channelId ?? message.channel?.id
  const parentId = message.channel?.parentId
  if (channelId && channels.includes(channelId)) return true
  if (parentId && channels.includes(parentId)) return true
  if (roles.length === 0) return false
  const memberRoles = memberRoleIds(message, member)
  return roles.some((id) => memberRoles.includes(id))
}

export function evaluateMessage(message, settings, { edited = false, rules, member } = {}) {
  if (!settings || !message || message.author?.bot || message.system) return null
  if (!message.content) return null
  if (!rules) throw new Error('Auto-mod rules are required.')
  const subject = member ?? message.member
  if (isExempt(message, settings.exemptRoleIds, settings.exemptChannelIds, subject)) return null
  const list = rules
  const hits = []
  for (const rule of list) {
    if (edited && !rule.onEdit) continue
    const ruleConfig = settings[rule.key]
    if (!ruleConfig?.enabled) continue
    if (isExempt(message, ruleConfig.exemptRoleIds, ruleConfig.exemptChannelIds, subject)) continue
    const hit = rule.check(message, ruleConfig)
    if (!hit) continue
    hits.push({
      rule: rule.name,
      detail: hit.detail,
      actions: normalizeActions(ruleConfig),
    })
  }
  if (hits.length === 0) return null
  return { hits, combined: combineHits(hits) }
}

export function createAutomod() {
  const rules = createRuleList()
  return {
    rules,
    evaluate(message, settings, options = {}) {
      return evaluateMessage(message, settings, { ...options, rules })
    },
  }
}
