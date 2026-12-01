import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'

const root = fileURLToPath(new URL('..', import.meta.url))

describe('moderator packaging', () => {
  test('docker uses node 20 slim without ffmpeg and railway stays up', () => {
    const docker = readFileSync(path.join(root, 'Dockerfile'), 'utf8')
    assert.match(docker, /node:20-slim/)
    assert.doesNotMatch(docker, /ffmpeg/i)
    assert.match(docker, /USER node/)
    const railway = JSON.parse(readFileSync(path.join(root, 'railway.json'), 'utf8'))
    assert.equal(railway.deploy.restartPolicyType, 'ALWAYS')
    const ignore = readFileSync(path.join(root, '.gitignore'), 'utf8')
    assert.match(ignore, /^config\.json$/m)
    assert.match(ignore, /^\.env$/m)
    assert.match(ignore, /^data\/$/m)
    const env = readFileSync(path.join(root, '.env.example'), 'utf8')
    assert.match(env, /^DISCORD_BOT_TOKEN=$/m)
    assert.match(env, /^CLIENT_ID=$/m)
    const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
    assert.equal(pkg.version, '0.4.0')
    assert.equal(pkg.engines.node, '>=20')
    assert.ok(pkg.dependencies['discord.js'])
    assert.equal(pkg.dependencies['@discordjs/voice'], undefined)
    const names = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })
    for (const name of names) {
      assert.doesNotMatch(name, /youtube|ytdl|play-dl|yt-dlp/i, name)
    }
    const source = readTree(path.join(root, 'src'))
    assert.doesNotMatch(source, /Administrator/)
    assert.doesNotMatch(source, /youtube|ytdl|play-dl|yt-dlp/i)
    assert.doesNotMatch(readFileSync(path.join(root, 'src', 'permissions.js'), 'utf8'), /ManageGuild/)
    assert.doesNotMatch(readFileSync(path.join(root, 'src', 'index.js'), 'utf8'), /autoModeration/i)
  })
})

function readTree(dir) {
  let text = ''
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) text += readTree(full)
    else if (name.endsWith('.js')) text += readFileSync(full, 'utf8')
  }
  return text
}
