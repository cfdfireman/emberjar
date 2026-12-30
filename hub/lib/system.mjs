// How busy the machine is that this server runs on: processor, memory and disk. In a container these are the container's own numbers.
import { cpus, freemem, totalmem } from 'node:os'
import { statfsSync } from 'node:fs'

const FRESH = 2000
const count = v => Number.isSafeInteger(v) && v >= 0 ? v : 0
/** Of a computer's report only what makes sense: shares up to 100, and never more used than there is. */
export function machine(m) {
  if (!m || typeof m !== 'object') return null
  const pair = (used, all) => count(all) ? { used: Math.min(count(used), count(all)), all: count(all) } : null
  return { cpu: Number.isFinite(m.cpu) && m.cpu >= 0 ? Math.min(100, Math.round(m.cpu)) : null, memory: pair(m.used, m.memory), disk: pair(m.filled, m.disk) }
}
const times = all => all.reduce((sum, c) => { const t = c.times; return { idle: sum.idle + t.idle, all: sum.all + t.user + t.nice + t.sys + t.idle + t.irq } }, { idle: 0, all: 0 })

export class System {
  constructor({ folder, now = Date.now, cores = cpus, total = totalmem, free = freemem, disk = statfsSync }) { Object.assign(this, { folder, now, cores, total, free, disk, last: null, before: times(cores()) }) }
  view() {
    if (this.last && this.now() - this.last.at < FRESH) return this.last.is
    const t = times(this.cores()), passed = t.all - this.before.all
    let disk = {}
    // Not every place tells how full it is.
    try { const d = this.disk(this.folder); disk = { filled: (d.blocks - d.bfree) * d.bsize, disk: (d.blocks - d.bfree + d.bavail) * d.bsize } } catch { /* left out */ }
    const is = machine({ cpu: passed > 0 ? 100 * (1 - (t.idle - this.before.idle) / passed) : this.last?.is.cpu ?? NaN, used: this.total() - this.free(), memory: this.total(), ...disk })
    this.before = t; this.last = { at: this.now(), is }
    return is
  }
}
