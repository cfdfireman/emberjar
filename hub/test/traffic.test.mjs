import assert from 'node:assert/strict'
import test from 'node:test'
import { asked, FLOWS, Traffic } from '../lib/traffic.mjs'
import { hub, report, till } from './kit.mjs'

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
test('what comes from the internet is counted and handed on as it is', async () => {
  const t = new Traffic(), get = t.counted(async (url, o) => url.endsWith('none') ? new Response(null, { status: 204 }) : url.endsWith('gone') ? new Response('no', { status: 404, headers: { 'x-a': 'b' } }) : new Response(o?.body ?? 'hello'))
  assert.equal(await (await get('https://registry.npmjs.org/zod')).text(), 'hello')
  assert.equal(await (await get('https://docs.example.com/', { body: 'given' })).text(), 'given')
  assert.deepEqual(brief(t.view()), ['net up 60 docs.example.com', 'net down 10 docs.example.com'])
  const gone = await get('https://pypi.org/gone'); assert.deepEqual([gone.status, gone.headers.get('x-a'), gone.ok], [404, 'b', false])
  assert.equal((await get('https://pypi.org/none')).status, 204)
  await assert.rejects(new Traffic().counted(async () => { throw new Error('no net') })('https://github.com/x'), /no net/)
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
  const lanes = async () => (await h.ask('GET', '/api/state')).json.traffic, find = async (link, way) => (await lanes()).find(l => l.link === link && l.way === way)
  const web = n => { const r = report(); r.tools[0].web = { asked: n, got: n, bytes: n * 100, what: 'web page' }; return r }
  await h.ask('GET', '/dl/emberjar-node-linux-x64', undefined, { token: null }); assert.deepEqual(brief([await find('other', 'down')]), ['other down 7 emberjar-node-linux-x64'], 'nobody knows yet whose')
  await h.ask('POST', '/api/report', web(1), { token }); assert.equal((await find(id, 'up')).what, 'live status'); assert.equal(await find(`web ${id}`, 'up'), undefined)
  await h.ask('POST', '/api/report', web(3), { token }); assert.deepEqual([(await find(`web ${id}`, 'down')).bytes, (await find(`web ${id}`, 'down')).what], [200, 'Claude: web page'])
  // A site: the engine fetches it, and nobody can tell how much.
  const d = (await h.ask('POST', '/api/docs', { source: 'https://slow.example.com/', library: 'slow' })).json
  await till(async () => (await find('net', 'down'))?.what === 'slow docs'); assert.equal((await find('net', 'down')).isPart, true)
  const first = (await find('net', 'down')).at; await till(async () => (await find('net', 'down')).at > first); await h.ask('DELETE', `/api/docs/${d.id}`)
  const zod = (await h.ask('POST', '/api/docs', { source: 'a/zod', library: 'zod' })).json; await till(async () => (await h.ask('GET', '/api/state')).json.docs.find(x => x.id === zod.id)?.state === 'ready')
  const tools = (await h.ask('POST', '/api/keys', { role: 'tools', name: 'x' })).json.token, call = (name, args) => h.ask('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { token: tools })
  await call('search_docs', { library: 'zod', query: 'my very own words' }); const down = await find(id, 'down'); assert.equal(down.what, 'zod docs'); assert.ok(down.bytes > 500)
  await call('fetch_page', { url: 'https://example.com/a' }); assert.equal((await find('net', 'down')).what, 'web page')
  await h.ask('POST', '/mcp', { jsonrpc: '2.0', method: 'notifications/initialized' }, { token: tools }); assert.equal((await find(id, 'up')).what, 'connection')
  await h.ask('POST', '/api/lookup', { prompt: 'zod my very own words', deps: [{ name: 'zod', kind: 'npm' }] }, { token }); assert.match((await find(id, 'down')).what, /^zod docs$|^no docs fit$/)
  await h.ask('POST', '/api/lookup', { prompt: 'hello' }, { token }); assert.equal((await find(id, 'down')).what, 'no docs fit')
  assert.ok(!JSON.stringify(await lanes()).includes('very own'), 'nothing of what was asked')
  // The computer sees its own ways, and only with its own key.
  const near = await h.ask('GET', '/api/traffic', undefined, { token }); assert.deepEqual([...new Set(near.json.lanes.map(l => l.link))].sort(), ['net', 'pc']); assert.ok(!near.text.includes(id))
  assert.deepEqual([(await h.ask('GET', '/api/traffic')).status, (await h.ask('GET', '/api/traffic', undefined, { token: null })).status], [403, 401])
  await h.ask('DELETE', `/api/keys/${id}`); assert.ok(!(await lanes()).some(l => l.link.includes(id)))
})
