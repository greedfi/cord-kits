import { existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Client, Events, GatewayIntentBits } from 'discord.js'
import { handleAutoMod } from './automod/run.js'
import { createAutomod } from './automod/index.js'
import { createCaseStore } from './cases.js'
import { configFilePath, createConfigStore, createLogger, loadSchema } from './config.js'
import { execute } from './dispatch.js'
import { isDirectRun, loadEnv, redact, requireEnv } from './env.js'
import { createJoinWindow } from './join-guard.js'
import { onMemberJoin } from './joins.js'
import { createLockStore, reapplyLocks } from './lock.js'
import { dataFile } from './paths.js'
import { inviteUrl } from './permissions.js'
import { createRaidSync, desiredSlowmodes } from './raid.js'

const kitRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')

async function setSlowmode(guild, channelId, seconds) {
  const channel = guild.channels.cache.get(channelId)
    ?? await guild.channels.fetch(channelId).catch(() => null)
  if (!channel || typeof channel.setRateLimitPerUser !== 'function') {
    console.error(`Raid mode: channel ${channelId} does not support slowmode.`)
    return
  }
  await channel.setRateLimitPerUser(seconds, 'Raid mode').catch((error) => {
    console.error(`Raid mode slowmode failed for ${channelId}: ${error.message}`)
  })
}

export async function main() {
  loadEnv()
  const token = requireEnv('DISCORD_BOT_TOKEN')
  const filePath = configFilePath()
  if (!existsSync(filePath)) {
    throw new Error(`Missing ${filePath}. Copy config.example.json to config.json and edit it.`)
  }
  const config = createConfigStore({
    filePath,
    schema: loadSchema(path.join(kitRoot, 'config.schema.json')),
    logger: createLogger(),
  })
  const cases = createCaseStore({
    filePath: dataFile('cases.json'),
    warningsPath: dataFile('warnings.json'),
  })
  const locks = createLockStore({ filePath: dataFile('lock-snapshots.json') })
  const raid = createRaidSync({ filePath: dataFile('raid-snapshots.json') })
  const automod = createAutomod()
  const joinWindow = createJoinWindow()
  let ready = false

  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
      GatewayIntentBits.GuildMembers,
    ],
  })

  async function syncGuild(guild) {
    const raidMode = config.get().guilds?.[guild.id]?.raidMode
    const desired = desiredSlowmodes(raidMode)
    const known = raid.state(guild.id)
    const previous = new Map()
    for (const id of desired.keys()) {
      if (known.has(id)) continue
      const channel = guild.channels.cache.get(id) ?? await guild.channels.fetch(id).catch(() => null)
      previous.set(id, typeof channel?.rateLimitPerUser === 'number' ? channel.rateLimitPerUser : 0)
    }
    const result = raid.plan(guild.id, desired, (id) => previous.get(id) ?? 0)
    for (const change of result.changes) {
      await setSlowmode(guild, change.id, change.slowmodeSeconds)
    }
  }

  async function syncAll() {
    if (!ready) return
    const ids = new Set([
      ...client.guilds.cache.keys(),
      ...Object.keys(config.get().guilds ?? {}),
    ])
    for (const guildId of ids) {
      const guild = client.guilds.cache.get(guildId) ?? await client.guilds.fetch(guildId).catch(() => null)
      if (!guild) continue
      await syncGuild(guild).catch((error) => {
        console.error(`Raid sync failed for ${guildId}: ${error.message}`)
      })
    }
  }

  const ctx = { configStore: config, cases, locks }

  client.on(Events.MessageCreate, (message) => {
    handleAutoMod(message, { automod, cases, config, edited: false }).catch((error) => {
      console.error(redact(error))
    })
  })

  client.on(Events.MessageUpdate, (before, after) => {
    if (!after?.guild || !after.author || after.author.bot) return
    if (typeof before?.content !== 'string' || typeof after.content !== 'string') return
    if (before.content === after.content) return
    handleAutoMod(after, { automod, cases, config, edited: true }).catch((error) => {
      console.error(redact(error))
    })
  })

  client.on(Events.GuildMemberAdd, (member) => {
    onMemberJoin(member, { configStore: config, cases, joinWindow }).catch((error) => {
      console.error(redact(error))
    })
  })

  client.on(Events.InteractionCreate, (interaction) => {
    execute(interaction, ctx).catch((error) => {
      console.error(redact(error))
    })
  })

  config.onReload(() => {
    syncAll().catch((error) => console.error(redact(error)))
  })

  client.once(Events.ClientReady, (readyClient) => {
    ready = true
    console.log(`Logged in as ${readyClient.user.tag}`)
    const clientId = process.env.CLIENT_ID?.trim()
    if (clientId) console.log(`Invite: ${inviteUrl(clientId)}`)
    syncAll().catch((error) => console.error(redact(error)))
    reapplyLocks(readyClient, locks).catch((error) => console.error(redact(error)))
  })

  const shutdown = () => {
    config.close()
    client.destroy()
    process.exit(0)
  }
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)
  await client.login(token)
  return { client, config }
}

if (isDirectRun(import.meta.url)) {
  main().catch((error) => {
    console.error(redact(error.message ?? error))
    process.exit(1)
  })
}
