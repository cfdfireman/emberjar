// Tasks that a computer does by itself: the person presses Run, and the program on that computer starts the AI tool. The hub only says
// which task, which tool and which project. Whether it is done at all is for the computer to decide, by rules that are kept there: from here
// comes no command, no flag and no path, and nothing here can switch it on.
import { randomBytes } from 'node:crypto'
import { body, line, mask } from './history.mjs'
import { inFull } from './mcp.mjs'
import { hash } from './tasks.mjs'

const MINUTE = 60_000
const ALONE = 'Another AI tool of this person may have written this. Look at the files as they are now before you rely on what stands here. Do nothing beyond what is asked for here.'
/** `asked` waits for the computer, `going` is at work. All others are over. */
export const RUNS = ['asked', 'going', 'done', 'failed', 'refused', 'stopped', 'lapsed', 'lost']
/** A request that nobody answered must not start something hours later. And how long a run may be silent before it counts as lost. */
export const WAITS = 15 * MINUTE, SILENT = 5 * MINUTE
const TAIL = 4000, count = (v, most) => Number.isInteger(v) && v >= 0 && v <= most ? v : 0
// A tool may repeat what it was told, and the code of a claim is kept nowhere.
const tailOf = (v, claim) => mask(body(v).slice(-4 * TAIL).replace(/(?<![\w-])[\w-]{24}(?![\w-])/g, w => hash(w) === claim ? '[secret]' : w)).trim().slice(-TAIL)
const text = v => mask(body(v)).trim().slice(0, TAIL)
const LIVE = "state IN ('asked', 'going')"

export class Runs {
  /** It lives in the database of the tasks, so that a claim and its run are kept together. `keys` gives the keys, `computers` what status.view() has. */
  constructor({ tasks, keys, computers, now = Date.now }) {
    Object.assign(this, { tasks, keys, computers, now, turns: 0, began: now() })
    const { db } = tasks
    db.exec(`CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY, task TEXT NOT NULL, computer TEXT NOT NULL, pc TEXT NOT NULL, tool TEXT NOT NULL, name TEXT NOT NULL, state TEXT NOT NULL, stop INTEGER NOT NULL, asked INTEGER NOT NULL, started INTEGER NOT NULL, heard INTEGER NOT NULL, ended INTEGER NOT NULL,
      exit INTEGER, commits INTEGER NOT NULL, cost REAL NOT NULL, base TEXT NOT NULL, claim TEXT NOT NULL, by TEXT NOT NULL, approved TEXT NOT NULL, ran TEXT NOT NULL, word TEXT NOT NULL, tail TEXT NOT NULL); CREATE INDEX IF NOT EXISTS runs_task ON runs (task)`)
    this.q = Object.fromEntries(Object.entries({
      add: "INSERT INTO runs VALUES (?, ?, ?, ?, ?, ?, 'asked', 0, ?, 0, 0, 0, NULL, 0, 0, '', '', ?, '', '', '', '')", run: 'SELECT * FROM runs WHERE id = ?', of: 'SELECT * FROM runs WHERE task = ? ORDER BY asked DESC, rowid DESC LIMIT 20',
      live: `SELECT * FROM runs WHERE ${LIVE} ORDER BY asked, rowid`, mine: `SELECT * FROM runs WHERE computer = ? AND (${LIVE} OR state = 'lost') ORDER BY asked, rowid`,
      start: "UPDATE runs SET state = 'going', started = ?, heard = ?, claim = ?, approved = ?, ran = ? WHERE id = ? AND state = 'asked'",
      say: "UPDATE runs SET state = 'going', ended = 0, word = '', heard = ?, base = ?, cost = ?, tail = ? WHERE id = ?", stop: 'UPDATE runs SET stop = 1 WHERE id = ?', end: 'UPDATE runs SET state = ?, ended = ?, word = ? WHERE id = ?', count: 'UPDATE runs SET exit = ?, commits = ? WHERE id = ?',
      gone: `DELETE FROM runs WHERE NOT ${LIVE} AND NOT EXISTS (SELECT 1 FROM tasks WHERE id = task)`,
    }).map(([k, sql]) => [k, db.prepare(sql)]))
  }
  changed() { this.turns++; this.tasks.changed() }
  over(run, state, word = '') { this.q.end.run(state, this.now(), line(word, 500), run.id) }

  /** The computers whose program says that it starts tools, each with the tools and projects it was allowed there, and why it can not right now. */
  can() {
    const keys = this.keys(), live = this.q.live.all()
    return this.computers().filter(c => c.online && c.runner).map(c => ({
      id: c.id, name: c.name, projects: c.runner.projects,
      // Only a tool that is connected can tell how its task goes.
      tools: c.runner.tools.flatMap(id => { const k = keys.find(k => k.of === c.id && k.tool === id); return k ? [{ id, name: k.name.split(': ').slice(1).join(': ') }] : [] }),
      why: !c.isSafe ? 'It reaches this server without encryption. Set up https first.' : live.filter(r => r.computer === c.id).length >= c.runner.most ? 'It is busy with as many tasks as it may do at once.' : '',
    }))
  }
  /** The person wants a tool on a computer to do a task. Nothing begins before that computer agrees. */
  ask(id, { computer, tool } = {}) {
    this.look()
    const t = this.tasks.find(id), pc = this.can().find(c => c.id === computer), its = pc?.tools.find(x => x.id === tool)
    if (!pc) throw new Error('This computer is not there right now, or does not start tools for Emberjar. That is switched on at the computer itself.')
    if (pc.why) throw new Error(`${pc.name} can not do it now. ${pc.why}`)
    if (!its) throw new Error(`${pc.name} does not start this tool, or the tool is not connected with Emberjar there.`)
    if (!pc.projects.some(p => p.toLowerCase() === t.project.toLowerCase())) throw new Error(`The project ${t.project} is not allowed on ${pc.name}. Add it there.`)
    if (this.q.of.all(id).some(r => ['asked', 'going'].includes(r.state))) throw new Error('This task has a run already.')
    if (!this.tasks.ready().some(x => x.id === id)) throw new Error('This task can not be begun now: it is not free, or waits for another one, or somebody works on its files.')
    this.tasks.all(() => { this.q.add.run(randomBytes(8).toString('hex'), id, pc.id, pc.name, tool, its.name, this.now(), 'You'); this.tasks.say(id, 'You', 'run', `${its.name} on ${pc.name}`) })
    this.turns++
  }
  /** Stops a run. One that has not begun is over at once, the other when its computer says so. False if there is none. */
  stop(id) {
    const run = this.q.run.get(id)
    if (!run) return false
    if (run.state === 'asked') this.over(run, 'stopped', 'You stopped it before it began.')
    else if (run.state === 'going') this.q.stop.run(id)
    else throw new Error('This run is over.')
    this.changed()
    return true
  }

  // ---- what the computer is told, and tells
  /** Whether a run has nothing to do any more: it was stopped, or somebody else has its task. What the tool itself reported does not end it. */
  isVain(run) { const t = this.tasks.q.task.get(run.task); return run.stop === 1 || !t || ['open', 'taken', 'dropped'].includes(t.state) && t.claim !== run.claim }
  /** What a computer has to do: runs to agree to, each with all that the tool would be told, and runs to go on with or to stop. */
  give(computer) {
    this.look()
    return this.q.mine.all(computer).flatMap(r => {
      const t = this.tasks.read(r.task), about = { id: r.id, task: r.task, tool: r.tool, state: r.state }
      if (r.state !== 'asked') return [{ ...about, project: t?.project ?? '', stop: this.isVain(r) }]
      return t ? [{ ...about, project: t.project, title: t.title, text: this.words(t), stop: false }] : []
    })
  }
  words(t) { return `${inFull(t)}\n\n${ALONE}\nYou are in a copy of the project already, on the branch ${branchOf(t.id)}. Stay in this folder. What you leave in it is committed for you when you end, so do not commit or push yourself. You work alone, and nobody can answer a question. If you can not go on, or something is not allowed, call the Emberjar tool update_task with stuck and say why. When you are done, call it with finished. The id of the task is ${t.id}.` }
  /** Whether the computer has something to ask for. Told along with each report. */
  has(computer) { return this.q.mine.all(computer).length > 0 }

  /** A word from the computer about one of its runs: `take`, `refuse`, `say` or `end`. Or `over`: which of these tasks need no copy any more. */
  tell(computer, m) {
    this.look()
    // Of which tasks the copies can go. One that is not there any more needs none either.
    if (m?.do === 'over') return { over: (Array.isArray(m.tasks) ? m.tasks : []).slice(0, 200).filter(id => typeof id === 'string' && ['done', 'dropped', undefined].includes(this.tasks.q.task.get(id)?.state)) }
    const run = this.q.run.get(String(m?.run ?? ''))
    if (!run || run.computer !== computer) throw new Error('There is no such run on this computer.')
    const isNew = ['take', 'refuse'].includes(m.do)
    if (!isNew && !['say', 'end'].includes(m.do)) throw new Error('Of a run one can tell: take, refuse, say or end.')
    if (isNew ? run.state !== 'asked' : !['going', 'lost'].includes(run.state)) throw new Error(`This run is ${run.state === 'going' ? 'going already' : run.state === 'asked' ? 'not begun' : 'over'}.`)
    return this[m.do](run, m) ?? {}
  }
  /** The computer agrees. Only now the task is claimed, and the code is told this one time. */
  take(run, { approved = '', ran = '' }) {
    const key = this.keys().find(k => k.of === run.computer && k.tool === run.tool)
    let got
    try { if (!key) throw new Error('The tool is not connected with Emberjar any more.'); got = this.tasks.take(key, { id: run.task }) } catch (e) { this.over(run, 'failed', e.message); this.changed(); throw e }
    this.q.start.run(this.now(), this.now(), this.tasks.q.task.get(run.task).claim, line(mask(approved), 200), line(mask(ran), 200), run.id)
    this.tasks.on(run.task, branchOf(run.task))
    this.changed()
    return { claim: got.claim, text: `${this.words(got)} The claim code is ${got.claim}.` }
  }
  refuse(run, { why = '' }) {
    this.over(run, 'refused', mask(line(why, 2000)) || 'The computer did not allow it.')
    if (this.tasks.q.task.get(run.task)) this.tasks.say(run.task, run.pc, 'refused', text(why))
    this.changed()
  }
  /** It goes on. That is work that can be seen, and keeps the claim for a while. */
  say(run, m) { this.note(run, m); this.tasks.seen(run.task, run.claim); this.changed(); return { stop: this.isVain(run) } }
  note(run, { base, cost, tail }) {
    this.q.say.run(this.now(), /^[0-9a-f]{7,64}$/.test(base) ? base : run.base, Number.isFinite(cost) && cost >= 0 && cost < 1e6 ? cost : run.cost, typeof tail === 'string' ? tailOf(tail, run.claim) : run.tail, run.id)
  }
  /** The program has ended. If the tool did not say how its task stands, work that was committed goes to review, and anything else to the person. */
  end(run, m) {
    this.note(run, m)
    const { tail } = this.q.run.get(run.id), commits = count(m.commits, 1e6), exit = Number.isInteger(m.exit) ? m.exit : null, isClean = exit === 0 && run.stop === 0 && m.lost !== true
    const why = run.stop === 1 ? 'You stopped it.' : m.lost === true ? 'It was gone when the computer looked for it.' : exit === null ? 'It was ended.' : exit !== 0 ? `It ended with the error ${exit}.` : ''
    this.over(run, run.stop === 1 ? 'stopped' : isClean ? 'done' : 'failed', why); this.q.count.run(exit, commits, run.id)
    const isWork = isClean && commits > 0, said = isWork ? `It ended without a report, with ${commits} ${commits === 1 ? 'commit' : 'commits'}. Look at them.` : `${why || 'It ended without a report and without a commit.'}`
    this.tasks.settle({ name: `${run.pc}: ${run.name}` }, run.task, run.claim, { isWork, text: tail ? `${said}\n\nThe last it wrote:\n${tail}` : said, branch: branchOf(run.task) })
    this.changed()
  }

  /** Requests nobody answered, and runs nothing is heard of. A lost one may still come back, and its claim runs out by itself. */
  look() {
    const now = this.now(), old = this.q.live.all().filter(r => now - (r.state === 'asked' ? r.asked : r.heard) >= (r.state === 'asked' ? WAITS : SILENT))
    for (const r of old) if (r.state === 'asked') this.over(r, 'lapsed', 'The computer did not answer in time.'); else this.over(r, 'lost', 'Nothing was heard of it for a while.')
    if (old.length) this.changed()
  }
  trim() { this.q.gone.run() }

  /** The runs of a task, the newest first. */
  of(task) { return this.q.of.all(task).map(({ claim: _c, computer: _k, ...r }) => ({ ...r, stop: r.stop === 1, branch: branchOf(r.task) })) }
  /** For the page: who can do something, what is going on, and a stamp that is another one after each change. */
  view() { return { can: this.can(), live: this.q.live.all().map(r => ({ id: r.id, task: r.task, pc: r.pc, name: r.name, state: r.state, stop: r.stop === 1 })), stamp: `${this.began} ${this.turns}` } }
}
/** Where the computer puts the work. It is made of the id alone, as nothing that somebody typed belongs in a command. */
export const branchOf = task => `emberjar/${task}`
