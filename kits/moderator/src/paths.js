import path from 'node:path'

export function dataDir() {
  return process.env.DATA_DIR
    ? path.resolve(process.env.DATA_DIR)
    : path.join(process.cwd(), 'data')
}

export function dataFile(name) {
  return path.join(dataDir(), name)
}
