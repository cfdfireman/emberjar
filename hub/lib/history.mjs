// What was said with the AI tools, from the computers where the person switched that on. One database file, searched by words.
import { createHash, randomUUID } from 'node:crypto'
import { chmodSync, existsSync, renameSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

/** What an AI tool leaves on purpose: a note, a decision, a fact, or work for another to go on with. */
export const KINDS = ['note', 'decision', 'fact', 'handoff']
const DAY = 86_400_000, LONGEST = 20_000, TOOL = /^[a-z-]{1,30}$/
export const line = (v, most) => typeof v === 'string' ? v.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').trim().slice(0, most) : ''
export const body = v => typeof v === 'string' ? v.replace(/\r\n?/g, '\n').replace(/[^\P{Cc}\n\t]/gu, '') : ''

// The same list as in History.cs, where it is used before anything leaves a computer. What stands in the first group stays.
export const SECRETS = [
  String.raw`()-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)`,
  String.raw`()\b(?:sk|pk|rk)[-_](?=[\w-]*\d)[\w-]{16,}`,
  String.raw`()\b(?:gh[pousr]_|github_pat_|glpat-|xox[abeoprs]-|ej_|hf_|npm_|pypi-|AIza|ya29\.|AKIA|ASIA)(?=[\w.-]*\d)[\w.-]{12,}`,
  String.raw`()\beyJ[\w-]{8,}\.[\w-]{8,}(?:\.[\w-]+)?`,
  String.raw`(\b(?:Bearer|Basic)\s+)(?=[\w+/.=~-]*\d)[\w+/.=~-]{16,}`,
  String.raw`(\b[a-z][a-z0-9+.-]{1,20}:\/\/[^\s/:@]{0,100}:)[^\s/@]+(?=@)`,
  String.raw`(\b[\w-]{0,40}(?:password|passwd|passwort|passphrase|secret|token|api[-_ ]?key|access[-_ ]?key)["']?\s*(?::=|=>|[:=])\s*["'` + '`' + String.raw`]?)[^\s"'` + '`' + String.raw`,;]{6,}`,
  String.raw`(\b(?:password|passwort|passphrase|secret|token|api[-_ ]?key)\s+(?:is|ist)\s+["'` + '`' + String.raw`]?)(?=[^\s]*\d)[^\s"'` + '`' + String.raw`,;]{6,}`,
]
const MASKS = SECRETS.map(s => new RegExp(s, 'gi'))
/** Takes out what looks like a password or key. It knows the common forms, not every one. */
export const mask = text => MASKS.reduce((t, m) => t.replace(m, '$1[secret]'), text)

// Words that tell nothing about what a message is about.
const PLAIN = new Set(`about above add after again all also and any are ask because been before but can could did does doing done down each else even every few find first for from get give going good got had has have help her here him his how into its just know last let like look made make many maybe more most much must need new next not now off once one only other our out over please put really right run same say see set she should show some still such sure take than thank thanks that the their them then there these they thing things think this those through too try two under until use used using very want was way well were what when where which while who why will with without work would yes yet you your`.split(' '))
const words = q => [...new Set((q.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []))].slice(0, 24)
/** The part of a text around the first of the words. */
export function around(text, found, most) {
  if (text.length <= most) return text
  const low = text.toLowerCase(), at = Math.min(...found.map(w => low.indexOf(w)).filter(i => i >= 0), text.length - 1)
  const from = at === text.length - 1 ? 0 : Math.max(0, Math.min(at - (most >> 2), text.length - most))
  return `${from > 0 ? '… ' : ''}${text.slice(from, from + most).trim()}${from + most < text.length ? ' …' : ''}`
}

const idOf = (tool, session) => createHash('sha256').update(`${tool}\n${session}`).digest('hex').slice(0, 16)
const shape = t => ({ id: t.id, title: t.title || t.opening || 'Without a title', tool: t.tool, name: t.name, project: t.project, computer: t.computer, began: t.began, last: t.last })

export class History {
  /** `days` tells how long it is kept, 0 for ever. */
  constructor({ path, now = Date.now, days = () => 0 }) {
    Object.assign(this, { now, days, listeners: new Set(), known: null })
    try { this.open(path) } catch (e) {
      this.db.close()
      // Damaged (11) or no database at all (26): it is put aside, as all else this hub does must not wait for it.
      if (![11, 26].includes(e.errcode) || !existsSync(path)) throw e
      this.broken = `${path}.broken-${now()}`
      renameSync(path, this.broken); this.open(path)
    }
  }
  open(path) {
    const db = this.db = new DatabaseSync(path)
    // Whoever deletes something wants it gone, also from the file. One file at rest, so that a copy of the folder is whole.
    db.exec(`PRAGMA busy_timeout = 5000; PRAGMA auto_vacuum = FULL; PRAGMA journal_mode = TRUNCATE; PRAGMA synchronous = NORMAL; PRAGMA secure_delete = ON;
      CREATE TABLE IF NOT EXISTS talks (id TEXT PRIMARY KEY, tool TEXT NOT NULL, name TEXT NOT NULL, title TEXT NOT NULL, opening TEXT NOT NULL, project TEXT NOT NULL, computer TEXT NOT NULL, began INTEGER NOT NULL, last INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS said (id INTEGER PRIMARY KEY, talk TEXT NOT NULL, n INTEGER NOT NULL, role TEXT NOT NULL, at INTEGER NOT NULL, text TEXT NOT NULL, UNIQUE (talk, n));
      CREATE TABLE IF NOT EXISTS gone (id TEXT PRIMARY KEY, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS notes (id TEXT PRIMARY KEY, kind TEXT NOT NULL, state TEXT NOT NULL, wants TEXT NOT NULL, by TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS talks_last ON talks (last);
      CREATE VIRTUAL TABLE IF NOT EXISTS found USING fts5 (text, content = 'said', content_rowid = 'id', tokenize = 'porter unicode61 remove_diacritics 2');
      CREATE TRIGGER IF NOT EXISTS said_in AFTER INSERT ON said BEGIN INSERT INTO found (rowid, text) VALUES (new.id, new.text); END;
      CREATE TRIGGER IF NOT EXISTS said_out AFTER DELETE ON said BEGIN INSERT INTO found (found, rowid, text) VALUES ('delete', old.id, old.text); END;
      CREATE TRIGGER IF NOT EXISTS said_new AFTER UPDATE OF text ON said BEGIN INSERT INTO found (found, rowid, text) VALUES ('delete', old.id, old.text); INSERT INTO found (rowid, text) VALUES (new.id, new.text); END;
      INSERT INTO found (found, rank) VALUES ('secure-delete', 1);`)
    if (path !== ':memory:') chmodSync(path, 0o600)
    this.q = Object.fromEntries(Object.entries({
      talk: 'SELECT * FROM talks WHERE id = ?', gone: 'SELECT at FROM gone WHERE id = ?',
      begin: 'INSERT INTO talks VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      go: 'UPDATE talks SET name = ?, title = ?, opening = ?, project = ?, computer = ?, began = ?, last = ? WHERE id = ?',
      say: 'INSERT INTO said (talk, n, role, at, text) VALUES (?, ?, ?, ?, ?) ON CONFLICT (talk, n) DO UPDATE SET text = excluded.text, at = excluded.at, role = excluded.role WHERE text <> excluded.text',
      from: 'SELECT n, role, at, text FROM said WHERE talk = ? AND n >= ? ORDER BY n LIMIT ?', before: 'SELECT COUNT(*) AS c FROM said WHERE talk = ? AND n < ?', count: 'SELECT COUNT(*) AS c FROM said WHERE talk = ?',
      with: 'SELECT rowid AS id FROM found WHERE found MATCH ? LIMIT ?', one: 'SELECT s.n, s.role, s.at, s.text, t.id, t.tool, t.name, t.title, t.opening, t.project, t.computer, t.began, t.last FROM said s JOIN talks t ON t.id = s.talk WHERE s.id = ?',
      forget: 'INSERT INTO gone VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET at = excluded.at', dropSaid: 'DELETE FROM said WHERE talk = ?', drop: 'DELETE FROM talks WHERE id = ?',
      mark: 'INSERT INTO notes VALUES (?, ?, ?, ?, ?, ?)', kind: 'SELECT * FROM notes WHERE id = ?', turn: 'UPDATE notes SET state = ?, by = ?, at = ? WHERE id = ?', dropNote: 'DELETE FROM notes WHERE id = ?', anew: "UPDATE notes SET state = 'open', by = '' WHERE by = ? AND state = 'replaced'", lost: 'DELETE FROM notes WHERE id NOT IN (SELECT id FROM talks)',
      notes: `SELECT t.*, COALESCE(n.kind, 'note') AS kind, COALESCE(n.state, 'open') AS state, COALESCE(n.wants, '') AS wants, COALESCE(n.by, '') AS by FROM talks t LEFT JOIN notes n ON n.id = t.id WHERE t.tool = 'note' ORDER BY t.last DESC, t.rowid DESC`,
      projects: "SELECT project FROM talks WHERE project <> '' GROUP BY project ORDER BY MAX(last) DESC LIMIT 300",
      old: 'DELETE FROM said WHERE at < ?', empty: 'DELETE FROM talks WHERE id NOT IN (SELECT talk FROM said)', aged: 'SELECT 1 FROM said WHERE at < ? LIMIT 1',
      sum: 'SELECT (SELECT COUNT(*) FROM talks) AS talks, (SELECT COUNT(*) FROM said) AS said, (SELECT page_count FROM pragma_page_count) * (SELECT page_size FROM pragma_page_size) AS bytes',
      computers: 'SELECT computer AS name, COUNT(*) AS talks, MAX(last) AS last FROM talks GROUP BY computer ORDER BY computer', tools: 'SELECT tool, MAX(name) AS name FROM talks GROUP BY tool ORDER BY name',
    }).map(([k, sql]) => [k, db.prepare(sql)]))
  }
  close() { this.db.close() }
  listen(l) { this.listeners.add(l); return () => this.listeners.delete(l) }
  changed() { this.known = null; for (const l of this.listeners) l() }
  all(work) { this.db.exec('BEGIN'); try { const v = work(); this.db.exec('COMMIT'); return v } catch (e) { this.db.exec('ROLLBACK'); throw e } }

  /** Takes what a computer sends, as often as it sends it. Returns how many messages were in it that are kept, or null for what is no history. */
  put(computer, sent) {
    if (sent?.v !== 1 || !Array.isArray(sent.talks)) return null
    const now = this.now(), oldest = this.days() > 0 ? now - this.days() * DAY : 0
    let kept = 0
    this.all(() => {
      for (const t of sent.talks.slice(0, 200)) {
        const session = line(t?.session, 300)
        if (!TOOL.test(t?.tool) || !session || !Array.isArray(t.messages)) continue
        // Not by the computer: paired anew, or with its folder on two computers, a conversation is still the same one.
        const id = idOf(t.tool, session), had = this.q.talk.get(id), gone = this.q.gone.get(id)?.at ?? 0
        const given = t.messages.slice(0, 2000).map(m => ({ n: m?.n, role: m?.role === 'user' ? 'user' : 'assistant', at: Number.isSafeInteger(m?.at) && m.at > 0 ? Math.min(m.at, now) : now, text: mask(body(m?.text)).trim().slice(0, LONGEST) }))
          .filter(m => Number.isSafeInteger(m.n) && m.n >= 0 && m.text && m.at >= oldest && m.at > gone)
        if (!had && given.length === 0) continue
        const times = given.map(m => m.at), opening = had?.opening || line(given.find(m => m.role === 'user')?.text ?? '', 80), title = mask(line(t.title, 160)) || had?.title || '', project = line(t.project, 100) || had?.project || '', name = line(t.name, 60) || t.tool
        if (had) this.q.go.run(name, title, opening, project, computer, Math.min(had.began, ...times), Math.max(had.last, ...times), id)
        else this.q.begin.run(id, t.tool, name, title, opening, project, computer, Math.min(...times), Math.max(...times))
        for (const m of given) { this.q.say.run(id, m.n, m.role, m.at, m.text); kept++ }
      }
    })
    this.changed()
    return kept
  }

  /** A note an AI tool leaves for the others. */
  note(who, title, text, { kind = 'note', project = '', wants = '', replaces = '' } = {}) {
    const old = replaces && this.q.talk.get(replaces)
    if (replaces && old?.tool !== 'note') throw new Error('There is no note with the id that is to be replaced.')
    const session = randomUUID(), id = idOf('note', session)
    this.put(who, { v: 1, talks: [{ tool: 'note', name: kind[0].toUpperCase() + kind.slice(1), session, title, project: project || (old ? old.project : ''), messages: [{ n: 0, role: 'assistant', at: this.now(), text }] }] })
    this.all(() => {
      this.q.mark.run(id, kind, 'open', line(wants, 60), '', this.now())
      if (old) this.set(old.id, 'replaced', id)
    })
    this.changed()
    return id
  }
  set(id, state, by) { if (!this.q.kind.get(id)) this.q.mark.run(id, 'note', 'open', '', '', this.now()); this.q.turn.run(state, by, this.now(), id) }
  /** What was left on purpose, the newest first. */
  notes({ kind = '', project = '', open = false, limit = 100 } = {}) {
    return this.q.notes.all().filter(n => (!kind || n.kind === kind) && (!project || n.project.toLowerCase() === project.toLowerCase()) && (!open || n.state === 'open' || n.state === 'taken')).slice(0, limit)
      .map(n => ({ ...shape(n), kind: n.kind, state: n.state, wants: n.wants, by: n.by }))
  }
  /** For the page: every handoff that waits, however old, and then the newest of all else. */
  board(most = 100) {
    const open = this.notes({ kind: 'handoff', open: true, limit: Infinity }), ids = new Set(open.map(n => n.id))
    return [...open, ...this.notes({ limit: Infinity }).filter(n => !ids.has(n.id)).slice(0, most)]
  }
  /** Somebody goes on with it (`taken`), it is finished (`done`), or nobody does after all (`open`). Returns how it stood before, or null. */
  turn(id, state, by = '') {
    const n = this.q.kind.get(id)
    if (n?.kind !== 'handoff') return null
    this.q.turn.run(state, line(by, 100), this.now(), id); this.changed()
    return { ...n }
  }

  /** The conversations where the words were said, the best first, each with its best passages. */
  search({ query, tool = '', project = '', computer = '', limit = 5, most = 1200, isExact = false }) {
    const w = words(query ?? '')
    if (w.length === 0) return []
    const out = new Map(), has = (column, v) => v === '' ? '' : isExact ? ` AND ${column} = ?` : ` AND instr(lower(${column}), lower(?)) > 0`
    const ask = this.db.prepare(`SELECT s.n, s.role, s.at, s.text, t.id, t.tool, t.name, t.title, t.opening, t.project, t.computer, t.began, t.last FROM found JOIN said s ON s.id = found.rowid JOIN talks t ON t.id = s.talk
      WHERE found MATCH ? AND t.id NOT IN (SELECT id FROM notes WHERE state = 'replaced')${has(isExact ? 't.tool' : "t.tool || ' ' || t.name", tool)}${has('t.project', project)}${has('t.computer', computer)} ORDER BY found.rank LIMIT 300`)
    // First where all the words stand together, then where some do.
    for (const by of w.length > 1 ? [' ', ' OR '] : [' ']) {
      if (out.size >= limit) break
      for (const r of ask.all(w.map(x => `"${x}"`).join(by), ...[tool, project, computer].filter(v => v !== ''))) {
        let t = out.get(r.id)
        if (!t) { if (out.size >= limit) continue; out.set(r.id, t = { ...shape(r), passages: [] }) }
        if (t.passages.length < 2 && !t.passages.some(p => p.n === r.n)) t.passages.push({ n: r.n, role: r.role, at: r.at, text: around(r.text, w, most) })
      }
    }
    return [...out.values()]
  }

  /**
   * What fits a prompt, to go along with it: at most `limit` passages, each from another conversation, and only where several of the
   * prompt's telling words stand in one message. A word that is in many messages tells nothing. `not` is the conversation it was asked in.
   */
  recall({ prompt, not = '', limit = 2, most = 700 }) {
    const total = this.view().said, often = Math.max(20, total * .03), own = new Set(['claude', 'codex', 'gemini', 'ask'].map(t => idOf(t, not))), hits = new Map()
    const all = words(String(prompt ?? '').replace(/```[\s\S]*?(?:```|$)/g, ' ').slice(0, 4000)).filter(w => w.length > 2 && !PLAIN.has(w))
    if (total === 0 || all.length < 2) return []
    let telling = 0
    for (const w of all) {
      const at = this.q.with.all(`"${w}"`, Math.ceil(often) + 1)
      if (at.length === 0 || at.length > often) continue
      telling++
      for (const { id } of at) { const h = hits.get(id) ?? { n: 0, weight: 0, words: [] }; h.n++; h.weight += 1 / Math.sqrt(at.length); h.words.push(w); hits.set(id, h) }
    }
    const need = telling > 5 ? 3 : 2, out = new Map()
    for (const [id, h] of [...hits].filter(([, h]) => h.n >= need).sort(([a, x], [b, y]) => y.n - x.n || y.weight - x.weight || b - a).slice(0, 60)) {
      const r = this.q.one.get(id)
      if (out.size < limit && !out.has(r.id) && !own.has(r.id) && !(r.tool === 'note' && this.q.kind.get(r.id)?.state === 'replaced')) out.set(r.id, { ...shape(r), n: r.n, role: r.role, at: r.at, text: around(r.text, h.words, most) })
    }
    return [...out.values()]
  }

  /** The newest conversations, for the page. */
  /** The newest conversations. Notes the tools left are none, and have a list of their own. */
  list({ tool = '', computer = '', project = '', before = 0, limit = 50 } = {}) {
    const by = [['note', 'tool <> ?'], [tool, 'tool = ?'], [computer, 'computer = ?'], [project, 'project = ?'], [before, 'last < ?']].filter(([v]) => v)
    return this.db.prepare(`SELECT * FROM talks WHERE ${by.map(b => b[1]).join(' AND ')} ORDER BY last DESC, id LIMIT ?`).all(...by.map(b => b[0]), limit).map(shape)
  }

  /** The projects somebody spoke about, the latest first. */
  projects() { return this.q.projects.all().map(p => p.project) }

  /** A conversation from its message `n` on, as many as fit. `next` is where it goes on, or null. */
  read(id, { from = 0, most = 20_000 } = {}) {
    const t = this.q.talk.get(id)
    if (!t) return null
    const all = this.q.from.all(id, from, 401), messages = []
    let room = most
    for (const m of all.slice(0, 400)) { if (messages.length > 0 && m.text.length > room) break; const fits = Math.max(room, 500); messages.push({ ...m, text: m.text.length > fits ? `${m.text.slice(0, fits)} …` : m.text }); room -= m.text.length }
    return { ...shape(t), count: this.q.count.get(id).c, before: this.q.before.get(id, from).c, messages, next: all[messages.length]?.n ?? null }
  }

  /** Gone for good; what a computer still has of it does not come back. */
  remove(id) {
    if (!this.q.talk.get(id)) return false
    this.all(() => this.drop(id)); this.changed()
    return true
  }
  /** What it had replaced holds again. */
  drop(id) { this.q.forget.run(id, this.now()); this.q.dropSaid.run(id); this.q.drop.run(id); this.q.dropNote.run(id); this.q.anew.run(id) }
  /** All of it, or all from one computer. Returns how many conversations that were. */
  clear(computer = '') {
    const ids = this.db.prepare(`SELECT id FROM talks${computer ? ' WHERE computer = ?' : ''}`).all(...computer ? [computer] : [])
    this.all(() => { for (const { id } of ids) this.drop(id) }); this.changed()
    return ids.length
  }
  /** Lets go of what is older than it is to be kept. */
  trim() {
    const oldest = this.now() - this.days() * DAY
    if (this.days() <= 0 || !this.q.aged.get(oldest)) return false
    this.all(() => { this.q.old.run(oldest); this.q.empty.run(); this.q.lost.run() }); this.changed()
    return true
  }

  view() { return this.known ??= { ...this.q.sum.get(), computers: this.q.computers.all().map(c => ({ ...c })), tools: this.q.tools.all().map(c => ({ ...c })), handoffs: this.notes({ kind: 'handoff', open: true, limit: 20 }), waiting: this.notes({ kind: 'handoff', open: true, limit: Infinity }).length, notes: this.q.notes.all().length } }
}
