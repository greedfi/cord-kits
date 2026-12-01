import { maybeDm } from '../dm.js'
import { writeCase } from '../record.js'
import { cleanText } from '../text.js'
import { applyMessageActions, automodPunishmentBlock, planPunishment } from './actions.js'

export async function handleAutoMod(message, {
  automod,
  cases,
  config,
  edited = false,
}) {
  if (!message?.guild || !message.author || message.author.bot || message.system) return null
  if (!message.content) return null
  const settings = config.get().guilds?.[message.guild.id]
  const result = automod.evaluate(message, settings, { edited })
  if (!result) return null
  const me = message.guild.members?.me ?? await message.guild.members.fetchMe()
  const wantsPunishment = Boolean(result.combined.warn || result.combined.timeoutMinutes)
  let member = message.member
  if (!member && wantsPunishment && message.guild.members?.fetch) {
    member = await message.guild.members.fetch(message.author.id).catch(() => null)
  }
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
