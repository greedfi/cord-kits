import { maybeDm } from '../dm.js'
import { writeCase } from '../record.js'
import { cleanText } from '../text.js'
import { applyMessageActions, automodPunishmentBlock, planPunishment } from './actions.js'
import { exemptRolesConfigured } from './index.js'

const UNKNOWN_MESSAGE = new Set([10008, 10003])

async function loadFullMessage(message) {
  if (!message) return null
  if (!(message.partial || message.content == null || !message.author)) return message
  if (typeof message.fetch !== 'function') return null
  try {
    return await message.fetch()
  } catch (error) {
    if (UNKNOWN_MESSAGE.has(error?.code)) return null
    console.error(`Could not load a message: ${error.message}`)
    return null
  }
}

async function loadMember(message) {
  if (message.member) return message.member
  if (typeof message.guild?.members?.fetch !== 'function') return null
  return message.guild.members.fetch(message.author.id).catch(() => null)
}

export async function handleMessageUpdate(before, after, ctx) {
  const message = await loadFullMessage(after)
  if (!message?.guild || !message.author || message.author.bot || message.system) return null
  if (
    typeof before?.content === 'string'
    && typeof message.content === 'string'
    && before.content === message.content
  ) {
    return null
  }
  return handleAutoMod(message, { ...ctx, edited: true })
}

export async function handleAutoMod(incoming, {
  automod,
  cases,
  config,
  edited = false,
}) {
  const message = await loadFullMessage(incoming)
  if (!message?.guild || !message.author || message.author.bot || message.system) return null
  if (!message.content) return null
  const settings = config.get().guilds?.[message.guild.id]
  let member = message.member ?? null
  if (!member && exemptRolesConfigured(settings)) member = await loadMember(message)
  const result = automod.evaluate(message, settings, { edited, member })
  if (!result) return null
  const me = message.guild.members?.me ?? await message.guild.members.fetchMe()
  const wantsPunishment = Boolean(result.combined.warn || result.combined.timeoutMinutes)
  if (!member && wantsPunishment) member = await loadMember(message)
  const block = wantsPunishment
    ? automodPunishmentBlock({ member, me, ownerId: message.guild.ownerId })
    : null
  const plan = planPunishment(result.combined, block)
  const reason = cleanText(
    `Auto-mod (${result.hits.map((hit) => `${hit.rule}: ${hit.detail}`).join(', ')})`,
    400,
  )
  const punish = Boolean(plan.warn || plan.timeoutMinutes)
  const dm = await maybeDm({
    enabled: settings?.dmOnAction !== false && punish,
    target: member ?? message.author,
    lead: plan.warn && plan.timeoutMinutes
      ? `You were warned and timed out in ${message.guild.name}.`
      : plan.timeoutMinutes
        ? `You were timed out in ${message.guild.name}.`
        : `You were warned in ${message.guild.name}.`,
    reason,
    minutes: plan.timeoutMinutes ?? undefined,
  })
  const notes = await applyMessageActions(message, plan, reason, member)
  const extras = {
    rules: plan.rules,
    details: result.hits.map((hit) => `${hit.rule}: ${hit.detail}`),
    deleted: plan.delete,
  }
  if (plan.timeoutMinutes) extras.timeoutMinutes = plan.timeoutMinutes
  if (plan.block) extras.block = plan.block
  if (notes.length > 0) extras.notes = notes
  const entry = await writeCase(cases, message.guild, settings, {
    type: plan.warn ? 'warn' : plan.timeoutMinutes ? 'timeout' : 'automod',
    targetId: message.author.id,
    targetTag: message.author.tag,
    moderatorId: 'automod',
    reason,
    extras,
    dmFailed: dm.ok === false,
  })
  return { result, plan, entry, dm }
}
