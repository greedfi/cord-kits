import { PermissionFlagsBits } from 'discord.js'
import { joinGuardTripped } from './join-guard.js'
import { joinHoldAction } from './raid.js'
import { writeCase } from './record.js'
import { setRaidEnabled } from './settings.js'

export async function onMemberJoin(member, {
  configStore,
  cases,
  joinWindow,
  now = Date.now(),
}) {
  if (member.user?.bot) return
  let settings = configStore.get().guilds?.[member.guild.id] ?? null
  const guard = settings?.joinGuard
  if (guard?.enabled) {
    const count = joinWindow.record(member.guild.id, now, guard.windowSeconds * 1000)
    if (joinGuardTripped({
      enabled: true,
      count,
      joins: guard.joins,
      raidEnabled: settings.raidMode?.enabled,
    })) {
      const updated = configStore.update((draft) => setRaidEnabled(draft, member.guild.id, true))
      settings = updated.config.guilds[member.guild.id]
      await writeCase(cases, member.guild, settings, {
        type: 'raid',
        moderatorId: 'system',
        reason: `Join rate reached ${count} in ${guard.windowSeconds}s.`,
        extras: {
          enabled: true,
          automatic: true,
          joins: count,
          windowSeconds: guard.windowSeconds,
        },
      })
    }
  }
  await applyJoinHold(member, settings, cases)
}

async function applyJoinHold(member, settings, cases) {
  const action = joinHoldAction(settings?.raidMode)
  if (action.type === 'off') return
  const me = member.guild.members.me ?? await member.guild.members.fetchMe()
  if (action.type === 'error') {
    console.error('Raid mode role hold is missing roleId.')
    return
  }
  if (action.type === 'timeout') {
    if (!me.permissions.has(PermissionFlagsBits.ModerateMembers)) {
      console.error('Raid join hold needs Moderate Members.')
      return
    }
    await member.timeout(action.timeoutMs, 'Raid mode join hold')
    await writeCase(cases, member.guild, settings, {
      type: 'join-hold',
      targetId: member.id,
      targetTag: member.user?.tag,
      moderatorId: 'system',
      reason: `Raid mode join hold: timeout ${action.minutes} minute(s).`,
      extras: { minutes: action.minutes },
    })
    return
  }
  if (action.type !== 'role') return
  if (!me.permissions.has(PermissionFlagsBits.ManageRoles)) {
    console.error('Raid join hold needs Manage Roles.')
    return
  }
  const role = await member.guild.roles.fetch(action.roleId).catch(() => null)
  if (!role) {
    console.error(`Raid role ${action.roleId} was not found.`)
    return
  }
  if (role.position >= me.roles.highest.position) {
    console.error(`Move the bot role above ${role.id} before raid mode can assign it.`)
    return
  }
  await member.roles.add(role, 'Raid mode join hold')
  await writeCase(cases, member.guild, settings, {
    type: 'join-hold',
    targetId: member.id,
    targetTag: member.user?.tag,
    moderatorId: 'system',
    reason: `Raid mode join hold: role ${role.name} (${role.id}).`,
    extras: { roleId: role.id },
  })
}
