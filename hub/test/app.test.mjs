import assert from 'node:assert/strict'
import { createHash, createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { DEFAULTS, settingsFrom } from '../lib/app.mjs'
import { embedKeyOf, envOf } from '../lib/engine.mjs'
import { hub, NEW, report, till } from './kit.mjs'

const pair = async (h, name = 'PC', os = 'windows') => (await h.ask('POST', '/api/pair', { code: (await h.ask('POST', '/api/code', {})).json.code, name, os }, { token: null })).json.token

test('a computer is paired, reports and shows; taken away, it is out', async t => {
  const h = await hub(t), pc = await pair(h)
  assert.equal((await h.ask('POST', '/api/report', report(), { token: pc })).status, 204)
  let s = (await h.ask('GET', '/api/state')).json
  assert.deepEqual([s.computers[0].name, s.computers[0].online, s.computers[0].tools[0].state, s.engine], ['PC', true, 'working', 'ready'])
  assert.ok(!JSON.stringify(s).includes('hash'))
  assert.equal((await h.ask('POST', '/api/report', { v: 9 }, { token: pc })).status, 400)
  assert.equal((await h.ask('POST', '/api/pair', { code: 'AAAA-AAAA-AAAA' }, { token: null })).status, 403)
  await pair(h); s = (await h.ask('GET', '/api/state')).json; assert.equal(s.computers.length, 1, 'paired anew it is not there twice'); assert.equal(s.computers[0].online, false)
  s = (await h.ask('DELETE', `/api/keys/${s.computers[0].id}`)).json; assert.equal(s.computers.length, 0)
  assert.equal((await h.ask('POST', '/api/report', report(), { token: pc })).status, 401)
})
test('a hub that moved proves itself to its computers, for the address it was reached at', async t => {
  const h = await hub(t), token = await pair(h), [, id, secret] = /^ej_(\w{12})_(.+)$/.exec(token), nonce = 'ab'.repeat(16)
  const ask = (body, headers) => h.ask('POST', '/api/prove', body, { token: null, headers })
  const want = at => createHmac('sha256', createHash('sha256').update(secret).digest('hex')).update(`emberjar-hub\n${nonce}\n${at}`).digest('hex')
  const said = await ask({ id, nonce })
  assert.deepEqual([said.status, said.json.proof, said.json.https], [200, want(new URL(h.url).host), undefined])
  assert.ok(!said.text.includes(secret))
  const admin = /^ej_(\w{12})_/.exec(h.admin)[1]
  for (const bad of [{}, { id }, { id, nonce: 'x' }, { id: '../../x', nonce }, { id: 'f'.repeat(12), nonce }, { id: admin, nonce }, { id: [id], nonce: 7 }]) assert.equal((await ask(bad)).status, 404, JSON.stringify(bad))
  // What the tray app and the program without it work out (Finder.Proof), so that both keep to the same.
  assert.equal(createHmac('sha256', createHash('sha256').update('se_cret').digest('hex')).update('emberjar-hub\n' + 'ab'.repeat(16) + '\n192.168.1.95:8420').digest('hex'), '732b219261a4ea6432066afdf360be1b5bb9585922bd0dd051d649d4af01c65b')
})
test('each key opens only its own door', async t => {
  const h = await hub(t), pc = await pair(h), tools = (await h.ask('POST', '/api/keys', { role: 'tools', name: 'x' })).json.token
  for (const [m, p] of [['GET', '/api/state'], ['GET', '/api/events'], ['GET', '/api/presets'], ['GET', '/api/search?q=x'], ['POST', '/api/code'], ['POST', '/api/keys'], ['POST', '/api/docs'], ['POST', '/api/upload?name=a.md'], ['PUT', '/api/settings'], ['POST', '/api/update'], ['DELETE', '/api/docs/0123456789abcdef']])
    for (const [token, want] of [[null, 401], ['ej_x', 401], [pc, 403], [tools, 403]]) assert.equal((await h.ask(m, p, m === 'GET' ? undefined : {}, { token })).status, want, `${m} ${p}`)
  assert.deepEqual([(await h.ask('POST', '/mcp', {}, { token: null })).status, (await h.ask('POST', '/mcp', {}, { token: pc })).status, (await h.ask('POST', '/api/report', report(), { token: tools })).status, (await h.ask('POST', '/api/report', report())).status], [401, 403, 403, 403])
  assert.equal((await h.ask('POST', '/mcp', {}, { headers: { authorization: '', cookie: `emberjar=${h.admin}` } })).status, 400, 'the page itself may ask it')
  assert.equal((await h.ask('POST', '/api/keys', { role: 'computer' })).status, 400)
})
test('signing in and out; the cookie is of no use to other pages', async t => {
  const h = await hub(t), pc = await pair(h), r = await h.ask('POST', '/api/login', { key: h.admin }, { token: null }), cookie = r.headers.get('set-cookie')
  assert.match(cookie, /HttpOnly; SameSite=Strict/); assert.doesNotMatch(cookie, /Secure/)
  const as = headers => h.ask('GET', '/api/state', undefined, { token: null, headers: { cookie: cookie.split(';')[0], ...headers } })
  assert.equal((await as({})).status, 200); assert.equal((await as({ origin: h.url })).status, 200)
  for (const origin of ['http://evil.example', 'null']) assert.equal((await as({ origin })).status, 403)
  assert.equal((await h.ask('POST', '/api/login', { key: pc }, { token: null })).status, 401); assert.match((await h.ask('POST', '/api/logout', {}, { token: null })).headers.get('set-cookie'), /Max-Age=0/)
  await h.ask('PUT', '/api/settings', { publicUrl: 'https://jar.example/' }); assert.match((await h.ask('POST', '/api/login', { key: h.admin }, { token: null })).headers.get('set-cookie'), /; Secure/)
  assert.equal((await as({ origin: 'https://jar.example' })).status, 200)
})
test('the page is served with nothing foreign allowed in it', async t => {
  const h = await hub(t)
  for (const p of ['/', '/app.js', '/view.js', '/help.js', '/shots/live.webp', '/style.css', '/icon.svg', '/manifest.json']) { const r = await h.ask('GET', p, undefined, { token: null }); assert.equal(r.status, 200, p); assert.match(r.headers.get('content-security-policy'), /default-src 'none'/) }
  assert.deepEqual((await h.ask('GET', '/healthz', undefined, { token: null })).json, { ok: true, version: h.version, engine: 'ready' })
  for (const p of ['/package.json', '/../package.json', '/api/nothing', '/api/keys/abc']) assert.equal((await h.ask('GET', p)).status, 404, p)
})
test('the page hears of what changes, until its key is taken away', async t => {
  const h = await hub(t), pc = await pair(h), key = h.keys.make('admin', 'second'), stop = new AbortController()
  const r = await fetch(`${h.url}/api/events`, { headers: { authorization: `Bearer ${key.token}` }, signal: stop.signal }); assert.equal(r.headers.get('content-type'), 'text/event-stream')
  let got = '', isOver = false; (async () => { const d = new TextDecoder(); try { for await (const p of r.body) got += d.decode(p) } catch { /* stopped */ } isOver = true })()
  await till(() => got.includes('"computers"')); await h.ask('POST', '/api/report', report('waiting'), { token: pc }); await till(() => got.includes('"waiting"'))
  await h.ask('DELETE', `/api/keys/${key.id}`); await till(() => isOver); stop.abort()
})
test('docs, from adding to taking away', async t => {
  const h = await hub(t), d = (await h.ask('POST', '/api/docs', { source: 'a/b' })).json
  const doc = async () => (await h.ask('GET', '/api/state')).json.docs.find(x => x.id === d.id)
  await till(async () => (await doc()).state === 'ready')
  const hits = (await h.ask('GET', '/api/search?q=x&library=a/b')).json; assert.equal(hits[0].url, 'https://docs.example.com/a/b/one')
  assert.equal((await h.ask('PATCH', `/api/docs/${d.id}`, { every: 30 })).json.docs[0].every, 30); assert.equal((await h.ask('PATCH', `/api/docs/${d.id}`, { every: 5 })).status, 404); assert.equal((await h.ask('PATCH', '/api/docs', { every: 1 })).json.docs[0].every, 1); assert.equal((await h.ask('PATCH', '/api/docs', { every: 5 })).status, 400)
  await h.ask('POST', `/api/docs/${d.id}/refresh`); await till(async () => (await doc()).state === 'ready'); assert.ok((await h.engine()).asked.some(a => a.name === 'refresh_version'))
  assert.equal((await h.ask('DELETE', `/api/docs/${d.id}`)).json.docs.length, 0); assert.equal((await h.ask('DELETE', `/api/docs/${d.id}`)).status, 404)
  assert.deepEqual((await h.ask('POST', '/api/upload?name=notes.md', Buffer.from('# hi'))).json, { source: 'upload:notes.md' }); assert.equal((await h.ask('POST', '/api/upload', 'x')).status, 400)
  assert.match((await h.ask('POST', '/api/docs', { source: 'two words' })).json.error, /Not a source/); assert.equal((await h.ask('GET', '/api/search?q=x&library=none')).status, 400); assert.equal((await h.ask('GET', '/api/presets')).status, 400)
  assert.ok(h.said.some(l => l.startsWith('GET /api/presets')))
})
test('MCP over the net', async t => {
  const h = await hub(t), tools = (await h.ask('POST', '/api/keys', { role: 'tools' })).json.token, mcp = (body, headers = {}) => h.ask('POST', '/mcp', body, { token: tools, headers })
  assert.equal((await mcp({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })).json.result.serverInfo.name, 'emberjar')
  const n = await mcp({ jsonrpc: '2.0', method: 'notifications/initialized' }); assert.deepEqual([n.status, n.text], [202, ''])
  assert.equal((await mcp({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { _meta: NEW } }, { 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'tools/list' })).json.result.resultType, 'complete')
  for (const m of ['GET', 'DELETE']) assert.equal((await h.ask(m, '/mcp', undefined, { token: tools })).status, 405)
  assert.equal((await mcp('{')).json.error.code, -32700); assert.equal((await mcp('x'.repeat(1 << 21))).status, 413); assert.equal((await mcp({}, { origin: 'http://evil.example' })).status, 403)
  await mcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'agent_status' } }); assert.equal((await h.ask('GET', '/api/state')).json.log[0].tool, 'agent_status')
})
test('install lines carry the address, the code and the checksum, and nothing that was smuggled in', async t => {
  const h = await hub(t, { programs: { 'LiveStatusTray.exe': 'tray', 'emberjar-node-linux-x64': 'linux' }, answers: { 'https://api.github.com/': 500 } }), { code, lines } = (await h.ask('POST', '/api/code', {})).json, get = (p, headers) => h.ask('GET', p, undefined, { token: null, headers })
  assert.ok(lines.tray.includes(`${h.url}/install.ps1?code=${code}`) && lines.node.includes('app=node') && lines.linux.startsWith('curl'))
  const ps = (await get(`/install.ps1?code=${code}`)).text; assert.ok(ps.includes(`$Hub = '${h.url}'; $Code = '${code}'; $App = 'tray'`)); assert.match(ps, /\$Sha256 = '[0-9a-f]{64}'/); assert.doesNotMatch(ps, /__[A-Z0-9]+__/)
  assert.match((await get(`/install.ps1?code=${code}&app=node`)).text, /\$App = 'node'; \$Sha256 = ''/)
  const sh = (await get(`/install.sh?code=${code}`)).text; assert.match(sh, /x64; SHA='[0-9a-f]{64}'/); assert.match(sh, /arm64; SHA=''/)
  for (const bad of ['', "x'; rm -rf ~; '", 'aaaa-aaaa-aaaa']) { const r = await get(`/install.sh?code=${encodeURIComponent(bad)}`); assert.equal(r.status, 400); assert.doesNotMatch(r.text, /rm -rf/) }
  assert.equal((await get('/dl/LiveStatusTray.exe')).text, 'tray'); assert.equal((await get('/dl/other')).status, 404)
  await h.ask('PUT', '/api/settings', { publicUrl: 'https://jar.example' }); assert.ok((await get(`/install.sh?code=${code}`)).text.includes("HUB='https://jar.example'"))
})
test('a host name that is none is refused', async t => {
  const h = await hub(t), { request } = await import('node:http'), { port } = new URL(h.url)
  const status = await new Promise(r => request({ port, host: '127.0.0.1', path: '/install.sh?code=AAAA-AAAA-AAAA', headers: { host: "x';id;'" } }, a => { a.resume(); r(a.statusCode) }).end())
  assert.equal(status, 400)
})
test('settings: kept, looked at first, secrets never told; the engine starts anew where they concern it', async t => {
  const h = await hub(t, { answers: { 'https://api.github.com/': [] } })
  const s = (await h.ask('PUT', '/api/settings', { embedUrl: 'http://ollama:11434/v1', embedModel: 'nomic', embedKey: 'SECRET1', allowedHosts: ['*.lan'], onlyAllowed: true, autoUpdate: false })).json
  assert.deepEqual([s.settings.embedKey, s.settings.githubToken, s.settings.embedModel], [true, false, 'nomic']); assert.ok(!JSON.stringify(s).includes('SECRET1')); assert.ok(readFileSync(join(h.data, 'settings.json'), 'utf8').includes('SECRET1'))
  await till(async () => { try { return (await h.engine()).env.DOCS_MCP_EMBEDDING_MODEL === 'nomic' } catch { return false } })
  const { env } = await h.engine(); assert.deepEqual([env.OPENAI_API_BASE, env.DOCS_MCP_SCRAPER_SECURITY_NETWORK_MODE, env.DOCS_MCP_TELEMETRY], ['http://ollama:11434/v1', 'allowlist', 'false'])
  assert.equal((await h.ask('PUT', '/api/settings', { odd: 1 })).status, 400)
  assert.equal((await h.ask('POST', '/api/update', {})).status, 202); await till(async () => (await h.ask('GET', '/api/state')).json.update.word === 'Up to date')
  for (const bad of [{ constructor: 1 }, { autoUpdate: 'yes' }, { publicUrl: 'jar' }, { embedModel: 'x' }, { allowedHosts: 'x' }, { allowedHosts: ['a b'] }, { githubToken: 'x'.repeat(501) }]) assert.throws(() => settingsFrom(DEFAULTS, bad))
  assert.deepEqual(settingsFrom(DEFAULTS, null), DEFAULTS)
})
test('the engine gets only what it needs, and comes back when it ends', async t => {
  const env = envOf({ githubToken: 'g', embedModel: 'm', embedUrl: 'u' }, 'at', { PATH: 'p', MY_SECRET: 'x' }); assert.deepEqual([env.PATH, env.MY_SECRET, env.GITHUB_TOKEN, env.OPENAI_API_KEY], ['p', undefined, 'g', 'none']); assert.equal(envOf({}, 'at', {}).DOCS_MCP_EMBEDDING_MODEL, undefined)
  // Where a model of the person's own servers is taken, their key goes along, and to no other server.
  const own = { embedModel: 'm', embedUrl: 'http://a:1/v1', modelUrls: ['http://a:1'], modelKey: 'mk' }; assert.equal(envOf(own, 'at', {}).OPENAI_API_KEY, 'mk'); assert.equal(envOf({ ...own, embedKey: 'ek' }, 'at', {}).OPENAI_API_KEY, 'ek'); assert.equal(envOf({ ...own, embedUrl: 'http://b:1/v1' }, 'at', {}).OPENAI_API_KEY, 'none'); assert.equal(embedKeyOf({}), ''); assert.equal(embedKeyOf({ embedModel: 'm', modelUrls: [''], modelKey: 'x' }), 'x')
  const h = await hub(t), engine = h.h.engine
  await assert.rejects(engine.call('get_job_info', { jobId: 'x' }), /Job not found/)
  await fetch(`http://127.0.0.1:${h.enginePort}/die`).catch(() => {})
  await till(() => engine.state !== 'ready'); await assert.rejects(engine.call('x'), /still starting/); await till(() => engine.state === 'ready'); assert.ok(h.said.some(l => l.includes('ended (7)')))
  const said = async r => { engine.fetch = async () => r; try { await engine.ask('x') } catch (e) { return e.message } }
  assert.equal(await said(Response.json({ error: { message: 'odd' } })), 'odd'); assert.match(await said(Response.json({}, { status: 500 })), /answered 500/)
  engine.fetch = async () => Response.json({ result: { isError: true } }); await assert.rejects(engine.call('x'), /could not do that/)
})
test('a program that can not be started is said, not fatal', async t => {
  const { Engine } = await import('../lib/engine.mjs'), said = [], e = new Engine({ folder: '.', settings: () => ({}), port: 1, command: ['no-such-program-here'], log: l => said.push(l), pause: 5 })
  e.start(); await till(() => said.length > 0); await e.stop(); assert.match(said[0], /ENOENT/); assert.equal(e.state, 'stopped')
})
