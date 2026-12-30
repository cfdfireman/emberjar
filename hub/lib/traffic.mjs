// What flows between the internet, this hub and the computers: which way, what and how much. Kept in memory only, and never what
// a person wrote. `down` is towards the computers, `up` is towards the internet.
export const FLOWS = 4000
// That a computer tells how its tools are goes on all the time. It has a place of its own, so that it hides nothing else.
export const STATUS = 'live status'
const HOSTS = { 'devdocs.io': 'DevDocs', 'documents.devdocs.io': 'DevDocs', 'registry.npmjs.org': 'npm package', 'pypi.org': 'PyPI package', 'files.pythonhosted.org': 'PyPI package', 'api.github.com': 'look for updates', 'github.com': 'new version' }
const plain = v => String(v).replace(/[\p{Cc}\p{Cf}]/gu, '').slice(0, 80)
const size = v => v === undefined || v === null ? 0 : Buffer.byteLength(typeof v === 'string' || Buffer.isBuffer(v) ? v : JSON.stringify(v))

/** What an AI tool asked for by MCP, in a few words. */
export function asked(m) {
  if (m?.method !== 'tools/call') return 'connection'
  const library = typeof m.params?.arguments?.library === 'string' ? m.params.arguments.library.trim() : ''
  return { search_docs: library ? `${library} docs` : 'docs search', read_page: `${library || 'a'} docs page`, list_docs: 'list of docs', add_docs: 'docs to add', fetch_page: 'web page', agent_status: 'what your tools do', search_history: 'history search', read_conversation: 'conversation', save_note: 'note' }[m.params?.name] ?? 'question'
}

const hostOf = url => { try { return new URL(url).hostname } catch { return '' } }
// Less than this is only a connection being kept or closed.
const LEAST = 64
const bare = ip => ip.replace(/^::ffff:/i, '')
const isHere = ip => /^(127\.|::1$|localhost$)/.test(bare(ip))
const isNear = ip => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|f[cd]|fe[89ab])/i.test(bare(ip))

export class Traffic {
  /** `reading` are the docs the engine fetches right now, `model` is the host of the model for searching by meaning. */
  constructor(now = Date.now, { reading = () => [], model = () => '', models = () => [], isProxied = false } = {}) { Object.assign(this, { now, reading, model, models, isProxied }); this.notes = new Set(); this.lanes = new Map(); this.homes = new Map(); this.listeners = new Set() }

  /** `link` is `net` for the internet, `lan` for one's own network, a computer's id, or `other`. The amount is null where nobody can tell it. */
  add(link, way, bytes, what) {
    const key = `${link} ${way}${what === STATUS ? ' status' : ''}`, had = this.lanes.get(key), at = this.now(), isNew = !had || at - had.at >= FLOWS
    const recent = [...(had?.recent ?? []).filter(r => at - r.at < FLOWS), { at, n: bytes ?? 0 }]
    this.lanes.set(key, { link, way, what: plain(what), at, bytes: (had?.bytes ?? 0) + (bytes ?? 0), isPart: bytes === null || had?.isPart === true, recent })
    // Told at once when it begins; how it goes on is looked at now and then.
    if (isNew) for (const l of this.listeners) l()
  }
  listen(l) { this.listeners.add(l); return () => this.listeners.delete(l) }

  /** A question and its answer. */
  trade(link, up, down, what) { this.add(link, 'up', size(up), what); if (down !== undefined) this.add(link, 'down', size(down), what) }

  /** What a computer's AI tools fetched from the internet by themselves. It only counts, so what is new is what was added since. */
  direct(id, before, after) {
    const had = new Map((before?.tools ?? []).map(t => [t.id, t]))
    for (const { id: tool, name, web, ai } of after.tools) {
      const old = had.get(tool)?.web, talked = had.get(tool)?.ai
      // No log tells how much goes to the model and comes from it, only when.
      if (ai && talked && ai.asked > talked.asked) this.add(`ai ${id}`, 'up', null, `${name}: AI model`)
      if (ai && talked && ai.got > talked.got) this.add(`ai ${id}`, 'down', null, `${name}: AI model`)
      if (!web || !old) continue
      if (web.asked > old.asked) this.add(`web ${id}`, 'up', null, `${name}: ${web.what}`)
      if (web.got > old.got) this.add(`web ${id}`, 'down', web.bytes > old.bytes ? web.bytes - old.bytes : null, `${name}: ${web.what}`)
    }
  }

  /** A computer said where it is, so that what its AI tools ask for by a key of their own counts as its. */
  lives(id, q) { const at = Traffic.from(q); if (at) this.homes.set(id, at); else this.homes.delete(id) }
  /** Behind a proxy, or where two share an address, nobody can say whose it is. */
  whose(q) {
    const at = Traffic.from(q), all = at ? [...this.homes].filter(([, home]) => home === at) : []
    return all.length === 1 ? all[0][0] : 'other'
  }
  static from(q) { return q.headers['x-forwarded-for'] || q.headers.forwarded ? '' : q.socket.remoteAddress ?? '' }
  forget(id) { this.homes.delete(id); for (const [k, l] of this.lanes) if (l.link === id || l.link === `web ${id}` || l.link === `ai ${id}`) this.lanes.delete(k) }

  /** While `work` goes on, what goes to that address is called `what`. The last of it is counted a moment later. */
  async during(url, what, work) {
    const host = hostOf(url), note = { host, what }
    this.notes.add(note)
    try { return await work() } finally { setTimeout(() => this.notes.delete(note), 1000).unref() }
  }

  /**
   * What the meter counted on a connection of the hub's (`hub`) or its docs engine's (`engine`). Within this machine nothing is on its way;
   * within one's own network, such as to a model that runs there, it is not the internet.
   */
  wire(by, { host, ip, down, up }) {
    if (isHere(ip || host) || down + up < LEAST) return
    const link = isNear(ip) && !this.isProxied ? 'lan' : 'net', what = this.about(by, host)
    if (up > 0) this.add(link, 'up', up, what)
    if (down > 0) this.add(link, 'down', down, what)
  }
  about(by, host) {
    for (const n of this.notes) if (n.host === host) return n.what
    if (by === 'hub') return this.models().includes(host) ? 'your own AI model' : HOSTS[host] ?? host
    if (host === this.model()) return 'search by meaning'
    const all = this.reading(), its = all.filter(d => hostOf(d.url) === host)
    if (its.length === 1) return `${its[0].library} docs`
    // What belongs to a page, such as its styles, can come from elsewhere: it is told where only one thing goes on.
    const one = [...all.map(d => `${d.library} docs`), ...[...this.notes].map(n => n.what)]
    return one.length === 1 ? one[0] : host
  }

  view(links) {
    const now = this.now()
    return [...this.lanes.values()].filter(l => !links || links.includes(l.link)).map(({ recent, ...l }) => ({ ...l, on: now - l.at < FLOWS, rate: Math.round(recent.reduce((sum, r) => now - r.at < FLOWS ? sum + r.n : sum, 0) / (FLOWS / 1000)) }))
  }
  /** For a computer: its own and the internet's, with ages, as its clock may be another. */
  near(id) { const now = this.now(); return this.view(['net', id]).sort((a, b) => (a.what === STATUS) - (b.what === STATUS)).map(({ link, at, ...l }) => ({ ...l, link: link === 'net' ? 'net' : 'pc', ago: now - at })) }
}
