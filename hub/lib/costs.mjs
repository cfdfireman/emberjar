// How many tokens the AI tools used, by day, project, model and computer, and what that costs at the makers' prices. The computers count
// from the logs of their tools and send sums; nothing of what was said is in them.
import { chmodSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { cleanName } from './keys.mjs'

const DAY = 86_400_000, KEPT = 730
export const isDay = s => typeof s === 'string' && /^20\d\d-[01]\d-[0-3]\d$/.test(s) && !Number.isNaN(Date.parse(s))
const back = (day, n) => new Date(Date.parse(day) - n * DAY).toISOString().slice(0, 10)
export const dayOf = at => { const d = new Date(at), two = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}` }
const COUNTS = ['i', 'r', 'w', 'l', 'o']

export class Costs {
  constructor({ path, prices, now = Date.now }) {
    Object.assign(this, { prices, now, listeners: new Set() })
    const db = this.db = new DatabaseSync(path)
    db.exec(`PRAGMA busy_timeout = 5000; PRAGMA journal_mode = TRUNCATE; PRAGMA synchronous = NORMAL;
      CREATE TABLE IF NOT EXISTS used (tool TEXT, session TEXT, day TEXT, model TEXT, kind TEXT, project TEXT, computer TEXT, local INTEGER, i INTEGER, r INTEGER, w INTEGER, l INTEGER, o INTEGER, PRIMARY KEY (tool, session, day, model, kind, project)) WITHOUT ROWID;
      CREATE INDEX IF NOT EXISTS used_day ON used (day);`)
    if (path !== ':memory:') chmodSync(path, 0o600)
    const key = '(tool, session, day, model, kind, project)', all = 'INSERT INTO used VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    // A session has the same name wherever it is counted, so that a computer paired anew does not count twice. A count only ever grows: one
    // that comes smaller is from a log of which the beginning is gone.
    this.set = db.prepare(`${all} ON CONFLICT ${key} DO UPDATE SET computer = excluded.computer, local = MAX(local, excluded.local), ${COUNTS.map(c => `${c} = MAX(${c}, excluded.${c})`).join(', ')}`)
    this.more = db.prepare(`${all} ON CONFLICT ${key} DO UPDATE SET ${COUNTS.map(c => `${c} = ${c} + excluded.${c}`).join(', ')}`)
    this.sum = db.prepare(`SELECT day, tool, model, kind, project, computer, local, COUNT(DISTINCT session) AS sessions, ${COUNTS.map(c => `SUM(${c}) AS ${c}`).join(', ')} FROM used WHERE day > ? AND day <= ? GROUP BY day, tool, model, kind, project, computer, local`)
    this.old = db.prepare('DELETE FROM used WHERE day < ?')
    this.all = db.prepare('DELETE FROM used')
  }
  close() { this.db.close() }
  listen(l) { this.listeners.add(l); return () => this.listeners.delete(l) }
  changed() { for (const l of this.listeners) l() }
  /** The day it is where the person is: the hub's own clock may go by another zone than their computers do. */
  today() { return this.told && this.now() - this.told.at < 300_000 ? this.told.day : dayOf(this.now()) }
  /** Takes all counts away, of all days. */
  clear() { const { changes } = this.all.run(); this.changed(); return Number(changes) }
  trim() { this.old.run(back(dayOf(this.now()), KEPT)) }

  row(u, computer) {
    const text = (v, most) => typeof v === 'string' ? cleanName(v.slice(0, most)) : ''
    const model = typeof u?.model === 'string' ? u.model.replace(/[^\w.:/@+[\] -]/g, '').slice(0, 120) : '', n = u?.n
    if (typeof u?.tool !== 'string' || !/^[a-z-]{1,30}$/.test(u.tool) || !/^[0-9a-f]{16}$/.test(u.session) || !isDay(u.day) || !model || !/^[a-z0-9 ]{0,30}$/.test(u.kind ?? '') || !Array.isArray(n) || n.length !== 5 || !n.every(x => Number.isSafeInteger(x) && x >= 0 && x < 1e13)) return null
    if (u.day > back(dayOf(this.now()), -2) || u.day < back(dayOf(this.now()), KEPT)) return null
    return [u.tool, u.session, u.day, model, u.kind ?? '', text(u.project, 100), computer, u.local === true ? 1 : 0, ...n]
  }

  /** What a computer has counted. Returns how much it is by now, or null for what is no count. */
  put(computer, sent) {
    if (sent?.v !== 1 || !Array.isArray(sent.rows)) return null
    const rows = sent.rows.slice(0, 5000).map(u => this.row(u, computer)).filter(Boolean)
    if (rows.length) {
      this.db.exec('BEGIN')
      try { for (const r of rows) this.set.run(...r); this.db.exec('COMMIT') } catch (e) { this.db.exec('ROLLBACK'); throw e }
      this.changed()
    }
    if (isDay(sent.day) && Math.abs(Date.parse(sent.day) - Date.parse(dayOf(this.now()))) <= DAY) this.told = { day: sent.day, at: this.now() }
    return this.brief()
  }
  /** What was used here itself, in a chat with a model of the person's own. */
  count(u, computer = 'Emberjar') { const r = this.row({ day: this.today(), kind: 'here', ...u, local: true }, computer); if (r) { this.more.run(...r); this.changed() } }

  /** Today, and the last seven days: for a line in the tray app. */
  brief(day = this.today()) {
    const all = this.view(7, day), last = all.days.at(-1)
    return { today: last.cost, week: all.cost, tokens: last.tokens, local: last.local }
  }

  /** How the sum of the dearest model comes about, piece by piece. A price is the average where it changed, or differs by how much was sent. */
  workOf(rows, model) {
    const all = COUNTS.map(what => {
      const of = rows.filter(u => u.model === model && u[what] > 0), tokens = of.reduce((s, u) => s + u[what], 0)
      const cost = of.reduce((s, u) => s + (this.prices.cost({ ...u, i: 0, r: 0, w: 0, l: 0, o: 0, [what]: u[what] }) ?? 0), 0)
      return { what, tokens, cost, price: tokens && cost / tokens * 1e6 }
    }).filter(x => x.tokens > 0)
    return { model, all, cost: all.reduce((s, x) => s + x.cost, 0) }
  }

  /** `days` days up to and with `day`. */
  view(days = 30, day = this.today()) {
    const from = back(day, days), blank = () => ({ cost: 0, tokens: 0, local: 0 })
    const all = { ...blank(), days: Array.from({ length: days }, (_, n) => ({ day: back(day, days - 1 - n), ...blank(), by: {} })) }
    const byDay = new Map(all.days.map(d => [d.day, d])), parts = { tools: new Map(), models: new Map(), projects: new Map(), computers: new Map() }, unknown = new Map(), rows = this.sum.all(from, day)
    for (const u of rows) {
      const cost = this.prices.cost(u), tokens = COUNTS.reduce((s, c) => s + u[c], 0), isLocal = Boolean(u.local) || u.kind.startsWith('here')
      if (cost === null) unknown.set(u.model, (unknown.get(u.model) ?? 0) + tokens)
      const d = byDay.get(u.day)
      for (const x of [all, d]) { x.cost += cost ?? 0; x.tokens += tokens; if (isLocal) x.local += tokens }
      d.by[u.tool] = (d.by[u.tool] ?? 0) + (cost ?? 0)
      for (const [part, name] of [['tools', u.tool], ['models', u.model], ['projects', u.project], ['computers', u.computer]]) {
        const had = parts[part].get(name) ?? { name, ...blank(), sent: 0, cached: 0, got: 0, isKnown: true }
        had.cost += cost ?? 0; had.tokens += tokens; had.sent += u.i + u.w + u.l; had.cached += u.r; had.got += u.o
        if (isLocal) had.local += tokens
        if (cost === null) had.isKnown = false
        parts[part].set(name, had)
      }
    }
    const sorted = m => [...m.values()].sort((a, b) => b.cost - a.cost || b.tokens - a.tokens), dearest = sorted(parts.models).find(m => m.cost > 0)
    return { ...all, work: dearest ? this.workOf(rows, dearest.name) : null, ...Object.fromEntries(Object.entries(parts).map(([k, m]) => [k, sorted(m)])), unknown: [...unknown].map(([model, tokens]) => ({ model, tokens })).sort((a, b) => b.tokens - a.tokens), pricesAt: this.prices.at }
  }
}
