import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { NotSo, Vault } from '../lib/vault.mjs'
import { folder, hub } from './kit.mjs'

const V = 'a'.repeat(16), A = '1'.repeat(16), B = '2'.repeat(16), C = '3'.repeat(16), I = 'c'.repeat(16), J = 'd'.repeat(16)
const TOKEN = 'e'.repeat(64), RESCUE = { box: 'cmVzY3VlIGJveCBsb2NrZWQ=', check: createHash('sha256').update(TOKEN).digest('hex') }
const LOCKED = 'bG9ja2VkIGxvY2tlZCBsb2NrZWQ=', make = { do: 'make', vault: V, device: A, rescue: RESCUE }
const item = (more = {}) => ({ id: I, name: 'github-token', about: 'GitHub', env: 'GITHUB_TOKEN', only: ['gh'], changed: 5, box: LOCKED, ...more })
const as = (device, what, more = {}) => ({ do: what, vault: V, device, ...more })
const not = (v, who, m, words) => assert.throws(() => v.act(who, m), e => e instanceof NotSo && words.test(e.message))

test('the vault keeps what is locked, and gives it only to computers that were let in', t => {
  let now = 1000; const path = join(folder(t), 'vault.json'), v = new Vault({ path, now: () => now }); let told = 0; const deaf = v.listen(() => told++)
  assert.equal(v.view(), null); assert.deepEqual(v.give(A), { id: null, items: [], devices: [] }); assert.match(v.words(), /no credentials.*Never ask/s)
  not(v, 'PC', null, /nothing/); not(v, 'PC', as(A, 'put', { item: item() }), /not the vault/); not(v, 'PC', { ...make, rescue: null }, /no vault/); not(v, 'PC', { ...make, device: 'x' }, /no vault/)
  v.act('Desk', make); assert.equal(told, 1); not(v, 'Desk', make, /already/)
  v.act('Desk', as(A, 'put', { item: item() })); v.act('Desk', as(A, 'put', { item: item({ id: J, name: 'aws', only: [], about: '', env: 'AWS' }) }))
  assert.deepEqual(v.view().items.map(i => [i.name, 'box' in i, i.by]), [['aws', false, 'Desk'], ['github-token', false, 'Desk']])
  assert.equal(v.give(A).items[1].box, LOCKED); assert.equal(v.give(B).items[1].box, undefined); assert.equal(v.give(A).rescue, RESCUE.box); assert.equal(v.give(B).rescue, undefined)
  assert.doesNotMatch(JSON.stringify(v.view()), new RegExp(`${LOCKED}|${RESCUE.box}|${RESCUE.check}`)); assert.doesNotMatch(JSON.stringify(v.give(A)), new RegExp(RESCUE.check))
  // It is still there after a restart.
  assert.deepEqual(new Vault({ path, now: () => now }).give(A), v.give(A))
  deaf(); v.act('Desk', as(A, 'drop', { id: J })); assert.equal(told, 3); not(v, 'Desk', as(A, 'drop', { id: J }), /gone/); assert.equal(v.clear(), true); assert.equal(v.clear(), false); assert.equal(new Vault({ path }).view(), null)
})

test('a computer is let in by another one, and only for an hour after it asked', t => {
  let now = 1000; const v = new Vault({ path: join(folder(t), 'v.json'), now: () => now }); v.act('Desk', make)
  const ask = (d, more) => as(d, 'ask', { pub: 'cHVibGljIGtleSBvZiBpdA==', proof: 'cHJvb2YgcHJvb2YgcHJvb2Y=', ...more })
  not(v, 'Lap', ask(B, { pub: '<b>' }), /can not be let in/); not(v, 'Lap', ask(A), /already/)
  v.act('Lap', ask(B)); not(v, 'Lap', as(B, 'put', { item: item() }), /not been let in/); not(v, 'Lap', as(B, 'let', { id: B, wrap: LOCKED, by: LOCKED }), /not been let in/)
  assert.equal(v.give(A).devices[1].proof, 'cHJvb2YgcHJvb2YgcHJvb2Y='); not(v, 'Desk', as(A, 'let', { id: C, wrap: LOCKED, by: LOCKED }), /no longer asks/); not(v, 'Desk', as(A, 'let', { id: B, wrap: '', by: LOCKED }), /passed on/)
  v.act('Desk', as(A, 'let', { id: B, wrap: LOCKED, by: LOCKED })); const own = v.give(B).devices.find(d => d.id === B); assert.deepEqual([own.state, own.wrap, own.proof], ['in', LOCKED, undefined])
  assert.deepEqual(v.give(A).devices.find(d => d.id === B), { id: B, name: 'Lap', state: 'in' }); v.act('Lap', as(B, 'put', { item: item() }))
  v.act('Old', ask(C)); now += 3_600_000; assert.equal(v.view().devices.length, 2)
  for (let n = 0; n < 10; n++) v.act('x', ask(String(n).repeat(16).replace(/^[12]/, 'f'))); not(v, 'y', ask('ab'.repeat(8)), /Too many/)
  v.act('Lap', as(B, 'leave')); not(v, 'Lap', as(B, 'leave'), /not in/); assert.equal(v.give(B).items[0].box, undefined); not(v, 'Desk', as(A, 'dance'), /does not know/)
})

test('with the recovery code a computer that was set up anew gets back in', t => {
  const v = new Vault({ path: join(folder(t), 'v.json') }); v.act('Desk', make); v.act('Desk', as(A, 'put', { item: item() }))
  for (const token of ['f'.repeat(64), 'x', undefined]) not(v, 'New', as(B, 'back', { token }), /not right/)
  v.act('New', as(B, 'back', { token: TOKEN })); assert.equal(v.give(B).items[0].box, LOCKED)
  not(v, 'New', as(B, 'rescue', { rescue: { box: LOCKED, check: 'x' } }), /no recovery code/)
  const next = 'b'.repeat(64); v.act('New', as(B, 'rescue', { rescue: { box: LOCKED, check: createHash('sha256').update(next).digest('hex') } })); not(v, 'C', as(C, 'back', { token: TOKEN }), /not right/); v.act('C', as(C, 'back', { token: next }))
  for (let n = 0; v.value.devices.length < 50; n++) v.act('x', as(n.toString(16).padStart(16, '0'), 'back', { token: next })); not(v, 'y', as('ab'.repeat(8), 'back', { token: next }), /too many/i)
})

test('the master password is a second way in, and can be guessed only a few times', t => {
  let now = 1000; const v = new Vault({ path: join(folder(t), 'v.json'), now: () => now }); v.act('Desk', make); v.act('Desk', as(A, 'put', { item: item() })); const token = '9'.repeat(64)
  const master = { box: LOCKED, check: createHash('sha256').update(token).digest('hex'), salt: 'c2FsdCBzYWx0IHNhbHQ=', rounds: 2_000_000 }
  assert.equal(v.give(B).master, null); assert.equal(v.view().hasMaster, false); not(v, 'New', as(B, 'back', { token }), /not right/)
  for (const bad of [{ rounds: 1000 }, { rounds: 1e9 }, { salt: '' }, { check: 'x' }]) not(v, 'Desk', as(A, 'master', { master: { ...master, ...bad } }), /no master password/)
  not(v, 'New', as(B, 'master', { master }), /not been let in/); v.act('Desk', as(A, 'master', { master })); assert.equal(v.view().hasMaster, true); assert.doesNotMatch(JSON.stringify(v.view()), new RegExp(master.check))
  // Before it was shown to be known, only what is needed to work it out is given: nobody can take the locked key and guess at home.
  assert.deepEqual(v.give(B).master, { salt: master.salt, rounds: 2_000_000 }); v.act('New', as(B, 'back', { token })); assert.equal(v.give(B).master.box, LOCKED); assert.equal(v.give(B).items[0].box, LOCKED)
  for (let n = 0; n < 4; n++) not(v, 'Bad', as(C, 'back', { token: '0'.repeat(64) }), /not right/); not(v, 'Bad', as(C, 'back', { token }), /10 minutes/); now += 600_000; v.act('Lap', as(C, 'back', { token }))
  v.act('Desk', as(A, 'master', { master: null })); assert.equal(v.give(A).master, null); not(v, 'x', as('ab'.repeat(8), 'back', { token }), /not right/)
})

test('what can not be kept is refused, and names are there once', t => {
  const v = new Vault({ path: join(folder(t), 'v.json') }); v.act('Desk', make); const put = more => as(A, 'put', { item: item(more) })
  for (const [bad, words] of [[{ name: 'Git Hub' }, /small letters/], [{ id: 'x' }, /small letters/], [{ env: 'A B' }, /kept/], [{ about: 'a\nb' }, /kept/], [{ about: 'x'.repeat(201) }, /kept/], [{ only: 'gh' }, /kept/], [{ only: [''] }, /kept/], [{ box: 'plain text!' }, /kept/], [{ changed: 'now' }, /kept/]]) not(v, 'Desk', put(bad), words)
  not(v, 'Desk', as(A, 'put'), /small letters/); v.act('Desk', put()); not(v, 'Desk', put({ id: J }), /already/); v.act('Desk', put({ about: 'new' })); assert.deepEqual(v.view().items.map(i => i.about), ['new'])
  for (let n = 1; n < 500; n++) v.value.items.push(item({ id: n.toString(16).padStart(16, '0'), name: `n${n}` })); not(v, 'Desk', put({ id: J, name: 'one-more' }), /full/)
})

test('over the net: only computers get at it, the page sees names, the tools learn how to use them, and each use is listed', async t => {
  const h = await hub(t), pc = h.keys.make('computer', 'Desk').token, tools = h.keys.make('tools', 'Codex').token, go = (m, token = pc) => h.ask('POST', '/api/vault', m, { token })
  assert.equal((await go(make, tools)).status, 403); assert.equal((await h.ask('GET', '/api/vault', undefined, { token: '' })).status, 401); assert.equal((await go(make)).status, 200)
  assert.equal((await go(make)).status, 409); assert.equal((await h.ask('PUT', '/api/vault', {}, { token: pc })).status, 405); assert.equal((await go('null')).status >= 400, true)
  const kept = await go(as(A, 'put', { item: item() })); assert.equal(kept.json.items[0].box, LOCKED); assert.equal((await h.ask('GET', `/api/vault?device=${A}`, undefined, { token: pc })).json.items[0].box, LOCKED); assert.equal((await h.ask('GET', '/api/vault', undefined, { token: pc })).json.items[0].box, undefined)
  const seen = (await h.ask('GET', '/api/state')).json; assert.equal(seen.vault.items[0].name, 'github-token'); assert.doesNotMatch(JSON.stringify(seen), new RegExp(LOCKED))
  const say = await h.ask('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_credentials' } }, { token: tools }), text = say.json.result.content[0].text
  assert.match(text, /github-token: GitHub.*GITHUB_TOKEN.*begin with gh/); assert.match(text, /emberjar run --with github-token/); assert.match(text, /expand-header "Authorization: Bearer \{\{GITHUB_TOKEN\}\}"/); assert.doesNotMatch(text, new RegExp(LOCKED))
  const use = { do: 'used', names: ['github-token'], how: 'once', by: 'Claude Code', what: 'gh release list', why: 'to see the newest' }
  assert.equal((await go(use)).status, 200); assert.equal((await go({ ...use, how: 'no' })).status, 200)
  for (const bad of [{ how: 'maybe' }, { names: [] }, { names: ['<b>'] }, { what: 7 }, { by: 'a\u0007' }]) assert.equal((await go({ ...use, ...bad })).status, 400)
  const { log, vault } = (await h.ask('GET', '/api/state')).json; assert.ok(vault.items[0].used > 0)
  assert.deepEqual(log.slice(0, 2).map(l => [l.who, l.tool, l.about, l.to, l.why, l.how, l.ok]), [['Desk: Claude Code', 'credential', 'gh release list', 'github-token', 'to see the newest', 'no', false], ['Desk: Claude Code', 'credential', 'gh release list', 'github-token', 'to see the newest', 'once', true]])
  assert.ok((await h.ask('GET', '/api/state')).json.computers.find(c => c.name === 'Desk').contact.kinds.some(k => k.kind === 'vault'))
  assert.equal((await h.ask('DELETE', `/api/vault/items/${I}`, undefined, { token: tools })).status, 403); assert.equal((await h.ask('DELETE', `/api/vault/items/${I}`)).json.vault.items.length, 0); assert.equal((await h.ask('DELETE', `/api/vault/items/${I}`)).status, 404)
  assert.equal((await h.ask('DELETE', `/api/vault/devices/${A}`)).json.vault.devices.length, 0); assert.equal((await h.ask('DELETE', '/api/vault')).json.vault, null); assert.equal((await h.ask('DELETE', `/api/vault/devices/${A}`)).status, 404); assert.equal((await go(use)).status, 400)
  assert.doesNotMatch(readFileSync(join(h.data, 'activity.json'), { encoding: 'utf8', flag: 'a+' }), new RegExp(LOCKED))
})
