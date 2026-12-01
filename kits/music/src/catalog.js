export const CONTROL_COMMANDS = [
  'play',
  'playfile',
  'playskip',
  'playtop',
  'search',
  'pause',
  'resume',
  'skip',
  'back',
  'replay',
  'stop',
  'loop',
  'shuffle',
  'move',
  'remove',
  'clear',
  'seek',
  'forward',
  'rewind',
  'volume',
  'join',
  'leave',
  'sleep',
  'filter',
  'autoplay',
  'playlist',
]

export const CONFIG_COMMANDS = [
  'settings',
  'setup',
  'setdj',
  'setdjonly',
  'texttoggle',
  'voicetoggle',
]

export const OPEN_COMMANDS = ['queue', 'nowplaying', 'ping']

export const BUTTON_COMMANDS = {
  'np:pause': 'pause',
  'np:skip': 'skip',
  'np:back': 'back',
  'np:loop': 'loop',
  'np:shuffle': 'shuffle',
  'np:stop': 'stop',
  'np:lyrics': 'lyrics',
  'np:autoplay': 'autoplay',
}

export const LOOP_MODES = ['off', 'song', 'queue']

export const FILTER_IDS = ['off', 'bassboost', 'nightcore', '8d']
