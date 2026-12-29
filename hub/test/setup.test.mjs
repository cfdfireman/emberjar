import test from 'node:test'
import assert from 'node:assert/strict'
import { hub, folder } from './kit.mjs'
import { Keys } from '../lib/keys.mjs'
import { Setups } from '../lib/setup.mjs'
import { clean } from '../lib/status.mjs'

const pair = async (h, name = 'PC', os = 'windows') => (await h.ask('POST', '/api/pair', { code: (await h.ask('POST', '/api/code', {})).json.code, name, os }, { token: null })).json.token
const report = (setup = { may: true, docs: false, did: '', done: [], tools: [{ id: 'claude', name: 'Claude Code', on: false }] }) => ({ v: 1, app: 'tray 1', os: 'windows', tools: [], ...(setup && { setup }) })

test('setup: a wish is handed on until it is done, and not for ever', () => {
  let now = 0; const s = new Setups(() => now), did = did => ({ setup: { did } })
  assert.equal(s.next('a', did('')), null); assert.equal(s.isWaiting('a'), false)
  const id = s.ask('a', { tools: ['claude', 7, '../x', 'roo-insiders'], docs: 1, off: true })
  assert.equal(s.isWaiting('a'), true); assert.equal(s.next('a', { setup: null }), null, 'a program that can not do it')
  assert.deepEqual(s.next('a', did('')), { id, tools: ['claude', 'roo-insiders'], docs: false, off: true }); assert.equal(s.next('a', did('')).id, id, 'the answer may have been lost')
  assert.equal(s.next('a', did(id)), null); assert.equal(s.isWaiting('a'), false)
  s.ask('a'); assert.equal(s.next('a', did('')).tools, null, 'all'); now = 130_000; assert.equal(s.isWaiting('a'), false); assert.equal(s.next('a', did('')), null); assert.equal(s.asked.size, 0)
  s.ask('a'); s.forget('a'); assert.equal(s.isWaiting('a'), false)
})

test('setup: what a computer tells is cut to size', () => {
  assert.equal(clean(report(null)).setup, null); assert.equal(clean(report('x')).setup, null)
  assert.deepEqual(clean(report({ tools: 'x', done: 'y', docs: 'z', did: 5 })).setup, { may: false, docs: null, history: null, did: '', first: null, others: [], tools: [], done: [] })
  const s = clean(report({ may: true, docs: true, did: 'a'.repeat(99), first: true, others: ['zed', 5, ''], tools: Array(50).fill({ id: 'x', name: 'n'.repeat(99), on: 1 }), done: [null, { name: 'Codex', ok: true, word: 'connected' }] })).setup
  assert.deepEqual([s.tools.length, s.first, s.others], [40, true, ['zed']]); assert.equal(s.tools[0].name.length, 60); assert.equal(s.tools[0].on, false); assert.equal(s.did.length, 20); assert.deepEqual(s.done, [{ name: '', ok: false, word: '' }, { name: 'Codex', ok: true, word: 'connected' }])
})

test('setup: a key for each AI tool of a computer, kept while it is good, and gone with the computer', t => {
  const keys = new Keys(folder(t)), pc = keys.pair(keys.makeCode().code, 'PC'), other = keys.pair(keys.makeCode({ all: true }).code, 'Other')
  assert.equal(pc.all, false); assert.equal(other.all, true)
  for (const tool of [undefined, '', 'A B', '../x']) assert.equal(keys.connect(pc, { tool }), null)
  assert.equal(keys.connect(pc), null)
  const first = keys.connect(pc, { tool: 'claude', name: 'Claude Code' }), made = keys.check(first)
  assert.equal(made.role, 'tools'); assert.equal(made.name, 'PC: Claude Code'); assert.equal(made.of, pc.id)
  assert.equal(keys.connect(pc, { tool: 'claude', key: first }), first, 'the same one'); assert.equal(keys.check(keys.connect(pc, { tool: 'codex' })).name, 'PC: codex')
  const second = keys.connect(pc, { tool: 'claude', key: pc.token }); assert.notEqual(second, first); assert.equal(keys.check(first), null, 'a computer key is none for tools, and the old one is replaced')
  const again = keys.pair(keys.makeCode().code, 'PC'); assert.equal(keys.check(pc.token), null); assert.equal(keys.check(second).of, again.id, 'paired anew its tools stay connected')
  assert.equal(keys.connect(again, { tool: 'codex', off: true }), ''); assert.equal(keys.list().filter(k => k.of === again.id).length, 1)
  const theirs = keys.connect(other, { tool: 'claude' }); keys.revoke(again.id); assert.equal(keys.check(second), null); assert.ok(keys.check(theirs))
})

test('setup: from the page to the computer and back', async t => {
  const h = await hub(t), pc = await pair(h), id = pc.split('_')[1], tell = r => h.ask('POST', '/api/report', r, { token: pc }), wish = more => h.ask('POST', '/api/setup', { id, ...more })
  assert.equal((await wish()).status, 409, 'offline')
  await tell(report(null)); assert.match((await wish()).json.error, /too old/)
  assert.equal((await tell(report())).status, 204)
  assert.equal((await h.ask('POST', '/api/setup', { id }, { token: pc })).status, 403, 'only the person')
  assert.equal((await wish({ tools: ['claude'], docs: true })).status, 202)
  assert.equal((await h.ask('GET', '/api/state')).json.computers[0].isAsked, true)
  const { setup } = (await tell(report())).json; assert.deepEqual({ ...setup, id: '' }, { id: '', tools: ['claude'], docs: true, off: false })
  assert.equal((await h.ask('POST', '/api/connect', { tool: '?' }, { token: pc })).status, 400); assert.equal((await h.ask('POST', '/api/connect', { tool: 'claude' })).status, 403, 'only a computer')
  const { key } = (await h.ask('POST', '/api/connect', { tool: 'claude', name: 'Claude Code' }, { token: pc })).json
  const list = await h.ask('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' }, { token: key }); assert.equal(list.status, 200)
  assert.ok((await h.ask('GET', '/api/state')).json.traffic.some(l => l.link === id), 'what it asks counts for its computer')
  assert.equal((await tell(report({ may: true, docs: true, did: setup.id, done: [{ name: 'Claude Code', ok: true, word: 'connected' }], tools: [{ id: 'claude', name: 'Claude Code', on: true }] }))).status, 204)
  const c = (await h.ask('GET', '/api/state')).json.computers[0]; assert.equal(c.isAsked, false); assert.equal(c.setup.tools[0].on, true); assert.equal(c.setup.done[0].word, 'connected')
  await wish(); await h.ask('DELETE', `/api/keys/${id}`); assert.equal((await h.ask('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' }, { token: key })).status, 401)
})

test('setup: the line that does it all', async t => {
  const h = await hub(t), { code } = (await h.ask('POST', '/api/code', { all: true })).json
  const { token } = (await h.ask('POST', '/api/pair', { code, name: 'New', os: 'linux' }, { token: null })).json
  const { setup } = (await h.ask('POST', '/api/report', report(), { token })).json; assert.equal(setup.tools, null); assert.equal(setup.docs, true); assert.equal(setup.off, false)
})
