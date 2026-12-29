// What AI tools looked up here, the last first. Kept in a file, so that it is still there after a restart or an update, and never longer
// than the last thousand.
import { readJson, writeJson } from './files.mjs'

export const MOST = 1000
export class Activity {
  constructor({ path, wait = 2000, log = () => {} }) {
    Object.assign(this, { path, wait, log, clock: null })
    const kept = readJson(path, [])
    this.all = (Array.isArray(kept) ? kept : []).filter(e => e && typeof e.tool === 'string' && Number.isFinite(e.at)).slice(0, MOST)
  }
  add(entry) {
    this.all.unshift(entry); this.all.length = Math.min(this.all.length, MOST)
    // Many at once are written once.
    this.clock ??= setTimeout(() => this.save(), this.wait).unref()
  }
  /** What still waits to be written. */
  save() { if (this.clock) this.write() }
  write() {
    clearTimeout(this.clock); this.clock = null
    // A full disk must not end the hub: the list goes on in memory.
    try { writeJson(this.path, this.all) } catch (e) { this.log(`The activity could not be kept: ${e.message}`) }
  }
  clear() { const n = this.all.length; this.all = []; this.write(); return n }
}
