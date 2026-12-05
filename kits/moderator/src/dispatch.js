import { MessageFlags } from 'discord.js'
import { handlers } from './handlers.js'
import { clip } from './text.js'

export { handlers }

export async function execute(interaction, ctx) {
  if (!interaction.isChatInputCommand()) return
  const handler = handlers[interaction.commandName]
  if (!handler) return
  if (!interaction.inGuild()) {
    await interaction.reply({ content: 'This bot only works in servers.', flags: MessageFlags.Ephemeral })
    return
  }
  try {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral })
    const content = await handler(interaction, ctx)
    await interaction.editReply(clip(content))
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    const text = error instanceof Error ? error.message : 'Command failed.'
    if (interaction.deferred || interaction.replied) {
      await interaction.editReply(text).catch((editError) => {
        console.error(`Could not report the command error: ${editError.message}`)
      })
    } else {
      await interaction.reply({ content: text, flags: MessageFlags.Ephemeral }).catch((replyError) => {
        console.error(`Could not report the command error: ${replyError.message}`)
      })
    }
  }
}
