// What the page asks a computer to do: connect the AI tools there with this hub, or take it out of them. A page can't change files on a
// computer. The program there can: it asks for work with each report, does it, and tells with a later report how it went.
import { randomBytes } from 'node:crypto'
const LIVES = 2 * 60_000
// Keep what is said from now on, also what was said before, or nothing more.
export const HISTORY = ['new', 'all', 'off']

export class Setups {
  constructor(now = Date.now) { this.now = now; this.asked = new Map() }

  /** No `tools` means all that are found there. */
  ask(computer, { tools, docs, off, history, first } = {}, lives = LIVES) {
    const id = randomBytes(6).toString('hex')
    const some = Array.isArray(tools) ? tools.filter(t => typeof t === 'string' && /^[a-z-]{1,30}$/.test(t)).slice(0, 30) : null
    this.asked.set(computer, { until: this.now() + lives, setup: { id, tools: some, docs: docs === true, off: off === true, ...(HISTORY.includes(history) && { history }), ...(typeof first === 'boolean' && { first }) } })
    return id
  }
  /** What a computer that has just reported still has to do, or null. */
  next(computer, report) {
    const wanted = this.asked.get(computer)
    if (!wanted || !report?.setup) return null
    if (report.setup.did === wanted.setup.id || wanted.until < this.now()) { this.asked.delete(computer); return null }
    return wanted.setup
  }
  isWaiting(computer) { const w = this.asked.get(computer); return w !== undefined && w.until >= this.now() }
  forget(computer) { this.asked.delete(computer) }
}
