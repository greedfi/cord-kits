import { channelHandlers } from './channel-commands.js'
import { settingsHandlers } from './settings-commands.js'
import { staffHandlers } from './staff-commands.js'

export const handlers = {
  ...staffHandlers,
  ...channelHandlers,
  ...settingsHandlers,
}
