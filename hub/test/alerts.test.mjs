import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import test from 'node:test'
import { Alerts, ALERTS, checkAlerts, placeOf, wordsFor } from '../lib/alerts.mjs'
import { Status } from '../lib/status.mjs'
import { folder } from './kit.mjs'

const S = 1000, MIN = 60 * S, START = Date.parse('2026-12-30T12:00:00Z'), DESK = { id: 'd', name: 'Desk' }, LAP = { id: 'l', name: 'Laptop' }, URL_ = 'https://ntfy.example/secret-topic'
const head = (text, state, about = 'Terminal') => ({ mark: 'head', text, about, state })
const tool = (state, lines = [], more = {}) => ({ id: 'claude', name: 'Claude', state, there: true, source: 'Terminal', lines, ...more })
const taken = () => Response.json({ id: 'x', event: 'message', topic: 'secret-topic' })

/** A hub's status, a clock and a phone, all made up. */
function world(t, more = {}, { path = join(folder(t), 'alerts.json'), answer = taken, now = START, costs } = {}) {
  const w = { now, path, set: { ...ALERTS, alertUrl: URL_, ...more }, got: [], asked: [], said: [], answer, tools: new Map(), told: 0 }
  w.fetch = async (at, o) => { w.asked.push({ at, ...o }); const r = await w.answer(at, o); if (r.ok) w.got.push(JSON.parse(o.body)); return r }
  w.start = () => { w.status = new Status(() => w.now); w.alerts = new Alerts({ settings: () => w.set, fetch: (...a) => w.fetch(...a), now: () => w.now, log: l => w.said.push(l), costs, path, patience: 5 }) }
  w.start()
  w.is = async (pc, ...tools) => { w.tools.set(pc, tools); w.report(pc); await w.look() }
  w.report = pc => w.status.report(pc, { v: 1, tools: w.tools.get(pc) })
  w.look = async () => { w.alerts.look(w.status.view()); await w.alerts.sending }
  /** Time goes by, with a report every 15 s and a look every 5. */
  w.pass = async (ms, ...off) => { for (const end = w.now + ms; w.now < end;) { w.now += 5 * S; if (++w.told % 3 === 0) for (const pc of w.tools.keys()) if (!off.includes(pc)) w.report(pc); await w.look() } }
  w.titles = () => w.got.splice(0).map(m => m.title)
  return w
}

test('what the settings may be', () => {
  checkAlerts(ALERTS); checkAlerts({}); checkAlerts({ alertUrl: 'http://192.168.1.30:8080/my-topic', alertToken: 'tk_abc', alertOn: ['done'], alertWords: true, alertAfter: 0, spendDay: 2.5, spendProject: 1 })
  assert.deepEqual(placeOf('https://ntfy.example/a_B-9/'), { root: 'https://ntfy.example/', topic: 'a_B-9' })
  for (const alertUrl of ['x', 'https://ntfy.example', 'https://ntfy.example/', 'https://ntfy.example/a/b', 'https://ntfy.example/a b', 'ftp://ntfy.example/a', 'https://me:pw@ntfy.example/a', 'https://ntfy.example/a?x=1', 'https://ntfy.example/a#x', `https://ntfy.example/${'a'.repeat(65)}`]) assert.throws(() => checkAlerts({ alertUrl }), /must be that of an ntfy topic/, alertUrl)
  for (const [bad, why] of [[{ alertUrl: 5 }, /must be text/], [{ alertToken: 'a\r\nb: c' }, /token has signs/], [{ alertToken: null }, /token has signs/], [{ alertOn: 'waiting' }, /can be sent for/], [{ alertOn: ['all'] }, /can be sent for/], [{ alertWords: 1 }, /yes or a no/], [{ alertAfter: -1 }, /minutes/], [{ alertAfter: NaN }, /minutes/], [{ spendDay: '5' }, /US dollars/], [{ spendProject: Infinity }, /US dollars/]]) assert.throws(() => checkAlerts(bad), why)
})
test('a tool that needs the person for 20 s is told once, with nothing private in it', async t => {
  const w = world(t, { alertToken: 'tk_secret', publicUrl: 'https://jar.example' })
  await w.is(DESK, tool('waiting', [head('Fix the cart', 'waiting', 'shop · Terminal')])); await w.pass(15 * S); assert.equal(w.got.length, 0)
  await w.pass(5 * S)
  assert.deepEqual(w.got, [{ topic: 'secret-topic', title: 'Claude on Desk needs you', message: 'It has a question, or waits for your go-ahead.', priority: 4, tags: ['bell'], click: 'https://jar.example' }])
  const { at, method, headers, redirect } = w.asked[0]; assert.deepEqual([at, method, headers.authorization, redirect], ['https://ntfy.example/', 'POST', 'Bearer tk_secret', 'manual'])
  await w.pass(10 * MIN); assert.equal(w.got.length, 1)
  assert.deepEqual(w.alerts.view(), { state: 'ready', error: '', last: START + 20 * S }); assert.doesNotMatch(JSON.stringify(w.alerts.view()), /secret/)
  await w.is(DESK, tool('working')); await w.is(DESK, tool('waiting')); await w.pass(20 * S); assert.equal(w.got.length, 2, 'the next question is a new one')
})
test('whoever answers at once, or a state that comes and goes, gets no message', async t => {
  const w = world(t)
  for (let i = 0; i < 10; i++) for (const s of ['waiting', 'working', 'idle', 'maybe', 'error']) { await w.is(DESK, tool(s)); await w.pass(15 * S) }
  assert.equal(w.got.length, 0)
})
test('with titles, where the person wants them', async t => {
  const w = world(t, { alertWords: true })
  await w.is(DESK, tool('waiting', [head(`Fix ${'x'.repeat(150)}`, 'waiting', 'shop · Terminal')])); await w.pass(20 * S)
  assert.match(w.got[0].message, /^Fix x{95}… \(shop\)\nIt has a question/); assert.equal(w.got[0].click, undefined)
})
test('done, after enough work and 20 s of rest', async t => {
  const w = world(t)
  await w.is(DESK, tool('working')); await w.pass(4 * MIN); await w.is(DESK, tool('idle')); await w.pass(MIN); assert.equal(w.got.length, 0, 'too short')
  await w.is(DESK, tool('working')); await w.pass(3 * MIN); await w.is(DESK, tool('idle')); await w.pass(10 * S)
  await w.is(DESK, tool('working')); await w.pass(3 * MIN); await w.is(DESK, tool('idle')); await w.pass(15 * S); assert.equal(w.got.length, 0); await w.pass(5 * S)
  assert.deepEqual([w.got[0].title, w.got[0].message, w.got[0].priority, w.got[0].tags], ['Claude on Desk is done', 'It worked for 6 min.', 3, ['white_check_mark']])
  await w.pass(5 * MIN); assert.equal(w.got.length, 1)
  await w.is(DESK, tool('working')); await w.pass(65 * MIN); await w.is(DESK, tool('quiet')); await w.pass(20 * S); assert.match(w.got[1].title, /gone quiet/); assert.match(w.got[1].message, /no sign of work/)
  await w.is(DESK, tool('working')); await w.pass(65 * MIN); await w.is(DESK, tool('idle')); await w.pass(20 * S); assert.equal(w.got[2].message, 'It worked for 1 h 5 min.')
  // A question the person said no to, or a tool that is not there any more, was not done.
  for (const last of [[tool('waiting')], [tool('error')]]) { w.got = []; await w.is(DESK, tool('working')); await w.pass(6 * MIN); await w.is(DESK, ...last); await w.is(DESK, tool('idle')); await w.pass(MIN); assert.equal(w.got.length, 0) }
  for (const last of [[], [tool('none')], [tool('working', [], { there: false })]]) { await w.is(DESK, tool('working')); await w.pass(6 * MIN); await w.is(DESK, ...last); await w.pass(MIN); assert.equal(w.got.length, 0) }
  await w.is(DESK, tool('working')); await w.pass(6 * MIN); await w.is(DESK, tool('maybe')); await w.pass(5 * S); await w.is(DESK, tool('idle')); await w.pass(20 * S); assert.deepEqual(w.titles(), ['Claude on Desk is done'], 'a slow step may be the last')
})
test('stuck, after a minute, and once for one that comes and goes', async t => {
  const w = world(t)
  await w.is(DESK, tool('maybe')); await w.pass(55 * S); assert.equal(w.got.length, 0); await w.pass(5 * S); assert.deepEqual([w.got[0].title, w.got[0].tags], ['Claude on Desk may need you', ['warning']])
  await w.is(DESK, tool('working')); await w.pass(5 * S); await w.is(DESK, tool('maybe')); await w.pass(2 * MIN); assert.equal(w.got.length, 1, 'the same step still')
  await w.is(DESK, tool('error')); await w.pass(MIN); assert.equal(w.got[1].title, 'Claude on Desk stopped with an error'); assert.match(w.got[1].message, /does not go on/)
  await w.is(DESK, tool('working')); await w.pass(20 * S); await w.is(DESK, tool('maybe')); await w.pass(MIN); assert.equal(w.got.length, 3)
  await w.is(DESK, tool('waiting')); await w.pass(20 * S); assert.equal(w.got.length, 4); await w.is(DESK, tool('maybe')); await w.pass(2 * MIN); await w.is(DESK, tool('waiting')); await w.pass(MIN); assert.equal(w.got.length, 4, 'it said already that it needs the person')
})
test('several sessions of one tool, one of which ends or gets its title', async t => {
  const w = world(t, { alertWords: true, alertAfter: 1 }), a = s => head('Fix the cart', s, 'shop · Terminal · 12k in, 3k out'), b = s => head('Write the docs', s, 'site · VS Code')
  await w.is(DESK, tool('working', [a('working'), head('shop', 'working', 'VS Code')])); await w.pass(2 * MIN)
  await w.is(DESK, tool('working', [a('working'), head('Tidy up', 'working', 'shop · VS Code')])); await w.pass(MIN); assert.equal(w.got.length, 0, 'a title is no end')
  await w.is(DESK, tool('working', [a('working')])); await w.pass(20 * S); assert.match(w.got[0].message, /^Tidy up \(shop\)\nIt worked for 3 min/)
  await w.is(DESK, tool('waiting', [a('waiting'), b('waiting')])); await w.pass(20 * S)
  assert.deepEqual([w.got[1].title, w.got[1].message], ['2 need you', 'Claude on Desk needs you: Fix the cart (shop)\nClaude on Desk needs you: Write the docs (site)'])
  w.set = { ...w.set, alertWords: false }; await w.is(DESK, tool('working', [a('working'), b('working')])); await w.is(DESK, tool('waiting', [a('waiting'), b('waiting')])); await w.pass(20 * S)
  assert.equal(w.got[2].message, 'Claude on Desk needs you (2 sessions)')
})
test('a computer that goes offline is not done, and what was told is not told again when it is back', async t => {
  const w = world(t)
  await w.is(DESK, tool('working')); await w.is(LAP, tool('waiting')); await w.pass(10 * MIN); assert.deepEqual(w.titles(), ['Claude on Laptop needs you'])
  await w.pass(3 * MIN, DESK, LAP); assert.equal(w.got.length, 0)
  await w.is(DESK, tool('idle')); await w.is(LAP, tool('waiting')); await w.pass(3 * MIN); assert.equal(w.got.length, 0)
  // Work goes on from where it was, without the time nobody saw.
  await w.is(DESK, tool('working')); await w.pass(4 * MIN); await w.pass(30 * MIN, DESK); w.report(DESK); await w.pass(3 * MIN); await w.is(DESK, tool('idle')); await w.pass(20 * S); assert.match(w.got[0].message, /for (7|8) min/)
})
test('a restart of the hub tells nothing twice and forgets nothing', async t => {
  const w = world(t)
  await w.is(DESK, tool('waiting', [], { id: 'codex', name: 'Codex' }), tool('working')); await w.pass(6 * MIN); assert.deepEqual(w.titles(), ['Codex on Desk needs you'])
  await w.alerts.close(); w.start(); assert.equal(w.alerts.view().last, START + 20 * S); await w.look(); w.now += 15 * S
  await w.is(DESK, tool('waiting', [], { id: 'codex', name: 'Codex' }), tool('idle')); await w.pass(MIN); assert.deepEqual(w.titles(), ['Claude on Desk is done'])
  // Killed right after a message, without a chance to write.
  w.start(); await w.is(DESK, tool('waiting', [], { id: 'codex', name: 'Codex' }), tool('idle')); await w.pass(MIN); assert.equal(w.got.length, 0)
  w.now += 8 * 24 * 60 * MIN; w.alerts.save(); assert.equal(JSON.parse(readFileSync(w.path, 'utf8')).sessions.length, 0, 'a week is enough')
})
test('at most one message in 10 s and 30 an hour, and the rest in the next one', async t => {
  const w = world(t), many = (n, state) => Array.from({ length: n }, (_, i) => tool(state, [], { id: `t${i}`, name: `Tool ${i}` }))
  await w.is(DESK, ...many(20, 'waiting')); await w.is(LAP, tool('waiting')); w.now += 20 * S; w.report(DESK); w.report(LAP); await w.look()
  assert.equal(w.got.length, 1); assert.equal(w.got[0].title, '21 need you'); assert.equal(w.got[0].message.split('\n').length, 21); w.got = []
  for (const [i, gap] of [[0, 0], [1, 5], [2, 5]]) { w.now += gap * S; w.alerts.tell({ kind: 'waiting', tool: `N${i}`, computer: 'Desk' }, w.set); await w.look() }
  assert.deepEqual(w.titles(), ['3 need you'])
  for (let i = 0; i < 40; i++) { w.alerts.tell({ kind: 'waiting', tool: `Q${i}`, computer: 'Desk' }, w.set); await w.look(); w.now += 11 * S }
  assert.equal(w.got.length, 28); w.now += 60 * MIN; await w.look(); assert.match(w.got.at(-1).title, /^11 need you$/); assert.match(w.got.at(-1).message, /Q39 on Desk needs you \(1 h ago\)/)
})
test('only what the person wants to hear of, and nothing while it is off', async t => {
  const w = world(t, { alertOn: ['done'] })
  await w.is(DESK, tool('waiting')); await w.pass(MIN); await w.is(DESK, tool('error')); await w.pass(2 * MIN); assert.equal(w.asked.length, 0)
  w.set = { ...w.set, alertUrl: '' }; assert.deepEqual(w.alerts.view(), { state: 'off', error: '', last: null }); await w.is(DESK, tool('working')); await w.pass(9 * MIN); await w.is(DESK, tool('idle')); await w.pass(MIN); assert.equal(w.asked.length, 0)
  await assert.rejects(w.alerts.test(), /Enter the address/); await w.alerts.close()
})
test('a service that is away: growing pauses, all in one message when it is back', async t => {
  const w = world(t); w.answer = () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }) }
  await w.is(DESK, tool('waiting')); await w.pass(20 * S); assert.equal(w.asked.length, 1); assert.deepEqual(w.alerts.view(), { state: 'failing', error: 'The ntfy server can not be reached.', last: null })
  await w.pass(4 * MIN); assert.equal(w.asked.length, 4, 'after 30 s, one minute and two'); await w.is(DESK, tool('working')); await w.pass(3 * 60 * MIN); assert.ok(w.asked.length <= 14); await w.is(DESK, tool('idle')); await w.pass(MIN)
  assert.doesNotMatch(w.said.join(), /secret/)
  // It waits over a restart too.
  await w.alerts.close(); w.start(); w.answer = taken; await w.look(); assert.equal(w.got.length, 1); assert.equal(w.got[0].title, '1 needs you, 1 done'); assert.match(w.got[0].message, /^Claude on Desk needs you \(3 h 5 min ago\)\nClaude on Desk is done$/)
  assert.equal(w.alerts.view().state, 'ready')
})
test('the queue has an end, and says how many it left out', async t => {
  const w = world(t); w.answer = () => new Response('', { status: 503 })
  for (let i = 0; i < 150; i++) w.alerts.tell({ kind: 'waiting', tool: `Tool ${i}`, computer: 'Desk' }, w.set)
  await w.look(); assert.equal(w.alerts.view().error, 'The ntfy server has a problem of its own (503).'); w.alerts.tell({ kind: 'done', tool: 'X', computer: 'Desk', worked: 5 * MIN }, w.set)
  w.answer = taken; w.now += 30 * S; await w.look(); assert.equal(w.got[0].title, '99 need you, 1 done'); assert.match(w.got[0].message, /And \d+ more, see the Live page of Emberjar\.$/); assert.ok(Buffer.byteLength(w.got[0].message) < 4096)
  w.set.alertUrl = ''; w.alerts.pending = []; w.alerts.more = 3; await w.look(); assert.equal(w.alerts.more, 0)
  assert.deepEqual(wordsFor([], { more: 2 }), { title: 'Emberjar', message: '2 more, see the Live page of Emberjar.', priority: 3, tags: ['bell'] })
})
test('what is wrong, in one sentence each', async t => {
  const w = world(t), said = async (answer, token = '') => { w.set.alertToken = token; w.answer = answer; let e; try { await w.alerts.test() } catch (x) { e = x } assert.equal(w.alerts.view().error, e?.message ?? ''); assert.doesNotMatch(e?.message ?? '', /secret|tk_/); return e?.message }
  const status = (n, code) => () => Response.json({ code }, { status: n }), fails = (code, name = 'TypeError') => () => { throw Object.assign(new Error('x'), { name, cause: { code } }) }
  assert.match(await said(status(401), 'tk_1'), /refused the access token/); assert.match(await said(status(401)), /wants an access token/); assert.match(await said(status(403), 'tk_1'), /does not allow/); assert.match(await said(status(403)), /without an access token/)
  assert.match(await said(status(429)), /too often/); assert.match(await said(() => new Response(null, { status: 302, headers: { location: 'https://evil.example/' } }), 'tk_1'), /leads on/); assert.match(await said(status(404)), /no ntfy server/)
  assert.match(await said(status(400, 40010)), /topic of this name/); assert.match(await said(status(400)), /did not take the message \(400\)/)
  assert.match(await said(fails('', 'TimeoutError')), /in time/); assert.match(await said(fails('ENOTFOUND')), /No server of this name/); assert.match(await said(fails('DEPTH_ZERO_SELF_SIGNED_CERT')), /certificate/); assert.match(await said(fails('')), /can not be reached/)
  assert.match(await said(() => new Response('<html>')), /does not answer as ntfy/); assert.match(await said(taken, 'a b'), /token has signs/)
  assert.equal(await said(taken), undefined); assert.equal(w.got.at(-1).title, 'Emberjar can reach you'); assert.equal(w.alerts.view().last, w.now)
})
test('a refused token is not asked for again and again, and a new one is tried at once', async t => {
  const w = world(t, { alertToken: 'tk_old' }); w.answer = (at, o) => o.headers.authorization === 'Bearer tk_new' ? taken() : new Response('', { status: 401 })
  await w.is(DESK, tool('waiting')); await w.pass(5 * MIN); assert.ok(w.asked.length <= 5); assert.equal(w.alerts.view().state, 'failing')
  w.set = { ...w.set, alertToken: 'tk_new' }; await w.look(); assert.equal(w.got.length, 1); assert.equal(w.alerts.view().state, 'ready')
  w.answer = () => new Response('', { status: 429 }); await w.is(DESK, tool('error')); await w.pass(MIN); const n = w.asked.length; await w.pass(4 * MIN); assert.equal(w.asked.length, n, 'whoever had enough is left alone')
  // The address was changed while a message was still on its way to the old one.
  let go; w.answer = () => new Promise(r => { go = r }); w.now += 5 * MIN; w.alerts.look([]); w.set = { ...w.set, alertUrl: 'https://other.example/t' }; w.alerts.look([]); go(new Response('', { status: 401 })); await w.alerts.sending
  assert.equal(w.alerts.view().state, 'ready'); w.answer = taken; await w.look(); assert.equal(w.got.at(-1).topic, 't')
})
test('a real server: the token goes nowhere else, and a hub that stops does not wait for long', async t => {
  const got = []; let mode = 'move'
  const server = createServer((q, r) => { let body = ''; q.on('data', d => { body += d }).on('end', () => { got.push([q.url, q.headers.authorization, body]); if (mode === 'move') r.writeHead(307, { location: '/elsewhere' }).end(); else if (mode === 'ok') r.end(JSON.stringify({ id: '1', event: 'message' })) }) })
  await new Promise(r => server.listen(0, '127.0.0.1', r)); t.after(() => { server.closeAllConnections(); server.close() })
  const w = world(t, { alertUrl: `http://127.0.0.1:${server.address().port}/topic`, alertToken: 'tk_1' }); w.fetch = fetch
  await assert.rejects(w.alerts.test(), /leads on/); assert.deepEqual([got.length, got[0][0], got[0][1]], [1, '/', 'Bearer tk_1'])
  mode = 'ok'; await w.alerts.test(); assert.equal(JSON.parse(got[1][2]).topic, 'topic'); w.now += 11 * S
  mode = 'silent'; w.alerts.tell({ kind: 'waiting', tool: 'Claude', computer: 'Desk' }, w.set); w.alerts.look([]); await w.alerts.close()
  assert.equal(JSON.parse(readFileSync(w.path, 'utf8')).pending.length, 1, 'kept for the next start'); w.alerts.look([]); assert.equal(w.alerts.sending, null)
})

/** Costs as costs.view(1) has them. */
const costs = v => ({ view: days => { assert.equal(days, 1); return { cost: v.cost, days: [{ day: v.day }], projects: v.projects ?? [], unknown: v.unknown ?? [] } } })
test('spending: once at the limit and once at twice as much, each day, also after a restart', async t => {
  const v = { day: '2026-12-30', cost: 9.99 }, w = world(t, { spendDay: 10 }, { costs: costs(v) }), look = async () => { w.now += MIN; w.alerts.lookAtCosts(); await w.alerts.sending }
  await look(); assert.equal(w.got.length, 0); v.cost = 12.3; await look(); await look()
  assert.equal(w.got.length, 1); assert.equal(w.got[0].title, 'AI use today: $12.30 at API prices'); assert.match(w.got[0].message, /reached your limit of \$10\.00 a day\. .*API, not what a plan costs you/); assert.deepEqual(w.got[0].tags, ['moneybag'])
  w.start(); await look(); assert.equal(w.got.length, 1); v.cost = 1234; v.unknown = [{}]; await look(); await look(); assert.equal(w.got.length, 2); assert.match(w.got[1].title, /at least \$1,234 at/); assert.match(w.got[1].message, /twice your limit/)
  // Midnight, and the hub's own day still being the one before for a moment.
  v.day = '2026-12-31'; v.cost = 0; await look(); v.cost = 11; await look(); v.day = '2026-12-30'; v.cost = 1234; await look(); v.day = '2026-12-31'; v.cost = 11; await look(); assert.equal(w.got.length, 3)
  w.set = { ...w.set, spendDay: 5 }; await look(); assert.equal(w.got.length, 4, 'another limit is another question')
  for (const day of ['2027-01-01', '2027-01-02', '2027-01-03']) { v.day = day; await look() } assert.equal(Object.keys(w.alerts.spent).length, 3)
  const n = w.got.length; for (const off of [{ spendDay: 0 }, { alertOn: ['done'] }, { alertUrl: '' }]) { w.set = { ...ALERTS, alertUrl: URL_, spendDay: 1, ...off }; v.day = '2027-02-01'; await look() } assert.equal(w.got.length, n)
})
test('spending in one project, whose name stays here unless it may be told', async t => {
  const v = { day: '2026-12-30', cost: 50, projects: [{ name: '__proto__', cost: 25, isKnown: true }, { name: 'shop', cost: 12, isKnown: false }, { name: 'site', cost: 3, isKnown: true }, { name: '', cost: 99, isKnown: true }] }, w = world(t, { spendProject: 10 }, { costs: costs(v) })
  w.alerts.lookAtCosts(); await w.alerts.sending; assert.deepEqual([w.got[0].title, w.got[0].message], ['over a spending limit', 'One project today: $25.00 at API prices\nOne project today: at least $12.00 at API prices'])
  w.set = { ...w.set, alertWords: true }; w.now += MIN; v.projects[2].cost = 11; w.alerts.lookAtCosts(); await w.alerts.sending; assert.equal(w.got[1].title, 'site today: $11.00 at API prices'); assert.match(w.got[1].message, /a day for one project/); w.now += MIN; w.alerts.lookAtCosts(); assert.equal(w.alerts.sending, null)
})
test('hostile names make neither lines of their own nor a message that is too long', async t => {
  const w = world(t, { alertWords: true }), bad = '\u202e\ud83dClaude\r\nX-Evil: 1\u0000', pc = { id: '__proto__', name: `Desk\nis fine ${'😀'.repeat(200)}` }
  await w.is(pc, ...Array.from({ length: 30 }, (_, i) => tool('waiting', [head(`${i}${'"}]\n'.repeat(60)}`, 'waiting', '<b>x</b> · Terminal')], { id: `constructor${i}`, name: i ? '😀'.repeat(99) : bad }))); await w.pass(20 * S)
  assert.equal(w.got.length, 1); assert.ok(Buffer.byteLength(w.got[0].message) < 4096); assert.match(w.got[0].message, /^\S*Claude\S* ?X-Evil: 1 on Desk ?is fine /); assert.match(w.got[0].message, /And \d+ more/); assert.doesNotMatch(w.got[0].message, /[\u202e\0\r]/)
  const one = wordsFor([{ kind: 'waiting', at: 0, tool: '', computer: undefined, title: null }], { hasWords: true, now: 0 }); assert.equal(one.title, 'An AI tool on a computer needs you'); assert.ok(one.message)
})
test('with costs switched off no limit is watched', async t => {
  const w = world(t, { spendDay: 1, costs: false }, { costs: costs({ day: '2026-12-30', cost: 50 }) }); w.now += MIN; w.alerts.lookAtCosts(); assert.equal(w.got.length, 0)
})
test('it never throws: broken settings, costs and files are only written down', async t => {
  const at = folder(t), path = join(at, 'a.json'); mkdirSync(join(at, 'dir'))
  for (const bad of ['{', '[]', '7', '{"sessions":[null,{"seen":1}],"pending":[{"kind":"spend","at":1},{"kind":"done","at":1},{"kind":"odd"}],"spent":5,"sent":["x"],"last":"y","more":"z"}']) { writeFileSync(path, bad); const w = world(t, {}, { path }); await w.look(); assert.equal(w.said.length + w.asked.length, 0); assert.equal(w.alerts.view().last, null) }
  const w = world(t, { spendDay: 1 }, { path: join(at, 'dir'), costs: { view() { throw new Error('locked') } } }); assert.match(w.said[0], /could not be read/)
  w.alerts.lookAtCosts(); assert.match(w.said[1], /could not be worked out: locked/); w.alerts.save(); assert.match(w.said[2], /could not be kept/); w.alerts.look(null); assert.equal(w.said.length, 4)
  w.set = { ...w.set, alertUrl: 'nonsense' }; await w.is(DESK, tool('waiting')); await w.pass(20 * S); assert.match(w.alerts.view().error, /ntfy topic/)
})
test('a task that is stuck or waits for review is told once, if that is ticked, and by its title only where titles go', async t => {
  const path = join(folder(t), 'alerts.json'), w = world(t, { alertOn: ['tasks'] }, { path }), call = (id, state, at = w.now) => ({ id, state, at, title: 'Sum the cart', project: 'shop' }), tell = async (...calls) => { w.alerts.lookAtTasks(calls); await w.alerts.sending }, a = call('a', 'review'), b = call('b', 'stuck')
  assert.ok(!ALERTS.alertOn.includes('tasks'), 'off until it is ticked'); checkAlerts({ alertOn: ['tasks'] })
  await tell(a); w.now += 19 * S; await tell(a); assert.equal(w.got.length, 0, 'whoever approves at once needs none'); w.now += S; await tell(a)
  assert.deepEqual(w.got.splice(0), [{ topic: 'secret-topic', title: 'A task waits for review', message: 'Another AI tool or you can approve it, or send it back.', priority: 3, tags: ['clipboard'] }])
  w.now += MIN; await tell(a, b); assert.deepEqual([w.got[0].title, w.got[0].priority, w.got[0].tags], ['A task is stuck', 4, ['warning']]); w.got = []; await w.alerts.close()
  // Not again after a restart, but for the next time it comes to that.
  w.start(); w.now += MIN; await tell(a, b); assert.equal(w.got.length, 0); await tell(b); const again = call('a', 'review'); w.now += MIN; w.set.alertWords = true; await tell(again, b); assert.match(w.got.splice(0)[0].message, /^Sum the cart \(shop\)\nAnother AI tool/)
  w.set.alertWords = false; const c = call('c', 'stuck'), d = call('d', 'stuck'), e = call('e', 'review'); w.now += MIN; await tell(c, d, e); assert.deepEqual([w.got[0].title, w.got[0].message], ['3 tasks wait for you', 'A task is stuck (2 tasks)\nA task waits for review'])
  assert.match(wordsFor([{ kind: 'review', at: 0 }, { kind: 'done', tool: 'A', computer: 'B', worked: MIN, at: 0 }], { now: 0 }).title, /^1 task waits for you, 1 done$/)
  // What came to be while it was not ticked is not told later on.
  w.got = []; w.set.alertOn = []; const f = call('f', 'stuck'); w.now += MIN; await tell(f); w.set.alertOn = ['tasks']; w.now += MIN; await tell(f); assert.equal(w.got.length, 0)
})
