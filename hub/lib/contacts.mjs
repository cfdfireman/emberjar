// What each computer has to do with this hub: how often it calls, how much it sends and why, and its last report as it came. In memory
// only, and never more than a few numbers and one report for each computer.
export const MINUTE = 60_000
const LARGEST = 200_000, MOST = 600
/** Why a computer calls. The first three are its report on how the AI tools are, which goes on all the time. */
export const KINDS = ['changed', 'clock', 'regular', 'picture', 'docs', 'history', 'setup', 'vault', 'runs']

const line = l => ({ ...l, time: '', runs: 0 })
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
/** What is new in a report, in a few words each. A clock that runs on is told only where nothing else is new. */
export function news(before, after) {
  if (!before) return ['first report']
  const all = new Set(), had = new Map(before.tools.map(t => [t.id, t]))
  if (!same(before.setup, after.setup)) all.add('settings of the AI tools')
  if (before.app !== after.app) all.add('new version')
  let isClock = false
  for (const t of after.tools) {
    const b = had.get(t.id)
    if (!b) { all.add(`${t.name}: found`); continue }
    if (b.state !== t.state) all.add(`${t.name}: ${t.state}`)
    if (b.model !== t.model || b.source !== t.source) all.add(`${t.name}: model or program`)
    if (!same(b.web, t.web)) all.add(`${t.name}: used the web`)
    if (!same(b.ai, t.ai)) all.add(`${t.name}: talked with its AI model`)
    if (!same(b.lines.map(line), t.lines.map(line)) || b.state === t.state && b.word !== t.word) all.add(`${t.name}: a step`)
    else if (!same(b.lines, t.lines)) isClock = true
    if (b.at !== t.at && ![...all].some(w => w.startsWith(`${t.name}: `))) all.add(`${t.name}: did something`)
  }
  if (before.tools.some(t => !after.tools.some(x => x.id === t.id))) all.add('a tool is gone')
  return all.size === 0 && isClock ? ['clock'] : [...all]
}

export class Contacts {
  constructor(now = Date.now) { this.now = now; this.all = new Map() }
  of(id) { let c = this.all.get(id); if (!c) this.all.set(id, c = { since: this.now(), kinds: new Map(), raw: '', why: [], at: 0 }); return c }

  add(id, kind, bytes = 0) {
    const { kinds } = this.of(id), at = this.now(), k = kinds.get(kind) ?? { count: 0, bytes: 0, recent: [] }
    k.recent = [...k.recent.filter(r => at - r.at < MINUTE), { at, n: bytes }].slice(-MOST)
    kinds.set(kind, Object.assign(k, { count: k.count + 1, bytes: k.bytes + bytes, last: at }))
  }
  /** A report, as it came and as it was understood before and now. */
  report(id, raw, bytes, before, after) {
    const why = news(before, after), c = this.of(id)
    this.add(id, why.length === 0 ? 'regular' : why[0] === 'clock' ? 'clock' : 'changed', bytes)
    // The last thing that was new stays told while only the regular ones come.
    if (why.length > 0 && why[0] !== 'clock') Object.assign(c, { why: why.slice(0, 6), at: this.now() })
    c.raw = raw.length <= LARGEST ? raw : ''
  }
  raw(id) { return this.all.get(id)?.raw || null }
  forget(id) { this.all.delete(id) }

  view(id) {
    const c = this.all.get(id), now = this.now()
    if (!c) return null
    return { since: c.since, why: c.why, at: c.at, kinds: KINDS.filter(k => c.kinds.has(k)).map(kind => {
      const { recent, ...k } = c.kinds.get(kind), lately = recent.filter(r => now - r.at < MINUTE)
      return { kind, ...k, minute: lately.length, minuteBytes: lately.reduce((sum, r) => sum + r.n, 0) }
    }) }
  }
}
