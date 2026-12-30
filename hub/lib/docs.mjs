// The docs library: where each set of docs comes from, when it is read again, and how a search is kept short.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statfsSync, writeFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { Readable } from 'node:stream'
import { open } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { LANGUAGES, languageOf } from '../public/languages.js'
import { listFiles, listJson, readJson, remove, writeJson } from './files.mjs'

const DAY = 86_400_000
const LARGEST = 160 * 1024 * 1024
export const EVERY = [0, 1, 7, 30]
// So many are read side by side, and of a whole pile fewer, so that a single one that somebody waits for still gets its turn.
const AT_ONCE = 3, IN_BULK = 2
// With less room than this left on the disk nothing new is begun.
export const ROOM = 1024 ** 3
// Sources from the list of languages are read further down than others: they are known to be docs all through.
const DEEP = { depth: 6, maxPages: 2000 }
const KNOWN = new Set(LANGUAGES.flatMap(l => l.sources).filter(s => !s.source.startsWith('devdocs:')).map(s => s.source))
// A project that is taken for a mere name must be this well known.
const STARS = 1000
export const FILES = /\.(zip|tar|gz|tgz|pdf|docx?|xlsx?|pptx?|odt|ods|odp|rtf|epub|ipynb|md|mdx|txt|html?|rst|json)$/i
// Of a package: what is written for people, and the types. Its tests and built code would only be in the way.
const WORDS = ['**/*.md', '**/*.mdx', '**/*.rst', '**/*.txt', '**/*.ipynb', '**/*.d.ts', '**/*.py']
const NOISE = ['**/test/**', '**/tests/**', '**/node_modules/**', '**/CHANGELOG*', '**/LICENSE*']
const NAME = /^[\w.+#-]+$/
// What the engine says of a library that it has nothing of.
const NOTHING = /not found in store|^No pages found/i
// So many looks a trial may take, which is about four minutes.
const TRIES = 480
/** The folder of an llms.txt, or null. The engine passes over such a file itself, and reads what it lists only when asked for the folder that it lies in. */
const indexOf = url => { const m = /^(https?:\/\/[^/?#]+)(\/(?:[^?#]*\/)?)llms\.txt(?:[?#].*)?$/i.exec(url ?? ''); return m && { url: m[1] + m[2], isTop: m[2] === '/' } }
// Those that lie elsewhere and may be away.
const SITES = new Set(['web', 'github'])
const away = said => `The site can not be read now, so what was read before stays. ${/Error:\s*(.+)/i.exec(said)?.[1] ?? ''}`.trim()
/** By which name the engine knows it. Each time a site is read anew the copy has the other of its two names. */
const inEngine = doc => ({ library: doc.store ?? doc.library, ...(doc.version && { version: doc.version }) })
// Over all docs so many libraries are asked at most.
const ASKED = 12
// So much of a page is looked through for a question, and so much of it is handed out.
const WHOLE_PAGE = 400_000, FITTING = 6000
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
  constructor({ folder, engine, now = Date.now, fetch: f = fetch, log = () => {}, model = () => '', token = () => '', near = async () => null, free = at => { const d = statfsSync(at); return d.bavail * d.bsize }, pause = 500 }) {
    // model: the one for search by meaning, or ''. token: for GitHub, or ''. free: the bytes left on the disk. near: which libraries are worth
    // asking, or null where that can't be said. pause: between two looks at a trial.
    Object.assign(this, { pause, near, engine, now, fetch: f, log, model, token, free, line: Promise.resolve(), tidying: Promise.resolve() })
    this.registry = join(folder, 'docs'); this.files = join(folder, 'files'); this.busy = new Set(); this.catalogue = null
    this.root = pathToFileURL(this.files + sep).href
    mkdirSync(join(this.files, 'uploads'), { recursive: true })
    // What was about to be read when the hub ended.
    for (const d of this.list()) if (d.state === 'reading' && !d.job) this.save({ ...d, state: 'waiting', whole: true })
  }
  /** Where the hub keeps its files is nobody's business: their addresses begin with emberjar: instead. */
  short(words) { return words.replaceAll(this.root, 'emberjar:') }
  /** A page, or with a question only those parts of it that fit. */
  async page(library, url, version, maxChars, question = '') {
    const at = url.startsWith('emberjar:') ? this.root + url.slice(9) : url, name = library.trim().toLowerCase()
    const doc = this.which(this.list().filter(d => d.library === name && d.last !== null), version), from = doc ? inEngine(doc) : { library: name, ...(version && { version }) }
    const text = this.short(await this.engine.call('read_page', { ...from, pathOrUrl: at, maxChars: question.trim() ? WHOLE_PAGE : maxChars }))
    return question.trim() ? fitting(text, question, Math.min(maxChars, FITTING)) : text
  }
  /** Which of a library's versions is meant: that one, the newest of its line, the one without a number, or the nearest. Without a wish the newest. */
  which(all, wish = '') {
    const by = [...all].sort((a, b) => b.version.localeCompare(a.version, 'en', { numeric: true })), v = String(wish ?? '').trim().replace(/^[~^=v]+/i, '').replace(/(\.[x*])+$/i, '')
    if (!v) return by[0]
    return by.find(d => d.version === v) ?? by.find(d => d.version.startsWith(v + '.')) ?? by.find(d => !d.version) ?? by.find(d => d.version.localeCompare(v, 'en', { numeric: true }) < 0) ?? by.at(-1)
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
    const known = !version && languageOf(name)?.sources[0], from = known && sourceOf(known.source)
    if (known && from.kind !== 'devdocs') return { ...from, library: known.library }
    const found = all.filter(d => from ? d.slug.split('~')[0] === from.slug : flat(d.slug.split('~')[0]) === flat(name) || flat(d.name) === flat(name))
    // Asked for a certain version: DevDocs' set of it, else the package itself. A home page tells of the newest only.
    const exact = version && found.find(x => [x.slug.split('~')[1], x.version, x.release].includes(version))
    if (exact) return { kind: 'devdocs', slug: exact.slug, library: name, version }
    if (found.length && !version) { const d = found.find(x => !x.slug.includes('~')) ?? found[0]; return { kind: 'devdocs', slug: d.slug, library: known?.library ?? name, version: '' } }
    const answer = await this.fetch(`https://registry.npmjs.org/${name.replace('/', '%2f')}`, { signal: AbortSignal.timeout(30_000) })
    if (!answer.ok) {
      if (!/^[\w.-]+$/.test(name)) return null
      const python = await this.fetch(`https://pypi.org/pypi/${name}/json`, { signal: AbortSignal.timeout(30_000) })
      if (python.ok) return { kind: 'pypi', library: name, url: `https://pypi.org/project/${name}/` }
      const project = version ? undefined : (await this.github(name).catch(() => [])).find(p => p.stars >= STARS && p.repo.split('/')[1].toLowerCase() === name.toLowerCase())
      return project ? { kind: 'github', library: name, url: `https://github.com/${project.repo}` } : null
    }
    if (version) return { kind: 'npm', library: name, url: `https://www.npmjs.com/package/${name}` }
    const { homepage, repository } = await answer.json()
    const repo = /github\.com[/:]([\w-]+\/[\w.-]+?)(?:\.git)?(?:[#/]|$)/.exec(repository?.url ?? homepage ?? '')?.[1]
    if (homepage && /^https?:\/\//.test(homepage) && !/github\.com|npmjs\.com/.test(homepage)) return { kind: 'web', library: name, url: homepage }
    return repo ? { kind: 'github', library: name, url: `https://github.com/${repo}` } : { kind: 'npm', library: name, url: `https://www.npmjs.com/package/${name}` }
  }

  /** Projects on GitHub that fit some words, the best known first. */
  async github(words) {
    const q = String(words ?? '').trim().slice(0, 100)
    if (!q) return []
    const answer = await this.fetch(`https://api.github.com/search/repositories?sort=stars&per_page=12&q=${encodeURIComponent(q)}`, { signal: AbortSignal.timeout(20_000), headers: { accept: 'application/vnd.github+json', ...(this.token() && { authorization: `Bearer ${this.token()}` }) } })
    if (answer.status === 403 || answer.status === 429) throw new Error('GitHub lets nobody search that often. Try again in a minute, or set a GitHub token under Settings.')
    if (!answer.ok) throw new Error(`GitHub answered ${answer.status}`)
    return ((await answer.json()).items ?? []).map(r => ({ repo: r.full_name, about: String(r.description ?? '').slice(0, 200), stars: r.stargazers_count, changed: Date.parse(r.pushed_at) || null, isOld: Boolean(r.archived) }))
  }

  /** Puts languages with all their sources into the line, or every language. What is there already stays as it is. */
  addLanguages(names) {
    const wanted = names ? names.map(languageOf).filter(Boolean) : LANGUAGES, here = new Set(this.list().map(d => d.library)), added = []
    // The reference of each comes first, so that every language soon has something.
    for (const s of [...wanted.flatMap(l => l.sources.slice(0, 1)), ...wanted.flatMap(l => l.sources.slice(1))]) {
      if (here.has(s.library)) continue
      const from = sourceOf(s.source)
      const doc = { id: idOf(s.library, ''), library: s.library, version: '', kind: from.kind, url: from.url ?? '', slug: from.slug ?? '', file: '', every: 30, maxPages: DEEP.maxPages, added: this.now() + added.length, last: null, state: 'waiting', whole: true, later: true, error: '', job: '' }
      this.save(doc); added.push(doc)
    }
    return added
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
      maxPages: Math.min(5000, Math.max(1, maxPages | 0 || 1000)), added: before?.added ?? this.now(), last: before?.last ?? null, state: 'reading', error: '', job: '',
      // What is there stays until the new is read. `fresh`: the person asked for it, so it may be much less than before.
      ...(before?.store && { store: before.store }), ...(before?.drop && { drop: before.drop }), ...(before?.last && { fresh: true }) }
    if (doc.file && !existsSync(this.uploaded(doc.file))) throw new Error('That file was not uploaded.')
    this.begin(doc, true)
    // Asked for by its name, a language comes with its other sources.
    if (!library && !version && languageOf(source)?.library === name) this.addLanguages([name])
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
    if (!this.hasTurn(doc)) { this.save(Object.assign(doc, { state: 'waiting', whole: isNew, job: '' })); return }
    doc.model = this.model()
    delete doc.whole
    this.save(Object.assign(doc, { state: 'reading', job: '', error: '' }))
    const work = this.read(doc, isNew).catch(e => this.get(doc.id) && this.fail(doc, e.message, this.engine.state !== 'ready')).finally(() => this.busy.delete(work))
    this.busy.add(work)
  }
  hasTurn(doc) { return !this.isFull() && this.list().filter(d => d.state === 'reading' && d.id !== doc.id).length < (doc.later ? IN_BULK : AT_ONCE) }
  isFull() { try { return this.free(this.files) < ROOM } catch { return false } }
  /** Read by an earlier version, which stopped at a thousand pages without a word, or three links deep. */
  isShort(doc) { return doc.last !== null && (doc.kind === 'web' && indexOf(doc.url) ? !doc.index : doc.kind === 'devdocs' ? doc.pages === undefined : doc.kind !== 'upload' && KNOWN.has(doc.url) && doc.depth === undefined) }
  /** What was read before stays searchable. The next try is a whole period away, unless only a restart came between: then it is taken up again soon. */
  fail({ next, ...doc }, why, isCut = false) { this.save({ ...doc, ...(next && { drop: [...(doc.drop ?? []), next] }), state: 'failed', job: '', tried: this.now(), error: why.slice(0, 300), cuts: isCut ? (doc.cuts ?? 0) + 1 : 0 }) }
  /** A reading that a restart ended. One that ends so again and again may be what brings the engine down. */
  isCut(doc) { return doc.state === 'failed' && doc.cuts > 0 && doc.cuts <= 3 }
  async read(doc, isNew) {
    let url = doc.url
    let far = {}
    if (doc.kind === 'devdocs') {
      // One after the other: some of these files are as large as the hub may be.
      const mine = this.line = this.line.catch(() => {}).then(() => this.fetchDevDocs(doc))
      const got = await mine
      url = got.url
      // The engine goes on with the limits of the first time.
      if (got.pages !== doc.pages) isNew = true
      Object.assign(doc, { pages: got.pages })
      far = { maxPages: Math.max(1, got.pages), maxDepth: 20 }
    } else if (KNOWN.has(doc.url)) {
      if (doc.depth !== DEEP.depth) isNew = true
      Object.assign(doc, DEEP)
      far = { maxPages: doc.maxPages, maxDepth: doc.depth }
    }
    const index = doc.kind === 'web' && indexOf(doc.url)
    if (index) {
      url = index.url
      Object.assign(doc, { index: true })
      // At the top of a site it stands for the whole site. Further down only what it lists is read, also from beside its folder.
      if (!index.isTop) far = { scope: 'hostname', maxDepth: 0 }
    }
    if (doc.kind === 'upload') url = pathToFileURL(this.uploaded(doc.file)).href
    // A refresh takes out each page that the site says it does not have, and a site may go away in the middle of it. So a site is read whole.
    let isWhole = isNew || doc.kind === 'web'
    if (doc.last !== null && !isWhole && doc.kind === 'github') {
      await this.tryOut(doc, { url, ...far })
      // Meanwhile it may have been taken away, or its period changed.
      const now = this.get(doc.id)
      if (!now) return
      doc.every = now.every
    }
    if (doc.kind === 'npm' || doc.kind === 'pypi') {
      const { file, version, isSame } = await this.fetchPackage(doc)
      if (isSame && !isNew) return this.save({ ...doc, state: 'ready', last: this.now(), error: '' })
      // Another version is another file, which is nothing to refresh from.
      Object.assign(doc, { got: version }); isWhole = true
      url = pathToFileURL(file).href
    }
    const only = doc.kind === 'npm' || doc.kind === 'pypi' ? { includePatterns: WORDS, excludePatterns: NOISE } : {}
    // What is stored already is searched until the new copy beside it is complete.
    const here = doc.store ?? doc.library, next = isWhole && doc.last !== null ? (here === doc.library ? `emberjar-${doc.id}` : doc.library) : ''
    await this.tidying
    if (next && doc.drop) doc.drop = doc.drop.filter(n => n !== next)
    const which = { ...inEngine(doc), ...(next && { library: next }) }
    const whole = () => this.engine.call('scrape_docs', { ...which, url, maxPages: doc.maxPages, replace: true, ...only, ...far })
    // Where there is nothing to refresh, it is read from the start.
    const said = isWhole ? await whole() : await this.engine.call('refresh_version', which).catch(e => { if (NOTHING.test(e.message)) return whole(); throw e })
    const job = /ID:\s*([0-9a-f-]{36})/i.exec(said)?.[1]
    if (next && !job) throw new Error('The docs engine did not begin to read.')
    this.save({ ...doc, ...(next && { next }), state: job ? 'reading' : 'ready', job: job ?? '', last: job ? doc.last : this.now(), error: '' })
  }

  /**
   * Reads one page under another name, to see that the project is there. A refresh takes out each page that it is told is not there: with one
   * that is away, all would be lost. Throws when it is.
   */
  async tryOut(doc, how) {
    const library = `emberjar-try-${doc.id}`
    const job = /ID:\s*([0-9a-f-]{36})/i.exec(await this.engine.call('scrape_docs', { library, ...how, maxPages: 1, replace: true }))?.[1]
    try {
      for (let i = 0; job; i++) {
        const said = await this.engine.call('get_job_info', { jobId: job }), state = /Status:\s*(\w+)/i.exec(said)?.[1]?.toLowerCase()
        if (state === 'completed') return
        if (state === 'failed' || state === 'cancelled') throw new Error(away(said))
        if (i >= TRIES) { await this.engine.call('cancel_job', { jobId: job }); throw new Error('The site takes too long to answer, so what was read before stays.') }
        await new Promise(r => setTimeout(r, this.pause))
      }
    } finally { await this.engine.call('remove_docs', { library }).catch(() => {}) }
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
    const known = (await this.presets()).find(d => d.slug === doc.slug) ?? (doc.version ? undefined : (await this.presets()).find(d => d.slug.split('~')[0] === doc.slug))
    if (!known) throw new Error(`DevDocs has no docs named ${doc.slug}.`)
    doc.slug = known.slug
    if (known.size > LARGEST) throw new Error('These docs are too large to be read at once.')
    const at = join(this.files, 'devdocs', doc.slug.replace(/[^\w.~-]/g, '_'))
    const mark = join(at, '..', doc.slug + '.mtime')
    const laid = () => ({ url: pathToFileURL(at + sep).href, pages: readdirSync(at, { recursive: true }).filter(f => f.endsWith('.html')).length })
    if (existsSync(mark) && readFileSync(mark, 'utf8') === String(known.mtime)) return laid()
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
    return laid()
  }

  /** Looks how the readings go, and starts those that are due. */
  async tick() {
    if (this.engine.state === 'ready') await (this.tidying = this.tidy())
    const behind = this.list().find(d => d.state === 'ready' && (this.isBehind(d) || this.isShort(d)))
    // One after the other: a model may take its time.
    if (behind && this.engine.state === 'ready' && !this.list().some(d => d.state === 'reading')) this.refresh(behind.id)
    for (const doc of this.list()) {
      if (doc.state === 'reading' && doc.job) await this.follow(doc)
      else if (this.isCut(doc) && this.engine.state === 'ready') this.refresh(doc.id)
      else if (!['reading', 'waiting'].includes(doc.state) && doc.every && this.now() - Math.max(doc.last ?? doc.added, doc.tried ?? 0) >= doc.every * DAY && this.engine.state === 'ready') this.refresh(doc.id)
    }
    if (this.engine.state !== 'ready') return
    const inLine = this.list().filter(d => d.state === 'waiting').sort((a, b) => Boolean(a.later) - Boolean(b.later) || a.added - b.added)
    for (const doc of inLine) { if (!this.hasTurn(doc)) break; this.begin(doc, doc.whole) }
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
    if (state === 'completed' && doc.next) return this.swap(doc)
    if (state === 'completed') {
      let isEmpty
      // Unsure is not empty: it is asked again at the next look.
      try { isEmpty = await this.isEmpty(doc) } catch { return }
      if (isEmpty) this.fail({ ...doc, last: null }, `Nothing to read was found there.${doc.kind === 'web' ? ' Try the address of the docs’ start page.' : ''}`)
      else this.save({ ...doc, state: 'ready', job: '', last: this.now(), error: '', cuts: 0 })
    } else if (state === 'failed' || state === 'cancelled') this.fail(doc, doc.next && SITES.has(doc.kind) ? away(said) : /Error:\s*(.+)/i.exec(said)?.[1] ?? `The reading was ${state}.`)
  }
  /** The new copy is complete: from now on it is the one that is searched, unless hardly anything came. */
  async swap(doc) {
    let size, had
    try { size = await this.sizeOf(doc, doc.next); had = await this.sizeOf(doc) } catch { return }
    if (size === 0) return this.fail(doc, 'Nothing to read was found there now, so what was read before stays.')
    // A site that is half away, or shows the same notice everywhere, brings only a few pages. One that really became smaller does so twice.
    if (!doc.fresh && had >= 10 && size * 2 < had && !(Math.abs(size - doc.thin) <= size * 0.1)) return this.fail({ ...doc, thin: size }, `Only ${size} of ${had} pages could be read, so what was read before stays. If it is as few the next time, they are taken.`)
    const { next, fresh, thin, ...rest } = doc
    this.save({ ...rest, store: next, drop: [...(doc.drop ?? []), doc.store ?? doc.library], state: 'ready', job: '', last: this.now(), error: '', cuts: 0 })
  }
  /** Copies that are no longer needed go. What can't be removed now is at the next look. */
  async tidy() {
    for (const { id, drop, state } of this.list()) if (drop?.length && state !== 'reading') for (const library of drop) {
      try { await this.takeOut(this.get(id), library) } catch { continue }
      const doc = this.get(id)
      if (doc) this.save({ ...doc, drop: doc.drop.filter(n => n !== library) })
    }
  }
  takeOut(doc, library) { return this.engine.call('remove_docs', { ...inEngine(doc), library }).catch(e => { if (!/not found/i.test(e.message)) throw e }) }
  /** How many pages the engine has of it, or null where it does not say. */
  async sizeOf(doc, library = inEngine(doc).library) {
    try { const said = await this.engine.call('list_pages', { ...inEngine(doc), library, limit: 1 }); return NOTHING.test(said) ? 0 : Number(/\((\d+) total pages/.exec(said)?.[1] ?? NaN) || null }
    catch (e) { if (NOTHING.test(e.message)) return 0; throw e }
  }
  /** The engine calls a reading completed also when it brought nothing at all. */
  async isEmpty(doc) { return await this.sizeOf(doc) === 0 }
  /** The libraries that the engine fetches by itself right now: a site or a repository. The others are fetched here. */
  reading() { return this.list().filter(d => d.state === 'reading' && !['npm', 'pypi', 'devdocs', 'upload'].includes(d.kind)) }
  refresh(id) {
    const doc = this.get(id)
    if (!doc) return false
    if (doc.state === 'reading') return true
    // Asked for by hand, it goes before a whole pile.
    const next = { ...doc, job: '', error: '', later: false }
    // One that never came to an end is read from the start.
    this.begin(next, doc.last === null || doc.state === 'failed' || Boolean(doc.whole) || this.isShort(doc))
    return true
  }
  setEvery(id, every) { const doc = this.get(id); if (!doc || !EVERY.includes(every)) return false; this.save({ ...doc, every }); return true }
  async remove(id) {
    const doc = this.get(id)
    if (!doc) return false
    if (doc.job) await this.engine.call('cancel_job', { jobId: doc.job }).catch(() => {})
    for (const library of new Set([inEngine(doc).library, ...(doc.next ? [doc.next] : []), ...(doc.drop ?? [])])) await this.takeOut(doc, library)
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
      const typed = library.trim().toLowerCase(), isHere = this.list().some(d => d.library === typed)
      // C#, golang and js are asked for by all their names.
      const name = isHere ? typed : languageOf(typed)?.library ?? typed
      const own = ready.filter(d => d.library === name)
      const more = version ? [] : ready.filter(d => d.library.startsWith(name + '/') && languageOf(name))
      const near = own.length ? own : ready.filter(d => d.library.split('/').at(-1) === name.split('/').at(-1))
      if (!near.length && !more.length) {
        const reading = this.list().find(d => d.library === name)
        throw Object.assign(new Error(reading ? `${name} is ${reading.state === 'failed' ? `not indexed, reading it failed: ${reading.error}` : reading.state === 'waiting' ? 'not read yet. It waits for its turn.' : 'still being read. Try again in a minute.'}` : `${name} is not in the library yet. Add it with add_docs. There are: ${[...new Set(ready.map(d => d.library))].slice(0, 60).join(', ') || 'none'}.`), { isMissing: !reading })
      }
      where = [...(near.length ? [this.which(near.filter(d => d.library === near[0].library), version)] : []), ...more]
    } else {
      where = [...Map.groupBy(ready, d => d.library).values()].map(all => this.which(all))
      // Each library that is asked takes its time, and of hundreds only a few have the words.
      const few = where.length > ASKED ? await this.near(query, ASKED).catch(() => null) : null
      if (few) {
        // The best first, which decides where the words of the question do not.
        const rank = new Map([...few].map((name, i) => [name, i])), at = d => rank.get(`${inEngine(d).library}@${d.version}`.toLowerCase())
        where = where.filter(d => at(d) !== undefined).sort((a, b) => at(a) - at(b))
        if (!where.length) return []
      }
    }
    if (!where.length) throw new Error('The docs library is empty. Add docs with add_docs.')
    const seen = new Set(exclude)
    const lists = await inTurn(where, 8, async w => {
      try { return parse(this.short(await this.engine.call('search_docs', { ...inEngine(w), query, limit: Math.min(20, most + seen.size) }))).filter(r => !seen.has(r.url)).map(r => ({ ...r, library: w.library, version: w.version })) }
      catch (e) { if (where.length === 1 && library) throw e; return [] }
    })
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

/** Like Promise.all over a map, but no more than so many at the same time. */
async function inTurn(all, most, work) {
  const out = []
  let next = 0
  await Promise.all(Array.from({ length: Math.min(most, all.length) }, async () => { while (next < all.length) { const i = next++; out[i] = await work(all[i]) } }))
  return out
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

// Words that say nothing of what is asked.
const SMALL = new Set('a an and are as at be by can do does for from how i if in is it its me my of on or so that the then there this to use using was what when where which why will with you your'.split(' '))
const wordsOf = s => (s.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []).map(w => w.length > 3 ? w.replace(/(?:es|s)$/, '') : w)
/** A page in parts, each with its heading. A heading inside a code block is none, and what is long without one is parted between paragraphs. */
export function partsOf(text, most = 2500) {
  const parts = [{ title: '', text: '' }]
  let isCode = false
  for (const line of text.split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) isCode = !isCode
    const title = isCode ? null : /^#{1,6}\s+(.+?)\s*#*$/.exec(line)?.[1], last = parts.at(-1)
    if (title) parts.push({ title, text: line + '\n' })
    else if (!isCode && line.trim() === '' && last.text.length > most) parts.push({ title: last.title, text: '' })
    else last.text += line + '\n'
  }
  return parts.filter(p => p.text.trim())
}
/** Of a page the parts that fit a question, in their order, and by their headings what was left out. */
export function fitting(text, question, most) {
  if (text.length <= most) return text
  const parts = partsOf(text), has = parts.map(p => ({ title: new Set(wordsOf(p.title)), all: new Set(wordsOf(p.text)) })), wanted = [...new Set(wordsOf(question))].filter(w => !SMALL.has(w))
  const score = has.map(() => 0)
  for (const w of wanted) { const n = has.filter(h => h.all.has(w)).length; if (n) has.forEach((h, i) => { score[i] += (h.all.has(w) ? Math.log(1 + parts.length / n) : 0) * (h.title.has(w) ? 2 : 1) }) }
  if (!score.some(s => s > 0)) return `${cut(text, most).replace(/\n\[cut short: [^\n]*\]$/, '')}\n\n[This is only the beginning: nothing on this page has the words of the question. Without a question the whole page comes.]`
  const kept = new Set()
  let left = most
  for (const i of score.map((_, i) => i).filter(i => score[i] > 0).sort((a, b) => score[b] - score[a] || a - b)) {
    if (kept.size && parts[i].text.length > left) continue
    kept.add(i); left -= parts[i].text.length
    if (left < 200) break
  }
  const out = [...kept].sort((a, b) => a - b).map(i => parts[i].text.length > most ? cut(parts[i].text, most) : parts[i].text.trimEnd())
  const others = [...new Set(parts.filter((p, i) => p.title && !kept.has(i)).map(p => p.title))].slice(0, 25)
  const source = /^> Source: .+$/m.exec(parts[0].text)?.[0]
  return `${source && !kept.has(0) ? source + '\n\n' : ''}${out.join('\n\n[...]\n\n')}\n\n[Only the parts that fit the question.${others.length ? ` Also on this page: ${others.join('; ')}.` : ''} Without a question the whole page comes.]`
}

/** Cuts at the end of a line, and closes a code block that was cut through. */
export function cut(text, most) {
  const end = text.lastIndexOf('\n', most)
  const part = text.slice(0, end > most / 2 ? end : most)
  return part + ((part.match(/^```/gm)?.length ?? 0) % 2 ? '\n```' : '') + '\n[cut short: read_page has the rest, and with a question only the part that fits]'
}
export function parse(said) {
  return said.split(/^-{20,}\s*$/m).map(b => /^\s*Result \d+: (\S+)[^\n]*\n+([\s\S]*)$/.exec(b)).filter(Boolean).map(m => ({ url: m[1], text: m[2].trim() }))
}
