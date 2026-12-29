import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { connect } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { gzipSync } from 'node:zlib'
import { Engine } from '../lib/engine.mjs'
import { meter } from '../lib/meter.mjs'
import { asked, FLOWS, Traffic } from '../lib/traffic.mjs'
import { freePort, hub, report, root, till } from './kit.mjs'

const from = (at, headers = {}) => ({ headers, socket: { remoteAddress: at } })
const brief = lanes => lanes.map(l => `${l.link} ${l.way} ${l.bytes}${l.isPart ? '+' : ''} ${l.what}`)
test('each way is counted by itself, is on for a few seconds, and is told of when it begins', () => {
  let now = 1000, told = 0
  const t = new Traffic(() => now), deaf = t.listen(() => told++)
  t.add('net', 'down', 10, 'npm package'); t.add('net', 'down', 5, 'Py\u0007PI'); t.trade('a', { x: 'é' }, 'four', 'docs')
  assert.deepEqual(brief(t.view()), ['net down 15 PyPI', 'a up 10 docs', 'a down 4 docs']); assert.equal(told, 3)
  assert.ok(t.view().every(l => l.on)); now += FLOWS; assert.ok(t.view().every(l => !l.on))
  t.add('net', 'down', null, 'react docs'); assert.deepEqual(brief(t.view(['net'])), ['net down 15+ react docs']); assert.equal(told, 4)
  t.add('net', 'down', 1, 'x'); assert.equal(t.view(['net'])[0].isPart, true); deaf(); now += FLOWS; t.add('net', 'down', 1, 'x'); assert.equal(told, 4)
  // For a computer: ages, its own only, and no ids.
  t.add('b', 'up', 1, 'secret'); now += 500
  assert.deepEqual(t.near('a').map(l => [l.link, l.way, l.ago, 'at' in l]), [['net', 'down', 500, false], ['pc', 'up', 2 * FLOWS + 500, false], ['pc', 'down', 2 * FLOWS + 500, false]])
})
test('whose a question is: by the address, unless two share it or a proxy stands between', () => {
  const t = new Traffic()
  t.lives('a', from('10.0.0.1')); t.lives('b', from('10.0.0.2'))
  assert.deepEqual([from('10.0.0.1'), from('10.0.0.2'), from('10.0.0.3'), from('10.0.0.1', { 'x-forwarded-for': '1.2.3.4' }), from('10.0.0.1', { forwarded: 'for=x' }), from(undefined)].map(q => t.whose(q)), ['a', 'b', 'other', 'other', 'other', 'other'])
  t.lives('b', from('10.0.0.1')); assert.equal(t.whose(from('10.0.0.1')), 'other')
  t.lives('b', from('10.0.0.1', { 'x-forwarded-for': 'x' })); assert.equal(t.whose(from('10.0.0.1')), 'a')
  t.add('a', 'up', 1, 'x'); t.add('web a', 'up', 1, 'x'); t.add('b', 'up', 1, 'x'); t.forget('a')
  assert.deepEqual([t.view().map(l => l.link), t.whose(from('10.0.0.1'))], [['b'], 'other'])
})
test('what an AI tool asks for, in a few words, but not its question', () => {
  const call = (name, args) => asked({ method: 'tools/call', params: { name, arguments: args } })
  assert.deepEqual([call('search_docs', { library: ' react ', query: 'my secret' }), call('search_docs', {}), call('read_page', { library: 'zod' }), call('read_page'), call('fetch_page', { url: 'http://x/secret' }), call('agent_status', {}), call('else', { library: 7 }), asked({ method: 'initialize' }), asked(null)],
    ['react docs', 'docs search', 'zod docs page', 'a docs page', 'web page', 'what your tools do', 'question', 'connection', 'connection'])
})
test('what the meter counted: by what it is for, and only what really leaves this machine', async () => {
  let reading = [], now = 0
  const t = new Traffic(() => now, { reading: () => reading, model: () => 'models.example.com' }), of = (by, host, ip = '1.2.3.4', down = 1000, up = 100) => { t.wire(by, { host, ip, down, up }); return t.view(['net', 'lan']).filter(l => l.at === now && l.on) }
  const what = (...a) => { now += FLOWS; return [...new Set(of(...a).map(l => `${l.link} ${l.what}`))].join() }
  // Within this machine nothing is on its way, and a connection that is only kept is no data.
  assert.deepEqual([what('hub', 'localhost', '127.0.0.1'), what('engine', 'x', '::ffff:127.0.0.1'), what('hub', 'localhost', ''), what('hub', 'npm', '1.2.3.4', 31, 32)], ['', '', '', ''])
  assert.deepEqual([what('hub', 'registry.npmjs.org'), what('hub', 'api.github.com'), what('hub', 'docs.example.com')], ['net npm package', 'net look for updates', 'net docs.example.com'])
  // The docs engine: its model, the docs it reads, and else only where it is.
  assert.deepEqual([what('engine', 'models.example.com'), what('engine', 'api.github.com')], ['net search by meaning', 'net api.github.com'])
  reading = [{ library: 'react', url: 'https://react.dev/learn' }]; assert.equal(what('engine', 'cdn.react.dev'), 'net react docs')
  reading.push({ library: 'zod', url: 'https://zod.dev/' }, { library: 'own', url: 'not a url' }); assert.deepEqual([what('engine', 'zod.dev'), what('engine', 'api.github.com')], ['net zod docs', 'net api.github.com'], 'two at once: nobody can tell whose')
  // One's own network is not the internet, unless all goes by a proxy there.
  for (const ip of ['10.1.1.1', '192.168.1.5', '172.20.0.1', '169.254.1.1', '100.100.1.1', 'fd00::1', 'fe80::1']) assert.equal(what('engine', 'models.example.com', ip), 'lan search by meaning', ip)
  for (const ip of ['172.32.0.1', '100.128.0.1', '2606:4700::1']) assert.equal(what('engine', 'models.example.com', ip), 'net search by meaning', ip)
  assert.deepEqual((() => { const p = new Traffic(() => 0, { isProxied: true }); p.wire('hub', { host: 'proxy', ip: '10.0.0.1', down: 0, up: 100 }); return brief(p.view()) })(), ['net up 100 proxy'])
  reading = []; assert.equal(await t.during('https://docs.example.com/a', 'web page', async () => what('engine', 'fonts.example.com')), 'net web page'); assert.equal(what('engine', 'fonts.example.com'), 'net web page', 'the last of it comes a moment later')
  // A page that was asked for has that name while it is fetched, also where it fails.
  assert.equal(await t.during('https://docs.example.com/a', 'web page', async () => what('engine', 'docs.example.com')), 'net web page')
  await assert.rejects(t.during('nowhere', 'web page', async () => { throw new Error('no') }), /no/)
  // How fast: over the last few seconds only.
  now += FLOWS; of('hub', 'x.example.com', '1.2.3.4', 8000, 0); now += 1000; of('hub', 'x.example.com', '1.2.3.4', 4000, 0)
  const down = () => t.view(['net']).find(l => l.way === 'down').rate; assert.equal(down(), 3000); now += FLOWS - 1000; assert.equal(down(), 1000); now += FLOWS; assert.equal(down(), 0)
})
test('the meter counts what goes over a real connection, in this process and in the docs engine', async t => {
  const got = [], end = meter(m => got.push(m), 20), sum = way => got.reduce((n, m) => n + m[way], 0)
  const packed = gzipSync('word '.repeat(20_000)), site = createServer((q, r) => { r.setHeader('content-encoding', 'gzip'); r.end(packed) }).listen(0, '127.0.0.1')
  await once(site, 'listening'); t.after(() => { site.closeAllConnections(); site.close() })
  const at = `http://127.0.0.1:${site.address().port}/`
  assert.equal((await (await fetch(at)).text()).length, 100_000); await till(async () => sum('down') > packed.length)
  assert.ok(sum('down') < packed.length + 500, 'as packed, not as unpacked'); assert.ok(sum('up') > 50); assert.deepEqual([got[0].host, got.find(m => m.down).ip], ['127.0.0.1', '127.0.0.1'])
  // One that never gets there, and one without a port, tell nothing.
  const before = got.length; await assert.rejects(fetch('http://127.0.0.1:1/')); await new Promise(r => connect('/nowhere/at/all').on('error', r)); assert.equal(got.length, before)
  end(); await (await fetch(at)).text(); assert.equal(got.length, before, 'over')
  const engines = [], folder = mkdtempSync(join(tmpdir(), 'ej-meter-'))
  const engine = new Engine({ folder, settings: () => ({}), port: await freePort(), command: [process.execPath, join(root, 'test/fake-engine.mjs')], pause: 20, wire: m => engines.push(m) })
  engine.start(); t.after(async () => { await engine.stop(); rmSync(folder, { recursive: true, force: true }) })
  await till(async () => engine.state === 'ready'); await engine.call('fetch_url', { url: at }); await till(async () => engines.some(m => m.down > packed.length))
})
test('what a computer fetched by itself: only what was added since', () => {
  const t = new Traffic(), r = (asked, got, bytes, more = {}) => ({ tools: [{ id: 'claude', name: 'Claude', web: { asked, got, bytes, what: 'web search', ...more } }, { id: 'x', name: 'X', web: null }] })
  t.direct('a', undefined, r(5, 5, 900)); t.direct('a', r(5, 5, 900), r(5, 5, 900)); t.direct('a', r(5, 5, 900), r(2, 2, 100)); t.direct('a', { tools: [] }, r(9, 9, 9))
  assert.deepEqual(t.view(), [])
  t.direct('a', r(5, 5, 900), r(6, 5, 900)); assert.deepEqual(brief(t.view()), ['web a up 0+ Claude: web search'])
  t.direct('a', r(6, 5, 900), r(6, 6, 1000)); t.direct('a', r(6, 6, 1000), r(6, 7, 1000)); assert.deepEqual(brief(t.view())[1], 'web a down 100+ Claude: web search')
})
test('a whole hub: reports, lookups, searches, packages and programs each show on their way', async t => {
  const h = await hub(t, { programs: { 'emberjar-node-linux-x64': 'program' }, answers: { 'https://devdocs.io/docs.json': [], 'https://registry.npmjs.org/': 404 } })
  const token = (await h.ask('POST', '/api/pair', { code: (await h.ask('POST', '/api/code', {})).json.code, name: 'PC', os: 'windows' }, { token: null })).json.token, id = /^ej_(\w{12})_/.exec(token)[1]
  const lanes = async () => (await h.ask('GET', '/api/state')).json.traffic, find = async (link, way) => (await lanes()).filter(l => l.link === link && l.way === way).sort((a, b) => (a.what === 'live status') - (b.what === 'live status'))[0]
  const web = n => { const r = report(); r.tools[0].web = { asked: n, got: n, bytes: n * 100, what: 'web page' }; return r }
  await h.ask('GET', '/dl/emberjar-node-linux-x64', undefined, { token: null }); assert.deepEqual(brief([await find('other', 'down')]), ['other down 7 emberjar-node-linux-x64'], 'nobody knows yet whose')
  await h.ask('POST', '/api/report', web(1), { token }); assert.equal((await find(id, 'up')).what, 'live status'); assert.equal(await find(`web ${id}`, 'up'), undefined)
  await h.ask('POST', '/api/report', web(3), { token }); assert.deepEqual([(await find(`web ${id}`, 'down')).bytes, (await find(`web ${id}`, 'down')).what], [200, 'Claude: web page'])
  const talk = n => { const r = report(); r.tools[0].ai = { asked: n, got: n }; return r }
  await h.ask('POST', '/api/report', talk(1), { token }); assert.equal(await find(`ai ${id}`, 'up'), undefined); await h.ask('POST', '/api/report', talk(2), { token }); assert.deepEqual(brief([await find(`ai ${id}`, 'up'), await find(`ai ${id}`, 'down')]), [`ai ${id} up 0+ Claude: AI model`, `ai ${id} down 0+ Claude: AI model`])
  // A site: only when the engine really fetches something, by the name of its docs.
  const d = (await h.ask('POST', '/api/docs', { source: 'https://slow.example.com/', library: 'slow' })).json
  await till(async () => h.h.docs.reading().length === 1); assert.equal(await find('net', 'down'), undefined, 'reading alone moves nothing')
  h.h.engine.wire({ host: 'slow.example.com', ip: '1.2.3.4', down: 900, up: 100 }); assert.deepEqual(brief([await find('net', 'down')]), ['net down 900 slow docs']); await h.ask('DELETE', `/api/docs/${d.id}`)
  const zod = (await h.ask('POST', '/api/docs', { source: 'a/zod', library: 'zod' })).json; await till(async () => (await h.ask('GET', '/api/state')).json.docs.find(x => x.id === zod.id)?.state === 'ready')
  const tools = (await h.ask('POST', '/api/keys', { role: 'tools', name: 'x' })).json.token, call = (name, args) => h.ask('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { token: tools })
  await call('search_docs', { library: 'zod', query: 'my very own words' }); const down = await find(id, 'down'); assert.equal(down.what, 'zod docs'); assert.ok(down.bytes > 500)
  await call('fetch_page', { url: 'https://example.com/a' }); h.h.engine.wire({ host: 'example.com', ip: '1.2.3.4', down: 900, up: 100 }); assert.equal((await find('net', 'down')).what, 'web page')
  await h.ask('POST', '/mcp', { jsonrpc: '2.0', method: 'notifications/initialized' }, { token: tools }); assert.equal((await find(id, 'up')).what, 'connection')
  await h.ask('POST', '/api/lookup', { prompt: 'zod my very own words', deps: [{ name: 'zod', kind: 'npm' }] }, { token }); assert.match((await find(id, 'down')).what, /^zod docs$|^nothing fits$/)
  await h.ask('POST', '/api/lookup', { prompt: 'hello' }, { token }); assert.equal((await find(id, 'down')).what, 'nothing fits')
  assert.ok(!JSON.stringify(await lanes()).includes('very own'), 'nothing of what was asked')
  // The computer sees its own ways, and only with its own key.
  const near = await h.ask('GET', '/api/traffic', undefined, { token }); assert.deepEqual([...new Set(near.json.lanes.map(l => l.link))].sort(), ['net', 'pc']); assert.ok(!near.text.includes(id))
  assert.deepEqual([(await h.ask('GET', '/api/traffic')).status, (await h.ask('GET', '/api/traffic', undefined, { token: null })).status], [403, 401])
  await h.ask('DELETE', `/api/keys/${id}`); assert.ok(!(await lanes()).some(l => l.link.includes(id)))
})
