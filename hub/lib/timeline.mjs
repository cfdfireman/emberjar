// A timeline of the day: which tool worked on what and when. Made only from what the computers report anyway, and of what was said in a
// session no more than its title is kept.
import { chmodSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

const MINUTE = 60_000, DAY = 86_400_000, KEPT = 60 * DAY, MOST = 200_000, SESSIONS = 200, ROWS = 20_000
/** A pause shorter than this is none, and what goes on after a longer silence is something new. */
export const GAP = MINUTE
/** How often a stretch that grows is written. */
export const WRITE = 15_000
const KIND = { working: 'working', waiting: 'waiting', maybe: 'stuck', error: 'stuck' }

// A head tells its project, program, tokens and time left in one line, each only where it is known. Some of them change all the time.
const PROGRAMS = new Set(['Desktop app', 'Terminal', 'VS Code', 'VS Code chat, delayed', 'Android Studio', 'JetBrains IDEs', 'Cursor', 'Cline'])
const PASSING = /^(?:\S+ in, \S+ out|\d+ pending|\d+ of \d+\b.*|done .*|≈.*|.*\bleft|.*rough guess)$/
function wordsOf(head, tool) {
  const title = head.text === 'Session' ? '' : head.text
  const parts = head.about.split(' · ').map(p => p.trim()).filter(p => p && !PASSING.test(p))
  // Without a name of its own, a session goes by the name of its folder, and that is the project.
  const isProgram = parts.length < 2 && (!parts[0] || PROGRAMS.has(parts[0]) || parts[0] === tool.source.split(' · ')[0])
  return { title, project: isProgram ? title : parts[0] }
}

/** The sessions of a tool, each with its own state. A tool that tells of none, or not of the one that counts, is one itself. */
export function sessionsOf(tool) {
  if (!tool.there || tool.state === 'none') return []
  const heads = tool.lines.filter(l => l.mark === 'head').slice(0, SESSIONS), one = { tool: tool.id, name: tool.name }
  const all = heads.filter(h => h.state && h.state !== 'none').map(h => ({ ...one, state: h.state, ...wordsOf(h, tool) }))
  if (!all.some(s => s.state === tool.state)) all.push({ ...one, state: tool.state, ...(heads.length === 1 ? wordsOf(heads[0], tool) : { title: '', project: '' }) })
  return all
}

/** Which session is which one of before. A report gives them no lasting name, so they go by title and project; one that gets its title
    only later has the same state and a name in common. Returns the pairs, and those of before that are not there any more. */
export function match(had, found) {
  const left = new Set(had), pairs = new Map()
  const isSame = (a, b) => a.title === b.title && a.project === b.project, isAlike = (a, b) => a.state === b.state
  const isAkin = (a, b) => isAlike(a, b) && (!a.title || !b.title || a.project === b.project || a.title === b.project || a.project === b.title)
  for (const fits of [(a, b) => isSame(a, b) && isAlike(a, b), isSame, isAkin])
    for (const f of found) {
      if (pairs.has(f)) continue
      for (const h of left) if (h.tool === f.tool && fits(h, f)) { pairs.set(f, h); left.delete(h); break }
    }
  return { pairs, left }
}

/** How long it is in all, where some of it may lie upon another. */
function lengthOf(stretches) {
  let sum = 0, end = 0
  for (const s of stretches) { sum += Math.max(0, s.to - Math.max(s.from, end)); end = Math.max(end, s.to) }
  return sum
}

export class Timeline {
  constructor({ path, now = Date.now, log = () => {} }) {
    Object.assign(this, { now, log, listeners: new Set(), computers: new Map(), unsaved: new Set(), saved: now(), added: 0 })
    const db = this.db = new DatabaseSync(path)
    db.exec(`PRAGMA busy_timeout = 5000; PRAGMA journal_mode = TRUNCATE; PRAGMA synchronous = NORMAL; PRAGMA secure_delete = ON;
      CREATE TABLE IF NOT EXISTS stretches (id INTEGER PRIMARY KEY, pc TEXT, computer TEXT, tool TEXT, name TEXT, state TEXT, began INTEGER, ended INTEGER, title TEXT, project TEXT);
      CREATE INDEX IF NOT EXISTS stretches_ended ON stretches (ended);`)
    if (path !== ':memory:') chmodSync(path, 0o600)
    this.put = db.prepare('INSERT INTO stretches (pc, computer, tool, name, state, began, ended, title, project) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    this.grow = db.prepare('UPDATE stretches SET ended = ?, title = ?, project = ? WHERE id = ?')
    this.within = db.prepare(`SELECT computer, tool, name, state, began, ended, title, project FROM stretches WHERE ended > ? AND began < ? ORDER BY began, id LIMIT ${ROWS}`)
    // Numbers come in as fractions, and only whole ones are divided into whole days.
    this.some = db.prepare(`SELECT DISTINCT (began + CAST(? AS INTEGER)) / ${DAY} AS first, (ended - 1 + CAST(? AS INTEGER)) / ${DAY} AS last FROM stretches`)
    // What was going on just before a restart can go on, if it is told of again in time.
    for (const r of db.prepare('SELECT * FROM stretches WHERE ended > ? ORDER BY ended DESC LIMIT 1000').all(now() - 2 * GAP)) {
      if (!this.computers.has(r.pc)) this.computers.set(r.pc, { at: 0, tools: null, all: [] })
      this.computers.get(r.pc).all.push({ id: r.id, pc: r.pc, computer: r.computer, tool: r.tool, name: r.name, kind: r.state, state: '', from: r.began, to: r.ended, title: r.title, project: r.project })
    }
  }
  close() { this.save(); this.db.close() }
  listen(l) { this.listeners.add(l); return () => this.listeners.delete(l) }
  changed() { for (const l of this.listeners) l() }

  /** What the computers are at, as status.view() has it. Time goes on only by their reports: what is between two of them is known, what comes after the last is not. */
  look(computers) {
    for (const c of computers) if (c.online && c.seen) this.heed(c)
    if (this.now() - this.saved >= WRITE || this.now() < this.saved) this.save()
  }

  heed(c) {
    const last = this.computers.get(c.id) ?? { at: 0, tools: null, all: [] }, at = c.seen
    if (at === last.at && c.tools === last.tools) return
    // Where the clock was set back, nothing of before fits any more.
    const had = at < last.at ? [] : last.all.filter(s => at - s.to < GAP)
    const found = c.tools.flatMap(sessionsOf).filter(s => KIND[s.state]).slice(0, SESSIONS).map(s => ({ ...s, kind: KIND[s.state], state: KIND[s.state] }))
    const { pairs, left } = match(had, found), all = []
    for (const f of found) {
      const s = pairs.get(f)
      // `state` is that of the last report, `kind` that of the stretch: a session at rest has none, yet its last stretch may go on.
      if (s && s.kind === f.kind) { Object.assign(s, { to: at, state: f.state, title: f.title, project: f.project }); this.unsaved.add(s); all.push(s); continue }
      if (s) this.end(s, at)
      all.push({ ...f, pc: c.id, computer: c.name, from: at, to: at })
    }
    for (const s of left) { this.end(s, at); all.push(s) }
    this.computers.set(c.id, { at, tools: c.tools, all })
  }
  /** It went on until this report, which is the first that has it no more. */
  end(s, at) { if (s.state) { s.to = at; s.state = ''; this.unsaved.add(s) } }

  /** Writes what is new or has grown, all at once. */
  save() {
    this.saved = this.now()
    // What was seen in one report only has no length.
    const all = [...this.unsaved].filter(s => s.to > s.from)
    if (!all.length) return this.unsaved.clear()
    try {
      const ids = []
      this.db.exec('BEGIN')
      try {
        for (const s of all) if (s.id) this.grow.run(s.to, s.title, s.project, s.id); else ids.push([s, Number(this.put.run(s.pc, s.computer, s.tool, s.name, s.kind, s.from, s.to, s.title, s.project).lastInsertRowid)])
        this.db.exec('COMMIT')
      } catch (e) { this.db.exec('ROLLBACK'); throw e }
      for (const [s, id] of ids) s.id = id
      this.unsaved.clear()
      if ((this.added += ids.length) > 10_000) this.trim()
    } catch (e) {
      // A full disk must not end the hub. It is tried again, though not with more and more.
      this.log(`The timeline could not be kept: ${e.message}`)
      if (this.unsaved.size > 5000) this.unsaved.clear()
      return
    }
    this.changed()
  }

  /** What was done between two times, at most 48 hours. */
  day(from, to) {
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from || to - from > 2 * DAY) throw new Error('The timeline shows from one time to a later one, at most 48 hours.')
    this.save()
    const computers = new Map()
    for (const r of this.within.all(from, to)) {
      if (!computers.has(r.computer)) computers.set(r.computer, new Map())
      const tools = computers.get(r.computer)
      if (!tools.has(r.tool)) tools.set(r.tool, { id: r.tool, name: r.name, stretches: [] })
      const tool = tools.get(r.tool)
      tool.name = r.name
      tool.stretches.push({ from: Math.max(from, r.began), to: Math.min(to, r.ended), state: r.state, title: r.title, project: r.project })
    }
    const sorted = all => all.sort((a, b) => a.name.localeCompare(b.name)), sum = (t, state) => lengthOf(t.stretches.filter(s => s.state === state))
    return { from, to, computers: sorted([...computers].map(([name, tools]) => ({ name, tools: sorted([...tools.values()].map(t => ({ id: t.id, name: t.name, worked: sum(t, 'working'), waited: sum(t, 'waiting'), stretches: t.stretches }))) }))) }
  }

  /** The days that have something, the first first. `offset` is how many minutes the person's clock is ahead of UTC: 60 in Berlin in winter. */
  days(offset = 0) {
    this.save()
    const days = new Set(), by = Math.round(Math.max(-1440, Math.min(1440, Number(offset) || 0))) * MINUTE
    for (const { first, last } of this.some.all(by, by)) for (let d = first; d <= last; d++) days.add(d)
    return [...days].sort((a, b) => a - b).map(d => new Date(d * DAY).toISOString().slice(0, 10))
  }

  trim() {
    this.added = 0
    this.db.prepare('DELETE FROM stretches WHERE ended < ?').run(this.now() - KEPT)
    this.db.prepare(`DELETE FROM stretches WHERE id IN (SELECT id FROM stretches ORDER BY ended DESC, id DESC LIMIT -1 OFFSET ${MOST})`).run()
  }
  /** Removes all of it, or that of one computer. What goes on just now begins anew. */
  clear(computer) {
    this.save()
    const isIt = name => computer === undefined || name === computer
    for (const s of this.unsaved) if (isIt(s.computer)) this.unsaved.delete(s)
    for (const c of this.computers.values()) c.all = c.all.filter(s => !isIt(s.computer))
    const { changes } = computer === undefined ? this.db.prepare('DELETE FROM stretches').run() : this.db.prepare('DELETE FROM stretches WHERE computer = ?').run(computer)
    this.changed()
    return Number(changes)
  }
}
