// What the hub keeps of itself and of its computers: the list of lookups, who calls how often and why, and its memory.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { connect } from 'node:net'
import { join } from 'node:path'
import test from 'node:test'
import { gzipSync } from 'node:zlib'
import { Activity, MOST } from '../lib/activity.mjs'
import { Contacts, news } from '../lib/contacts.mjs'
import { LARGEST } from '../lib/engine.mjs'
import { Memory, MOST as LOOKS, rssOf } from '../lib/memory.mjs'
import { clean } from '../lib/status.mjs'
import { folder, hub, report, till } from './kit.mjs'

const pause = ms => new Promise(r => setTimeout(r, ms))
const one = (n, more) => ({ at: n, who: 'me', tool: 'search_docs', about: `q${n}`, library: '', ms: 1, ok: true, ...more })

test('activity: it is still there after a restart, and never longer than it may be', async t => {
  const path = join(folder(t), 'activity.json'), a = new Activity({ path, wait: 5 })
  for (let i = 1; i <= MOST + 50; i++) a.add(one(i))
  assert.equal(a.all.length, MOST); a.save()
  const again = new Activity({ path }); assert.deepEqual([again.all.length, again.all[0].about, again.all.at(-1).at], [MOST, `q${MOST + 50}`, 51])
  a.add(one(9999)); await pause(40); assert.equal(new Activity({ path }).all[0].at, 9999, 'written a moment later by itself')
  assert.equal(a.clear(), MOST); assert.deepEqual(new Activity({ path }).all, []); a.save()
})
test('activity: what is no list is none, and a full disk only costs the keeping', t => {
  const at = folder(t), said = []
  for (const bad of ['{}', 'x', '[null, 5, {"tool": "a"}, {"tool": "a", "at": 1}]']) { writeFileSync(join(at, 'a.json'), bad); assert.ok(new Activity({ path: join(at, 'a.json') }).all.length <= 1, bad) }
  mkdirSync(join(at, 'taken')); const a = new Activity({ path: join(at, 'a.json'), log: l => said.push(l) }); a.path = join(at, 'taken')
  a.add(one(1)); a.save(); assert.equal(a.all.length, 2); assert.match(said[0], /could not be kept/)
})

const R = (change = () => {}) => { const r = report(); r.tools[0].lines = [{ mark: 'head', text: 'shop' }, { mark: 'now', text: 'Build', time: '5s' }]; change(r.tools[0], r); return clean(r) }
test('a report tells what is new in it, and a clock that only runs on is no news', () => {
  assert.deepEqual(news(undefined, R()), ['first report']); assert.deepEqual(news(R(), R()), [])
  assert.deepEqual(news(R(), R(t => { t.lines[1].time = '6s' })), ['clock']); assert.deepEqual(news(R(), R(t => { t.lines[1].time = '6s'; t.lines[1].runs = 6; t.at = '2026-12-28T12:00:09Z' })), ['Claude: did something'])
  assert.deepEqual(news(R(), R(t => { t.state = 'waiting'; t.word = 'needs you' })), ['Claude: waiting']); assert.deepEqual(news(R(), R(t => { t.lines[1].text = 'Test' })), ['Claude: a step']); assert.deepEqual(news(R(), R(t => { t.word = 'thinking' })), ['Claude: a step'])
  assert.deepEqual(news(R(), R(t => { t.model = 'x'; t.web = { asked: 1 }; t.ai = { asked: 2 } })), ['Claude: model or program', 'Claude: used the web', 'Claude: talked with its AI model'])
  assert.deepEqual(news(R(), R((t, r) => { r.app = 'new'; r.setup = { may: true } })), ['settings of the AI tools', 'new version'])
  assert.deepEqual(news(R(), R(t => { t.id = 'codex'; t.name = 'Codex' })), ['Codex: found', 'a tool is gone'])
})
test('contacts: how often, how much and why, for each computer, within bounds', () => {
  let now = 1e6; const c = new Contacts(() => now), send = (before, after, raw = '{"v":1}') => c.report('a', raw, raw.length, before, after)
  assert.equal(c.view('a'), null); assert.equal(c.raw('a'), null)
  send(undefined, R()); now += 1000; send(R(), R()); now += 1000; send(R(), R(t => { t.lines[1].time = '9s' })); c.add('a', 'picture')
  const v = c.view('a'); assert.deepEqual(v.kinds.map(k => [k.kind, k.count, k.minute, k.minuteBytes]), [['changed', 1, 1, 7], ['clock', 1, 1, 7], ['regular', 1, 1, 7], ['picture', 1, 1, 0]]); assert.deepEqual([v.why, v.at, v.since], [['first report'], 1e6, 1e6])
  now += 61_000; assert.deepEqual(c.view('a').kinds.map(k => [k.count, k.minute, k.bytes]), [[1, 0, 7], [1, 0, 7], [1, 0, 7], [1, 0, 0]])
  for (let i = 0; i < 2000; i++) c.add('a', 'history', 5); assert.equal(c.of('a').kinds.get('history').recent.length, 600); assert.equal(c.view('a').kinds.at(-1).count, 2000)
  assert.equal(c.raw('a'), '{"v":1}'); send(R(), R(), 'x'.repeat(200_001)); assert.equal(c.raw('a'), null, 'one that large is not kept'); c.forget('a'); assert.equal(c.view('a'), null)
})
test('a report may come packed, is counted as sent, and can be read as it came', async t => {
  const h = await hub(t), pc = h.keys.make('computer', 'PC'), id = /^ej_(\w{12})_/.exec(pc.token)[1], tools = h.keys.make('tools', 'x').token, state = async () => (await h.ask('GET', '/api/state')).json
  assert.equal((await h.ask('GET', `/api/reports/${id}`)).status, 404, 'none yet')
  const raw = JSON.stringify(report()), packed = gzipSync(raw), headers = { 'content-encoding': 'gzip' }
  const r = await h.ask('POST', '/api/report', packed, { token: pc.token, headers }); assert.deepEqual([r.status, r.headers.get('accept-encoding')], [204, 'gzip'])
  const s = await state(); assert.equal(s.computers[0].tools[0].state, 'working'); assert.equal(s.traffic.find(l => l.link === id).bytes, packed.length); assert.deepEqual(s.computers[0].contact.kinds.map(k => [k.kind, k.bytes]), [['changed', packed.length]])
  assert.equal((await h.ask('GET', `/api/reports/${id}`)).json.text, raw); for (const token of [pc.token, tools]) assert.equal((await h.ask('GET', `/api/reports/${id}`, undefined, { token })).status, 403)
  for (const bad of [Buffer.from('no zip'), gzipSync(Buffer.alloc(3 << 20))]) assert.equal((await h.ask('POST', '/api/report', bad, { token: pc.token, headers })).status, 400)
  const near = (await h.ask('GET', '/api/traffic', undefined, { token: pc.token })).json; assert.deepEqual(near.contact.kinds.map(k => k.kind), ['changed', 'picture'])
  await h.ask('POST', '/api/connect', { tool: 'claude' }, { token: pc.token }); await h.ask('POST', '/api/history', { v: 1, talks: [] }, { token: pc.token }); assert.deepEqual((await state()).computers[0].contact.kinds.map(k => k.kind), ['changed', 'picture', 'history', 'setup'])
  await h.ask('DELETE', `/api/keys/${id}`); assert.equal(h.contacts.all.size, 0); assert.equal(h.keys.seen.has(id), false, 'nothing of it is left')
})
test('the page gets the last lookups and all of them when asked, and can delete them', async t => {
  const h = await hub(t); for (let i = 1; i <= 120; i++) h.activity.add(one(i))
  const s = (await h.ask('GET', '/api/state')).json; assert.deepEqual([s.log.length, s.logged, s.log[0].at], [100, 120, 120]); assert.equal((await h.ask('GET', '/api/activity')).json.length, 120)
  assert.equal((await h.ask('DELETE', '/api/activity')).json.logged, 0); assert.deepEqual(JSON.parse(readFileSync(join(h.data, 'activity.json'), 'utf8')), [])
})

test('memory: what each uses, for a day and no longer', async t => {
  assert.equal(rssOf(5, () => 'Name:\tnode\nVmRSS:\t  204800 kB\n'), 200 << 20); assert.equal(rssOf(5, () => 'Name: x'), null); assert.equal(rssOf(null), null); assert.equal(rssOf(5, () => { throw new Error('gone') }), null)
  let now = 0; const m = new Memory({ engine: () => 7, now: () => now, own: () => ({ rss: 80 << 20, heapUsed: 12 << 20 }), of: pid => pid === 7 ? 150 << 20 : null }); assert.equal(m.view(), null)
  for (; now < LOOKS + 5; now++) m.look(); assert.equal(m.all.length, LOOKS); assert.deepEqual(m.view(), { at: LOOKS + 4, hub: 80, heap: 12, engine: 150 })
  const own = new Memory({}); own.look(); assert.ok(own.view().hub > 10); assert.equal(own.view().engine, null)
  const h = await hub(t), s = (await h.ask('GET', '/api/state')).json; assert.ok(s.memory.hub > 10 && s.began <= Date.now()); assert.deepEqual((await h.ask('GET', '/api/memory')).json, [s.memory])
  assert.ok(h.h.engine.pid > 0); assert.ok(h.h.engine.child.spawnargs.includes(`--max-old-space-size=${LARGEST}`)); await h.h.engine.stop(); assert.equal(h.h.engine.pid, null)
})
test('a page that sleeps does not fill the memory, and is let go after a while', async t => {
  const h = await hub(t, { patience: 1500 }), pc = h.keys.make('computer', 'PC').token, before = h.status.listeners.size, sockets = new Set()
  h.server.on('connection', s => sockets.add(s))
  const page = connect(new URL(h.url).port, '127.0.0.1'); page.on('error', () => {}); t.after(() => page.destroy()); page.pause()
  page.write(`GET /api/events HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer ${h.admin}\r\n\r\n`)
  await till(() => h.status.listeners.size === before + 1); const [its] = sockets
  // Two hundred states of half a megabyte each: all of them would be a hundred.
  const big = n => { const r = report(); r.tools[0].lines = Array.from({ length: 2900 }, (_, i) => ({ mark: 'now', text: `${n} ${i} `.padEnd(150, 'x') })); return r }
  let most = 0
  for (let n = 0; n < 200 && h.status.listeners.size > before; n++) { h.status.report({ id: 'a'.repeat(12), name: 'PC' }, big(n)); most = Math.max(most, its.writableLength); if (n % 20 === 0) await pause(5) }
  assert.ok(most < 4 << 20, `${most} bytes were waiting`); assert.ok(pc)
  await till(() => h.status.listeners.size === before, 10_000)
})
