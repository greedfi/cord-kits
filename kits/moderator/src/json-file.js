import fs from 'node:fs'
import path from 'node:path'

export function readJson(filePath, fsImpl = fs) {
  try {
    return { ok: true, value: JSON.parse(fsImpl.readFileSync(filePath, 'utf8')) }
  } catch (error) {
    if (error.code === 'ENOENT') return { ok: false, missing: true, error }
    throw error
  }
}

export function writeJsonAtomic(filePath, value, fsImpl = fs) {
  fsImpl.mkdirSync(path.dirname(filePath), { recursive: true })
  const tmp = `${filePath}.${process.pid}.tmp`
  fsImpl.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`)
  fsImpl.renameSync(tmp, filePath)
}
