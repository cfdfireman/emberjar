import assert from 'node:assert/strict'
import test from 'node:test'
import { FEWER, INSTRUCTIONS, Mcp, TOOLS, wrong } from '../lib/mcp.mjs'
import { NEW } from './kit.mjs'

const calls = []
const noted = []
const mcp = new Mcp({ note: e => noted.push(e), version: '1.0.0', computers: () => ['pc'], status: { words: (a, pcs) => `status ${JSON.stringify(a)} ${pcs}` }, engine: { call: async (n, a) => `${n} ${a.url}` },
  docs: { search: async a => { calls.push(a); if (a.query === 'boom') throw new Error('odd'); return a.query === 'none' ? [] : [{ library: 'react', version: '18', url: 'u1', text: 't1' }, { library: 'vue', version: '', url: 'u2', text: 't2' }] }, page: async (...a) => `page ${a.join()}`, add: async a => ({ library: a.source, version: a.version ?? '', url: '', kind: 'npm' }),
    list: () => [{ library: 'react', version: '18', state: 'ready' }, { library: 'a', version: '', state: 'reading' }, { library: 'b', version: '', state: 'failed', error: 'no' }] } })
const who = { name: 'me' }
const old = (method, params, head = {}, id = 1) => mcp.handle(head, { jsonrpc: '2.0', id, method, params }, who)
const now = (method, params = {}, head = {}) => mcp.handle({ 'mcp-protocol-version': '2026-07-28', 'mcp-method': method, ...(params.name && { 'mcp-name': params.name }), ...head }, { jsonrpc: '2.0', id: 1, method, params: { _meta: NEW, ...params } }, who)
const call = async (name, args) => (await old('tools/call', { name, arguments: args })).body.result

test('older tools: they open with initialize and get the version they asked for, or the newest there is for them', async () => {
  for (const [v, got] of [['2025-06-18', '2025-06-18'], ['2025-03-26', '2025-03-26'], ['2025-11-25', '2025-11-25'], ['1999-01-01', '2025-11-25']]) assert.equal((await old('initialize', { protocolVersion: v })).body.result.protocolVersion, got)
  const r = (await old('tools/list')).body.result; assert.deepEqual(Object.keys(r), ['tools'])
  assert.deepEqual((await old('ping')).body.result, {})
  assert.equal((await old('tools/list', {}, { 'mcp-protocol-version': '2025-06-18' })).status, 200)
  assert.equal((await old('tools/list', {}, { 'mcp-protocol-version': '1999-01-01' })).status, 400)
  assert.deepEqual([(await old('resources/list')).status, (await old('resources/list')).body.error.code], [200, -32601])
  assert.equal((await old('tools/call', { name: 'rm' })).body.error.code, -32602)
})
test('2026-07-28: every answer has what that version wants', async () => {
  const d = (await now('server/discover')).body.result
  assert.deepEqual([d.resultType, d.supportedVersions, d.cacheScope, d._meta['io.modelcontextprotocol/serverInfo'].name], ['complete', ['2026-07-28'], 'private', 'emberjar'])
  const l = (await now('tools/list')).body.result; assert.ok(l.ttlMs > 0 && l.cacheScope && l.resultType && l.tools.length === TOOLS.length)
  const c = (await now('tools/call', { name: 'list_docs' })).body.result; assert.equal(c.resultType, 'complete'); assert.equal(c.ttlMs, undefined)
})
test('2026-07-28: what does not fit together is refused with the right code', async () => {
  const code = async p => { const { status, body } = await p; return [status, body.error.code] }
  assert.deepEqual(await code(now('tools/list', {}, { 'mcp-protocol-version': '2025-06-18' })), [400, -32020])
  assert.deepEqual(await code(now('tools/list', {}, { 'mcp-method': 'ping' })), [400, -32020])
  assert.deepEqual(await code(now('tools/call', { name: 'list_docs' }, { 'mcp-name': 'x' })), [400, -32020])
  assert.deepEqual(await code(now('tools/list', { _meta: {} })), [400, -32602]); assert.deepEqual(await code(now('tools/list', { _meta: { ...NEW, 'io.modelcontextprotocol/clientCapabilities': null } })), [400, -32602])
  const v = await now('tools/list', { _meta: { ...NEW, 'io.modelcontextprotocol/protocolVersion': '2099-01-01' } }, { 'mcp-protocol-version': '2099-01-01' }); assert.deepEqual([v.status, v.body.error.code, v.body.error.data], [400, -32022, { supported: ['2026-07-28'], requested: '2099-01-01' }])
  assert.deepEqual(await code(now('resources/list')), [404, -32601]); assert.deepEqual(await code(now('initialize')), [404, -32601]); assert.deepEqual(await code(now('tools/call', { name: 'rm' })), [400, -32602])
})
test('messages that ask nothing get no answer, and what is no message is refused', async () => {
  const h = m => mcp.handle({}, m, who)
  assert.deepEqual(await h({ jsonrpc: '2.0', method: 'notifications/initialized' }), { status: 202 }); assert.deepEqual(await h({ jsonrpc: '2.0', id: 1, result: {} }), { status: 202 })
  for (const m of [null, 'x', [], {}, { jsonrpc: '2.0', id: 1 }, { jsonrpc: '2.0', id: {}, method: 'ping' }]) assert.equal((await h(m)).status, 400)
})
test('what each tool does', async () => {
  const say = async (n, a) => (await call(n, a)).content[0].text
  assert.equal(await say('search_docs', { query: 'q', max_chars: 900, exclude: ['x'] }), '## react 18\nu1\n\nt1\n\n---\n\n## vue\nu2\n\nt2'); assert.deepEqual([calls.at(-1).maxChars, calls.at(-1).exclude], [900, ['x']])
  assert.match(await say('search_docs', { query: 'none' }), /Nothing was found/)
  assert.equal(await say('read_page', { library: 'r', url: 'u' }), 'page r,u,,20000,')
  assert.equal(await say('list_docs'), 'react 18\na (being read)\nb (failed: no)')
  assert.match(await say('add_docs', { source: 'zod', version: '4' }), /^Reading zod 4 from npm/)
  assert.equal(await say('fetch_page', { url: 'https://x.example' }), 'fetch_url https://x.example')
  assert.equal(await say('agent_status', { all: true }), 'status {"all":true} pc')
  const bad = await call('fetch_page', { url: 'file:///etc/passwd' }); assert.deepEqual([bad.isError, /Only web/.test(bad.content[0].text)], [true, true])
  assert.equal((await call('search_docs', { query: 'boom' })).isError, true); assert.match((await call('search_docs', {})).content[0].text, /query is missing/)
  assert.deepEqual([noted.at(-1).ok, noted.at(-2).about, noted.at(-2).who], [false, 'boom', 'me'])
  const none = new Mcp({ docs: { list: () => [] } }); assert.match(await none.run('list_docs', {}), /empty/)
})
test('a library an agent looks for and that is not there is read in for the next time', async () => {
  const added = [], asked = []; let may = true, list = [], fails = false, isMissing = true
  const m = new Mcp({ mayAdd: () => may, docs: { list: () => list, add: async a => { if (fails) throw new Error('nothing by that name'); added.push(a); return { url: 'https://home.example/', kind: 'web' } }, search: async a => { asked.push(a.library); throw Object.assign(new Error('not there'), { isMissing }) } } })
  const look = library => m.run('search_docs', { query: 'q', library })
  assert.match(await look(' Zod '), /^Zod was not in the library. Its docs are being read in now from https:\/\/home.example\//); assert.match(await look('@tanstack/query'), /being read in/)
  assert.deepEqual(added, [{ source: 'Zod', library: 'Zod' }, { source: '@tanstack/query', library: '@tanstack/query' }])
  await look('pypi:httpx'); assert.deepEqual([added.pop(), asked.at(-1)], [{ source: 'pypi:httpx', library: 'httpx' }, 'httpx'])
  // Not an address, not where that is off or enough is being read, and not where the search failed for another reason.
  for (const odd of ['https://x.example/', 'owner/repo', 'two words', 'npm:', '']) await assert.rejects(look(odd), /^Error: not there/)
  may = false; await assert.rejects(look('zod'), /not there/); may = true
  list = [1, 2, 3].map(() => ({ state: 'reading' })); await assert.rejects(look('zod'), /not there/); list = []
  isMissing = false; await assert.rejects(look('zod'), /not there/); isMissing = true
  fails = true; await assert.rejects(look('zodd'), /zodd is not in the library, and could not be added by itself: nothing by that name/)
  assert.equal(added.length, 2)
  assert.equal((await assert.rejects(new Mcp({ docs: m.docs }).run('search_docs', { query: 'q', library: 'zod' }))), undefined)
})
test('what is given to a tool is looked at first', () => {
  const of = name => TOOLS.find(t => t.name === name).inputSchema, s = of('search_docs')
  for (const [a, why] of [[null, /object/], [[], /object/], [{}, /missing/], [{ query: 1 }, /text/], [{ query: 'x', odd: 1 }, /not known/], [{ query: 'x', constructor: 1 }, /not known/], [{ query: 'x', limit: 0 }, /from 1/], [{ query: 'x', limit: 11 }, /to 10/], [{ query: 'x', limit: 1.5 }, /integer/], [{ query: 'x', exclude: [1] }, /at most 15/], [{ query: 'x'.repeat(2001) }, /2000/]]) assert.match(wrong(s, a), why)
  assert.equal(wrong(s, { query: 'x', limit: 3, exclude: ['a'] }), null); assert.match(wrong(of('agent_status'), { all: 'yes' }), /boolean/)
})
test('a list of objects is looked at too, and what is wrong is told with its number, its key and the field', () => {
  const { inputSchema: s } = TOOLS.find(t => t.name === 'plan_tasks'), one = { key: 'api', title: 'a', text: 'b' }, of = (...tasks) => wrong(s, { title: 't', tasks })
  assert.equal(of(one, { ...one, key: 'page', after: ['api'], files: ['x'], to: 'Codex', review: true }), null)
  for (const [bad, why] of [[of(), /^tasks must be a list of 1 to 20$/], [of(...Array(21).fill(one)), /^tasks must be a list of 1 to 20$/], [wrong(s, { tasks: 'x' }), /^tasks must be a list/], [of(one, { key: 'page', title: 'a' }), /^tasks 2 \(page\): text is missing$/], [of({ title: 'a' }), /^tasks 1: key is missing$/], [of('x'), /^tasks 1: .*object/], [of(null), /^tasks 1: .*object/],
    [of({ ...one, odd: 1 }), /^tasks 1 \(api\): odd is not known$/], [of({ ...one, after: 'x' }), /\(api\): after must be at most 50 texts/], [of({ ...one, after: [5] }), /at most 50 texts/], [of({ ...one, review: 'yes' }), /review must be of the type boolean/], [of({ ...one, title: 'x'.repeat(301) }), /title must be a text of at most 300/]]) assert.match(bad, why)
})
test('the first 512 characters of the instructions, where some tools stop, are only about looking things up', () => {
  assert.doesNotMatch(INSTRUCTIONS.slice(0, 512), /task from|plan_tasks/); assert.match(INSTRUCTIONS, /call leave_handoff[^\n]+\n[^\n]+plan_tasks, list_tasks, take_task, update_task and review_task/); assert.ok(!FEWER.some(t => /_tasks?$/.test(t.name)), 'too much for a small model')
})
