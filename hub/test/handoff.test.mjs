import assert from 'node:assert/strict'
import test from 'node:test'
import { History } from '../lib/history.mjs'
import { waiting } from '../lib/lookup.mjs'
import { hub, report } from './kit.mjs'

const NOW = Date.UTC(2026, 11, 30, 12)
const open = (t, more) => { let at = NOW; const h = new History({ path: ':memory:', now: () => at, ...more }); t.after(() => h.close()); h.later = ms => { at += ms }; return h }
const idIn = text => /\b[0-9a-f]{16}\b/.exec(text)[0]

test('notes: of two that say the same only the one that holds is found', t => {
  const h = open(t), old = h.note('Claude on Desk', 'Database', 'We take Postgres for the orders service', { kind: 'decision', project: 'shop' })
  assert.deepEqual(h.notes().map(n => [n.kind, n.state, n.project, n.computer]), [['decision', 'open', 'shop', 'Claude on Desk']])
  h.later(1000)
  const next = h.note('Codex', 'Database', 'We take SQLite for the orders service', { kind: 'decision', replaces: old })
  assert.deepEqual(h.search({ query: 'orders service' }).map(f => f.id), [next]); assert.equal(h.notes()[0].project, 'shop', 'the project of the one it replaces')
  assert.deepEqual(h.notes().map(n => [n.id, n.state, n.by]), [[next, 'open', ''], [old, 'replaced', next]])
  assert.deepEqual(h.recall({ prompt: 'postgres for the orders service' }).map(f => f.id), [next])
  // Once the newer one is deleted, the older one holds again.
  h.remove(next); assert.deepEqual(h.search({ query: 'orders service' }).map(f => f.id), [old]); assert.equal(h.notes()[0].state, 'open')
  assert.throws(() => h.note('x', 'a', 'b', { replaces: 'nothing' }), /no note with the id/)
  h.put('Desk', { v: 1, talks: [{ tool: 'claude', session: 's', messages: [{ n: 0, role: 'user', at: NOW, text: 'hello' }] }] })
  assert.throws(() => h.note('x', 'a', 'b', { replaces: h.list({ tool: 'claude' })[0].id }), /no note/, 'a conversation can not be replaced')
})
test('notes: one from before there were kinds is a plain note, and can be replaced', t => {
  const h = open(t), old = h.note('Claude', 'Port', 'The port is 8420'); h.db.exec('DELETE FROM notes'); h.changed()
  assert.deepEqual([h.notes()[0].kind, h.notes()[0].state], ['note', 'open'])
  h.note('Claude', 'Port', 'The port is 8421', { replaces: old }); assert.equal(h.search({ query: 'port' }).length, 1)
})
test('handoffs: open, taken, finished, and opened again', t => {
  const h = open(t), id = h.note('Claude', 'Login page', 'Next: the tests', { kind: 'handoff', project: 'Shop', wants: 'Codex' }); h.note('Claude', 'A fact', 'x', { kind: 'fact' })
  assert.deepEqual(h.view().handoffs.map(n => [n.id, n.wants, n.state]), [[id, 'Codex', 'open']]); assert.equal(h.view().notes, 2)
  assert.equal(h.turn(id, 'taken', 'Codex on Laptop').state, 'open'); assert.equal(h.view().handoffs[0].by, 'Codex on Laptop')
  assert.equal(h.notes({ kind: 'handoff', project: 'shop', open: true }).length, 1); assert.equal(h.notes({ project: 'other' }).length, 0)
  assert.equal(h.turn(id, 'done', 'Codex').state, 'taken'); assert.deepEqual(h.view().handoffs, []); assert.equal(h.notes({ kind: 'handoff' }).length, 1)
  h.turn(id, 'open'); assert.equal(h.view().handoffs.length, 1)
  assert.equal(h.turn(h.notes({ kind: 'fact' })[0].id, 'done'), null, 'only a handoff'); assert.equal(h.turn('f'.repeat(16), 'done'), null)
})
test('notes go with their conversation, also when the time to keep them is over', t => {
  const days = { n: 0 }, h = open(t, { days: () => days.n }), id = h.note('Claude', 'Old', 'text', { kind: 'handoff', project: 'p' })
  h.later(3 * 86_400_000); days.n = 1; assert.equal(h.trim(), true); assert.deepEqual([h.view().handoffs, h.db.prepare('SELECT COUNT(*) AS c FROM notes').get().c], [[], 0])
  days.n = 0; const other = h.note('Claude', 'New', 'text', { kind: 'handoff', project: 'p' }); h.clear(); assert.equal(h.turn(other, 'done'), null); assert.notEqual(other, id)
})
test('a handoff goes from one AI tool to another', async t => {
  const { ask, keys } = await hub(t), key = name => keys.make('tools', name).token, claude = key('Claude on Desk'), codex = key('Codex on Laptop')
  const call = async (token, name, args) => { const r = (await ask('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { token })).json.result; return r.isError ? `ERROR ${r.content[0].text}` : r.content[0].text }
  assert.equal(await call(codex, 'list_handoffs', {}), 'No handoff is waiting.'); assert.match(await call(codex, 'list_handoffs', { project: 'x' }), /for that project/)
  const left = await call(claude, 'leave_handoff', { title: 'Login page', project: 'C:\\work\\shop\\', text: 'Done: the form. Next: tests. token=abc123456', to: 'Codex' }), id = idIn(left)
  assert.match(left, /Codex, or any other AI tool/); assert.match(await call(claude, 'leave_handoff', { title: ' ', project: 'p', text: 'x' }), /^ERROR A handoff needs/); assert.match(await call(claude, 'leave_handoff', { title: 'Other', project: 'site', text: 'x' }), /Any AI tool/)
  assert.match(await call(codex, 'list_handoffs', { project: '/home/me/shop' }), new RegExp(`^${id}: Login page, project shop, left by Claude on Desk for Codex, .* UTC$`))
  const got = await call(codex, 'take_handoff', { id }); assert.match(got, /^## Login page\nLeft by Claude on Desk/); assert.match(got, /Next: tests/); assert.doesNotMatch(got, /abc123456/, 'no secret in it')
  assert.match(await call(claude, 'take_handoff', { id }), /^Mind that Codex on Laptop took this before/); assert.match(await call(codex, 'list_handoffs', {}), /taken by Claude on Desk/)
  assert.equal(await call(codex, 'take_handoff', { id, done: true }), 'Marked as finished.'); assert.match(await call(claude, 'take_handoff', { id }), /finished this before/)
  assert.match(await call(codex, 'take_handoff', { id: 'nope' }), /^ERROR There is no handoff/); assert.match(await call(codex, 'save_note', { title: 'a', text: 'b', kind: 'odd' }), /kind must be one of note, decision, fact/)
  const note = idIn(await call(codex, 'save_note', { title: 'Port', text: 'Port 1' })); assert.match(await call(codex, 'save_note', { title: 'Port', text: 'Port 2', kind: 'fact', replaces: note }), /no longer the one it replaces/)
  // The person sees all of them, and closes or opens a handoff.
  assert.deepEqual((await ask('GET', '/api/notes?kind=handoff')).json.map(n => n.title).sort(), ['Login page', 'Other']); assert.equal((await ask('GET', '/api/notes')).json.length, 4)
  assert.equal((await ask('PUT', `/api/notes/${id}`, { state: 'done' })).status, 200); assert.equal((await ask('PUT', `/api/notes/${id}`, { state: 'odd' })).status, 400); assert.equal((await ask('PUT', `/api/notes/${note}`, { state: 'done' })).status, 404)
  assert.equal((await ask('GET', '/api/notes', undefined, { token: codex })).status, 403)
})
test('a conversation that begins in the project is told once of what waits there', async t => {
  const { ask, keys, history } = await hub(t), { token } = keys.make('computer', 'Desk'), look = async more => (await ask('POST', '/api/lookup', { prompt: 'fix the header', session: 's1', project: ['src', 'Shop'], ...more }, { token })).json.text
  await ask('POST', '/api/report', report(), { token })
  const id = history.note('Claude', 'Login page', 'Next: tests', { kind: 'handoff', project: 'shop' })
  const told = await look(); assert.match(told, /Login page/); assert.match(told, new RegExp(id)); assert.doesNotMatch(told, /Next: tests/, 'only its name')
  assert.equal(await look(), '', 'once'); assert.equal(await look({ session: 's2', project: 'other' }), ''); assert.equal(await look({ session: undefined }), '', 'an older program does not tell which one it is')
  history.turn(id, 'taken', 'Codex'); assert.equal(await look({ session: 's3' }), '')
  for (let i = 0; i < 2001; i++) if (i > 1990 || i < 3) await look({ session: `many ${i}`, prompt: '' })
  assert.equal(waiting([]), ''); assert.match(waiting([{ title: 'a', computer: 'b', last: NOW, wants: 'Codex', id }]), /for Codex, id/)
})
