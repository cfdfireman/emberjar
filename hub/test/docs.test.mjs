import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { cut, Docs, fitting, merge, parse, partsOf, sourceOf } from '../lib/docs.mjs'
import { folder, net } from './kit.mjs'

const DAY = 86_400_000, JOB = '00000000-0000-4000-8000-000000000001', TRIAL = '00000000-0000-4000-8000-000000000002'
const CATALOGUE = [{ slug: 'react', name: 'React', db_size: 10, mtime: 5 }, { slug: 'vue~3', name: 'Vue', version: '3', db_size: 10, mtime: 5 }, { slug: 'vue~2', name: 'Vue', version: '2', db_size: 10, mtime: 5 }, { slug: 'huge', name: 'Huge', db_size: 1e12, mtime: 5 }]
const DEVDOCS = { 'https://devdocs.io/docs.json': CATALOGUE, 'https://documents.devdocs.io/react/db.json': { index: '<h1>React</h1>', 'hooks/use-state': '<p>state</p>', '../../../../evil': 'x' } }
function make(t, { answers = DEVDOCS, does = {}, model } = {}) {
  let now = 1e12
  const calls = [], asked = [], trials = [], jobs = { status: 'completed', trial: 'completed' }
  const engine = { state: 'ready', async call(name, a) {
    // The trial before a reading goes by its own book, so that calls tells of the readings themselves.
    if (a?.library?.startsWith('emberjar-try-') || a?.jobId === TRIAL) { trials.push([name, a]); return name === 'scrape_docs' ? `started with ID: ${TRIAL}.` : name === 'get_job_info' ? `Status: ${typeof jobs.trial === 'function' ? jobs.trial() : jobs.trial}` : 'ok' }
    calls.push([name, a]); if (does[name]) return does[name](a); return { scrape_docs: `started with ID: ${JOB}.`, refresh_version: `started with ID: ${JOB}.`, get_job_info: `Status: ${jobs.status}\n  Error: broken site` }[name] ?? 'ok' } }
  const at = folder(t), docs = new Docs({ folder: at, engine, now: () => now, fetch: net(answers, asked), model, pause: 1 })
  const done = async () => { await Promise.all(docs.busy); await docs.tick(); await Promise.all(docs.busy) }
  return { docs, calls, asked, trials, jobs, engine, at, done, later: ms => { now += ms } }
}

test('what is typed is known for what it is', () => {
  for (const [typed, kind, library, more] of [
    ['npm:@Scope/Pkg', 'npm', '@scope/pkg', 'https://www.npmjs.com/package/@Scope/Pkg'], ['https://www.npmjs.com/package/zod', 'npm', 'zod', 'https://www.npmjs.com/package/zod'],
    ['pypi:httpx', 'pypi', 'httpx', 'https://pypi.org/project/httpx/'], ['https://pypi.org/project/httpx', 'pypi', 'httpx', 'https://pypi.org/project/httpx/'],
    ['devdocs:vue~3', 'devdocs', 'vue', undefined], ['https://devdocs.io/react/', 'devdocs', 'react', undefined], ['upload:My-Docs.zip', 'upload', 'my-docs', undefined],
    ['Owner/Repo', 'github', 'owner/repo', 'https://github.com/Owner/Repo'], ['https://github.com/a/b.git', 'github', 'a/b', 'https://github.com/a/b'], ['https://gitmcp.io/a/b', 'github', 'a/b', 'https://github.com/a/b'],
    ['https://github.com/a/b/tree/main/docs', 'github', 'a/b', 'https://github.com/a/b/tree/main/docs'], ['https://a.gitmcp.io/b', 'web', 'a/b', 'https://a.github.io/b/'],
    ['https://docs.example.com/guide', 'web', 'example', 'https://docs.example.com/guide'], ['https://example.com/llms.txt', 'web', 'example', 'https://example.com/llms.txt'], ['React', 'name', 'react', undefined], ['@tanstack/query', 'name', '@tanstack/query', undefined],
  ]) { const s = sourceOf(typed); assert.deepEqual([s?.kind, s?.library, s?.url], [kind, library, more], typed) }
  for (const bad of ['', null, 'two words', 'https://me:secret@example.com/', 'https://', 'file:///etc/passwd', 'upload:../x', 'a/b/c/d', 'x'.repeat(600)]) assert.equal(sourceOf(bad), null, String(bad))
})
test('docs are read, followed to the end, and read again when due', async t => {
  const { docs, calls, jobs, done, later } = make(t)
  const d = await docs.add({ source: 'a/b' })
  assert.deepEqual([d.state, d.every], ['reading', 7])
  jobs.status = 'running'; await done(); assert.equal(docs.get(d.id).state, 'reading')
  assert.equal(docs.refresh(d.id), true, 'already at it')
  await assert.rejects(docs.add({ source: 'a/b' }), /being read already/)
  jobs.status = 'completed'; await done(); assert.equal(docs.get(d.id).state, 'ready')
  later(6 * DAY); await done(); assert.equal(calls.filter(c => c[0] === 'refresh_version').length, 0)
  later(DAY); await done(); assert.equal(calls.filter(c => c[0] === 'refresh_version').length, 1)
  await done(); assert.equal(docs.setEvery(d.id, 0), true); assert.equal(docs.setEvery(d.id, 3), false); assert.equal(docs.setEvery('x', 7), false)
  docs.save({ ...docs.get(d.id), id: 'f'.repeat(16), kind: 'upload', every: 0 }); assert.equal(docs.setAll(30), true); assert.deepEqual([docs.get(d.id).every, docs.get('f'.repeat(16)).every], [30, 0], 'not a file'); assert.equal(docs.setAll(3), false); await docs.remove('f'.repeat(16)); docs.setEvery(d.id, 0)
  later(99 * DAY); await done(); assert.equal(calls.filter(c => c[0] === 'refresh_version').length, 1)
  assert.equal(docs.refresh('0'.repeat(16)), false)
})
test('what goes wrong stands beside it, and the next try starts over', async t => {
  const { docs, calls, jobs, done, engine } = make(t)
  const { id } = await docs.add({ source: 'https://example.com/x' })
  jobs.status = 'failed'; await done(); assert.deepEqual([docs.get(id).state, docs.get(id).error], ['failed', 'broken site'])
  docs.refresh(id); jobs.status = 'completed'; await done(); assert.equal(calls.filter(c => c[0] === 'scrape_docs').length, 2)
  docs.refresh(id); await Promise.all(docs.busy)
  engine.call = async () => { throw new Error('Job not found') }
  engine.state = 'starting'; await docs.tick(); assert.equal(docs.get(id).state, 'reading', 'nothing can be said yet')
  engine.state = 'ready'; await docs.tick(); assert.match(docs.get(id).error, /cut short/)
  docs.refresh(id); await Promise.all(docs.busy); assert.equal(docs.get(id).state, 'failed')
})
test('a reading that a restart cut short is taken up again, but not without end', async t => {
  const { docs, calls, jobs, done, engine } = make(t), scrapes = () => calls.filter(c => c[0] === 'scrape_docs').length, call = engine.call
  jobs.status = 'running'
  const { id } = await docs.add({ source: 'a/b' }); await done(); assert.equal(docs.get(id).state, 'reading')
  const gone = async () => { engine.call = async () => { throw new Error('Job not found') }; await docs.tick(); engine.call = call }
  for (let i = 1; i <= 3; i++) {
    await gone(); assert.match(docs.get(id).error, /cut short/)
    engine.state = 'starting'; await done(); assert.equal(scrapes(), i, 'not before the engine is there')
    engine.state = 'ready'; await done(); assert.deepEqual([docs.get(id).state, scrapes()], ['reading', i + 1])
  }
  await gone(); await done(); await done(); assert.deepEqual([docs.get(id).state, scrapes()], ['failed', 4])
  // By hand it always goes, and once it is through it counts anew.
  docs.refresh(id); jobs.status = 'completed'; await done(); assert.deepEqual([docs.get(id).state, docs.get(id).cuts], ['ready', 0])
  // The same where the engine was still starting when the reading was to begin.
  engine.state = 'starting'; engine.call = async () => { throw new Error('still starting') }
  const other = (await docs.add({ source: 'c/d' })).id; await Promise.all(docs.busy); assert.equal(docs.get(other).state, 'failed')
  engine.state = 'ready'; engine.call = call; await done(); await done(); assert.equal(docs.get(other).state, 'ready')
})
test('an llms.txt is read by the folder it lies in, since the engine passes over the file itself', async t => {
  const { docs, calls, trials, done, later } = make(t), last = () => calls.filter(c => c[0] === 'scrape_docs').at(-1)[1]
  for (const [source, url, far] of [
    ['https://docs.example.com/llms.txt', 'https://docs.example.com/', [undefined, undefined]], ['https://docs.example.com/LLMS.txt?v=2#x', 'https://docs.example.com/', [undefined, undefined]],
    ['https://example.com/a/docs/llms.txt', 'https://example.com/a/docs/', ['hostname', 0]],
    // Such a file holds the docs themselves, and a name that only ends alike is a page as any other.
    ['https://example.com/llms-full.txt', 'https://example.com/llms-full.txt', [undefined, undefined]], ['https://example.com/my-llms.txt', 'https://example.com/my-llms.txt', [undefined, undefined]],
  ]) {
    const { id } = await docs.add({ source, library: 'x' }); await done()
    assert.deepEqual([last().url, last().scope, last().maxDepth], [url, ...far], source)
    assert.deepEqual([docs.get(id).state, docs.get(id).url], ['ready', source], 'the page shows what was typed')
    if (!far[0]) continue
    // Its folder may have no page of its own, at which a refresh would stop: the list is read anew, beside what is there.
    docs.refresh(id); await done(); assert.deepEqual([last().url, last().scope, last().library, docs.get(id).state], [url, 'hostname', `emberjar-${id}`, 'ready'])
  }
  // One that an earlier version read has nothing in it, though it says ready: it is read whole by itself, once.
  const { id } = await docs.add({ source: 'https://docs.example.com/llms.txt', library: 'x' }); await done()
  const { index, ...old } = docs.get(id); docs.save(old)
  const before = calls.filter(c => c[0] === 'scrape_docs').length
  for (let i = 0; i < 4; i++) await done()
  assert.equal(calls.filter(c => c[0] === 'scrape_docs').length, before + 1); assert.deepEqual([docs.get(id).state, docs.get(id).index, index], ['ready', true, true])
  assert.equal(trials.length, 0); later(7 * DAY); await done(); assert.equal(calls.filter(c => c[0] === 'scrape_docs').length, before + 2, 'from then on it is refreshed as any other')
})
test('while a site is away, what was read of it stays, however long that lasts', async t => {
  const { docs, calls, jobs, trials, done, later } = make(t)
  const { id } = await docs.add({ source: 'https://example.com/', library: 'x' }); await done()
  jobs.status = 'failed'
  // Weeks of it, by itself and by hand.
  for (let i = 0; i < 3; i++) { later(7 * DAY); await done(); await done() }
  docs.refresh(id); await done(); await done()
  const d = docs.get(id); assert.deepEqual([d.state, d.last, d.error, d.cuts, d.store, d.next, d.drop], ['failed', 1e12, 'The site can not be read now, so what was read before stays. broken site', 0, undefined, undefined, []])
  assert.ok(calls.filter(c => c[0] === 'scrape_docs').slice(1).every(c => c[1].library === `emberjar-${id}`) && calls.filter(c => c[0] === 'remove_docs').every(c => c[1].library === `emberjar-${id}`), 'only the copy beside it is ever touched')
  assert.deepEqual([calls.filter(c => c[0] === 'refresh_version').length, trials.length], [0, 0])
  await docs.search({ query: 'q', library: 'x' }); assert.equal(calls.at(-1)[1].library, 'x', 'it is still searched')
  jobs.status = 'completed'; docs.refresh(id); await done(); assert.deepEqual([docs.get(id).state, docs.get(id).error], ['ready', ''])
})
test('a project is refreshed where it lies, after a look whether it is there at all', async t => {
  const { docs, calls, jobs, trials, done, later, engine } = make(t), touched = () => calls.filter(c => /scrape|refresh|remove/.test(c[0])).length
  const { id } = await docs.add({ source: 'a/b' }); await done(); assert.deepEqual([trials.length, touched()], [0, 1], 'the first time there is nothing to lose')
  jobs.trial = 'failed\n  Error: Root page not found'; later(7 * DAY); await done()
  assert.deepEqual([docs.get(id).state, docs.get(id).error, touched()], ['failed', 'The site can not be read now, so what was read before stays. Root page not found', 1])
  assert.deepEqual([...new Set(trials.map(c => c[0]))], ['scrape_docs', 'get_job_info', 'remove_docs'], 'and nothing of a trial is left')
  // One that failed is read whole the next time, beside what is there.
  docs.refresh(id); await done(); assert.equal(docs.get(id).state, 'ready'); await done()
  const again = async trial => { docs.save({ ...docs.get(id), state: 'ready' }); jobs.trial = trial; docs.refresh(id); await done() }, before = touched()
  await again('cancelled'); assert.equal(docs.get(id).error, 'The site can not be read now, so what was read before stays.')
  // Slow is not away, but there is an end to it.
  let looks = 0; await again(() => ++looks < 4 ? 'running' : 'completed'); assert.deepEqual([docs.get(id).state, docs.get(id).error, touched()], ['ready', '', before + 1])
  docs.pause = 0; await again('running'); assert.match(docs.get(id).error, /too long/); assert.equal(trials.at(-2)[0], 'cancel_job'); assert.equal(touched(), before + 1)
  // Changed or taken away while the trial ran.
  await again(() => { docs.setEvery(id, 30); return 'completed' }); assert.deepEqual([docs.get(id).state, docs.get(id).every], ['ready', 30])
  // The engine ends in the middle of a trial: it is taken up again when it is back.
  docs.save({ ...docs.get(id), state: 'ready' }); jobs.trial = () => { engine.state = 'starting'; throw new Error('gone') }; docs.refresh(id); await Promise.all(docs.busy); assert.equal(docs.get(id).cuts, 1)
  engine.state = 'ready'; jobs.trial = 'completed'; await done(); await done(); assert.equal(docs.get(id).state, 'ready')
  let gone; await again(() => { gone ??= docs.remove(id); return 'completed' }); await gone; assert.equal(docs.get(id), null)
  const third = (await docs.add({ source: 'c/d' })).id; await done()
  gone = null; jobs.trial = () => { gone ??= docs.remove(third); return 'failed' }; docs.refresh(third); await done(); await gone; assert.equal(docs.get(third), null, 'it does not come back by failing')
})
// An engine that knows how many pages it has under each name.
function shelf(t, more = {}) {
  const has = new Map(), kit = make(t, { does: {
    list_pages: a => has.get(a.library) ? `Indexed pages for ${a.library} (${has.get(a.library)} total pages, showing 1-1):` : `No pages found for '${a.library}'.`, remove_docs: a => { has.delete(a.library); return 'gone' }, ...more } })
  return { ...kit, has, names: () => [...has.keys()].sort() }
}
test('a site is read anew beside what is there, which is searched until the new copy is complete', async t => {
  const { docs, calls, jobs, done, has, names, engine } = shelf(t), of = name => calls.filter(c => c[0] === name).at(-1)[1]
  const { id } = await docs.add({ source: 'https://example.com/', library: 'x', version: '2' }), other = `emberjar-${id}`; has.set('x', 100); await done()
  jobs.status = 'running'; docs.refresh(id); await done(); has.set(other, 3)
  assert.deepEqual([docs.get(id).state, docs.get(id).next, of('scrape_docs').library, of('scrape_docs').version], ['reading', other, other, '2'])
  await docs.search({ query: 'q', library: 'x' }); assert.equal(of('search_docs').library, 'x')
  has.set(other, 101); jobs.status = 'completed'; await docs.tick()
  assert.deepEqual([docs.get(id).state, docs.get(id).store, docs.get(id).next, docs.get(id).drop], ['ready', other, undefined, ['x']])
  await docs.search({ query: 'q', library: 'x' }); await docs.page('x', 'https://example.com/a', '', 900); assert.deepEqual([of('search_docs').library, of('read_page').library, of('read_page').version], [other, other, '2'])
  await docs.tick(); assert.deepEqual([names(), docs.get(id).drop], [[other], []], 'the old copy goes')
  // And back again to the other name the next time.
  docs.refresh(id); has.set('x', 99); await done(); await docs.tick(); assert.deepEqual([names(), docs.get(id).store], [['x'], 'x'])
  // Taken away in the middle of it, nothing of either copy stays.
  jobs.status = 'running'; docs.refresh(id); await done(); has.set(other, 5); await docs.remove(id); assert.deepEqual([names(), docs.get(id)], [[], null])
  assert.equal(engine.state, 'ready')
})
test('hardly anything is no new copy, unless it is so again or was asked for', async t => {
  const { docs, jobs, done, has, names } = shelf(t), other = () => { const d = docs.get(id); return (d.store ?? 'x') === 'x' ? `emberjar-${id}` : 'x' }
  const { id } = await docs.add({ source: 'https://example.com/', library: 'x' }); has.set('x', 100); await done()
  const read = async pages => { docs.refresh(id); await Promise.all(docs.busy); pages ? has.set(other(), pages) : has.delete(other()); await docs.tick(); const d = docs.get(id); await docs.tick(); return d }
  // It died on the way, or showed one notice for all pages.
  let d = await read(7); assert.deepEqual([d.state, d.error, d.last, names()], ['failed', 'Only 7 of 100 pages could be read, so what was read before stays. If it is as few the next time, they are taken.', 1e12, ['x']])
  d = await read(0); assert.deepEqual([d.error, names()], ['Nothing to read was found there now, so what was read before stays.', ['x']])
  d = await read(20); assert.match(d.error, /Only 20 of 100/); d = await read(21); assert.deepEqual([d.state, d.thin, names()], ['ready', undefined, [`emberjar-${id}`]], 'it really is smaller now')
  // Another place, given by the person: however small, but not before it is read.
  jobs.status = 'failed'; await docs.add({ source: 'https://example.com/small/', library: 'x' }); await done(); await docs.tick(); assert.deepEqual([docs.get(id).fresh, names()], [true, [`emberjar-${id}`]])
  jobs.status = 'completed'; d = await read(1); assert.deepEqual([d.state, d.fresh, names()], ['ready', undefined, ['x']])
})
test('copies that can not be removed or counted now are at the next look', async t => {
  let trouble = null
  const { docs, calls, jobs, done } = shelf(t, { remove_docs: () => { if (trouble) throw new Error(trouble); return 'gone' }, list_pages: a => { if (trouble) throw new Error(trouble); return `(${a.library.length + 20} total pages` } })
  const { id } = await docs.add({ source: 'https://example.com/', library: 'x' }); await done()
  docs.refresh(id); await Promise.all(docs.busy); trouble = 'busy'; await docs.tick(); assert.equal(docs.get(id).state, 'reading', 'nothing is claimed')
  trouble = null; await docs.tick(); trouble = 'busy'; await docs.tick(); assert.deepEqual(docs.get(id).drop, ['x'])
  // Its name is needed again before it could be cleared: then it must not be cleared any more.
  jobs.status = 'running'; docs.refresh(id); await done(); trouble = null; const n = calls.filter(c => c[0] === 'remove_docs').length
  await docs.tick(); await docs.tick(); assert.deepEqual([docs.get(id).next, docs.get(id).drop, calls.filter(c => c[0] === 'remove_docs').length], ['x', [], n])
  // The hub ends here, and the engine knows nothing of it afterwards.
  const { docs: b, done: b2, has } = shelf(t, { scrape_docs: () => 'no job' }); const e = (await b.add({ source: 'https://example.com/', library: 'x' })).id; has.set('x', 5); await b2(); assert.equal(b.get(e).state, 'ready')
  b.refresh(e); await b2(); assert.deepEqual([b.get(e).state, b.get(e).error], ['failed', 'The docs engine did not begin to read.'])
})
test('of several versions the one that was meant, or the nearest', async t => {
  const { docs, calls, done } = make(t); for (const version of ['9.2', '10.1', '10.3']) await docs.add({ source: 'a/b', version, library: 'x' }); await done(); await done()
  for (const [wish, is] of [['', '10.3'], [undefined, '10.3'], ['9.2', '9.2'], ['10', '10.3'], ['v10.x', '10.3'], ['^9', '9.2'], ['10.2', '10.1'], ['11', '10.3'], ['3', '9.2']]) { await docs.search({ query: 'q', library: 'x', version: wish }); assert.equal(calls.at(-1)[1].version, is, `${wish}`) }
  await docs.add({ source: 'a/b', library: 'x' }); await done(); await docs.search({ query: 'q', library: 'x', version: '11' }); assert.equal(calls.at(-1)[1].version, undefined, 'the one without a number may be any')
  await docs.page('none', 'https://x.example/', '3', 900); assert.deepEqual(calls.at(-1)[1], { library: 'none', version: '3', pathOrUrl: 'https://x.example/', maxChars: 900 })
})
test('over very many libraries only those with the words are asked', async t => {
  const few = [], { docs, calls, done } = make(t); docs.near = async (q, n) => { few.push([q, n]); return few.length === 1 ? new Set(['c/r3@', 'c/r5@1', 'gone@']) : few.length === 2 ? new Set() : few.length === 3 ? null : Promise.reject(new Error('odd')) }
  for (let i = 0; i < 14; i++) await docs.add({ source: `c/r${i}`, ...(i === 5 && { version: '1' }) }); for (let i = 0; i < 14; i++) await done()
  const asked = async () => { const n = calls.length; await docs.search({ query: 'q' }); return calls.slice(n).filter(c => c[0] === 'search_docs').map(c => c[1].library) }
  assert.deepEqual(await asked(), ['c/r3', 'c/r5']); assert.deepEqual(few, [['q', 12]]); assert.deepEqual(await asked(), []); assert.equal((await asked()).length, 14, 'where it can not be said, all'); assert.equal((await asked()).length, 14)
})
test('of a page only the parts that fit the question', async t => {
  const long = n => `${`filler${n} words here. `.repeat(60)}\n`, page = `> Source: https://x.example/p\n\nIntro\n\n# Install\n${long(1)}\n## Buffers\nHow a buffer is made.\n\`\`\`sh\n# Not a heading\n\n${'x'.repeat(3000)}\n\`\`\`\n## Textures\n${long(2)}\n## Limits ##\nA buffer has a limit of 64 MB.\n${long(3)}`
  const got = fitting(page, 'What are the limits of a buffer?', 3000)
  assert.match(got, /^> Source: https:\/\/x\.example\/p\n\n## Limits ##\nA buffer has a limit/); assert.doesNotMatch(got, /filler2|Not a heading/); assert.match(got, /\[Only the parts that fit the question\. Also on this page: Install; Buffers; Textures\. Without/)
  const both = fitting(page, 'limits of buffers', 6000); assert.ok(both.indexOf('## Buffers') < both.indexOf('[...]') && both.indexOf('[...]') < both.indexOf('## Limits'), 'in the order of the page'); assert.ok(both.length < 6500)
  assert.equal(fitting(page, 'buffer', 90_000), page, 'a short page comes whole'); assert.match(fitting(page, 'zebra', 600), /^> Source[\s\S]*\[This is only the beginning/)
  assert.match(fitting(`# One\n${'buffer line\n'.repeat(900)}`, 'buffer', 1000), /^# One\nbuffer[\s\S]*cut short[\s\S]*question\. Without/, 'also a part that is too long by itself')
  // Without headings it is parted between paragraphs, and code never.
  const plain = Array.from({ length: 40 }, (_, i) => `${`para${i} text `.repeat(30)}`).join('\n\n'); assert.ok(partsOf(plain).length > 3); assert.match(fitting(plain, 'para17', 4000), /para17/)
  assert.deepEqual(partsOf('# a\n```\n# b\n```\n~~~\n# c\n~~~\n').map(p => p.title), ['a'])
  const { docs, calls, done } = make(t, { does: { read_page: () => page } }); await docs.add({ source: 'https://example.com/', library: 'x' }); await done()
  assert.match(await docs.page('x', 'https://x.example/p', '', 3000, 'limits'), /## Limits/); assert.equal(calls.at(-1)[1].maxChars, 400_000); assert.equal(await docs.page('x', 'https://x.example/p', '', 3000, ' '), page); assert.equal(calls.at(-1)[1].maxChars, 3000)
})
test('docs of which nothing was stored are not called ready', async t => {
  const gone = () => { throw new Error('Library x not found in store. Did you mean: y?') }
  const does = { list_pages: gone }, { docs, calls, engine, done, later } = make(t, { does })
  const { id } = await docs.add({ source: 'https://example.com/', library: 'x' }); await done()
  assert.deepEqual([docs.get(id).state, docs.get(id).last, docs.get(id).cuts], ['failed', null, 0]); assert.match(docs.get(id).error, /^Nothing to read was found there\. Try the address/)
  await assert.rejects(docs.search({ query: 'q', library: 'x' }), /not indexed, reading it failed: Nothing to read/)
  await done(); assert.equal(calls.filter(c => c[0] === 'scrape_docs').length, 1, 'not tried again at every look')
  // The other way to say it, and docs that have no address to mend.
  does.list_pages = () => "No pages found for 'a/b'."
  const other = (await docs.add({ source: 'a/b', version: '2' })).id; await done()
  assert.deepEqual([docs.get(other).state, docs.get(other).error], ['failed', 'Nothing to read was found there.'])
  assert.deepEqual(calls.filter(c => c[0] === 'list_pages').at(-1)[1], { library: 'a/b', version: '2', limit: 1 })
  // Tried again a period later, now with something there.
  delete does.list_pages; later(7 * DAY); await done(); await done(); assert.deepEqual([docs.get(id).state, docs.get(id).error], ['ready', ''])
  // The engine can not say it at this moment: nothing is claimed, and the next look asks again.
  docs.refresh(id); does.list_pages = () => { throw new Error('timed out') }
  await done(); assert.equal(docs.get(id).state, 'reading'); delete does.list_pages; await done(); assert.equal(docs.get(id).state, 'ready')
  // Emptied behind the hub's back: there is nothing to refresh, so it is read from the start. Another trouble stays one.
  const repo = (await docs.add({ source: 'c/d' })).id; await done()
  const scrapes = () => calls.filter(c => c[0] === 'scrape_docs').length, before = scrapes()
  does.refresh_version = gone; docs.refresh(repo); await done(); assert.deepEqual([docs.get(repo).state, scrapes()], ['ready', before + 1])
  does.refresh_version = () => { throw new Error('No pages found for x@latest. Use scrape_docs to index it first.') }; docs.refresh(repo); await done(); assert.deepEqual([docs.get(repo).state, scrapes()], ['ready', before + 2])
  does.refresh_version = () => { throw new Error('the disk is full') }; docs.refresh(repo); await done(); assert.deepEqual([docs.get(repo).error, scrapes()], ['the disk is full', before + 2])
  // A reading that is said to be over, of docs that lie in place, and nothing is there any more.
  delete does.refresh_version; docs.save({ ...docs.get(repo), state: 'ready' }); does.list_pages = gone; docs.refresh(repo); await done(); assert.deepEqual([docs.get(repo).state, docs.get(repo).last], ['failed', null])
  assert.equal(engine.state, 'ready')
})
test('docs that fail are tried again a period later, not at every look', async t => {
  const { docs, calls, jobs, engine, done, later } = make(t), scrapes = () => calls.filter(c => c[0] === 'scrape_docs').length
  jobs.status = 'failed'
  const { id } = await docs.add({ source: 'a/b' }); await done(); await done(); await done(); assert.equal(scrapes(), 1)
  later(7 * DAY); await done(); await done(); await done(); assert.equal(scrapes(), 2)
  const call = engine.call; engine.call = async (...a) => { await call(...a); throw new Error('no net') }
  later(7 * DAY); await done(); await done(); await done(); assert.deepEqual([scrapes(), docs.get(id).error], [3, 'no net'])
})
test('a reading that is over at once is ready', async t => {
  const { docs } = make(t, { does: { scrape_docs: () => 'nothing to do' } })
  const { id } = await docs.add({ source: 'a/b' }); await Promise.all(docs.busy); assert.equal(docs.get(id).state, 'ready')
})
test('a name with a version: that version, never the newest under its label', async t => {
  const { docs } = make(t)
  assert.deepEqual(await docs.lookUp('vue', '3'), { kind: 'devdocs', slug: 'vue~3', library: 'vue', version: '3' })
  const other = make(t, { answers: { 'https://registry.npmjs.org/vue': { homepage: 'https://vuejs.org/' }, 'https://api.npmjs.org/': { downloads: 7e6 } } }).docs
  assert.deepEqual(await other.lookUp('vue', '2.7.16'), { kind: 'npm', library: 'vue', url: 'https://www.npmjs.com/package/vue' })
})
test('DevDocs: fetched once, laid down in its own folder only, fetched anew when it changed', async t => {
  const { docs, calls, asked, at, done } = make(t)
  const d = await docs.add({ source: 'React' }); await done()
  assert.deepEqual([d.kind, d.slug], ['devdocs', 'react'])
  const own = join(at, 'files', 'devdocs', 'react')
  assert.match(readFileSync(join(own, 'hooks/use-state.html'), 'utf8'), /<p>state<\/p>/)
  assert.ok(!existsSync(join(at, 'evil.html')) && !existsSync(join(at, '..', 'evil.html')))
  assert.match(calls[0][1].url, /^file:.*devdocs\/react\/$/)
  docs.refresh(d.id); await done(); assert.equal(asked.filter(a => a.includes('db.json')).length, 1)
  assert.equal(await docs.remove(d.id), true); assert.ok(!existsSync(own)); assert.equal(docs.list().length, 0); assert.equal(await docs.remove(d.id), false)
  const errorOf = async source => { const { id } = await docs.add({ source }); await Promise.all(docs.busy); return docs.get(id).error }
  assert.match(await errorOf('devdocs:nope'), /no docs named/); assert.match(await errorOf('devdocs:huge'), /too large/); assert.match(await errorOf('devdocs:vue~3'), /answered 404/)
  assert.equal(docs.list().find(x => x.library === 'vue').version, '3')
})
test('a bare name: DevDocs, else what npm knows of it', async t => {
  const npm = o => ({ 'https://devdocs.io/docs.json': 500, 'https://registry.npmjs.org/': o, 'https://api.npmjs.org/': { downloads: 7e6 } })
  for (const [about, kind, url] of [[{ homepage: 'https://zod.dev' }, 'web', 'https://zod.dev'], [{ homepage: 'https://github.com/a/b#readme', repository: { url: 'git+https://github.com/a/b.git' } }, 'github', 'https://github.com/a/b'], [{}, 'npm', 'https://www.npmjs.com/package/thing'], [{ homepage: 'https://github.com/c/d#readme' }, 'github', 'https://github.com/c/d']])
    assert.deepEqual(await make(t, { answers: npm(about) }).docs.lookUp('thing'), { kind, library: 'thing', url })
  assert.equal(await make(t).docs.lookUp('nothing-like-it'), null)
  // What npm does not know may be Python's. A name with a scope is only ever npm's.
  const py = make(t, { answers: { ...DEVDOCS, 'https://pypi.org/pypi/pydantic/json': {} } }).docs
  assert.deepEqual(await py.lookUp('pydantic'), { kind: 'pypi', library: 'pydantic', url: 'https://pypi.org/project/pydantic/' }); assert.equal(await py.lookUp('@a/pydantic'), null)
  await assert.rejects(make(t).docs.add({ source: 'nothing-like-it' }), /Nothing was found/)
  // A name that hardly anybody uses is not taken on trust, unless a project lists it as npm's.
  const rare = make(t, { answers: { ...npm({ homepage: 'https://rare.dev' }), 'https://api.npmjs.org/': { downloads: 3 } } }).docs
  await assert.rejects(rare.add({ source: 'rare' }), /not clear what rare means/); assert.equal(rare.list().length, 0)
  assert.equal((await rare.add({ source: 'rare', isNpm: true })).url, 'https://rare.dev')
  assert.equal((await make(t).docs.lookUp('Vue.js')).slug, 'vue~3')
  await assert.rejects(make(t).docs.add({ source: 'two words' }), /Not a source/); await assert.rejects(make(t).docs.add({ source: 'a/b', library: '../x' }), /can not be used/); await assert.rejects(make(t).docs.add({ source: 'upload:none.zip' }), /not uploaded/)
})
test('packages come from their registry, in the version asked for', async t => {
  let version = '1.0.0'
  const { docs, calls, asked, at, done } = make(t, { answers: {
    'https://registry.npmjs.org/zod/-/': Buffer.from('tgz'), 'https://registry.npmjs.org/zod/9': 404, 'https://registry.npmjs.org/zod/8': 500, 'https://registry.npmjs.org/evil/': { version: '1', dist: { tarball: 'https://evil.example/x.tgz' } },
    'https://registry.npmjs.org/zod/': () => Response.json({ version, dist: { tarball: `https://registry.npmjs.org/zod/-/zod-${version}.tgz` } }),
    'https://files.pythonhosted.org/': Buffer.from('sdist'), 'https://pypi.org/pypi/httpx/': { info: { version: '0.29.0' }, urls: [{ packagetype: 'bdist_wheel', filename: 'a.whl', url: 'x' }, { packagetype: 'sdist', filename: 'httpx.tar.gz', url: 'https://files.pythonhosted.org/httpx.tar.gz' }] },
    'https://pypi.org/pypi/wheel/2.0/json': { info: { version: '2.0', description: '# Wheel' }, urls: [] } } })
  const z = await docs.add({ source: 'npm:zod' }); await done()
  assert.match(calls[0][1].url, /-1\.0\.0\.tgz$/); assert.ok(calls[0][1].includePatterns.includes('**/*.md')); assert.equal(docs.get(z.id).got, '1.0.0')
  docs.refresh(z.id); await done(); assert.equal(asked.filter(a => a.endsWith('.tgz')).length, 1, 'the same version is not fetched again')
  assert.equal(calls.filter(c => c[0] === 'scrape_docs').length, 1)
  version = '1.1.0'; docs.refresh(z.id); await done(); assert.match(calls.filter(c => c[0] === 'scrape_docs').at(-1)[1].url, /-1\.1\.0\.tgz$/)
  await docs.add({ source: 'pypi:httpx' }); await docs.add({ source: 'pypi:wheel', version: '2.0' }); await done()
  assert.deepEqual(docs.list().map(d => [d.library, d.state]), [['httpx', 'ready'], ['wheel', 'ready'], ['zod', 'ready']])
  const files = () => readdirSync(join(at, 'files', 'packages')); assert.ok(files().some(f => f.endsWith('-2.0.md')))
  const errorOf = async (source, v) => { const { id } = await docs.add({ source, version: v }); await Promise.all(docs.busy); return docs.get(id).error }
  assert.match(await errorOf('npm:zod', '9'), /no npm package zod 9/); assert.match(await errorOf('npm:zod', '8'), /answered 500/); assert.match(await errorOf('npm:evil'), /another place/); assert.match(await errorOf('pypi:none'), /no PyPI package/)
  await docs.remove(z.id); assert.ok(!files().some(f => f.startsWith(z.id)))
})
test('files: only kinds that can be read, whole or not at all', async t => {
  const { docs, at, calls, done } = make(t), up = join(at, 'files', 'uploads')
  assert.equal(await docs.upload('../../My notes!.md', Readable.from([Buffer.from('# hi')])), 'upload:My-notes-.md')
  assert.deepEqual(readdirSync(up), ['My-notes-.md'])
  await assert.rejects(docs.upload('x.exe', Readable.from([])), /can not be read/)
  const big = Buffer.alloc(41 * 1024 * 1024)
  await assert.rejects(docs.upload('big.zip', Readable.from([big, big, big, big])), /larger than/)
  // Torn at once, the file may not even be there yet when it is to be taken away: many times, as that is a matter of luck.
  for (let i = 0; i < 40; i++) {
    await assert.rejects(docs.upload('torn.zip', Readable.from((async function* () { if (i % 2) yield Buffer.from('a'); throw new Error('gone') })())), /gone/)
    await new Promise(r => setTimeout(r, i % 4)); assert.deepEqual(readdirSync(up), ['My-notes-.md'])
  }
  assert.deepEqual(readdirSync(up), ['My-notes-.md'])
  const d = await docs.add({ source: 'upload:My-notes-.md' }); await done(); assert.match(calls[0][1].url, /uploads\/My-notes-\.md$/)
  await docs.remove(d.id); assert.deepEqual(readdirSync(up), [])
})
test('taking away: one being read is stopped, one the engine does not know is no trouble, other trouble is', async t => {
  let error = 'Library not found'
  const { docs, calls } = make(t, { does: { remove_docs: () => { throw new Error(error) } } })
  const { id } = await docs.add({ source: 'a/b', version: '2' }); await Promise.all(docs.busy)
  error = 'disk full'; await assert.rejects(docs.remove(id), /disk full/); assert.ok(docs.get(id))
  error = 'Library not found'; assert.equal(await docs.remove(id), true); assert.ok(calls.some(c => c[0] === 'cancel_job'))
})
test('search: short, without what was seen, over one library or all', async t => {
  const page = (l, n) => `\n${'-'.repeat(60)}\nResult ${n}: https://x.example/${l}/${n}\n\n## ${l} ${n}\n${'word '.repeat(200)}\n`
  const { docs, calls, done, at } = make(t, { does: { search_docs: a => a.library === 'bad/one' ? Promise.reject(new Error('odd')) : Array.from({ length: a.limit }, (_, i) => page(a.library, i + 1)).join('') } })
  await assert.rejects(docs.search({ query: 'x' }), /library is empty/); await assert.rejects(docs.search({ query: 'x', library: 'none' }), /not in the library yet/)
  await docs.add({ source: 'a/react', version: '18' }); await assert.rejects(docs.search({ query: 'x', library: 'a/react' }), /still being read/)
  await docs.add({ source: 'b/vue' }); await docs.add({ source: 'bad/one' }); await done()
  const one = await docs.search({ query: 'x', library: 'React', limit: 2, maxChars: 5000 })
  assert.deepEqual([one.length, one[0].library, one[0].version], [2, 'a/react', '18'])
  const more = await docs.search({ query: 'x', library: 'a/react', limit: 2, exclude: one.map(r => r.url) }); assert.deepEqual(more.map(r => r.url.at(-1)), ['3', '4'])
  assert.deepEqual((await docs.search({ query: 'x', limit: 4, maxChars: 40000 })).map(r => r.library), ['a/react', 'b/vue', 'a/react', 'b/vue'])
  const short = await docs.search({ query: 'x', library: 'b/vue', limit: 5, maxChars: 500 }); assert.equal(short.length, 1); assert.match(short[0].text, /cut short/)
  await assert.rejects(docs.search({ query: 'x', library: 'bad/one' }), /odd/)
  const inside = docs.root + 'uploads/a.md'; assert.equal(docs.short(`see ${inside}`), 'see emberjar:uploads/a.md')
  await docs.page('B/Vue', 'emberjar:uploads/a.md', '1', 900); assert.deepEqual(calls.at(-1), ['read_page', { library: 'b/vue', pathOrUrl: inside, maxChars: 900 }]); assert.ok(at)
  await docs.page('b/vue', 'https://x.example/1', undefined, 900); assert.equal(calls.at(-1)[1].pathOrUrl, 'https://x.example/1')
})
test('once search by meaning is on, what is there already is read again for it, one after the other', async t => {
  let model = ''
  const { docs, calls, jobs, done, engine } = make(t, { model: () => model }), whole = () => calls.filter(c => c[0] === 'scrape_docs').map(c => docs.list().find(d => c[1].library === `emberjar-${d.id}`)?.library ?? c[1].library)
  await docs.add({ source: 'a/b' }); await docs.add({ source: 'c/d' }); await done(); await done(); assert.deepEqual(whole(), ['a/b', 'c/d'])
  model = 'nomic'; engine.state = 'starting'; await done(); assert.equal(whole().length, 2, 'not before the engine is there')
  engine.state = 'ready'; jobs.status = 'running'; await done(); await done(); assert.deepEqual(whole().slice(2), ['a/b'], 'one at a time')
  jobs.status = 'completed'; for (let i = 0; i < 4; i++) await done(); assert.deepEqual(whole().slice(2), ['a/b', 'c/d'], 'each once')
  model = 'other'; jobs.status = 'failed'; for (let i = 0; i < 6; i++) await done(); assert.equal(whole().length, 6, 'one that fails is not tried without end')
  model = ''; for (let i = 0; i < 3; i++) await done(); assert.equal(whole().length, 6)
  jobs.status = 'completed'; docs.refresh(docs.list()[0].id); await done(); assert.equal(docs.list()[0].model, '')
})
test('over all libraries the one that has the rare word comes first', () => {
  const r = (library, text) => ({ library, url: `https://x/${library}`, text }), lists = [[r('alpine', 'how do I use it'), r('alpine', 'use')], [], [r('react', 'I do use useState'), r('react', 'no')]]
  assert.deepEqual(merge('How do I use useState?', lists).map(x => x.text), ['I do use useState', 'how do I use it', 'use', 'no'])
  assert.deepEqual(merge('nothing known', lists).map(x => x.library), ['alpine', 'react', 'alpine', 'react'], 'else the best of each in turn')
  assert.deepEqual(merge('?', lists).length, 4); assert.equal(merge('react', lists)[0].library, 'react')
})
test('failed docs say why when they are searched', async t => {
  const { docs, jobs, done } = make(t); jobs.status = 'cancelled'
  await docs.add({ source: 'a/b' }); await done(); jobs.status = 'failed'
  const { id } = await docs.add({ source: 'c/d' }); await done(); assert.equal(docs.get(id).last, null)
  await assert.rejects(docs.search({ query: 'x', library: 'c/d' }), /reading it failed: broken site/)
})
test('cutting closes a code block, and only results are taken for results', () => {
  assert.match(cut('a\n```js\nlet a\nlet b\nlet c\n```', 18), /let a\n```\n\[cut/); assert.match(cut('x'.repeat(50), 10), /^x{10}\n/)
  assert.deepEqual(parse('No results'), [])
})

test('what is taken away while its reading begins stays away, and a rhythm chosen meanwhile stays too', async t => {
  let meanwhile = () => {}
  const { docs, calls, done, jobs } = make(t, { does: { scrape_docs: async () => { await meanwhile(); return `started with ID: ${JOB}.` }, get_job_info: async () => { await meanwhile(); return `Status: ${jobs.status}\n  Error: broken site` } } })
  let id; meanwhile = () => docs.remove(docs.list()[0]?.id ?? '')
  ;({ id } = await docs.add({ source: 'https://docs.example.com/guide' })); await Promise.all(docs.busy)
  assert.equal(docs.get(id), null); assert.deepEqual(calls.slice(-2).map(c => c[0]), ['cancel_job', 'remove_docs'], 'nor does the engine go on with it')
  // Taken away while one asks how it goes, whether it then ended well or not.
  for (const status of ['completed', 'failed']) { jobs.status = status; meanwhile = () => {}; ({ id } = await docs.add({ source: 'https://docs.example.com/guide' })); await Promise.all(docs.busy); assert.equal(docs.get(id).state, 'reading'); meanwhile = () => docs.remove(id); await docs.tick(); await Promise.all(docs.busy); assert.equal(docs.get(id), null, status) }
  jobs.status = 'completed'; meanwhile = () => { docs.setAll(30) }; ({ id } = await docs.add({ source: 'https://docs.example.com/guide' })); await done(); assert.deepEqual([docs.get(id).state, docs.get(id).every], ['ready', 30])
})
