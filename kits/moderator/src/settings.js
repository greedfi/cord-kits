const SNOWFLAKE = /^[0-9]{17,20}$/

function punishment(fields) {
  return {
    enabled: false,
    ...fields,
    actions: ['delete'],
    timeoutMinutes: 10,
    exemptRoleIds: [],
    exemptChannelIds: [],
  }
}

export const FILTER_RULES = ['word', 'links', 'invites', 'spam', 'mentions', 'caps']

export const FILTER_KEYS = {
  word: 'wordFilter',
  links: 'linkFilter',
  invites: 'inviteFilter',
  spam: 'spamFilter',
  mentions: 'mentionFilter',
  caps: 'capsFilter',
}

export function defaultGuildSettings() {
  return {
    modLogChannelId: null,
    dmOnAction: true,
    exemptRoleIds: [],
    exemptChannelIds: [],
    wordFilter: punishment({ match: 'word', words: [] }),
    linkFilter: punishment({
      mode: 'blocklist',
      domains: [],
      allowSubdomains: true,
    }),
    inviteFilter: punishment({}),
    spamFilter: punishment({ threshold: 5, windowSeconds: 5 }),
    mentionFilter: punishment({ maxMentions: 5 }),
    capsFilter: punishment({ percent: 70, minLength: 8 }),
    joinGuard: {
      enabled: false,
      joins: 10,
      windowSeconds: 30,
      action: 'raid_mode',
    },
    raidMode: {
      enabled: false,
      slowmodeSeconds: 10,
      channelIds: [],
      joinHold: {
        type: 'timeout',
        timeoutMinutes: 10,
        roleId: null,
      },
    },
  }
}

function ensureGuild(config, guildId) {
  if (!SNOWFLAKE.test(guildId)) throw new Error('Guild id is not a snowflake.')
  const next = structuredClone(config)
  if (!next.guilds) next.guilds = {}
  if (!next.guilds[guildId]) next.guilds[guildId] = defaultGuildSettings()
  return next
}

function assertSnowflake(id, label) {
  if (!SNOWFLAKE.test(String(id ?? ''))) throw new Error(`${label} is not a snowflake.`)
}

function changeIdList(list, id, action, max, noun) {
  assertSnowflake(id, noun)
  if (action !== 'add' && action !== 'remove') throw new Error('Action must be add or remove.')
  if (action === 'remove') return list.filter((item) => item !== id)
  if (list.includes(id)) return list
  if (list.length >= max) throw new Error(`You can only list ${max} ${noun.toLowerCase()}s.`)
  return [...list, id]
}

export function setRaidEnabled(config, guildId, enabled) {
  const next = ensureGuild(config, guildId)
  next.guilds[guildId].raidMode.enabled = Boolean(enabled)
  return next
}

export function setModLogChannel(config, guildId, channelId) {
  if (channelId != null) assertSnowflake(channelId, 'Channel id')
  const next = ensureGuild(config, guildId)
  next.guilds[guildId].modLogChannelId = channelId ?? null
  return next
}

export function setDmOnAction(config, guildId, enabled) {
  const next = ensureGuild(config, guildId)
  next.guilds[guildId].dmOnAction = Boolean(enabled)
  return next
}

export function setFilterEnabled(config, guildId, rule, enabled) {
  const key = FILTER_KEYS[rule]
  if (!key) throw new Error('Unknown filter. Use word, links, invites, spam, mentions, or caps.')
  const next = ensureGuild(config, guildId)
  next.guilds[guildId][key].enabled = Boolean(enabled)
  return next
}

export function setGuildExempt(config, guildId, kind, id, action) {
  const field = kind === 'role' ? 'exemptRoleIds' : kind === 'channel' ? 'exemptChannelIds' : null
  if (!field) throw new Error('Exemption kind must be role or channel.')
  const next = ensureGuild(config, guildId)
  const max = kind === 'role' ? 20 : 50
  const noun = kind === 'role' ? 'Role' : 'Channel'
  next.guilds[guildId][field] = changeIdList(next.guilds[guildId][field], id, action, max, noun)
  return next
}

export function setRaidChannel(config, guildId, channelId, action) {
  const next = ensureGuild(config, guildId)
  next.guilds[guildId].raidMode.channelIds = changeIdList(
    next.guilds[guildId].raidMode.channelIds,
    channelId,
    action,
    50,
    'Channel',
  )
  return next
}

export function setRaidSlowmode(config, guildId, seconds) {
  if (!Number.isInteger(seconds) || seconds < 0 || seconds > 21600) {
    throw new Error('Slowmode seconds must be an integer from 0 to 21600.')
  }
  const next = ensureGuild(config, guildId)
  next.guilds[guildId].raidMode.slowmodeSeconds = seconds
  return next
}

export function setRaidHold(config, guildId, { type, timeoutMinutes, roleId } = {}) {
  if (!['off', 'timeout', 'role'].includes(type)) {
    throw new Error('Join hold type must be off, timeout, or role.')
  }
  const next = ensureGuild(config, guildId)
  const hold = next.guilds[guildId].raidMode.joinHold
  hold.type = type
  if (timeoutMinutes != null) {
    if (!Number.isInteger(timeoutMinutes) || timeoutMinutes < 1 || timeoutMinutes > 40320) {
      throw new Error('Timeout minutes must be an integer from 1 to 40320.')
    }
    hold.timeoutMinutes = timeoutMinutes
  }
  if (type === 'role') {
    assertSnowflake(roleId, 'Role id')
    hold.roleId = roleId
  }
  return next
}

export function setJoinGuard(config, guildId, { enabled, joins, windowSeconds } = {}) {
  const next = ensureGuild(config, guildId)
  const guard = next.guilds[guildId].joinGuard
  if (enabled != null) guard.enabled = Boolean(enabled)
  if (joins != null) {
    if (!Number.isInteger(joins) || joins < 2 || joins > 100) {
      throw new Error('Join guard joins must be an integer from 2 to 100.')
    }
    guard.joins = joins
  }
  if (windowSeconds != null) {
    if (!Number.isInteger(windowSeconds) || windowSeconds < 1 || windowSeconds > 600) {
      throw new Error('Join guard window must be an integer from 1 to 600 seconds.')
    }
    guard.windowSeconds = windowSeconds
  }
  guard.action = 'raid_mode'
  return next
}

function filterLine(name, filter) {
  const state = filter.enabled ? 'on' : 'off'
  const actions = filter.actions.join('+')
  if (name === 'word') return `Filter word: ${state} (${actions}, ${filter.match}, ${filter.words.length} word(s))`
  if (name === 'links') return `Filter links: ${state} (${actions}, ${filter.mode})`
  if (name === 'spam') {
    return `Filter spam: ${state} (${actions}, ${filter.threshold} / ${filter.windowSeconds}s)`
  }
  if (name === 'mentions') return `Filter mentions: ${state} (${actions}, more than ${filter.maxMentions})`
  if (name === 'caps') {
    return `Filter caps: ${state} (${actions}, ${filter.percent}% and at least ${filter.minLength} characters)`
  }
  return `Filter invites: ${state} (${actions})`
}

export function describeSettings(settings) {
  const raid = settings.raidMode
  const guard = settings.joinGuard
  const roles = settings.exemptRoleIds.length
    ? settings.exemptRoleIds.map((id) => `<@&${id}>`).join(', ')
    : 'none'
  const channels = settings.exemptChannelIds.length
    ? settings.exemptChannelIds.map((id) => `<#${id}>`).join(', ')
    : 'none'
  return [
    `Mod log: ${settings.modLogChannelId ? `<#${settings.modLogChannelId}>` : 'off'}`,
    `DM on action: ${settings.dmOnAction ? 'on' : 'off'}`,
    `Exempt roles: ${roles}`,
    `Exempt channels: ${channels}`,
    ...FILTER_RULES.map((name) => filterLine(name, settings[FILTER_KEYS[name]])),
    `Raid mode: ${raid.enabled ? 'on' : 'off'}, slowmode ${raid.slowmodeSeconds}s, ${raid.channelIds.length} channel(s), hold ${raid.joinHold.type}`,
    `Join guard: ${guard.enabled ? 'on' : 'off'}, ${guard.joins} joins / ${guard.windowSeconds}s`,
  ].join('\n')
}
