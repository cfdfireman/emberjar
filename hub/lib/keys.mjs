// Who may do what. A key is ej_<id>_<secret>; only a hash of the secret is kept. One file for each, so that the command line
// and the running hub can both change them.
//   admin     signs in to the page and may do everything       tools     AI tools: the MCP endpoint only
//   computer  a PC that reports and gets docs to go along with a message, and may do nothing else
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { join } from 'node:path'
import { listJson, readJson, remove, writeJson } from './files.mjs'

export const ROLES = ['admin', 'tools', 'computer']
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
const CODE_LIVES = 15 * 60_000
const hash = s => createHash('sha256').update(s).digest('hex')
export const cleanName = s => String(s ?? '').replace(/[\p{C}\p{Z}]+/gu, ' ').trim().slice(0, 60)

export class Keys {
  constructor(folder, now = Date.now) { this.keys = join(folder, 'keys'); this.codes = join(folder, 'codes'); this.now = now; this.seen = new Map() }

  make(role, name, extra = {}) {
    if (!ROLES.includes(role)) throw new Error(`no such role: ${role}`)
    const id = randomBytes(6).toString('hex'), secret = randomBytes(24).toString('base64url')
    const key = { ...extra, id, role, name: cleanName(name) || role, made: this.now(), hash: hash(secret) }
    writeJson(join(this.keys, id + '.json'), key)
    return { id, name: key.name, token: `ej_${id}_${secret}` }
  }

  check(token) {
    const m = /^ej_([0-9a-f]{12})_([\w-]{32})$/.exec(token ?? '')
    const key = m && readJson(join(this.keys, m[1] + '.json'))
    if (!key || !timingSafeEqual(Buffer.from(hash(m[2])), Buffer.from(key.hash))) return null
    this.seen.set(key.id, this.now())
    return key
  }

  /**
   * Shows a computer that this is the hub it is paired with, before it sends its key to a new address. The address is the one this hub was
   * really reached at, so that the answer is of no use to a device that passes the question on.
   */
  prove(id, nonce, address) {
    const key = /^[0-9a-f]{12}$/.test(id ?? '') && /^[0-9a-f]{32}$/.test(nonce ?? '') ? readJson(join(this.keys, id + '.json')) : null
    return key?.role === 'computer' ? createHmac('sha256', key.hash).update(`emberjar-hub\n${nonce}\n${address}`).digest('hex') : null
  }

  list() { return listJson(this.keys).map(({ hash: _, ...k }) => ({ ...k, seen: this.seen.get(k.id) ?? null })).sort((a, b) => a.made - b.made) }
  has(id) { return /^[0-9a-f]{12}$/.test(id) && readJson(join(this.keys, id + '.json')) !== null }
  revoke(id) {
    if (!this.has(id)) return false
    // Without an admin nobody could sign in any more.
    const all = this.list()
    if (all.find(k => k.id === id).role === 'admin' && all.filter(k => k.role === 'admin').length === 1) throw new Error('This is the last sign-in key. Make another one first.')
    remove(join(this.keys, id + '.json'))
    return true
  }

  /** A code to type or paste on another computer. It works once, for a quarter of an hour. */
  makeCode() {
    for (const c of listJson(this.codes)) if (c.until < this.now()) remove(join(this.codes, c.id + '.json'))
    const code = Array.from({ length: 12 }, () => LETTERS[randomInt(LETTERS.length)]).join('')
    const id = hash(code)
    writeJson(join(this.codes, id + '.json'), { id, until: this.now() + CODE_LIVES })
    return { code: code.replace(/(.{4})(?=.)/g, '$1-'), until: this.now() + CODE_LIVES }
  }

  pair(code, name, os) {
    const id = hash(String(code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, ''))
    const known = readJson(join(this.codes, id + '.json'))
    if (!known || known.until < this.now()) return null
    remove(join(this.codes, id + '.json'))
    // The same computer paired anew takes the place of the old one.
    const own = cleanName(name) || 'Computer'
    for (const k of this.list()) if (k.role === 'computer' && k.name === own) this.revoke(k.id)
    return this.make('computer', own, { os: os === 'linux' ? 'linux' : 'windows' })
  }
}
