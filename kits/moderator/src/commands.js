import { ChannelType, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js'

const userOption = (required = true) => (option) => option
  .setName('user')
  .setDescription('Member')
  .setRequired(required)

const reasonOption = (required = true) => (option) => option
  .setName('reason')
  .setDescription('Reason recorded in the mod log')
  .setRequired(required)
  .setMaxLength(400)

const textChannel = (required = false) => (option) => option
  .setName('channel')
  .setDescription('Channel')
  .setRequired(required)
  .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)

const actionChoice = (option) => option
  .setName('action')
  .setDescription('Add or remove')
  .setRequired(true)
  .addChoices(
    { name: 'Add', value: 'add' },
    { name: 'Remove', value: 'remove' },
  )

export const commands = [
  new SlashCommandBuilder()
    .setName('warn')
    .setDescription('Record a warning for a member.')
    .setDMPermission(false)
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption(userOption())
    .addStringOption(reasonOption()),
  new SlashCommandBuilder()
    .setName('warnings')
    .setDescription('List active warnings for a member.')
    .setDMPermission(false)
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption(userOption()),
  new SlashCommandBuilder()
    .setName('case')
    .setDescription('Show one moderation case.')
    .setDMPermission(false)
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addIntegerOption((option) => option
      .setName('id')
      .setDescription('Case id')
      .setRequired(true)
      .setMinValue(1)),
  new SlashCommandBuilder()
    .setName('cases')
    .setDescription('List recent cases for a member.')
    .setDMPermission(false)
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption(userOption()),
  new SlashCommandBuilder()
    .setName('unwarn')
    .setDescription('Remove one warning or clear all warnings for a member.')
    .setDMPermission(false)
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption(userOption())
    .addStringOption(reasonOption())
    .addIntegerOption((option) => option
      .setName('case')
      .setDescription('Warning case id to remove')
      .setRequired(false)
      .setMinValue(1))
    .addBooleanOption((option) => option
      .setName('clear')
      .setDescription('Clear every active warning for this member')
      .setRequired(false)),
  new SlashCommandBuilder()
    .setName('timeout')
    .setDescription('Time a member out.')
    .setDMPermission(false)
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption(userOption())
    .addIntegerOption((option) => option
      .setName('minutes')
      .setDescription('Timeout length in minutes (28 days max)')
      .setRequired(true)
      .setMinValue(1)
      .setMaxValue(40320))
    .addStringOption(reasonOption()),
  new SlashCommandBuilder()
    .setName('untimeout')
    .setDescription('Remove a member’s timeout.')
    .setDMPermission(false)
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addUserOption(userOption())
    .addStringOption(reasonOption()),
  new SlashCommandBuilder()
    .setName('kick')
    .setDescription('Kick a member.')
    .setDMPermission(false)
    .setDefaultMemberPermissions(PermissionFlagsBits.KickMembers)
    .addUserOption(userOption())
    .addStringOption(reasonOption()),
  new SlashCommandBuilder()
    .setName('ban')
    .setDescription('Ban a user.')
    .setDMPermission(false)
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
    .addUserOption(userOption())
    .addStringOption(reasonOption())
    .addIntegerOption((option) => option
      .setName('delete_days')
      .setDescription('Delete their recent messages, in days')
      .setRequired(false)
      .setMinValue(0)
      .setMaxValue(7)),
  new SlashCommandBuilder()
    .setName('unban')
    .setDescription('Remove a ban by user id.')
    .setDMPermission(false)
    .setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
    .addStringOption((option) => option
      .setName('user')
      .setDescription('User id to unban')
      .setRequired(true)
      .setMinLength(17)
      .setMaxLength(20))
    .addStringOption(reasonOption()),
  new SlashCommandBuilder()
    .setName('purge')
    .setDescription('Delete recent messages from this channel.')
    .setDMPermission(false)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
    .addIntegerOption((option) => option
      .setName('count')
      .setDescription('How many messages to delete (14 days max)')
      .setRequired(true)
      .setMinValue(1)
      .setMaxValue(100))
    .addUserOption((option) => option
      .setName('user')
      .setDescription('Only delete messages from this user')
      .setRequired(false)),
  new SlashCommandBuilder()
    .setName('lock')
    .setDescription('Deny @everyone send access in a text channel.')
    .setDMPermission(false)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addChannelOption(textChannel(false))
    .addStringOption(reasonOption(false)),
  new SlashCommandBuilder()
    .setName('unlock')
    .setDescription('Restore a text channel locked by this bot.')
    .setDMPermission(false)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addChannelOption(textChannel(false))
    .addStringOption(reasonOption(false)),
  new SlashCommandBuilder()
    .setName('slowmode')
    .setDescription('Set slowmode on one channel without enabling raid mode.')
    .setDMPermission(false)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
    .addIntegerOption((option) => option
      .setName('seconds')
      .setDescription('Slowmode in seconds, 0 to clear')
      .setRequired(true)
      .setMinValue(0)
      .setMaxValue(21600))
    .addChannelOption((option) => option
      .setName('channel')
      .setDescription('Channel')
      .setRequired(false)
      .addChannelTypes(
        ChannelType.GuildText,
        ChannelType.GuildAnnouncement,
        ChannelType.GuildVoice,
        ChannelType.GuildStageVoice,
      ))
    .addStringOption(reasonOption(false)),
  new SlashCommandBuilder()
    .setName('raid')
    .setDescription('Turn raid mode on or off for this server.')
    .setDMPermission(false)
    .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
    .addStringOption((option) => option
      .setName('state')
      .setDescription('Whether raid mode is active')
      .setRequired(true)
      .addChoices(
        { name: 'On', value: 'on' },
        { name: 'Off', value: 'off' },
      )),
  new SlashCommandBuilder()
    .setName('settings')
    .setDescription('View or change this server’s moderation settings.')
    .setDMPermission(false)
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand((sub) => sub
      .setName('view')
      .setDescription('Show the saved moderation settings.'))
    .addSubcommand((sub) => sub
      .setName('modlog')
      .setDescription('Set or clear the mod log channel.')
      .addChannelOption(textChannel(false))
      .addBooleanOption((option) => option
        .setName('clear')
        .setDescription('Clear the mod log channel')
        .setRequired(false)))
    .addSubcommand((sub) => sub
      .setName('filter')
      .setDescription('Turn one auto-mod rule on or off.')
      .addStringOption((option) => option
        .setName('rule')
        .setDescription('Rule')
        .setRequired(true)
        .addChoices(
          { name: 'Word', value: 'word' },
          { name: 'Links', value: 'links' },
          { name: 'Invites', value: 'invites' },
          { name: 'Spam', value: 'spam' },
          { name: 'Mentions', value: 'mentions' },
          { name: 'Caps', value: 'caps' },
        ))
      .addBooleanOption((option) => option
        .setName('enabled')
        .setDescription('Whether the rule is on')
        .setRequired(true)))
    .addSubcommand((sub) => sub
      .setName('exempt-role')
      .setDescription('Add or remove a guild-wide exempt role.')
      .addRoleOption((option) => option
        .setName('role')
        .setDescription('Role')
        .setRequired(true))
      .addStringOption(actionChoice))
    .addSubcommand((sub) => sub
      .setName('exempt-channel')
      .setDescription('Add or remove a guild-wide exempt channel.')
      .addChannelOption((option) => option
        .setName('channel')
        .setDescription('Channel')
        .setRequired(true))
      .addStringOption(actionChoice))
    .addSubcommand((sub) => sub
      .setName('dm')
      .setDescription('Turn DM notices on or off.')
      .addBooleanOption((option) => option
        .setName('enabled')
        .setDescription('Send a DM for warn, timeout, kick, and ban')
        .setRequired(true)))
    .addSubcommand((sub) => sub
      .setName('raid-channel')
      .setDescription('Add or remove a raid-mode slowmode channel.')
      .addChannelOption(textChannel(true))
      .addStringOption(actionChoice))
    .addSubcommand((sub) => sub
      .setName('raid-slowmode')
      .setDescription('Set the slowmode raid mode applies.')
      .addIntegerOption((option) => option
        .setName('seconds')
        .setDescription('Slowmode in seconds')
        .setRequired(true)
        .setMinValue(0)
        .setMaxValue(21600)))
    .addSubcommand((sub) => sub
      .setName('raid-hold')
      .setDescription('Set what raid mode does to new joins.')
      .addStringOption((option) => option
        .setName('type')
        .setDescription('Join hold')
        .setRequired(true)
        .addChoices(
          { name: 'Off', value: 'off' },
          { name: 'Timeout', value: 'timeout' },
          { name: 'Role', value: 'role' },
        ))
      .addIntegerOption((option) => option
        .setName('minutes')
        .setDescription('Timeout length when the hold is a timeout')
        .setRequired(false)
        .setMinValue(1)
        .setMaxValue(40320))
      .addRoleOption((option) => option
        .setName('role')
        .setDescription('Role to add when the hold is a role')
        .setRequired(false)))
    .addSubcommand((sub) => sub
      .setName('joinguard')
      .setDescription('Turn automatic raid mode on a join spike on or off.')
      .addBooleanOption((option) => option
        .setName('enabled')
        .setDescription('Whether the join guard is on')
        .setRequired(true))
      .addIntegerOption((option) => option
        .setName('joins')
        .setDescription('Joins inside the window that enable raid mode')
        .setRequired(false)
        .setMinValue(2)
        .setMaxValue(100))
      .addIntegerOption((option) => option
        .setName('window')
        .setDescription('Window length in seconds')
        .setRequired(false)
        .setMinValue(1)
        .setMaxValue(600))),
]

export function commandData() {
  return commands.map((command) => command.toJSON())
}
