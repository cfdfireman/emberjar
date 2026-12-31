import { machine } from './system.mjs'
// What the computers last reported. Kept in memory only: they report again within seconds.
export const GONE = 45_000
const URGENCY = ['none', 'quiet', 'idle', 'working', 'error', 'maybe', 'waiting']
const MARKS = ['open', 'now', 'done', 'note', 'head', 'warn']
export const TRADES = ['spiel', 'grafik', 'ton', 'design', 'test', 'plan', 'daten', 'text', 'technik', 'suche', 'code', 'allround']
const text = (v, most) => typeof v === 'string' ? v.replace(/[\p{Cc}\p{Cf}]/gu, '').slice(0, most) : ''
const count = v => Number.isSafeInteger(v) && v > 0 ? v : 0
const state = v => URGENCY.includes(v) ? v : 'none'

/** The AI tools a computer has, and how the last thing the page asked for went. */
const setup = s => s && typeof s === 'object' ? {
  may: s.may === true, docs: typeof s.docs === 'boolean' ? s.docs : null, history: ['new', 'all', 'off'].includes(s.history) ? s.history : null, did: text(s.did, 20),
  // Whether its tools are told to look here first, and the AI tools there that only the person can connect.
  first: typeof s.first === 'boolean' ? s.first : null, others: (Array.isArray(s.others) ? s.others : []).slice(0, 30).map(o => text(o, 30)).filter(Boolean),
  tools: (Array.isArray(s.tools) ? s.tools : []).slice(0, 40).map(t => ({ id: text(t?.id, 30), name: text(t?.name, 60), on: t?.on === true, first: typeof t?.first === 'boolean' ? t.first : null })),
  done: (Array.isArray(s.done) ? s.done : []).slice(0, 60).map(d => ({ name: text(d?.name, 60), ok: d?.ok === true, word: text(d?.word, 300) })),
} : null

/** Whether the program there starts AI tools for the person, and what it was allowed to on that computer. Nothing here can change it. */
const names = (v, most, size) => [...new Set((Array.isArray(v) ? v : []).slice(0, most).map(n => text(n, size).trim()).filter(Boolean))]
const runner = r => r && typeof r === 'object' && r.on === true ? { tools: names(r.tools, 10, 30), projects: names(r.projects, 100, 100), most: Math.min(4, count(r.most) || 1) } : null

/** Takes only what is known, each cut to a sane size: a computer's key must not be a way to fill the hub or the page. */
export function clean(body) {
  if (body?.v !== 1 || !Array.isArray(body.tools)) return null
  let room = 3000
  return {
    app: text(body.app, 40), os: body.os === 'linux' ? 'linux' : 'windows', setup: setup(body.setup), pc: machine(body.pc), runner: runner(body.runner),
    tools: body.tools.slice(0, 30).map(t => ({
      id: text(t?.id, 30), name: text(t?.name, 60), state: state(t?.state), word: text(t?.word, 120), model: text(t?.model, 80), source: text(t?.source, 80),
      at: Number.isNaN(Date.parse(t?.at)) ? null : new Date(t.at).toISOString(), there: t?.there === true,
      web: t?.web ? { asked: count(t.web.asked), got: count(t.web.got), bytes: count(t.web.bytes), what: text(t.web.what, 40) } : null,
      ai: t?.ai ? { asked: count(t.ai.asked), got: count(t.ai.got) } : null,
      lines: (Array.isArray(t?.lines) ? t.lines : []).slice(0, Math.max(0, room)).map(l => (room--, {
        mark: MARKS.includes(l?.mark) ? l.mark : 'note', text: text(l?.text, 200), depth: Math.min(6, Math.max(0, l?.depth | 0)), time: text(l?.time, 60), runs: count(l?.runs),
        key: text(l?.key, 40), in: text(l?.in, 40), about: text(l?.about, 160), state: l?.mark === 'head' ? state(l?.state) : null,
        // How far it is: of a session a piece for each step, of a step or an agent in percent. And what kind of agent it is.
        bar: /^[dxno]{1,60}$/.test(l?.bar) ? l.bar : '', share: Number.isInteger(l?.share) && l.share >= 0 && l.share <= 100 ? l.share : null,
        crew: l?.crew && typeof l.crew === 'object' ? { trade: TRADES.includes(l.crew.trade) ? l.crew.trade : 'allround', name: text(l.crew.name, 60), model: text(l.crew.model, 60) } : null,
      })),
    })),
  }
}

/** What AI tools looked up straight on the internet: what, where and why, in the order it happened. */
export const looksOf = body => (Array.isArray(body?.webs) ? body.webs : []).slice(0, 40).map(w => ({ id: text(w?.id, 40), at: count(w?.at), by: text(w?.by, 60), what: text(w?.what, 300), to: text(w?.to, 100), why: text(w?.why, 200) }))
  .filter(w => w.id && w.at && w.what).sort((a, b) => a.at - b.at)

export class Status {
  constructor(now = Date.now) { this.now = now; this.all = new Map(); this.listeners = new Set() }
  /** `isSafe`: it came encrypted. */
  report(key, body, isSafe = false) {
    const report = clean(body)
    if (!report) return false
    this.all.set(key.id, { id: key.id, name: key.name, ...report, isSafe, seen: this.now() })
    this.tell()
    return true
  }
  forget(id) { if (this.all.delete(id)) this.tell() }
  tell() { for (const l of this.listeners) l() }
  listen(l) { this.listeners.add(l); return () => this.listeners.delete(l) }

  /** Also the paired computers that have not reported since the hub started. */
  view(computers = []) {
    const now = this.now()
    const known = [...this.all.values()].map(m => ({ ...m, online: now - m.seen < GONE }))
    for (const c of computers) if (!this.all.has(c.id)) known.push({ id: c.id, name: c.name, os: c.os, app: '', setup: null, pc: null, tools: [], seen: null, online: false })
    return known.sort((a, b) => a.name.localeCompare(b.name))
  }

  /** In words, for an AI tool. */
  words({ computer = '', tool = '', all = false } = {}, computers = []) {
    const is = (a, b) => a.toLowerCase().includes(b.toLowerCase())
    const out = []
    for (const m of this.view(computers).filter(m => is(m.name, computer))) {
      if (!m.online) { out.push(`${m.name}: offline`); continue }
      const tools = m.tools.filter(t => is(t.name, tool) && (all ? t.there : ['working', 'error', 'maybe', 'waiting'].includes(t.state)))
      out.push(`${m.name}: ${tools.length ? '' : 'nothing at work'}`.trim())
      for (const t of tools) {
        out.push(`  ${t.name}: ${t.word || t.state}${t.model ? ` (${t.model}${t.source ? ', ' + t.source : ''})` : ''}`)
        for (const l of t.lines.filter(l => !l.in).slice(0, 30)) out.push(`    ${'  '.repeat(l.depth)}${{ done: '[x] ', open: '[ ] ', now: '[>] ', warn: '[!] ' }[l.mark] ?? ''}${l.text}${l.about ? ` (${l.about})` : ''}${l.time ? `, ${l.time}` : ''}`)
      }
    }
    return out.join('\n') || 'No computer is paired with this server that fits.'
  }
}
export const urgency = s => URGENCY.indexOf(s)
