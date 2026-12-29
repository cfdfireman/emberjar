// The docs library: where each set of docs comes from, when it is read again, and how a search is kept short.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { Readable } from 'node:stream'
import { open } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { listFiles, listJson, readJson, remove, writeJson } from './files.mjs'

const DAY = 86_400_000
const LARGEST = 160 * 1024 * 1024
export const EVERY = [0, 1, 7, 30]
export const FILES = /\.(zip|tar|gz|tgz|pdf|docx?|xlsx?|pptx?|odt|ods|odp|rtf|epub|ipynb|md|mdx|txt|html?|rst|json)$/i
// Of a package: what is written for people, and the types. Its tests and built code would only be in the way.
const WORDS = ['**/*.md', '**/*.mdx', '**/*.rst', '**/*.txt', '**/*.ipynb', '**/*.d.ts', '**/*.py']
const NOISE = ['**/test/**', '**/tests/**', '**/node_modules/**', '**/CHANGELOG*', '**/LICENSE*']
const NAME = /^[\w.-]+$/
const idOf = (library, version) => createHash('sha256').update(`${library}@${version}`).digest('hex').slice(0, 16)

/** What a person or an AI tool typed, as one of the kinds of sources. A bare name is looked up. */
export function sourceOf(typed) {
  const s = String(typed ?? '').trim()
  let m
  if (/\s/.test(s) || s === '' || s.length > 500) return null
  if ((m = /^(?:npm:|https?:\/\/(?:www\.)?npmjs\.com\/package\/)((?:@[\w.-]+\/)?[\w.-]+)\/?$/i.exec(s))) return { kind: 'npm', library: m[1].toLowerCase(), url: `https://www.npmjs.com/package/${m[1]}` }
  if ((m = /^(?:pypi:|https?:\/\/pypi\.org\/project\/)([\w.-]+)\/?$/i.exec(s))) return { kind: 'pypi', library: m[1].toLowerCase(), url: `https://pypi.org/project/${m[1]}/` }
  if ((m = /^(?:devdocs:|https?:\/\/devdocs\.io\/)([\w.~-]+)\/?$/i.exec(s))) return { kind: 'devdocs', slug: m[1].toLowerCase(), library: m[1].toLowerCase().split('~')[0], version: m[1].split('~')[1] ?? '' }
  if ((m = /^upload:([\w.-]+)$/.exec(s))) return { kind: 'upload', file: m[1], library: m[1].replace(/\.[a-z.]+$/i, '').toLowerCase() }
  // GitMCP's addresses mean the project behind them.
  if ((m = /^https?:\/\/([\w-]+)\.gitmcp\.io\/([\w.-]+)\/?$/i.exec(s))) return { kind: 'web', library: `${m[1]}/${m[2]}`.toLowerCase(), url: `https://${m[1]}.github.io/${m[2]}/` }
  if ((m = /^(?:https?:\/\/(?:www\.)?(?:github\.com|gitmcp\.io)\/)([\w-]+)\/([\w.-]+?)(?:\.git)?(\/(?:tree|blob)\/.+)?\/?$/i.exec(s) ?? /^([\w-]+)\/([\w.-]+)$/.exec(s)))
    return { kind: 'github', library: `${m[1]}/${m[2]}`.toLowerCase(), url: `https://github.com/${m[1]}/${m[2]}${m[3] ?? ''}` }
  if (/^https?:\/\//i.test(s)) {
    let u; try { u = new URL(s) } catch { return null }
    if (u.username || u.password) return null
    return { kind: 'web', library: u.hostname.replace(/^(www|docs|developer|doc|api)\.(?=.*\.)/, '').replace(/\.[a-z]+$/, ''), url: u.href }
  }
  return NAME.test(s) || /^@[\w.-]+\/[\w.-]+$/.test(s) ? { kind: 'name', library: s.toLowerCase() } : null
}

export class Docs {
  constructor({ folder, engine, now = Date.now, fetch: f = fetch, log = () => {}, model = () => '' }) {
    // model: the one for search by meaning, or ''.
    Object.assign(this, { engine, now, fetch: f, log, model })
    this.registry = join(folder, 'docs'); this.files = join(folder, 'files'); this.busy = new Set(); this.catalogue = null
    this.root = pathToFileURL(this.files + sep).href
    mkdirSync(join(this.files, 'uploads'), { recursive: true })
  }
  /** Where the hub keeps its files is nobody's business: their addresses begin with emberjar: instead. */
  short(words) { return words.replaceAll(this.root, 'emberjar:') }
  async page(library, url, version, maxChars) {
    const at = url.startsWith('emberjar:') ? this.root + url.slice(9) : url
    return this.short(await this.engine.call('read_page', { library: library.trim().toLowerCase(), pathOrUrl: at, ...(version && { version }), maxChars }))
  }
  list() { return listJson(this.registry).sort((a, b) => a.library.localeCompare(b.library) || a.version.localeCompare(b.version)) }
  get(id) { return /^[0-9a-f]{16}$/.test(id) ? readJson(join(this.registry, id + '.json')) : null }
  save(doc) { writeJson(join(this.registry, doc.id + '.json'), doc) }

  /** DevDocs' list of ready-made docs, looked up once a day. */
  async presets() {
    if (!this.catalogue || this.now() - this.catalogue.at > DAY) {
      const answer = await this.fetch('https://devdocs.io/docs.json', { signal: AbortSignal.timeout(30_000) })
      if (!answer.ok) throw new Error(`DevDocs answered ${answer.status}`)
      this.catalogue = { at: this.now(), all: (await answer.json()).map(d => ({ slug: d.slug, name: d.name, version: d.version ?? '', release: d.release ?? '', size: d.db_size, mtime: d.mtime })) }
    }
    return this.catalogue.all
  }

  /** A bare name: DevDocs has the best kept docs, else the home page npm knows, else PyPI. */
  async lookUp(name, version = '') {
    const flat = s => s.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/js$/, '')
    const all = await this.presets().catch(() => [])
    const found = all.filter(d => flat(d.slug.split('~')[0]) === flat(name) || flat(d.name) === flat(name))
    // Asked for a certain version: DevDocs' set of it, else the package itself. A home page tells of the newest only.
    const exact = version && found.find(x => [x.slug.split('~')[1], x.version, x.release].includes(version))
    if (exact) return { kind: 'devdocs', slug: exact.slug, library: name, version }
    if (found.length && !version) { const d = found.find(x => !x.slug.includes('~')) ?? found[0]; return { kind: 'devdocs', slug: d.slug, library: name, version: '' } }
    const answer = await this.fetch(`https://registry.npmjs.org/${name.replace('/', '%2f')}`, { signal: AbortSignal.timeout(30_000) })
    if (!answer.ok) {
      if (!/^[\w.-]+$/.test(name)) return null
      const python = await this.fetch(`https://pypi.org/pypi/${name}/json`, { signal: AbortSignal.timeout(30_000) })
      return python.ok ? { kind: 'pypi', library: name, url: `https://pypi.org/project/${name}/` } : null
    }
    if (version) return { kind: 'npm', library: name, url: `https://www.npmjs.com/package/${name}` }
    const { homepage, repository } = await answer.json()
    const repo = /github\.com[/:]([\w-]+\/[\w.-]+?)(?:\.git)?(?:[#/]|$)/.exec(repository?.url ?? homepage ?? '')?.[1]
    if (homepage && /^https?:\/\//.test(homepage) && !/github\.com|npmjs\.com/.test(homepage)) return { kind: 'web', library: name, url: homepage }
    return repo ? { kind: 'github', library: name, url: `https://github.com/${repo}` } : { kind: 'npm', library: name, url: `https://www.npmjs.com/package/${name}` }
  }

  async add({ source, library, version = '', every = 7, maxPages = 1000 }) {
    let from = sourceOf(source)
    if (!from) throw new Error('Not a source I know. Give a web address, owner/repo, npm:name, pypi:name, devdocs:name, or just the name of a library.')
    if (from.kind === 'name') from = await this.lookUp(from.library, String(version).trim())
    if (!from) throw new Error(`Nothing was found by the name ${source}. Give the address of its docs.`)
    const name = String(library || from.library).trim().toLowerCase()
    const number = String(version || from.version || '').trim()
    if (!/^[@\w][\w./@ -]{0,80}$/.test(name) || !/^[\w.+~-]{0,40}$/.test(number)) throw new Error('That name or version has characters that can not be used.')
    const id = idOf(name, number), before = this.get(id)
    if (before?.state === 'reading') throw new Error(`${name} is being read already.`)
    const doc = { id, library: name, version: number, kind: from.kind, url: from.url ?? '', slug: from.slug ?? '', file: from.file ?? '', every: EVERY.includes(every) ? every : 7,
      maxPages: Math.min(5000, Math.max(1, maxPages | 0 || 1000)), added: before?.added ?? this.now(), last: before?.last ?? null, state: 'reading', error: '', job: '' }
    if (doc.file && !existsSync(this.uploaded(doc.file))) throw new Error('That file was not uploaded.')
    this.save(doc)
    this.begin(doc, true)
    return doc
  }

  uploaded(file) {
    const at = resolve(this.files, 'uploads', file)
    if (!FILES.test(file) || file.startsWith('.') || !at.startsWith(resolve(this.files, 'uploads') + sep)) throw new Error('That kind of file can not be read.')
    return at
  }
  async upload(name, stream) {
    const file = String(name).replace(/[^\w.-]+/g, '-').replace(/^[.-]+/, '').slice(-100)
    const at = this.uploaded(file)
    await this.keep(at, stream)
    return `upload:${file}`
  }

  /** Search by meaning finds only what was read with the model that is set now. */
  isBehind(doc) { return this.model() !== '' && (doc.model ?? '') !== this.model() }
  /** Reads it, in the background. What goes wrong stands beside it on the page. */
  begin(doc, isNew) {
    isNew ||= this.isBehind(doc)
    doc.model = this.model()
    const work = this.read(doc, isNew).catch(e => this.fail(doc, e.message, this.engine.state !== 'ready')).finally(() => this.busy.delete(work))
    this.busy.add(work)
  }
  /** What was read before stays searchable. The next try is a whole period away, unless only a restart came between: then it is taken up again soon. */
  fail(doc, why, isCut = false) { this.save({ ...doc, state: 'failed', job: '', tried: this.now(), error: why.slice(0, 300), cuts: isCut ? (doc.cuts ?? 0) + 1 : 0 }) }
  /** A reading that a restart ended. One that ends so again and again may be what brings the engine down. */
  isCut(doc) { return doc.state === 'failed' && doc.cuts > 0 && doc.cuts <= 3 }
  async read(doc, isNew) {
    let url = doc.url
    if (doc.kind === 'devdocs') url = await this.fetchDevDocs(doc)
    if (doc.kind === 'upload') url = pathToFileURL(this.uploaded(doc.file)).href
    const which = { library: doc.library, ...(doc.version && { version: doc.version }) }
    let isWhole = isNew
    if (doc.kind === 'npm' || doc.kind === 'pypi') {
      const { file, version, isSame } = await this.fetchPackage(doc)
      if (isSame && !isNew) return this.save({ ...doc, state: 'ready', last: this.now(), error: '' })
      // Another version is another file, which is nothing to refresh from.
      Object.assign(doc, { got: version }); isWhole = true
      url = pathToFileURL(file).href
    }
    const only = doc.kind === 'npm' || doc.kind === 'pypi' ? { includePatterns: WORDS, excludePatterns: NOISE } : {}
    const said = isWhole ? await this.engine.call('scrape_docs', { ...which, url, maxPages: doc.maxPages, replace: true, ...only }) : await this.engine.call('refresh_version', which)
    const job = /ID:\s*([0-9a-f-]{36})/i.exec(said)?.[1]
    this.save({ ...doc, state: job ? 'reading' : 'ready', job: job ?? '', last: job ? doc.last : this.now(), error: '' })
  }

  /** The package itself, as the registry has it: its site keeps programs out, and this is the exact version. */
  async fetchPackage(doc) {
    const isNpm = doc.kind === 'npm', name = decodeURIComponent(doc.url.replace(/^.*\/(?:package|project)\//, '').replace(/\/$/, ''))
    const get = async at => { const a = await this.fetch(at, { signal: AbortSignal.timeout(120_000) }); if (!a.ok) throw new Error(a.status === 404 ? `There is no ${isNpm ? 'npm' : 'PyPI'} package ${name}${doc.version && ` ${doc.version}`}.` : `The registry answered ${a.status}.`); return a }
    const about = await (await get(isNpm ? `https://registry.npmjs.org/${name.replace('/', '%2f')}/${doc.version || 'latest'}` : `https://pypi.org/pypi/${name}/${doc.version ? doc.version + '/' : ''}json`)).json()
    const version = isNpm ? about.version : about.info.version
    // Without its sources a Python package still has its description.
    const from = isNpm ? about.dist.tarball : about.urls.find(u => u.packagetype === 'sdist' && u.filename.endsWith('.tar.gz'))?.url
    const file = join(this.files, 'packages', `${doc.id}-${String(version).replace(/[^\w.+-]/g, '_')}${from ? '.tgz' : '.md'}`)
    if (existsSync(file)) return { file, version, isSame: doc.got === version }
    mkdirSync(join(this.files, 'packages'), { recursive: true })
    if (!from) writeFileSync(file, about.info.description || about.info.summary || name)
    else if (!/^https:\/\/(registry\.npmjs\.org|files\.pythonhosted\.org)\//.test(from)) throw new Error('The registry named another place for this package.')
    else await this.keep(file, Readable.fromWeb((await get(from)).body))
    return { file, version, isSame: false }
  }
  /** Writes a stream to a file, whole or not at all. */
  async keep(at, stream) {
    let size = 0
    // Opened first: else one that is torn at once would be made only after it was taken away.
    const part = await open(at + '.part', 'w', 0o600)
    try {
      await pipeline(stream, async function* (from) { for await (const piece of from) { if ((size += piece.length) > LARGEST) throw new Error('That file is larger than 160 MB.'); yield piece } }, part.createWriteStream())
    } catch (e) { await part.close().catch(() => {}); remove(at + '.part'); throw e }
    remove(at)
    renameSync(at + '.part', at)
  }

  async fetchDevDocs(doc) {
    const known = (await this.presets()).find(d => d.slug === doc.slug)
    if (!known) throw new Error(`DevDocs has no docs named ${doc.slug}.`)
    if (known.size > LARGEST) throw new Error('These docs are too large to be read at once.')
    const at = join(this.files, 'devdocs', doc.slug.replace(/[^\w.~-]/g, '_'))
    const mark = join(at, '..', doc.slug + '.mtime')
    if (existsSync(mark) && readFileSync(mark, 'utf8') === String(known.mtime)) return pathToFileURL(at + sep).href
    const answer = await this.fetch(`https://documents.devdocs.io/${doc.slug}/db.json?${known.mtime}`, { signal: AbortSignal.timeout(300_000) })
    if (!answer.ok) throw new Error(`DevDocs answered ${answer.status}`)
    const pages = await answer.json()
    remove(at)
    mkdirSync(at, { recursive: true })
    const root = resolve(at) + sep
    for (const [path, html] of Object.entries(pages)) {
      const file = resolve(at, path.replace(/[^\w./~@+-]/g, '_') + '.html')
      if (!file.startsWith(root)) continue
      mkdirSync(join(file, '..'), { recursive: true })
      writeFileSync(file, `<!doctype html><meta charset="utf-8"><title>${path.replace(/[<&]/g, '')}</title><main>${html}</main>`)
    }
    writeFileSync(mark, String(known.mtime))
    return pathToFileURL(root).href
  }

  /** Looks how the readings go, and starts those that are due. */
  async tick() {
    const behind = this.list().find(d => d.state === 'ready' && this.isBehind(d))
    // One after the other: a model may take its time.
    if (behind && this.engine.state === 'ready' && !this.list().some(d => d.state === 'reading')) this.refresh(behind.id)
    for (const doc of this.list()) {
      if (doc.state === 'reading' && doc.job) await this.follow(doc)
      else if (this.isCut(doc) && this.engine.state === 'ready') this.refresh(doc.id)
      else if (doc.state !== 'reading' && doc.every && this.now() - Math.max(doc.last ?? doc.added, doc.tried ?? 0) >= doc.every * DAY && this.engine.state === 'ready') this.refresh(doc.id)
    }
  }
  async follow(doc) {
    let said
    try { said = await this.engine.call('get_job_info', { jobId: doc.job }) }
    catch (e) {
      // After a restart the engine may not know it any more; while it starts nothing can be said.
      if (this.engine.state === 'ready') this.fail(doc, `The reading was cut short: ${e.message}`, true)
      return
    }
    const state = /Status:\s*(\w+)/i.exec(said)?.[1]?.toLowerCase()
    if (state === 'completed') this.save({ ...doc, state: 'ready', job: '', last: this.now(), error: '', cuts: 0 })
    else if (state === 'failed' || state === 'cancelled') this.fail(doc, /Error:\s*(.+)/i.exec(said)?.[1] ?? `The reading was ${state}.`)
  }
  /** The libraries that the engine fetches by itself right now: a site or a repository. The others are fetched here. */
  reading() { return this.list().filter(d => d.state === 'reading' && !['npm', 'pypi', 'devdocs', 'upload'].includes(d.kind)) }
  refresh(id) {
    const doc = this.get(id)
    if (!doc) return false
    if (doc.state === 'reading') return true
    const next = { ...doc, state: 'reading', job: '', error: '' }
    this.save(next)
    // One that never came to an end is read from the start.
    this.begin(next, doc.last === null || doc.state === 'failed')
    return true
  }
  setEvery(id, every) { const doc = this.get(id); if (!doc || !EVERY.includes(every)) return false; this.save({ ...doc, every }); return true }
  async remove(id) {
    const doc = this.get(id)
    if (!doc) return false
    if (doc.job) await this.engine.call('cancel_job', { jobId: doc.job }).catch(() => {})
    await this.engine.call('remove_docs', { library: doc.library, ...(doc.version && { version: doc.version }) }).catch(e => { if (!/not found/i.test(e.message)) throw e })
    if (doc.file) remove(this.uploaded(doc.file))
    if (doc.kind === 'npm' || doc.kind === 'pypi') for (const f of listFiles(join(this.files, 'packages'))) if (f.startsWith(doc.id)) remove(join(this.files, 'packages', f))
    if (doc.slug) { remove(join(this.files, 'devdocs', doc.slug)); remove(join(this.files, 'devdocs', doc.slug + '.mtime')) }
    remove(join(this.registry, id + '.json'))
    return true
  }

  /** The best passages, within so many characters. What the asker has already seen is left out, so that asking again brings something new. */
  async search({ query, library = '', version = '', limit = 5, maxChars = 8000, exclude = [] }) {
    const most = Math.min(10, Math.max(1, limit | 0 || 5)), room = Math.min(40_000, Math.max(500, maxChars | 0 || 8000))
    const ready = this.list().filter(d => d.last !== null)
    let where
    if (library) {
      const name = library.trim().toLowerCase()
      const own = ready.filter(d => d.library === name)
      const near = own.length ? own : ready.filter(d => d.library.split('/').at(-1) === name.split('/').at(-1))
      if (!near.length) {
        const reading = this.list().find(d => d.library === name)
        throw Object.assign(new Error(reading ? `${name} is ${reading.state === 'failed' ? `not indexed, reading it failed: ${reading.error}` : 'still being read. Try again in a minute.'}` : `${name} is not in the library yet. Add it with add_docs. There are: ${[...new Set(ready.map(d => d.library))].slice(0, 60).join(', ') || 'none'}.`), { isMissing: !reading })
      }
      where = [{ library: near[0].library, version: version || (near.length === 1 ? near[0].version : '') }]
    } else where = [...new Map(ready.map(d => [d.library, { library: d.library, version: '' }])).values()].slice(0, 20)
    if (!where.length) throw new Error('The docs library is empty. Add docs with add_docs.')
    const seen = new Set(exclude)
    const lists = await Promise.all(where.map(async w => {
      try { return parse(this.short(await this.engine.call('search_docs', { library: w.library, ...(w.version && { version: w.version }), query, limit: Math.min(20, most + seen.size) }))).filter(r => !seen.has(r.url)).map(r => ({ ...r, ...w })) }
      catch (e) { if (library) throw e; return [] }
    }))
    const found = (lists.length > 1 ? merge(query, lists) : lists[0]).slice(0, most)
    let left = room
    const out = []
    for (const r of found) {
      if (left < 200) break
      const text = r.text.length > left ? cut(r.text, left) : r.text
      left -= text.length
      out.push({ ...r, text })
    }
    return out
  }
}

/** Results of several libraries as one list: those with the query's rarest words first, and where that is equal the best of each library in turn. */
export function merge(query, lists) {
  const all = []
  for (let i = 0; lists.some(l => i < l.length); i++) for (const l of lists) if (i < l.length) all.push(l[i])
  const wordsOf = s => new Set(s.toLowerCase().match(/[\p{L}\p{N}_]+/gu))
  const has = all.map(r => wordsOf(`${r.library} ${r.url} ${r.text}`)), words = [...wordsOf(query)]
  const worth = words.map(w => { const n = has.filter(h => h.has(w)).length; return n ? Math.log(1 + all.length / n) - Math.log(2) : 0 })
  const score = new Map(all.map((r, i) => [r, words.reduce((sum, w, j) => sum + (has[i].has(w) ? worth[j] : 0), 0)]))
  return all.sort((a, b) => score.get(b) - score.get(a))
}

/** Cuts at the end of a line, and closes a code block that was cut through. */
export function cut(text, most) {
  const end = text.lastIndexOf('\n', most)
  const part = text.slice(0, end > most / 2 ? end : most)
  return part + ((part.match(/^```/gm)?.length ?? 0) % 2 ? '\n```' : '') + '\n[cut short: read_page has the rest]'
}
export function parse(said) {
  return said.split(/^-{20,}\s*$/m).map(b => /^\s*Result \d+: (\S+)[^\n]*\n+([\s\S]*)$/.exec(b)).filter(Boolean).map(m => ({ url: m[1], text: m[2].trim() }))
}
