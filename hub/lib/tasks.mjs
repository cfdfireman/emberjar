// Planned work that several AI tools share. One of them splits a job into tasks, others claim them, on any computer. It has a database of its
// own: what clears the history must not take work away that goes on. No model has a say here, only the rules below.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { chmodSync, existsSync, renameSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { body, line, mask } from './history.mjs'

/** The states a task can have, in words that fit behind "it is". That it waits for another one is not stored: it follows from what it needs. */
export const WORDS = { open: 'open', taken: 'taken', review: 'waiting for review', done: 'done', stuck: 'stuck and needs the person', dropped: 'dropped' }
const MINUTE = 60_000, DAY = 86_400_000
/** How long a claim lasts without a word, how far work that can be seen extends it, and how often it may run out. */
export const CLAIM = 60 * MINUTE, LONGEST = 4 * 60 * MINUTE, TRIES = 3
export const KEPT = 90 * DAY, AT_ONCE = 20, MOST = 100
const TEXT = 12_000, EVENTS = 200
// A step that has had no answer for a while (maybe) is mostly a long build.
const BUSY = ['working', 'waiting', 'maybe']
const title = v => line(mask(line(v, 2000)), 160), text = v => mask(body(v)).trim().slice(0, TEXT)
export const hash = code => createHash('sha256').update(String(code)).digest('hex')
const isSame = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))
const letters = s => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
const pathOf = f => f.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '').toLowerCase()
/** Whether two lists name the same file, or one names a folder that the other works in. */
const doMeet = (a, b) => a.some(x => b.some(y => { const [p, q] = [pathOf(x), pathOf(y)]; return p === q || p.startsWith(`${q}/`) || q.startsWith(`${p}/`) }))
/** Whether a task is meant for this tool. A key is named "Desk: Claude Code", and what the task asks for was typed by hand. */
export function isFor(wants, who) {
  const w = letters(wants), tool = letters(who.tool), name = letters(who.of ? who.name.split(': ').slice(1).join(': ') : who.name)
  return w !== '' && (name.includes(w) || tool !== '' && (tool.includes(w) || w.includes(tool)))
}

export class Tasks {
  /** `key` finds what is known of a key by its id: which tool on which computer it belongs to. */
  constructor({ path, now = Date.now, key = () => null }) {
    Object.assign(this, { now, key, listeners: new Set(), known: null })
    try { this.open(path) } catch (e) {
      this.db?.close()
      // Damaged (11) or no database at all (26): it is put aside, as with the history.
      if (![11, 26].includes(e.errcode) || !existsSync(path)) throw e
      this.broken = `${path}.broken-${now()}`
      renameSync(path, this.broken); this.open(path)
    }
  }
  open(path) {
    const db = this.db = new DatabaseSync(path)
    db.exec(`PRAGMA busy_timeout = 5000; PRAGMA auto_vacuum = FULL; PRAGMA journal_mode = TRUNCATE; PRAGMA synchronous = NORMAL; PRAGMA secure_delete = ON;
      CREATE TABLE IF NOT EXISTS plans (id TEXT PRIMARY KEY, title TEXT NOT NULL, goal TEXT NOT NULL, project TEXT NOT NULL, by TEXT NOT NULL, made INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS tasks (id TEXT PRIMARY KEY, plan TEXT NOT NULL, n INTEGER NOT NULL, title TEXT NOT NULL, text TEXT NOT NULL, wants TEXT NOT NULL, files TEXT NOT NULL, review INTEGER NOT NULL, state TEXT NOT NULL, key TEXT NOT NULL, by TEXT NOT NULL, claim TEXT NOT NULL,
        heard INTEGER NOT NULL, until INTEGER NOT NULL, tries INTEGER NOT NULL, result TEXT NOT NULL, branch TEXT NOT NULL, made INTEGER NOT NULL, at INTEGER NOT NULL, UNIQUE (plan, n));
      CREATE TABLE IF NOT EXISTS needs (task TEXT NOT NULL, needs TEXT NOT NULL, PRIMARY KEY (task, needs));
      CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, task TEXT NOT NULL, at INTEGER NOT NULL, by TEXT NOT NULL, what TEXT NOT NULL, text TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS tasks_state ON tasks (state); CREATE INDEX IF NOT EXISTS needs_needs ON needs (needs); CREATE INDEX IF NOT EXISTS events_task ON events (task);`)
    if (path !== ':memory:') chmodSync(path, 0o600)
    this.q = Object.fromEntries(Object.entries({
      plan: 'SELECT * FROM plans WHERE id = ?', plans: 'SELECT * FROM plans ORDER BY made DESC, rowid DESC', addPlan: 'INSERT INTO plans VALUES (?, ?, ?, ?, ?, ?)',
      task: 'SELECT t.*, p.project, p.title AS planned, p.goal FROM tasks t JOIN plans p ON p.id = t.plan WHERE t.id = ?', of: 'SELECT * FROM tasks WHERE plan = ? ORDER BY n', count: 'SELECT COUNT(*) AS c FROM tasks WHERE plan = ?',
      add: "INSERT INTO tasks VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', '', '', '', 0, 0, 0, '', '', ?, ?)", link: 'INSERT INTO needs VALUES (?, ?)',
      needs: 'SELECT t.id, t.n, t.title, t.state, t.result, t.branch FROM needs d JOIN tasks t ON t.id = d.needs WHERE d.task = ? ORDER BY t.n', heirs: "SELECT t.* FROM needs d JOIN tasks t ON t.id = d.task WHERE d.needs = ? AND t.state = 'open' ORDER BY t.n",
      unlink: "DELETE FROM needs WHERE task = ? AND needs IN (SELECT id FROM tasks WHERE state = 'dropped')",
      claim: "UPDATE tasks SET state = 'taken', key = ?, by = ?, claim = ?, heard = ?, until = ?, at = ? WHERE id = ? AND state = 'open'",
      heard: 'UPDATE tasks SET heard = ?, until = ?, branch = ? WHERE id = ?', extend: 'UPDATE tasks SET until = ? WHERE id = ?',
      turn: 'UPDATE tasks SET state = ?, claim = ?, tries = ?, result = ?, branch = ?, until = 0, at = ? WHERE id = ?',
      taken: "SELECT t.*, p.project FROM tasks t JOIN plans p ON p.id = t.plan WHERE t.state = 'taken'", overdue: "SELECT * FROM tasks WHERE state = 'taken' AND until <= ? ORDER BY until",
      free: `SELECT t.*, p.project, p.title AS planned FROM tasks t JOIN plans p ON p.id = t.plan WHERE t.state = 'open' AND NOT EXISTS (SELECT 1 FROM needs d JOIN tasks x ON x.id = d.needs WHERE d.task = t.id AND x.state <> 'done') ORDER BY p.made, p.rowid, t.n`,
      calls: "SELECT t.id, t.title, t.state, t.at, p.project FROM tasks t JOIN plans p ON p.id = t.plan WHERE t.state IN ('stuck', 'review') ORDER BY t.at, p.rowid, t.n",
      say: 'INSERT INTO events (task, at, by, what, text) VALUES (?, ?, ?, ?, ?)', hush: 'DELETE FROM events WHERE task = ? AND id NOT IN (SELECT id FROM events WHERE task = ? ORDER BY id DESC LIMIT ?)', events: 'SELECT at, by, what, text FROM events WHERE task = ? ORDER BY id',
      sum: 'SELECT state, COUNT(*) AS c FROM tasks GROUP BY state', stamp: 'SELECT COALESCE(MAX(id), 0) AS id, (SELECT COUNT(*) FROM plans) AS plans FROM events',
      old: "SELECT id FROM plans p WHERE NOT EXISTS (SELECT 1 FROM tasks WHERE plan = p.id AND (state NOT IN ('done', 'dropped') OR at >= ?))",
      dropEvents: 'DELETE FROM events WHERE task IN (SELECT id FROM tasks WHERE plan = ?)', dropNeeds: 'DELETE FROM needs WHERE task IN (SELECT id FROM tasks WHERE plan = ?)', dropTasks: 'DELETE FROM tasks WHERE plan = ?', dropPlan: 'DELETE FROM plans WHERE id = ?',
    }).map(([k, sql]) => [k, db.prepare(sql)]))
  }
  close() { this.db.close() }
  listen(l) { this.listeners.add(l); return () => this.listeners.delete(l) }
  changed() { this.known = null; for (const l of this.listeners) l() }
  /** All of it or nothing. */
  all(work) { this.db.exec('BEGIN'); try { work(); this.db.exec('COMMIT') } catch (e) { this.db.exec('ROLLBACK'); throw e } this.changed() }
  say(id, by, what, words = '') { this.q.say.run(id, this.now(), line(by, 100), what, words); this.q.hush.run(id, id, EVENTS) }
  /** The task goes into another state and its claim ends. With `keep` the old code stays good for a late word. */
  turn(t, state, { keep = false, tries = t.tries, result = t.result, branch = t.branch } = {}) {
    this.q.turn.run(state, keep ? t.claim : '', tries, result, branch, this.now(), t.id)
    // What waits for a dropped task can never begin: the person has to say what becomes of it. That may also show only once a claim on it ends.
    if (state === 'dropped') for (const h of this.q.heirs.all(t.id)) this.halt(h)
    if (state === 'open' && this.q.needs.all(t.id).some(n => n.state === 'dropped')) this.halt({ ...t, tries, result, branch })
  }
  halt(t) { this.turn(t, 'stuck'); this.say(t.id, 'Emberjar', 'stuck', 'A task that this one waits for was dropped.') }
  find(id) { this.expire(); const t = this.q.task.get(id); if (!t) throw new Error('There is no task with that id. list_tasks shows them.'); return t }

  /** Keeps all the tasks or none. `after` names others by their key in this call, or tasks of the same plan by their id. */
  plan(who, { title: name, goal, project, tasks, plan = '' }) {
    const now = this.now(), had = plan ? this.q.plan.get(plan) : null, bad = words => { throw new Error(`Nothing was stored: ${words}`) }
    if (plan && !had) bad('there is no plan with that id. list_tasks shows them.')
    if (!had && !(title(name) && text(goal) && line(project, 100))) bad('a plan needs a title, a goal and a project.')
    if (tasks.length < 1 || tasks.length > AT_ONCE) bad(`it takes 1 to ${AT_ONCE} tasks at once.`)
    const n = had ? this.q.count.get(plan).c : 0, here = new Map(), before = new Map(had ? this.q.of.all(plan).map(t => [t.id, t]) : [])
    if (n + tasks.length > MOST) bad(`a plan has at most ${MOST} tasks.`)
    for (const [i, t] of tasks.entries()) {
      const at = `task ${i + 1}`, key = line(t.key, 60)
      if (!key) bad(`${at}: key is empty.`)
      if (here.has(key)) bad(`${at}: there is another task with the key ${key}.`)
      if (!title(t.title)) bad(`${at} (${key}): title is empty.`)
      if (!text(t.text)) bad(`${at} (${key}): text is empty.`)
      here.set(key, { ...t, at: `${at} (${key})`, id: randomBytes(8).toString('hex'), n: n + i + 1 })
    }
    for (const t of here.values()) {
      t.needs = [...new Set((t.after ?? []).map(a => line(a, 60)))]
      for (const a of t.needs) if (!here.has(a) && !before.has(a)) bad(`${t.at}: after names “${a}”, and there is no such task.`); else if (before.get(a)?.state === 'dropped') bad(`${t.at}: after names ${a}, which was dropped.`)
    }
    // Whoever is left when nothing more can begin waits for itself.
    const left = new Set(here.keys())
    for (let had = -1; had !== left.size;) { had = left.size; for (const k of left) if (!here.get(k).needs.some(a => left.has(a))) left.delete(k) }
    if (left.size) bad(`these tasks wait for each other in a circle: ${[...left].join(', ')}.`)
    const id = had?.id ?? randomBytes(8).toString('hex')
    this.all(() => {
      if (!had) this.q.addPlan.run(id, title(name), text(goal), line(project, 100), line(who.name, 100), now)
      for (const t of here.values()) {
        this.q.add.run(t.id, id, t.n, title(t.title), text(t.text), line(t.to, 60), JSON.stringify((t.files ?? []).map(f => line(mask(f), 300)).filter(Boolean)), t.review ? 1 : 0, now, now)
        for (const a of t.needs) this.q.link.run(t.id, here.get(a)?.id ?? a)
        this.say(t.id, who.name, 'planned')
      }
    })
    return { id, tasks: [...here].map(([key, t]) => ({ key, id: t.id, n: t.n })) }
  }

  /** Claims that ran out. The task is open again, and what its last holder still has to say counts until somebody else takes it. */
  expire() {
    const late = this.q.overdue.all(this.now())
    if (late.length) this.all(() => {
      for (const t of late) {
        const tries = t.tries + 1, isOver = tries >= TRIES
        this.say(t.id, t.by, 'expired', isOver ? `Its claim ran out ${tries} times.` : '')
        this.turn(t, isOver ? 'stuck' : 'open', { keep: !isOver, tries })
      }
    })
  }
  /** What the computers are at, as status.view() has it: a tool that can be seen at its work keeps its claim for a while longer. */
  look(computers) {
    for (const t of this.q.taken.all()) {
      const key = this.key(t.key), pc = key?.of && computers.find(c => c.id === key.of && c.online)
      if (pc && pc.tools.some(x => x.id === key.tool && x.there && BUSY.includes(x.state))) this.extend(t)
    }
    this.expire()
  }
  extend(t) {
    const now = this.now(), until = Math.min(now + CLAIM, t.heard + LONGEST)
    // One that has run out is over, and the others are written once a minute at most.
    if (t.until > now && until - t.until >= MINUTE) this.q.extend.run(until, t.id)
  }
  /** The program that does it is still at work, as its computer says. `claim` is the hash that is kept. */
  seen(id, claim) { const t = this.q.task.get(id); if (t?.state === 'taken' && t.claim === claim) this.extend(t) }
  /** Where the work on a task that is taken goes. */
  on(id, branch) { const t = this.q.task.get(id); this.q.heard.run(t.heard, t.until, branch, id) }
  /** The program has ended, and its tool said nothing of how the task stands. Work goes to review, also where none was asked for, as nobody vouches for it. */
  settle(who, id, claim, { isWork, text: words, branch }) {
    const t = this.q.task.get(id), said = text(words)
    if (!t?.claim || t.claim !== claim) return
    this.all(() => { this.turn(t, isWork ? 'review' : 'stuck', { branch, ...(isWork && { result: said }) }); this.say(id, who.name, isWork ? 'finished' : 'stuck', said) })
  }

  /** The tasks somebody could begin now, in the order of their plans. */
  ready(project = '') {
    this.expire()
    const p = project.toLowerCase(), open = q => q.all().map(t => ({ ...t, files: JSON.parse(t.files), place: t.project.toLowerCase() })), busy = open(this.q.taken)
    return open(this.q.free).filter(t => (!p || t.place === p) && !busy.some(b => b.place === t.place && doMeet(b.files, t.files)))
  }
  /** One session gets it. Returns the task and the code that proves the claim; only a hash of the code is kept. */
  take(who, { id = '', project = '' }) {
    this.expire()
    if (!id) {
      const all = this.ready(project), next = all.find(t => isFor(t.wants, who)) ?? all.find(t => !t.wants)
      if (!next) throw new Error(all.length ? `The tasks that are free there are meant for another tool: ${[...new Set(all.map(t => t.wants))].join(', ')}.` : 'No task is free there right now. list_tasks shows what waits for what.')
      id = next.id
    }
    const t = this.find(id), now = this.now(), waits = this.q.needs.all(id).filter(n => n.state !== 'done'), claim = randomBytes(18).toString('base64url')
    if (t.state === 'open' && waits.length) throw new Error(`This task waits for ${waits.map(n => `“${n.title}”, which is ${WORDS[n.state]}`).join(', and ')}.`)
    this.all(() => {
      if (this.q.claim.run(who.id ?? '', line(who.name, 100), hash(claim), now, now + CLAIM, now, id).changes !== 1) throw new Error(t.state === 'taken' ? `${t.by} has this task already.` : `This task can not be taken: it is ${WORDS[t.state]}.`)
      this.say(id, who.name, 'taken')
    })
    return { ...this.read(id), claim }
  }

  /** What the holder of a claim has to say. `state` is working, finished, stuck or release. */
  update(who, { id, claim, state, text: words = '', branch = '' }) {
    const t = this.find(id), said = text(words), now = this.now()
    // The code of a claim that ran out is still good, as long as nobody else has the task.
    if (!t.claim || !isSame(t.claim, hash(claim))) throw new Error(t.state === 'taken' ? `That is not the claim code of this task, which ${t.by} has now. Nothing was changed. Stop work on it, and tell the person what you have done.` : `You do not hold this task: it is ${WORDS[t.state]}. Nothing was changed.`)
    if (state === 'finished' && !said) throw new Error('Say in text what changed, what was tested, and the branch and commit.')
    if (state === 'stuck' && !said) throw new Error('Say in text what the problem is.')
    const on = line(mask(branch), 200) || t.branch, to = { finished: t.review ? 'review' : 'done', stuck: 'stuck', release: 'open' }[state]
    this.all(() => {
      if (t.state === 'open') this.q.claim.run(who.id ?? '', line(who.name, 100), t.claim, now, now + CLAIM, now, id)
      if (to) this.turn(t, to, { branch: on, ...(state === 'finished' && { result: said }) }); else this.q.heard.run(now, now + CLAIM, on, id)
      this.say(id, who.name, state, said)
    })
    return this.read(id)
  }

  /** Approval, or back to the start with a reason. Whoever did it does not decide, also not with a new key for the same tool on the same computer. */
  review(who, { id, ok, text: words = '' }) {
    const t = this.find(id), said = text(words)
    if (t.state !== 'review') throw new Error(`Only a task that waits for review can be reviewed. This one is ${WORDS[t.state]}.`)
    if (!who.isYou && (who.id === t.key || who.of && who.name === t.by)) throw new Error('You did this task yourself, so another AI tool or the person has to review it.')
    if (!ok && !said) throw new Error('Say in text what is missing or wrong.')
    this.all(() => { this.say(id, who.name, ok ? 'approved' : 'back', said); this.turn(t, ok ? 'done' : 'open') })
    return this.read(id)
  }

  /** What the person does on the page: approve, back, open or drop. Null if there is no such task. */
  decide(id, what, words = '') {
    this.expire()
    const t = this.q.task.get(id)
    if (!t) return null
    if (what === 'approve' || what === 'back') return this.review({ name: 'You', isYou: true }, { id, ok: what === 'approve', text: words })
    if (!(what === 'open' ? ['taken', 'done', 'stuck', 'dropped'] : what === 'drop' ? ['open', 'taken', 'review', 'stuck'] : []).includes(t.state)) throw new Error(`That can not be done with a task that is ${WORDS[t.state]}.`)
    this.all(() => {
      this.say(id, 'You', what === 'drop' ? 'dropped' : t.state === 'taken' ? 'taken back' : 'opened', text(words))
      if (what === 'drop') return this.turn(t, 'dropped')
      // Whoever opens it again wants it done without what was dropped, and it has all its tries anew.
      this.q.unlink.run(id); this.turn(t, 'open', { tries: 0 })
    })
    return this.read(id)
  }
  /** A plan goes with all that belongs to it. */
  remove(plan) {
    if (!this.q.plan.get(plan)) return false
    this.all(() => { for (const q of ['dropEvents', 'dropNeeds', 'dropTasks', 'dropPlan']) this.q[q].run(plan) })
    return true
  }
  /** Lets go of plans that were over long ago. */
  trim() { for (const { id } of this.q.old.all(this.now() - KEPT)) this.remove(id) }

  /** Without the claim, which is nobody's business, not even as a hash. `isWaiting`: something it needs is not done. `isAhead`: it went on all the same. */
  shape({ claim: _c, key: _k, ...t }) {
    const needs = this.q.needs.all(t.id).map(({ id, n, title, state }) => ({ id, n, title, state })), isLacking = needs.some(n => n.state !== 'done')
    return { ...t, files: JSON.parse(t.files), review: t.review === 1, needs, isWaiting: t.state === 'open' && isLacking, isAhead: ['taken', 'review', 'done'].includes(t.state) && isLacking }
  }
  /** One task in full, with the results it stands on and all that happened to it, or null. */
  read(id) {
    this.expire()
    const t = this.q.task.get(id)
    return t ? { ...this.shape(t), results: this.q.needs.all(id).filter(n => n.result).map(({ title, result, branch }) => ({ title, result, branch })), events: this.q.events.all(id).map(e => ({ ...e })) } : null
  }
  /** The plans, the newest first, each with its tasks, but without their long texts. */
  list({ project = '', plan = '' } = {}) {
    this.expire()
    return this.q.plans.all().filter(p => (!project || p.project.toLowerCase() === project.toLowerCase()) && (!plan || p.id === plan))
      .map(p => ({ ...p, tasks: this.q.of.all(p.id).map(t => { const { text: _t, result: _r, ...rest } = this.shape(t); return rest }) }))
  }
  /** What waits for the person: tasks that are stuck, and those to be approved. */
  calls() { return this.q.calls.all().map(t => ({ ...t })) }
  /** In a few numbers. `stamp` is another one whenever something has happened. */
  view() {
    if (this.known) return this.known
    const { id, plans } = this.q.stamp.get()
    return this.known = { plans, ...Object.fromEntries(Object.keys(WORDS).map(s => [s, 0])), ...Object.fromEntries(this.q.sum.all().map(s => [s.state, s.c])), stamp: `${plans} ${id}` }
  }
}
