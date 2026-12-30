// What AI tools looked up here, the last first. Kept in a file, so that it is still there after a restart or an update, and never longer
// than the last thousand.
import { readJson, writeJson } from './files.mjs'

export const MOST = 1000, WEB = 'straight to the internet'
export class Activity {
  constructor({ path, wait = 2000, log = () => {} }) {
    Object.assign(this, { path, wait, log, clock: null })
    const kept = readJson(path, [])
    this.all = (Array.isArray(kept) ? kept : []).filter(e => e && typeof e.tool === 'string' && Number.isFinite(e.at)).slice(0, MOST)
    // What a computer looked up before this stays out, also what was deleted here shortly before a restart.
    this.from = this.all.reduce((last, e) => Math.max(last, e.at), 0) || Date.now()
  }
  add(entry) {
    this.all.unshift(entry); this.all.length = Math.min(this.all.length, MOST)
    // Many at once are written once.
    this.clock ??= setTimeout(() => this.save(), this.wait).unref()
  }
  /** Lookups a computer tells of, each once however often it is told. */
  told(who, looks) {
    const known = new Set(this.all.map(e => e.id).filter(Boolean))
    // What was deleted here must not come back with the next report.
    const fresh = looks.filter(l => !known.has(l.id) && l.at > this.from)
    for (const l of fresh) this.add({ id: l.id, at: l.at, who: `${l.by}, ${who}`, tool: WEB, about: l.what, library: '', to: l.to, why: l.why, ms: null, ok: true })
    return fresh.length
  }
  /** What still waits to be written. */
  save() { if (this.clock) this.write() }
  write() {
    clearTimeout(this.clock); this.clock = null
    // A full disk must not end the hub: the list goes on in memory.
    try { writeJson(this.path, this.all) } catch (e) { this.log(`The activity could not be kept: ${e.message}`) }
  }
  clear(now = Date.now()) { const n = this.all.length; this.all = []; this.from = now; this.write(); return n }
}
