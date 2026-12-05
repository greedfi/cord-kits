# Moderator kit

This kit is a starting point. Change the rules, the actions, and the commands to fit the server. You do not have to rewrite the bot.

It ships with numbered cases, an embed mod log, warn / timeout / kick / ban (and the matching undo commands), purge, channel lock, slowmode, six auto-mod rules, a manual raid mode, and a join-rate switch that turns raid mode on. New filters and the join guard are off until you enable them. The invite does not request Administrator, and it does not request Manage Guild.

Requires Node.js 20 or newer.

## Customize or add a rule

Each auto-mod rule is one file under `src/automod/`. The runner calls `(message, ruleConfig) => hit | null`.

1. Copy `src/automod/caps.js` to `src/automod/myrule.js`. Export `myrule(message, ruleConfig)` and return `{ detail }` or `null`.
2. Register it in `createRuleList` inside `src/automod/index.js` with a config key and `onEdit: true`. Use `onEdit: false` when the rule counts messages, the way spam does. Spam counters stay in memory and are not shared across processes.
3. Add the object to `config.schema.json`, `config.example.json`, and `defaultGuildSettings()` in `src/settings.js`. Keep `additionalProperties: false` so a typo fails validation.
4. Add the rule name to `FILTER_KEYS` in `src/settings.js`, and a choice on `/settings filter` in `src/commands.js`, if it should have a toggle.
5. Add a test under `test/` and run `npm test`.

`config.json` stays the source of truth. `/settings` and hand edits both go through the schema.

## Intents

| Intent | Enum | Privileged |
| --- | --- | --- |
| Guilds | `Guilds` | no |
| Guild Messages | `GuildMessages` | no |
| Message Content | `MessageContent` | yes |
| Server Members | `GuildMembers` | yes |

Turn on **Message Content Intent** and **Server Members Intent** in the Developer Portal or the filters and join hold will not see message text or new members.

Edits are checked even when the message was not in the cache: the bot asks Discord for the new text and skips the edit only when that text did not change. A deleted message is ignored. Joins that happen while the bot is offline are not counted and are not held retroactively.

## Permissions

The default invite is **1477737278550**. That is the previous set, plus Embed Links, Add Reactions, Create Public Threads, Create Private Threads, and Send Messages in Threads, so `/lock` can deny those on `@everyone`. Administrator is not included. Manage Guild is not included. Owners can still turn on Discord’s own AutoMod in Server Settings. This bot does not sync native AutoMod rules.

| Feature | Bot needs | Command default (user) |
| --- | --- | --- |
| Replies and log embeds | View Channel, Send Messages, Embed Links | — |
| `/purge` and auto-mod delete | Manage Messages, Read Message History | Manage Messages for `/purge` |
| `/warn`, `/warnings`, `/case`, `/cases`, `/unwarn` | Send Messages | Moderate Members |
| `/timeout`, `/untimeout`, join-hold timeout | Moderate Members | Moderate Members |
| `/kick` | Kick Members | Kick Members |
| `/ban`, `/unban` | Ban Members | Ban Members |
| `/lock`, `/unlock`, `/slowmode`, raid slowmode | Manage Channels, Manage Roles, View Channel, Send Messages. Lock also uses Add Reactions and the thread permissions when the bot has them in that channel | Manage Channels for lock and slowmode. `/raid` stays Moderate Members so mods can toggle a raid that is already configured |
| Raid role hold | Manage Roles | — |
| `/settings` | Write `config.json` | Manage Guild |

Invite URL template:

```
https://discord.com/oauth2/authorize?client_id=<CLIENT_ID>&scope=bot%20applications.commands&permissions=1477737278550
```

Commands are disabled in DMs. `/warn`, `/unwarn`, timeout, kick, ban, and auto-mod warn / timeout all use the same hierarchy check. The bot refuses to act on itself, the server owner, or anyone whose highest role is at or above the bot or the acting moderator. The server owner may act on members below the bot. A blocked auto-mod warn or timeout still deletes the message when the rule asked for a delete.

## Setup

```bash
cd kits/moderator
npm install
cp .env.example .env
cp config.example.json config.json
```

`.env`:

| Variable | Required | Purpose |
| --- | --- | --- |
| `DISCORD_BOT_TOKEN` | yes | Bot token |
| `CLIENT_ID` | yes for `npm run register` | Application id |
| `GUILD_ID` | no | Register commands to one server. Omit for global commands. |
| `CONFIG_PATH` | no | Config file. Default `config.json` in the working directory. |
| `DATA_DIR` | no | Directory for cases, raid snapshots, and lock snapshots. Default `data/`. |

`config.json` is gitignored. `guilds` is keyed by server id. Copy `config.example.json`, replace the sample ids, and set `enabled` on the filters you want. The process watches the config directory. A bad write keeps the last good config and logs an error. Validate the file against `config.schema.json` (the process does this on every load). Extra fields are rejected.

```bash
npm run register
npm start
```

Global commands can take up to an hour to appear. Use either guild or global registration, not both, or delete the old set in the Developer Portal.

## Cases and the mod log

Every staff or auto-mod action that punishes or reverses gets a per-guild case id: warn, unwarn, clear, timeout, untimeout, kick, ban, unban, lock, unlock, purge, slowmode, raid on/off, auto-mod, and join hold. The mod log is one embed (case, action, target, moderator, reason, extras) in `modLogChannelId`. If the embed send fails, the bot sends the same line as plain text.

`dmOnAction` defaults to true. Warn, timeout, kick, and ban DM the server name, the action, the duration when there is one, and the reason. Kick and ban send the DM first. A closed DM is not fatal. The reply and the log say `DM failed`.

### Migrating `data/warnings.json`

On first start, if `data/cases.json` does not exist and `data/warnings.json` does, each warning is copied into `data/cases.json` as a `warn` case. The original ids are kept, and the next case id continues after the highest one. The old file is left on disk and is not read again once `data/cases.json` exists. If `data/cases.json` is corrupt, the process stops and does not replace it. If only `data/warnings.json` is corrupt, the bot logs that, starts with no cases, and does not delete the file. Both paths are gitignored, along with `data/raid-snapshots.json` and `data/lock-snapshots.json`.

## Auto-mod

All six rules default to off. Each rule has `enabled`, `actions` (`delete`, `warn`, `timeout`), `timeoutMinutes` (used when `timeout` is in `actions`), and its own exempt roles and channels. Guild-level `exemptRoleIds` and `exemptChannelIds` apply to every rule. A thread uses its parent channel exemption too. Bots are skipped. Kick and ban are not filter actions.

| Rule | Default trigger |
| --- | --- |
| `word` | The existing whole-word or contains list, case-insensitive. |
| `links` | The existing allowlist or blocklist, including subdomain matching. |
| `invites` | `discord.gg` and `discord.com` / `discordapp.com` `/invite/` links, even when the link rule is off. |
| `spam` | 5 messages in 5 seconds from one member in one channel. In-memory only. Idle counters are dropped after the window. |
| `mentions` | More than 5 unique user mentions, role mentions, `@everyone`, or `@here`. |
| `caps` | A message of at least 8 characters whose letters are at least 70% uppercase. |

If several rules hit one message, the bot deletes once, stores at most one warn, applies the longest timeout, and records every rule that fired.

Edit `actions` in `config.json`. `/settings filter` only turns a rule on or off and leaves the action list alone. Safe default actions are `delete` only, which matches the old word and link filters.

## Raid mode and channel tools

`/raid on` writes `raidMode.enabled` and applies slowmode on `channelIds`, the same as before. Snapshots live in `data/raid-snapshots.json`. Turning raid mode off restores those slowmodes. Set `channelIds` and `joinHold` before the join guard is useful. `/slowmode` sets native slowmode on one channel and does not turn raid mode on. While raid mode is on for a channel, turning raid mode off still restores the pre-raid slowmode.

`/lock` denies only the bits the bot holds in that channel, and it always includes Send Messages. Skipped bits are listed in the reply. Re-invite with **1477737278550** so the bot can also deny reactions and threads. The previous overwrite is stored in `data/lock-snapshots.json` and restored by `/unlock` or re-applied on startup. Lock never uses Administrator. A corrupt lock snapshot is renamed to `lock-snapshots.json.corrupt-<time>-<pid>` and the bot starts with no locks rather than overwriting the bad file.

`joinGuard` defaults to off. When it is on, N joins inside the window (default 10 joins in 30 seconds) turns raid mode on the same way `/raid on` does and writes a case. The counter is in memory. Joins during downtime are not replayed. `/raid off` still turns raid mode off.

## Config fields

`guilds.<guild id>`:

| Field | Meaning |
| --- | --- |
| `modLogChannelId` | Channel for mod log embeds, or `null`. |
| `dmOnAction` | DM on warn, timeout, kick, and ban. Default true. |
| `exemptRoleIds`, `exemptChannelIds` | Skip every auto-mod rule. |
| `wordFilter` / `linkFilter` | Same match and domain behavior as before, plus actions and exempts. |
| `inviteFilter`, `spamFilter`, `mentionFilter`, `capsFilter` | The new rules. All default off. |
| `joinGuard.enabled` | Auto-enable raid mode on a join spike. Default false. |
| `joinGuard.joins`, `joinGuard.windowSeconds` | Default 10 joins in 30 seconds. `action` is `raid_mode`. |
| `raidMode.*` | Unchanged: slowmode channels and a timeout or role hold for new joins. |

`/raid on` still creates a default guild entry when the id is missing. A role gate adds the role. It does not remove other roles. Set that role’s channel overwrites so held members cannot speak.

## Commands

| Command | Behavior |
| --- | --- |
| `/warn` | Hierarchy check, DM, case, and a warning count. |
| `/warnings` | Active warnings for a member (id, running count, time, moderator, reason). |
| `/case`, `/cases` | One case, or the 10 most recent cases for a member. |
| `/unwarn` | Remove one warning by case id, or `clear` every active warning. Reason required. |
| `/timeout`, `/untimeout` | Discord timeout, 1–40320 minutes, and the undo. |
| `/kick`, `/ban`, `/unban` | Ban still takes `delete_days` from 0 to 7. `/unban` takes a raw user id. |
| `/purge` | Deletes up to 100 messages younger than 14 days. Optional user filter scans the last 100. |
| `/lock`, `/unlock`, `/slowmode` | Channel tools. Slowmode is 0–21600 seconds. |
| `/raid` | `on` or `off`. |
| `/settings` | View or change the mod log, filters, exempts, DMs, raid setup, and join guard. |

There is no warn threshold and no softban in this version.

## Upgrading from 0.1.0

Update `config.json` from `config.example.json` before restarting. The new keys are required: `dmOnAction`, the exempt lists, `inviteFilter`, `spamFilter`, `mentionFilter`, `capsFilter`, `joinGuard`, and `actions`, `timeoutMinutes`, and exempt lists on the word and link filters. A config that fails the schema on first load stops the process. After a good load, a bad write keeps the last good config.

Warnings move from `data/warnings.json` to `data/cases.json` as described above.

## Hosting

`Dockerfile` uses `node:20-slim` and runs as the `node` user. `railway.json` sets `restartPolicyType` to `ALWAYS`.

Point the Railway service root at `kits/moderator`. Set `DISCORD_BOT_TOKEN` and `CLIENT_ID`. Provide `config.json` at `/app/config.json` or `CONFIG_PATH`. The file is gitignored, so a git deploy does not include it. The `node` user must be able to write `config.json` for `/raid` and `/settings`, and write `DATA_DIR` (default `data/`) for cases, lock snapshots, and raid snapshots. Do not point two bot processes at the same `DATA_DIR`.

## Not in this kit

Warn ladders, softban, tempban, filter kick/ban, native AutoMod sync, account-age gates, and anti-nuke are intentionally left out. Add a rule with the steps above instead of growing this into a different bot.
