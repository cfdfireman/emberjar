import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { Status } from '../lib/status.mjs'
import { sessionsOf, Timeline } from '../lib/timeline.mjs'

const S = 1000, MIN = 60 * S, HOUR = 60 * MIN, DAY = 24 * HOUR, START = Date.parse('2026-12-30T12:00:00Z'), DESK = { id: 'd', name: 'Desk' }, LAP = { id: 'l', name: 'Laptop' }
const head = (text, state, about = 'Terminal') => ({ mark: 'head', text, about, state })
const tool = (state, lines = [], more = {}) => ({ id: 'claude', name: 'Claude', state, there: true, source: 'Terminal', lines, ...more })

/** A hub's status, a clock and a timeline. Everything is told in seconds from the start. */
function world(t, { path } = {}) {
  const at = path ? '' : mkdtempSync(join(tmpdir(), 'emberjar-test-')); path ??= join(at, 'timeline.db')
  const w = { now: START, path, said: [] }
  w.start = () => { w.status = new Status(() => w.now); w.line = new Timeline({ path, now: () => w.now, log: l => w.said.push(l) }) }
  // An open file can not be deleted on Windows.
  w.start(); t.after(() => { try { w.line.close() } catch { /* closed already */ } if (at) rmSync(at, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) })
  w.look = () => w.line.look(w.status.view())
  w.is = (at, pc, ...tools) => { w.now = START + at * S; w.status.report(pc, { v: 1, tools }); w.look() }
  /** The same report every 15 s, both ends included. */
  w.stay = (from, to, pc, ...tools) => { for (let at = from; at < to; at += 15) w.is(at, pc, ...tools); w.is(to, pc, ...tools) }
  w.day = (from = START, to = START + DAY) => w.line.day(from, to).computers
  w.parts = (n = 0) => (w.day()[n]?.tools ?? []).flatMap(x => x.stretches.map(s => [s.state, (s.from - START) / S, (s.to - START) / S, s.title, s.project]))
  return w
}

test('the sessions of a tool, with title and project as far as the report has them', () => {
  const of = (about, text = 'Fix it', source = 'Terminal') => { const [s] = sessionsOf(tool('working', [head(text, 'working', about)], { source })); return [s.title, s.project] }
  assert.deepEqual(of('shop · Terminal · 12k in, 3k out · 2 pending · done 15:40'), ['Fix it', 'shop']); assert.deepEqual(of('shop'), ['Fix it', 'shop'])
  assert.deepEqual(of('Terminal · 12k in, 3k out', 'shop'), ['shop', 'shop']); assert.deepEqual(of('', 'shop'), ['shop', 'shop']); assert.deepEqual(of('≈ 5 min left, rough guess', 'shop'), ['shop', 'shop']); assert.deepEqual(of('New Editor', 'shop', 'New Editor · 1k in, 2k out'), ['shop', 'shop']); assert.deepEqual(of('Terminal', 'Session'), ['', ''])
  assert.deepEqual(sessionsOf(tool('none')), []); assert.deepEqual(sessionsOf(tool('working', [], { there: false })), [])
  // Older programs tell of a session without its state.
  assert.deepEqual(sessionsOf(tool('waiting', [head('shop', 'none')])).map(s => [s.state, s.title]), [['waiting', 'shop']]); assert.deepEqual(sessionsOf(tool('waiting', [head('a', 'working'), head('b', 'none')])).map(s => [s.state, s.title]), [['working', 'a'], ['waiting', '']])
})
test('working, waiting and stuck, one after the other', t => {
  const w = world(t), h = s => [head('Fix the cart', s, 'shop · Terminal')]
  w.stay(0, 60, DESK, tool('working', h('working'))); w.stay(70, 100, DESK, tool('waiting', h('waiting'))); w.stay(110, 170, DESK, tool('maybe', h('maybe'))); w.is(180, DESK, tool('error', h('error'))); w.is(190, DESK, tool('working', h('working'))); w.is(200, DESK, tool('idle'))
  assert.deepEqual(w.parts(), [['working', 0, 70, 'Fix the cart', 'shop'], ['waiting', 70, 110, 'Fix the cart', 'shop'], ['stuck', 110, 190, 'Fix the cart', 'shop'], ['working', 190, 200, 'Fix the cart', 'shop']])
  const [{ name, tools: [x] }] = w.day(); assert.deepEqual([name, x.id, x.name, x.worked, x.waited], ['Desk', 'claude', 'Claude', 80 * S, 40 * S])
})
test('a short rest is none, a longer one is, and a state that comes and goes does not lie upon itself', t => {
  const w = world(t)
  w.stay(0, 30, DESK, tool('working')); w.stay(40, 80, DESK, tool('idle')); w.stay(99, 120, DESK, tool('working')); w.stay(130, 175, DESK, tool('idle')); w.is(190, DESK, tool('working')); w.is(200, DESK, tool('idle'))
  assert.deepEqual(w.parts().map(p => p.slice(0, 3)), [['working', 0, 130], ['working', 190, 200]])
  for (let i = 0; i < 20; i++) w.is(1000 + i * 5, LAP, tool(i % 2 ? 'waiting' : 'working')); w.is(1100, LAP, tool('idle'))
  const [x] = w.day()[1].tools; assert.deepEqual([x.worked, x.waited, x.stretches.length], [50 * S, 50 * S, 20])
})
test('a computer that goes offline ends at its last report, and goes on if it is back within a minute', t => {
  const w = world(t)
  w.stay(0, 60, DESK, tool('working')); for (let at = 65; at < 300; at += 5) { w.now = START + at * S; w.look() } assert.deepEqual(w.parts().map(p => p.slice(0, 3)), [['working', 0, 60]])
  w.is(300, DESK, tool('working')); w.is(315, DESK, tool('working')); w.is(370, DESK, tool('working')); w.is(430, DESK, tool('idle')); assert.deepEqual(w.parts().map(p => p.slice(0, 3)), [['working', 0, 60], ['working', 300, 370]])
})
test('after a restart it goes on where it was, or ended where it was last seen', t => {
  const w = world(t), again = () => { w.line.close(); w.start() }
  w.stay(0, 60, DESK, tool('working', [head('Fix', 'working')])); w.is(60, LAP, tool('waiting')); w.is(70, LAP, tool('waiting')); again()
  w.is(100, DESK, tool('working', [head('Fix', 'working')])); w.is(110, DESK, tool('idle')); w.is(140, LAP, tool('waiting')); w.is(150, LAP, tool('waiting')); again()
  assert.deepEqual(w.parts(0).map(p => p.slice(0, 3)), [['working', 0, 110]]); assert.deepEqual(w.parts(1).map(p => p.slice(0, 3)), [['waiting', 60, 70], ['waiting', 140, 150]])
  w.is(160, LAP, tool('working')); w.is(170, LAP, tool('idle')); assert.deepEqual(w.parts(1).at(-2).slice(0, 3), ['waiting', 140, 150], 'what was at the end is not made up'); assert.deepEqual(w.parts(1).at(-1).slice(0, 3), ['working', 160, 170])
})
test('sessions side by side count once, get their title later, and end each by itself', t => {
  const w = world(t), a = head('Fix', 'working', 'shop · Terminal'), same = head('Twin', 'working', 'x · Terminal')
  w.stay(0, 60, DESK, tool('working', [a, head('site', 'working')])); w.stay(75, 120, DESK, tool('working', [a, head('Write', 'working', 'site · Terminal')])); w.is(130, DESK, tool('working', [a])); w.is(140, DESK, tool('idle'))
  assert.deepEqual(w.parts(), [['working', 0, 140, 'Fix', 'shop'], ['working', 0, 130, 'Write', 'site']]); assert.equal(w.day()[0].tools[0].worked, 140 * S)
  w.is(200, LAP, tool('working', [same, same])); w.is(210, LAP, tool('waiting', [{ ...same, state: 'waiting' }, same])); w.is(220, LAP, tool('idle')); const [x] = w.day()[1].tools; assert.deepEqual([x.stretches.length, x.worked, x.waited], [3, 20 * S, 10 * S])
})
test('a part of the day, sorted by name, and never more than two days', t => {
  const w = world(t)
  w.stay(0, 600, LAP, tool('working'), tool('working', [], { id: 'aider', name: 'Aider' })); w.is(700, DESK, tool('working')); w.is(710, DESK, tool('idle'))
  assert.deepEqual(w.day().map(c => [c.name, c.tools.map(x => x.name)]), [['Desk', ['Claude']], ['Laptop', ['Aider', 'Claude']]])
  const part = w.line.day(START + MIN, START + 3 * MIN); assert.deepEqual([part.from, part.to, part.computers.length, part.computers[0].tools[0].worked], [START + MIN, START + 3 * MIN, 1, 2 * MIN]); assert.deepEqual(w.day(START - DAY, START), [])
  for (const [from, to] of [[NaN, 1], [0, Infinity], [5, 5], [6, 5], [0, 2 * DAY + 1], ['0', '1']]) assert.throws(() => w.line.day(from, to), /at most 48 hours/)
})
test('the days that have something, by the clock of the person', t => {
  const w = world(t), at = (11 * HOUR + 50 * MIN) / S; assert.deepEqual(w.line.days(), [])
  w.stay(at, at + 1800, DESK, tool('working')); w.is(at + 1810, DESK, tool('idle')); assert.deepEqual(w.line.days(), ['2026-12-30', '2026-12-31']); assert.deepEqual(w.line.days(60), ['2026-12-31']); assert.deepEqual(w.line.days(-300), ['2026-12-30']); assert.deepEqual(w.line.days('x'), ['2026-12-30', '2026-12-31'])
})
test('few writes, and those who listen hear of them', t => {
  const w = world(t); let told = 0; const deaf = w.line.listen(() => told++), db = new DatabaseSync(w.path, { readOnly: true }), rows = () => db.prepare('SELECT COUNT(*) AS n FROM stretches').get().n
  for (let at = 0; at <= 14; at++) w.is(at, DESK, tool('working')); assert.deepEqual([rows(), told], [0, 0]); w.is(15, DESK, tool('working')); assert.deepEqual([rows(), told], [1, 1])
  for (let at = 16; at <= 60; at++) w.is(at, DESK, tool('working')); assert.deepEqual([rows(), told], [1, 4]); deaf(); w.look(); w.is(65, DESK, tool('idle')); w.line.close(); assert.equal(told, 4); assert.equal(db.prepare('SELECT ended FROM stretches').get().ended, START + 65 * S); db.close()
  if (process.platform !== 'win32') assert.equal(statSync(w.path).mode & 0o777, 0o600)
})
test('what is seen only once has no length, and a clock set back begins anew', t => {
  const w = world(t); w.is(0, DESK, tool('working')); w.now += 20 * S; w.look(); assert.deepEqual(w.day(), [])
  w.is(100, LAP, tool('working')); w.is(110, LAP, tool('working')); w.is(50, LAP, tool('working')); w.is(60, LAP, tool('working')); assert.deepEqual(w.parts().map(p => p.slice(0, 3)), [['working', 50, 60], ['working', 100, 110]])
  w.is(60, LAP, tool('waiting')); w.is(70, LAP, tool('waiting')); assert.deepEqual(w.parts().map(p => p.slice(0, 3))[1], ['waiting', 60, 70], 'two reports in the same moment')
})
test('old ones go, too many go, and the person can remove all or one computer', t => {
  const w = world(t); w.is(0, DESK, tool('working', [head('Secret plan', 'working')])); w.is(10, DESK, tool('working', [head('Secret plan', 'working')])); w.is(10, LAP, tool('working')); w.is(20, LAP, tool('working')); w.is(20, DESK, tool('working'))
  let told = 0; w.line.listen(() => told++); assert.equal(w.line.clear('Desk'), 1); assert.ok(told); assert.deepEqual(w.day().map(c => c.name), ['Laptop']); w.is(30, DESK, tool('working')); w.is(40, DESK, tool('idle')); assert.deepEqual(w.parts().map(p => p.slice(0, 3)), [['working', 30, 40]], 'from then on')
  assert.equal(w.line.clear(), 2); assert.deepEqual(w.day(), []); w.is(50, DESK, tool('working')); w.is(60, DESK, tool('idle')); w.line.save(); w.now += 59 * DAY; w.line.trim(); assert.equal(w.line.days().length, 1); w.now += 2 * DAY; w.line.trim(); assert.equal(w.line.days().length, 0)
  w.line.db.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 200005) INSERT INTO stretches (pc, computer, tool, name, state, began, ended, title, project) SELECT 'd', 'Desk', 'claude', 'Claude', 'working', ${w.now} + i, ${w.now} + i + 1, '', '' FROM n`)
  w.line.added = 10_000; w.now += MIN; w.is((w.now - START) / S, LAP, tool('working')); w.is((w.now - START) / S + 15, LAP, tool('working')); assert.equal(w.line.db.prepare('SELECT COUNT(*) AS n FROM stretches').get().n, 200_000); assert.equal(w.line.added, 0)
})
test('hostile names and too many sessions are only names, and a database that fails ends nothing', t => {
  const w = world(t, { path: ':memory:' }), pc = { id: '__proto__', name: "Desk'); DROP TABLE stretches;--" }, many = Array.from({ length: 900 }, (_, i) => head(`<b>${i}</b>`, 'working', 'constructor · Terminal'))
  w.is(0, pc, tool('working', many, { id: '__proto__', name: '__proto__' })); w.is(10, pc, tool('working', many, { id: '__proto__', name: '__proto__' })); const [c] = w.day(); assert.deepEqual([c.name, c.tools[0].id, c.tools[0].stretches.length, c.tools[0].worked], [pc.name, '__proto__', 200, 10 * S])
  w.line.db.exec('ALTER TABLE stretches RENAME TO away'); w.is(30, pc, tool('working', many)); w.is(45, pc, tool('working', many)); assert.match(w.said[0], /could not be kept/); assert.ok(w.line.unsaved.size > 0)
  w.line.db.exec('ALTER TABLE away RENAME TO stretches'); w.is(60, pc, tool('working', many)); assert.equal(w.day()[0].tools.find(x => x.id === 'claude').worked, 30 * S)
  w.line.db.exec('ALTER TABLE stretches RENAME TO away'); for (let i = 0; i < 6000; i++) w.line.unsaved.add({ from: 0, to: 1 }); w.line.save(); assert.equal(w.line.unsaved.size, 0); w.line.db.exec('ALTER TABLE away RENAME TO stretches')
})
