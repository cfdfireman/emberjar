// Every language from good sources, whole sets, one after the other, and projects from GitHub.
import assert from 'node:assert/strict'
import test from 'node:test'
import { hasOf, languageOf, LANGUAGES } from '../public/languages.js'
import { Docs, sourceOf } from '../lib/docs.mjs'
import { placeOf } from '../lib/lookup.mjs'
import { folder, hub, net } from './kit.mjs'

const JOB = '00000000-0000-4000-8000-000000000001', DAY = 86_400_000
const set = (slug, more) => ({ slug, name: slug, db_size: 10, mtime: 5, ...more })
const pages = n => Object.fromEntries(Array.from({ length: n }, (_, i) => [`p/${i}`, `<p>${i}</p>`]))
function make(t, { answers = {}, free, token } = {}) {
  let now = 1e12
  const at = folder(t), calls = [], asked = [], jobs = { status: 'completed' }
  const engine = { state: 'ready', async call(name, a) { calls.push([name, a]); return name === 'get_job_info' ? `Status: ${jobs.status}` : name === 'search_docs' ? `------------------------------------------------------------\nResult 1: https://x.example/${a.library}\n\n${a.library} words\n` : `started with ID: ${JOB}.` } }
  const has = { 'https://devdocs.io/docs.json': [set('cpp'), set('rust'), set('python~3.14')], 'https://documents.devdocs.io/cpp/': pages(1200), 'https://documents.devdocs.io/rust/': pages(3), 'https://documents.devdocs.io/python~3.14/': pages(2), ...answers }
  const docs = new Docs({ folder: at, engine, now: () => now, fetch: net(has, asked), ...(free && { free }), ...(token && { token }) })
  const step = async () => { await Promise.all(docs.busy); await docs.tick(); await Promise.all(docs.busy) }
  return { docs, calls, asked, jobs, at, engine, step, later: ms => { now += ms }, states: () => Object.fromEntries(docs.list().map(d => [d.library, d.state])) }
}

test('the list: no name twice, every source can be read, and those asked for are there', () => {
  const libraries = LANGUAGES.flatMap(l => l.sources.map(s => s.library)), names = LANGUAGES.flatMap(l => [...new Set([l.library, ...l.also].map(n => n.toLowerCase()))])
  assert.equal(new Set(libraries).size, libraries.length); assert.equal(new Set(names).size, names.length)
  for (const l of LANGUAGES) { assert.ok(l.sources.length > 0, l.name); assert.ok(l.sources.every(s => s.title && (s.library === l.library || s.library.startsWith(l.library + '/'))), l.name); for (const s of l.sources) assert.ok(sourceOf(s.source), s.source) }
  for (const n of ['C#', 'dotnet', '.NET', 'WebGL', 'webgl2', 'WebGPU', 'C++', 'golang', 'js', 'Rust']) assert.ok(languageOf(n), n)
  assert.equal(languageOf('no such thing'), undefined); assert.ok(LANGUAGES.length > 100)
  // An address that ends in a page's name would bring that one page only.
  for (const s of LANGUAGES.flatMap(l => l.sources)) assert.doesNotMatch(s.source, /webg(?:l|l2|pu)fundamentals.*\.html$/)
  const rust = languageOf('rust'), h = hasOf(rust, [{ library: 'rust', state: 'reading' }]); assert.deepEqual([h.of, h.here], [rust.sources.length, 1])
})
test('names of languages with signs in them are found in a prompt', () => {
  for (const [name, words] of [['c#', 'write it in C# please'], ['c++', 'a C++20 program'], ['.net', 'for .NET 9']]) assert.notEqual(placeOf(name, words), -1, words)
})
test('a set is read whole, however many pages it has', async t => {
  const { docs, calls, step } = make(t); await docs.add({ source: 'c++' }); await step()
  const [, a] = calls.find(c => c[0] === 'scrape_docs' && c[1].library === 'cpp'); assert.deepEqual([a.maxPages, a.maxDepth, docs.list().find(d => d.library === 'cpp').pages], [1200, 20, 1200])
  assert.ok(docs.list().some(d => d.library.startsWith('cpp/')), 'its other sources are in line as well')
})
test('one that was cut short by an earlier version is read again, whole', async t => {
  const { docs, calls, step } = make(t); const d = await docs.add({ source: 'devdocs:rust', library: 'mine' }); await step(); await step()
  const { pages: _, ...old } = docs.get(d.id); docs.save({ ...old, state: 'ready' }); calls.length = 0; await step(); await step()
  assert.equal(calls.filter(c => c[0] === 'scrape_docs').length, 1); assert.equal(docs.get(d.id).pages, 3)
})
test('all languages wait in line, a few at a time, and what a person adds goes first', async t => {
  const { docs, jobs, step, states } = make(t); jobs.status = 'running'
  const n = docs.addLanguages().length; assert.equal(n, LANGUAGES.flatMap(l => l.sources).length); assert.equal(docs.addLanguages().length, 0, 'nothing twice'); assert.equal(docs.addLanguages(['nonsense']).length, 0)
  // The stand-in for DevDocs knows only a few: those that fail make room at once.
  const count = s => Object.values(states()).filter(x => x === s).length; for (let i = 0; i < 60 && count('reading') < 2; i++) await step(); await step(); assert.equal(count('reading'), 2)
  const mine = await docs.add({ source: 'a/b' }); assert.equal(mine.state, 'reading'); const later = await docs.add({ source: 'c/d' }); assert.equal(later.state, 'waiting')
  await assert.rejects(docs.search({ query: 'q', library: 'c/d' }), /waits for its turn/)
  jobs.status = 'completed'; await step(); assert.notEqual(states()['c/d'], 'waiting')
})
test('a full disk begins nothing, and a disk that can not be asked stops nothing', async t => {
  let left = 5; const { docs, step, states } = make(t, { free: () => left }); await docs.add({ source: 'a/b' }); await step(); assert.deepEqual([docs.isFull(), states()['a/b']], [true, 'waiting'])
  left = 1e12; await step(); assert.notEqual(states()['a/b'], 'waiting'); assert.equal(make(t, { free: () => { throw new Error('no') } }).docs.isFull(), false)
})
test('what was about to be read when the hub ended is in line again', t => {
  const m = make(t); m.docs.save({ id: '0123456789abcdef', library: 'x', version: '', kind: 'web', url: 'https://x.example/', state: 'reading', job: '', last: null, every: 7, added: 1 })
  assert.equal(new Docs({ folder: m.at, engine: m.engine }).get('0123456789abcdef').state, 'waiting')
})
test('a language is searched by any of its names, over all its sources', async t => {
  const { docs, calls, step } = make(t); for (const l of ['rust', 'rust/book', 'zod']) docs.save({ id: (l + '0123456789abcdef').replace(/[^0-9a-f]/g, '0').slice(0, 16), library: l, version: '', kind: 'upload', state: 'ready', last: 1, every: 0, added: 1 })
  await step(); await docs.search({ query: 'q', library: 'rs' }).catch(() => docs.search({ query: 'q', library: 'Rust' })); assert.deepEqual(calls.filter(c => c[0] === 'search_docs').map(c => c[1].library).sort(), ['rust', 'rust/book'])
})
test('GitHub: projects by words, and by name where nobody else knows it', async t => {
  const repo = (full_name, stargazers_count, more) => ({ full_name, stargazers_count, description: null, pushed_at: '2026-12-01T00:00:00Z', ...more })
  const answers = { 'https://api.github.com/search/repositories': { items: [repo('other/thing', 9e4), repo('oven/bunny', 5000, { description: 'd', archived: true })] } }
  let head; const { docs } = make(t, { answers, token: () => 'secret' }); const f = docs.fetch; docs.fetch = (at, o) => { if (String(at).includes('api.github')) head = o.headers; return f(at, o) }
  assert.deepEqual((await docs.github('bun')).map(r => [r.repo, r.stars, r.about, r.isOld]), [['other/thing', 9e4, '', false], ['oven/bunny', 5000, 'd', true]]); assert.equal(head.authorization, 'Bearer secret'); assert.deepEqual(await docs.github(' '), [])
  assert.deepEqual(await docs.lookUp('bunny'), { kind: 'github', library: 'bunny', url: 'https://github.com/oven/bunny' }); assert.equal(await docs.lookUp('unheard-of'), null)
  for (const [status, words] of [[403, /Try again in a minute/], [500, /GitHub answered 500/]]) { const m = make(t, { answers: { 'https://api.github.com/': status } }); await assert.rejects(m.docs.github('x'), words); assert.equal(await m.docs.lookUp('bunny'), null) }
})
test('the page adds languages and searches GitHub, and nonsense is refused', async t => {
  const h = await hub(t, { answers: { 'https://api.github.com/': { items: [] } } })
  assert.deepEqual((await h.ask('GET', '/api/github?q=x')).json, []); assert.equal((await h.ask('POST', '/api/languages', { names: ['webgl'] })).json.added, languageOf('webgl').sources.length)
  for (const names of ['x', [1]]) assert.equal((await h.ask('POST', '/api/languages', { names })).status, 400); assert.match((await h.ask('GET', '/languages.js')).text, /LANGUAGES/)
})
