// Small JSON files, each replaced whole, so that a crash never leaves half a file.
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { randomBytes } from 'node:crypto'

export function readJson(path, otherwise = null) {
  try { return JSON.parse(readFileSync(path, 'utf8')) }
  catch (e) { if (e.code === 'ENOENT' || e instanceof SyntaxError) return otherwise; throw e }
}
export function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const next = `${path}.${randomBytes(4).toString('hex')}.new`
  writeFileSync(next, JSON.stringify(value, null, 1), { mode: 0o600 })
  renameSync(next, path)
}
export const remove = path => rmSync(path, { recursive: true, force: true })
export function listFiles(folder) { try { return readdirSync(folder) } catch (e) { if (e.code === 'ENOENT') return []; throw e } }
export function listJson(folder) {
  return listFiles(folder).filter(n => n.endsWith('.json')).map(n => readJson(join(folder, n))).filter(Boolean)
}
