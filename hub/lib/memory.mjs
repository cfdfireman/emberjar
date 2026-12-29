// How much memory the hub and its docs engine use, now and over the last day, so that anyone can see whether it grows.
import { readFileSync } from 'node:fs'

const MB = 1 << 20
export const EVERY = 120_000, MOST = 720
/** What a process has in memory, by Linux's own books, or null where nobody tells. */
export function rssOf(pid, read = readFileSync) {
  if (!pid) return null
  try { return Number(/^VmRSS:\s+(\d+) kB/m.exec(read(`/proc/${pid}/status`, 'utf8'))?.[1]) * 1024 || null } catch { return null }
}
const round = n => n === null ? null : Math.round(n / MB)

export class Memory {
  constructor({ engine = () => null, now = Date.now, own = () => process.memoryUsage(), of = rssOf }) { Object.assign(this, { engine, now, own, of, all: [] }) }
  /** One look, kept for a day. */
  look() {
    const { rss, heapUsed } = this.own()
    this.all.push({ at: this.now(), hub: round(rss), heap: round(heapUsed), engine: round(this.of(this.engine())) })
    if (this.all.length > MOST) this.all.splice(0, this.all.length - MOST)
  }
  /** The last look. */
  view() { return this.all.at(-1) ?? null }
}
