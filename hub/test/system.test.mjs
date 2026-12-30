// How busy the machines are, and what AI tools looked up past this hub.
import assert from 'node:assert/strict'
import { join } from 'node:path'
import test from 'node:test'
import { Activity, WEB } from '../lib/activity.mjs'
import { Mcp } from '../lib/mcp.mjs'
import { looksOf } from '../lib/status.mjs'
import { machine, System } from '../lib/system.mjs'
import { folder, hub, report } from './kit.mjs'

test('of a computer only numbers that make sense are taken', () => {
  assert.equal(machine(null), null); assert.equal(machine('x'), null)
  assert.deepEqual(machine({ cpu: 250.4, used: 9, memory: 5, filled: -1, disk: 7 }), { cpu: 100, memory: { used: 5, all: 5 }, disk: { used: 0, all: 7 } })
  assert.deepEqual(machine({ cpu: 'x', used: 1, memory: 0, disk: 'y' }), { cpu: null, memory: null, disk: null })
})
test('the server measures itself from one look to the next, and not more often than needed', () => {
  let now = 0, idle = 100, busy = 100; const cores = () => [{ times: { user: busy, nice: 0, sys: 0, idle, irq: 0 } }]
  const s = new System({ folder: '.', now: () => now, cores, total: () => 100, free: () => 25, disk: () => ({ blocks: 10, bfree: 4, bavail: 3, bsize: 2 }) })
  assert.deepEqual(s.view(), { cpu: null, memory: { used: 75, all: 100 }, disk: { used: 12, all: 18 } }, 'nothing has passed yet')
  now = 1000; idle = 130; busy = 110; assert.equal(s.view().cpu, null, 'too soon'); now = 3000; assert.equal(s.view().cpu, 25); now = 6000; assert.equal(s.view().cpu, 25, 'nothing passed: what it was')
  s.disk = () => { throw new Error('no') }; now = 9000; assert.equal(s.view().disk, null); assert.ok(new System({ folder: '.' }).view().memory.all > 0)
})
const look = (id, at, more) => ({ id, at, by: 'Claude', what: 'q', to: 'x.example', why: 'w', ...more })
test('lookups past the hub: each once, the last first, none from before', t => {
  assert.deepEqual(looksOf({ webs: [look('b', 2), look('a', 1), look('', 1), look('c', 0), look('d', 3, { what: '' }), null] }).map(l => l.id), ['a', 'b']); assert.deepEqual(looksOf({ webs: 'x' }), []); assert.equal(looksOf({ webs: Array(99).fill(look('a', 1)) }).length, 40)
  const path = join(folder(t), 'a.json'), a = new Activity({ path }), at = Date.now() + 10
  assert.equal(a.told('PC', [look('old', 5), look('a', at), look('b', at + 1)]), 2); assert.equal(a.told('PC', [look('a', at), look('b', at + 1)]), 0)
  assert.deepEqual([a.all[0].id, a.all[0].who, a.all[0].tool, a.all[0].to], ['b', 'Claude, PC', WEB, 'x.example']); a.save()
  assert.equal(new Activity({ path }).from, at + 1); a.clear(at + 5); assert.equal(a.told('PC', [look('a', at)]), 0, 'deleted is deleted')
})
test('they come only once the owner asks for them, and only from then on', async t => {
  const h = await hub(t), pc = h.keys.make('computer', 'PC').token, send = webs => h.ask('POST', '/api/report', { ...report(), pc: { cpu: 5, used: 1, memory: 2 }, webs }, { token: pc }), log = async () => (await h.ask('GET', '/api/state')).json
  let r = await send([look('a', Date.now() + 1000)]); assert.deepEqual([r.headers.get('emberjar-wants'), (await log()).logged], [null, 0])
  await h.ask('PUT', '/api/settings', { webLog: true }); r = await send([look('early', Date.now() - 60_000), look('b', Date.now() + 1000)]); assert.equal(r.headers.get('emberjar-wants'), 'webs')
  const s = await log(); assert.deepEqual(s.log.map(l => l.id), ['b']); assert.deepEqual(s.computers[0].pc, { cpu: 5, memory: { used: 1, all: 2 }, disk: null }); assert.ok(s.system.memory.all > 0)
})
test('each lookup keeps the reason the tool gave, where it went and how much was found', async () => {
  const noted = [], docs = { list: () => [], search: async a => { if (a.library === 'new') throw Object.assign(new Error('no'), { isMissing: true }); return [{ library: 'react', version: '', url: 'u', text: 't' }] }, add: async a => a.source === 'dd' ? { kind: 'devdocs', library: 'dd', url: '' } : { kind: 'web', library: 'new', url: 'https://home.example/x' } }
  const m = new Mcp({ note: e => noted.push(e), mayAdd: () => true, docs, engine: { call: async () => 'page' } }), call = async (name, args) => { await m.handle({}, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { name: 'me' }); const { to, why, found, library } = noted.at(-1); return [to, why, found, library] }
  assert.deepEqual(await call('search_docs', { query: 'q', why: 'to build a form' }), ['', 'to build a form', 1, 'react']); assert.deepEqual(await call('search_docs', { query: 'q', library: 'new' }), ['home.example', '', undefined, 'new'])
  assert.equal((await call('fetch_page', { url: 'https://a.example/b' }))[0], 'a.example'); assert.equal((await call('fetch_page', { url: 'https://' }))[0], ''); assert.equal((await call('add_docs', { source: 'dd' }))[0], 'devdocs.io')
})
