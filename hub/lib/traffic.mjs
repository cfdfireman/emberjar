// What flows between the internet, this hub and the computers: which way, what and how much. Kept in memory only, and never what
// a person wrote. `down` is towards the computers, `up` is towards the internet.
export const FLOWS = 4000
const HOSTS = { 'devdocs.io': 'DevDocs', 'documents.devdocs.io': 'DevDocs', 'registry.npmjs.org': 'npm package', 'pypi.org': 'PyPI package', 'files.pythonhosted.org': 'PyPI package', 'api.github.com': 'look for updates', 'github.com': 'new version' }
const plain = v => String(v).replace(/[\p{Cc}\p{Cf}]/gu, '').slice(0, 80)
const size = v => v === undefined || v === null ? 0 : Buffer.byteLength(typeof v === 'string' || Buffer.isBuffer(v) ? v : JSON.stringify(v))

/** What an AI tool asked for by MCP, in a few words. */
export function asked(m) {
  if (m?.method !== 'tools/call') return 'connection'
  const library = typeof m.params?.arguments?.library === 'string' ? m.params.arguments.library.trim() : ''
  return { search_docs: library ? `${library} docs` : 'docs search', read_page: `${library || 'a'} docs page`, list_docs: 'list of docs', add_docs: 'docs to add', fetch_page: 'web page', agent_status: 'what your tools do' }[m.params?.name] ?? 'question'
}

export class Traffic {
  constructor(now = Date.now) { this.now = now; this.lanes = new Map(); this.homes = new Map(); this.listeners = new Set() }

  /** `link` is `net` for the internet, a computer's id, or `other`. The amount is null where nobody can tell it. */
  add(link, way, bytes, what) {
    const key = `${link} ${way}`, had = this.lanes.get(key), at = this.now(), isNew = !had || at - had.at >= FLOWS
    this.lanes.set(key, { link, way, what: plain(what), at, bytes: (had?.bytes ?? 0) + (bytes ?? 0), isPart: bytes === null || had?.isPart === true })
    // Told at once when it begins; how it goes on is looked at now and then.
    if (isNew) for (const l of this.listeners) l()
  }
  listen(l) { this.listeners.add(l); return () => this.listeners.delete(l) }

  /** A question and its answer. */
  trade(link, up, down, what) { this.add(link, 'up', size(up), what); if (down !== undefined) this.add(link, 'down', size(down), what) }

  /** What a computer's AI tools fetched from the internet by themselves. It only counts, so what is new is what was added since. */
  direct(id, before, after) {
    const had = new Map((before?.tools ?? []).map(t => [t.id, t.web]))
    for (const { id: tool, name, web } of after.tools) {
      const old = had.get(tool)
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
  forget(id) { this.homes.delete(id); for (const [k, l] of this.lanes) if (l.link === id || l.link === `web ${id}`) this.lanes.delete(k) }

  /** What goes to the internet and comes from there by `via` is counted. */
  counted(via = fetch) {
    return async (url, options) => {
      const what = HOSTS[new URL(url).host] ?? new URL(url).host
      this.add('net', 'up', size(String(url)) + size(options?.body), what)
      const answer = await via(url, options)
      if (!answer.body) return answer
      const count = n => this.add('net', 'down', n, what)
      return new Response(answer.body.pipeThrough(new TransformStream({ transform(piece, to) { count(piece.length); to.enqueue(piece) } })), { status: answer.status, statusText: answer.statusText, headers: answer.headers })
    }
  }

  view(links) {
    const now = this.now()
    return [...this.lanes.values()].filter(l => !links || links.includes(l.link)).map(l => ({ ...l, on: now - l.at < FLOWS }))
  }
  /** For a computer: its own and the internet's, with ages, as its clock may be another. */
  near(id) { const now = this.now(); return this.view(['net', id]).map(({ link, at, ...l }) => ({ ...l, link: link === 'net' ? 'net' : 'pc', ago: now - at })) }
}
