// Messages to the person's phone, by ntfy (docs.ntfy.sh/publish): a tool needs them, is done or stuck, a task waits for them, or the tokens of a day
// cost more than they wanted. ntfy may be a public service, where whoever knows the topic reads along: so the messages say little unless told otherwise.
import { readJson, writeJson } from './files.mjs'
import { match, sessionsOf } from './timeline.mjs'

export const KINDS = ['waiting', 'done', 'stuck', 'spend', 'tasks']
// Tasks are left out until the person ticks them.
export const ALERTS = { alertUrl: '', alertToken: '', alertOn: ['waiting', 'done', 'stuck', 'spend'], alertWords: false, alertAfter: 5, spendDay: 0, spendProject: 0 }
/** How long something must last before it is told: whoever answers at once needs no message. */
export const HOLD = { waiting: 20_000, rest: 20_000, stuck: 60_000 }
export const PAUSE = 10_000, MOST_AN_HOUR = 30
const SECOND = 1000, MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR
// After a longer silence nobody knows what happened meanwhile. What was told before is remembered for a week.
const GAP = MINUTE, REMEMBERED = 7 * DAY, SESSIONS = 200, QUEUE = 100, SAVE = 5 * SECOND, PATIENCE = 15 * SECOND
// ntfy makes a file of a message over 4096 bytes.
const ROOM = 3500

/** The server and the topic of an address, as ntfy wants them apart. */
export function placeOf(url) {
  let u = null; try { u = new URL(url) } catch { /* said below */ }
  const topic = u && /^https?:$/.test(u.protocol) && !u.username && !u.password && !u.search && !u.hash && /^\/([-\w]{1,64})\/?$/.exec(u.pathname)?.[1]
  if (!topic) throw new Error('The address must be that of an ntfy topic, such as https://ntfy.sh/ and a name of letters, digits, - and _ that nobody can guess.')
  return { root: `${u.origin}/`, topic }
}

/** Throws where the settings can not be used, in words for the person. */
export function checkAlerts(settings) {
  const s = { ...ALERTS, ...settings }, isIn = (n, most) => typeof n === 'number' && n >= 0 && n <= most
  if (typeof s.alertUrl !== 'string' || s.alertUrl.length > 500) throw new Error('The address for messages must be text.')
  if (s.alertUrl) placeOf(s.alertUrl)
  if (typeof s.alertToken !== 'string' || !/^[\x21-\x7e]{0,200}$/.test(s.alertToken)) throw new Error('The access token has signs in it that no token has.')
  if (!Array.isArray(s.alertOn) || !s.alertOn.every(k => KINDS.includes(k))) throw new Error(`Messages can be sent for: ${KINDS.join(', ')}.`)
  if (typeof s.alertWords !== 'boolean') throw new Error('Whether titles are sent is a yes or a no.')
  if (!isIn(s.alertAfter, 1440)) throw new Error('How long a tool must have worked is a number of minutes from 0 to 1440.')
  if (!isIn(s.spendDay, 1e6) || !isIn(s.spendProject, 1e6)) throw new Error('A limit for spending is a number of US dollars from 0, which is none, to 1000000.')
}

const isRest = state => state === 'idle' || state === 'quiet'
const cut = (v, most) => { const all = [...String(v ?? '').toWellFormed().replace(/[\p{C}\p{Z}]+/gu, ' ').trim()]; return all.length > most ? `${all.slice(0, most - 1).join('')}…` : all.join('') }
const span = ms => { const min = Math.max(1, Math.round(ms / MINUTE)); return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}` }
const money = n => `$${n.toLocaleString('en-US', n % 1 || n < 100 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : {})}`
const bytes = s => Buffer.byteLength(s)
// Whose turn it is comes first.
const ORDER = ['waiting', 'error', 'maybe', 'blocked', 'review', 'spend', 'done', 'quiet'], URGENT = ['waiting', 'error', 'maybe', 'blocked']
const SAYS = { waiting: 'needs you', maybe: 'may need you', error: 'stopped with an error', done: 'is done', quiet: 'has gone quiet' }, OF_TASK = { blocked: 'A task is stuck', review: 'A task waits for review' }
const TAGS = { waiting: 'bell', maybe: 'warning', error: 'warning', done: 'white_check_mark', quiet: 'bell', spend: 'moneybag', blocked: 'warning', review: 'clipboard' }
const MORE = {
  waiting: () => 'It has a question, or waits for your go-ahead.', maybe: () => 'A step has had no answer for a while.', error: () => 'It does not go on for now.',
  done: e => `It worked for ${span(e.worked)}.`, quiet: () => 'It has given no sign of work for a while, and may have ended.',
  blocked: () => 'It does not go on until you decide what becomes of it.', review: () => 'Another AI tool or you can approve it, or send it back.',
  spend: e => `That has reached ${e.times === 2 ? 'twice ' : ''}your limit of ${money(e.limit)} a day${e.isProject ? ' for one project' : ''}. It is what the makers would take for the tokens at their API, not what a plan costs you.`,
}
const headOf = (e, hasWords) => OF_TASK[e.kind] ?? (e.kind === 'spend'
  ? `${e.isProject ? hasWords ? cut(e.project, 60) : 'One project' : 'AI use'} today: ${e.isPart ? 'at least ' : ''}${money(e.cost)} at API prices`
  : `${cut(e.tool, 60) || 'An AI tool'} on ${cut(e.computer, 60) || 'a computer'} ${SAYS[e.kind]}`)
const aboutOf = e => e.kind === 'spend' ? '' : e.title && e.project && e.title !== e.project ? `${cut(e.title, 100)} (${cut(e.project, 60)})` : cut(e.title || e.project, 100)

/** One message for all of it. `more` is how many found no place in the queue. */
export function wordsFor(events, { hasWords = false, more = 0, now = Date.now() } = {}) {
  const all = events.toSorted((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind)), first = all[0]
  const looks = { priority: all.some(e => URGENT.includes(e.kind)) ? 4 : 3, tags: [TAGS[first?.kind] ?? 'bell'] }
  const late = e => now - e.at >= 2 * MINUTE ? ` (${span(now - e.at)} ago)` : ''
  if (all.length === 1 && !more) return { title: headOf(first, hasWords) + late(first), message: [hasWords && aboutOf(first), MORE[first.kind](first)].filter(Boolean).join('\n'), ...looks }
  const n = (...kinds) => all.filter(e => kinds.includes(e.kind)).length, [need, stuck, tasks, done, spend] = [n('waiting'), n('maybe', 'error'), n('blocked', 'review'), n('done', 'quiet'), n('spend')]
  const title = [need && `${need} need${need === 1 ? 's' : ''} you`, stuck && `${stuck} may be stuck`, tasks && `${tasks} task${tasks === 1 ? ' waits' : 's wait'} for you`, done && `${done} done`, spend && 'over a spending limit'].filter(Boolean).join(', ')
  // Several sessions of one tool say the same, as long as their titles are not told.
  const lines = new Map()
  for (const e of all) { const about = hasWords ? aboutOf(e) : '', line = `${headOf(e, hasWords)}${about && `: ${about}`}${late(e)}`; lines.set(line, { times: (lines.get(line)?.times ?? 0) + 1, what: OF_TASK[e.kind] ? 'tasks' : 'sessions' }) }
  let message = '', left = more
  for (const [line, { times, what }] of lines) {
    const next = `${message && `${message}\n`}${line}${times > 1 ? ` (${times} ${what})` : ''}`
    if (bytes(next) > ROOM) left += times; else message = next
  }
  return { title: title || 'Emberjar', message: [message, left > 0 && `${message ? 'And ' : ''}${left} more, see the Live page of Emberjar.`].filter(Boolean).join('\n'), ...looks }
}

/** What went wrong with ntfy, in one plain sentence without the token or the topic. `isAsked`: it wants fewer messages. */
class Refused extends Error { constructor(said, isAsked = false) { super(said); this.isAsked = isAsked } }
function refusal(status, code, hasToken) {
  if (status === 401) return new Refused(hasToken ? 'The ntfy server refused the access token.' : 'This ntfy server wants an access token.')
  if (status === 403) return new Refused(hasToken ? 'The access token does not allow messages to this topic.' : 'This topic takes no messages without an access token.')
  if (status === 429) return new Refused('The ntfy server was asked too often and takes no more messages for now.', true)
  if (status >= 300 && status < 400) return new Refused('This address leads on to another one. Enter that one instead.')
  if (status === 404 || status === 405) return new Refused('There is no ntfy server at this address.')
  if (code === 40009 || code === 40010) return new Refused('This ntfy server does not allow a topic of this name.')
  return new Refused(status >= 500 ? `The ntfy server has a problem of its own (${status}).` : `The ntfy server did not take the message (${status}).`)
}
function unreached(e) {
  const code = String(e?.cause?.code ?? e?.code ?? '')
  if (e?.name === 'TimeoutError') return new Refused('The ntfy server did not answer in time.')
  if (/^(ENOTFOUND|EAI_AGAIN)$/.test(code)) return new Refused('No server of this name was found. The address may be wrong, or this server is not on the internet.')
  if (/CERT|TLS|SSL|SIGNATURE/.test(code)) return new Refused('The certificate of the ntfy server can not be trusted.')
  return new Refused('The ntfy server can not be reached.')
}

const isEvent = e => ORDER.includes(e.kind) && Number.isFinite(e.at) && (e.kind !== 'done' || Number.isFinite(e.worked)) && (e.kind !== 'spend' || Number.isFinite(e.cost) && Number.isFinite(e.limit))

export class Alerts {
  constructor({ settings, fetch: f = fetch, now = Date.now, log = () => {}, costs = null, path, patience = 2000 }) {
    Object.assign(this, { ask: settings, fetch: f, now, log, costs, path, patience, error: '', fails: 0, next: 0, out: [], outMore: 0, sending: null, dirty: false, savedAt: -Infinity, at: '', quit: new AbortController() })
    let had = null; try { had = readJson(path) } catch (e) { log(`What was told by message could not be read: ${e.message}`) }
    const list = v => Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : []
    // What was told already stays told after a restart.
    this.sessions = list(had?.sessions).filter(s => Number.isFinite(s.seen) && Array.isArray(s.told)).map(s => ({ ...s, told: new Set(s.told) }))
    this.pending = list(had?.pending).filter(isEvent); this.more = Number(had?.more) || 0
    this.spent = had?.spent && typeof had.spent === 'object' ? had.spent : {}
    this.tasks = new Set((Array.isArray(had?.tasks) ? had.tasks : []).filter(k => typeof k === 'string'))
    this.sent = (Array.isArray(had?.sent) ? had.sent : []).filter(Number.isFinite); this.last = Number.isFinite(had?.last) ? had.last : null
  }
  settings() { return { ...ALERTS, ...this.ask() } }
  view() {
    const isOn = Boolean(this.settings().alertUrl)
    return { state: !isOn ? 'off' : this.error ? 'failing' : 'ready', error: isOn ? this.error : '', last: this.last }
  }

  /** What the computers are at, as status.view() has it, on every change and every few seconds. Never throws, and never waits for the net. */
  look(computers) { this.safely(set => { for (const c of computers) if (c.online && c.seen) this.heed(c, set) }) }
  /** Whether the day, or a project in it, costs more than it should. Every minute or so. */
  lookAtCosts() { this.safely(set => this.weigh(set)) }
  /** Tasks that are stuck or wait for review, as tasks.calls() has them. Each is told once for each time it comes to that. */
  lookAtTasks(calls) {
    this.safely(set => {
      const now = this.now(), all = new Map(calls.map(t => [`${t.id} ${t.at}`, t]))
      for (const k of this.tasks) if (!all.has(k)) { this.tasks.delete(k); this.dirty = true }
      for (const [k, t] of all) {
        if (this.tasks.has(k) || now - t.at < HOLD.waiting) continue
        this.tasks.add(k); this.dirty = true
        this.tell({ kind: t.state === 'stuck' ? 'blocked' : 'review', title: t.title, project: t.project }, set)
      }
    })
  }
  safely(what) {
    try {
      const set = this.settings()
      this.turn(set); what(set); this.flush(set)
      if (this.dirty && set.alertUrl && this.now() - this.savedAt >= SAVE) this.save()
    } catch (e) { this.log(`The messages could not be worked out: ${e.message}`) }
  }
  /** Where the person changed the address, what was wrong with the old one does not count. */
  turn(set) {
    const at = JSON.stringify([set.alertUrl, set.alertToken])
    if (at !== this.at) Object.assign(this, { at, error: '', fails: 0, next: 0 })
    // Switched off, nothing waits to be sent some day.
    if (!set.alertUrl && this.pending.length + this.more > 0) { this.pending = []; this.more = 0; this.save() }
  }

  heed(c, set) {
    const now = this.now(), tools = new Map(c.tools.map(t => [t.id, t])), stay = []
    const found = c.tools.flatMap(sessionsOf).filter(s => !isRest(s.state)).slice(0, SESSIONS)
    const { pairs, left } = match(this.sessions.filter(s => s.computer === c.id), found)
    for (const f of found) {
      const s = pairs.get(f) ?? { computer: c.id, tool: f.tool, state: '', from: '', since: 0, seen: c.seen, worked: 0, told: new Set() }
      if (s.title !== f.title || s.project !== f.project) { s.title = f.title; s.project = f.project; this.dirty = true }
      this.step(s, f.state, c.seen); this.judge(s, c, f.name, now, set); stay.push(s)
    }
    // One that is not told of any more is at rest. If its tool is gone too, nobody knows.
    for (const s of left) {
      const t = tools.get(s.tool)
      if (t?.there && t.state !== 'none' && this.step(s, isRest(t.state) ? t.state : 'idle', c.seen) && this.judge(s, c, t.name, now, set)) stay.push(s); else this.dirty = true
    }
    this.sessions = [...this.sessions.filter(s => s.computer !== c.id), ...stay]
  }

  /** Notes what a session is at, as of the report from `at`. False if it ended while nobody looked: that is no news. */
  step(s, state, at) {
    const gap = at - s.seen, isLost = gap > GAP || gap < 0
    if (isLost && isRest(state)) return false
    if (!isLost && s.state === 'working') s.worked += gap
    s.seen = at
    // How long it lasts is counted without a break, and idle and quiet are both rest.
    if (isLost || state !== s.state && !(isRest(state) && isRest(s.state))) { if (isRest(state)) s.from = s.state; s.since = at }
    if (state !== s.state) { s.state = state; this.dirty = true }
    // It has its answer, so the next question is a new one.
    if (state !== 'waiting' && state !== 'maybe') s.told.delete('waiting')
    return true
  }

  /** Tells what has lasted long enough. False if the session is over. */
  judge(s, c, tool, now, set) {
    const held = now - s.since, tell = (kind, more) => this.tell({ kind, tool, computer: c.name, title: s.title, project: s.project, ...more }, set)
    if (isRest(s.state)) {
      if (held < HOLD.rest) return true
      // A slow step ends without a word of its own. What stopped at a question or an error was not done.
      const isDone = s.from === 'working' || s.from === 'maybe' && s.state === 'idle'
      if (isDone && s.worked >= set.alertAfter * MINUTE) tell(s.state === 'quiet' ? 'quiet' : 'done', { worked: s.worked })
      return false
    }
    if (s.state === 'working') { if (held >= HOLD.rest && (s.told.delete('maybe') | s.told.delete('error'))) this.dirty = true; return true }
    const isWaiting = s.state === 'waiting'
    if (held < (isWaiting ? HOLD.waiting : HOLD.stuck) || s.told.has(s.state) || s.state === 'maybe' && s.told.has('waiting')) return true
    s.told.add(s.state); this.dirty = true
    tell(s.state)
    return true
  }

  weigh(set) {
    if (!set.alertUrl || !this.costs || set.costs === false || !(set.spendDay > 0 || set.spendProject > 0) || !set.alertOn.includes('spend')) return
    const all = this.costs.view(1), { day } = all.days.at(-1), told = { ...this.spent[day] }
    const over = (key, cost, limit, more) => {
      const times = !(limit > 0) || cost < limit ? 0 : cost < 2 * limit ? 1 : 2, had = told[key]
      if (!times || had?.limit === limit && had.times >= times) return
      told[key] = { limit, times }
      // The day before stays too: around midnight the day of the computers and that of the hub may take turns.
      this.spent = Object.fromEntries(Object.entries({ ...this.spent, [day]: told }).sort(([a], [b]) => a < b ? -1 : 1).slice(-3))
      this.tell({ kind: 'spend', cost, limit, times, ...more }, set)
    }
    over('day', all.cost, set.spendDay, { isPart: all.unknown.length > 0 })
    // What belongs to no project is none.
    for (const p of all.projects) if (p.name) over(`in ${p.name}`, p.cost, set.spendProject, { isProject: true, project: p.name, isPart: !p.isKnown })
  }

  tell(event, set) {
    const kind = { quiet: 'done', maybe: 'stuck', error: 'stuck', blocked: 'tasks', review: 'tasks' }[event.kind] ?? event.kind
    if (!set.alertUrl || !set.alertOn.includes(kind)) return
    this.pending.push({ ...event, at: this.now() }); this.bound()
    // At once, so that a crash does not tell it twice.
    this.dirty = true; this.savedAt = -Infinity
  }
  bound() { while (this.pending.length > QUEUE) { this.pending.shift(); this.more++ } }

  /** Sends what waits, if it may by now. The next look tries again. */
  flush(set) {
    const now = this.now()
    if (!set.alertUrl || this.sending || this.quit.signal.aborted || now < this.next || this.pending.length + this.more === 0) return
    this.sent = this.sent.filter(at => at > now - HOUR && at <= now)
    if (this.sent.length >= MOST_AN_HOUR || now - (this.sent.at(-1) ?? -Infinity) < PAUSE) return
    const message = wordsFor(this.pending, { hasWords: set.alertWords, more: this.more, now }), { at } = this
    Object.assign(this, { out: this.pending, outMore: this.more, pending: [], more: 0 })
    this.sending = this.send(message, set).then(() => this.went(at), e => {
      this.pending = [...this.out, ...this.pending]; this.more += this.outMore; this.bound()
      if (at !== this.at || this.quit.signal.aborted) return
      this.error = e.message; this.fails++
      // Whoever goes on asking a service that has had enough gets banned from it.
      this.next = this.now() + Math.max(e.isAsked ? 5 * MINUTE : 0, Math.min(30 * MINUTE, 30 * SECOND * 2 ** Math.min(10, this.fails - 1)))
      this.log(`A message could not be sent: ${e.message}`)
    }).then(() => { Object.assign(this, { out: [], outMore: 0, sending: null }); this.save() })
  }
  went(at) { this.last = this.now(); this.sent.push(this.last); if (at === this.at) Object.assign(this, { error: '', fails: 0, next: 0 }) }

  async send(message, set) {
    checkAlerts(set)
    const { root, topic } = placeOf(set.alertUrl), click = /^https?:\/\//.test(set.publicUrl ?? '') ? { click: set.publicUrl } : {}
    let r, said = null
    try {
      // A server that sends elsewhere would get the token taken there too.
      r = await this.fetch(root, { method: 'POST', redirect: 'manual', signal: AbortSignal.any([AbortSignal.timeout(PATIENCE), this.quit.signal]), headers: { 'content-type': 'application/json', ...(set.alertToken && { authorization: `Bearer ${set.alertToken}` }) }, body: JSON.stringify({ topic, ...message, ...click }) })
      const text = await r.text(); try { said = JSON.parse(text) } catch { /* no ntfy, or something before it */ }
    } catch (e) { throw unreached(e) }
    if (!r.ok) throw refusal(r.status, said?.code, Boolean(set.alertToken))
    if (said?.event !== 'message') throw new Refused('There is a server at this address, but it does not answer as ntfy does.')
  }

  /** Sends a message to try it. Throws one sentence for the person if that fails. */
  async test() {
    const set = this.settings()
    if (!set.alertUrl) throw new Error('Enter the address of an ntfy topic first.')
    this.turn(set)
    const { at } = this
    try { await this.send({ title: 'Emberjar can reach you', message: 'This is a trial message. The next one comes when an AI tool needs you.', priority: 3, tags: ['tada'] }, set) }
    catch (e) { if (at === this.at) this.error = e.message; throw e }
    this.went(at); this.save()
  }

  save() {
    this.dirty = false; this.savedAt = this.now()
    const sessions = this.sessions.filter(s => s.seen > this.now() - REMEMBERED)
    try { writeJson(this.path, { sessions: sessions.map(s => ({ ...s, told: [...s.told] })), pending: [...this.out, ...this.pending], more: this.outMore + this.more, spent: this.spent, tasks: [...this.tasks], sent: this.sent, last: this.last }) }
    // A full disk must not end the hub: it goes on in memory.
    catch (e) { this.log(`What was told by message could not be kept: ${e.message}`) }
    this.sessions = sessions
  }
  /** Lets a message on its way arrive, though not for long, and keeps the rest for the next start. */
  async close() {
    const clock = setTimeout(() => this.quit.abort(), this.patience)
    await this.sending
    clearTimeout(clock); this.quit.abort()
    if (this.settings().alertUrl) this.save()
  }
}
