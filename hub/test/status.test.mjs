import assert from 'node:assert/strict'
import test from 'node:test'
import { clean, GONE, Status, urgency } from '../lib/status.mjs'
import { report } from './kit.mjs'

test('only what is known is taken, each at a sane size', () => {
  assert.equal(clean(null), null); assert.equal(clean({ v: 2, tools: [] }), null); assert.equal(clean({ v: 1 }), null)
  const r = clean({ v: 1, os: 'mac', extra: 1, tools: [{ name: 'x'.repeat(999), state: '<b>', at: 'never', lines: [{ mark: 'odd', text: 'a\u0000\u202eb', depth: 99, state: 'working' }, null, { mark: 'head', state: 'waiting' }] }, null] })
  assert.deepEqual([r.os, r.extra, r.tools[0].name.length, r.tools[0].state, r.tools[0].at, r.tools[0].there], ['windows', undefined, 60, 'none', null, false])
  assert.deepEqual(r.tools[0].lines.map(l => [l.mark, l.text, l.depth, l.state]), [['note', 'ab', 6, null], ['note', '', 0, null], ['head', '', 0, 'waiting']])
  const many = clean({ v: 1, tools: Array.from({ length: 40 }, () => ({ lines: Array.from({ length: 500 }, () => ({ text: 'x' })) })) })
  assert.deepEqual([many.tools.length, many.tools.reduce((n, t) => n + t.lines.length, 0)], [30, 3000])
})
test('how far a session, a step or an agent is, and what kind of agent, only as the page can draw it', () => {
  const of = l => { const { bar, share, crew } = clean({ v: 1, tools: [{ lines: [l] }] }).tools[0].lines[0]; return [bar, share, crew] }
  assert.deepEqual(of({ bar: 'ddnxo', share: 40, crew: { trade: 'code', name: 'Programmer', model: 'Opus 5.6', extra: 1 } }), ['ddnxo', 40, { trade: 'code', name: 'Programmer', model: 'Opus 5.6' }])
  assert.deepEqual(of({ bar: 'd"><b', share: 101, crew: { trade: '"onclick', name: 5 } }), ['', null, { trade: 'allround', name: '', model: '' }])
  for (const share of [-1, 1.5, '40', null, undefined]) assert.equal(of({ share, crew: 'x' })[1], null)
  assert.deepEqual(of({ share: 0 }), ['', 0, null]); assert.equal(of({ bar: 'd'.repeat(61) })[0], '')
})
test('a computer that says nothing for a while is offline, and one never heard of is listed', () => {
  let now = 1000
  const s = new Status(() => now), pcs = [{ id: 'a', name: 'B-PC', os: 'windows' }, { id: 'b', name: 'A-PC', os: 'linux' }]
  let told = 0; const deaf = s.listen(() => told++)
  assert.equal(s.report(pcs[0], report()), true); assert.equal(s.report(pcs[0], {}), false)
  assert.deepEqual(s.view(pcs).map(c => [c.name, c.online]), [['A-PC', false], ['B-PC', true]])
  now += GONE
  assert.equal(s.view()[0].online, false)
  s.forget('a'); s.forget('a'); assert.equal(told, 2)
  deaf(); s.tell(); assert.equal(told, 2)
  assert.equal(s.view().length, 0)
})
test('in words, for an AI tool', () => {
  const s = new Status(() => 0), pc = { id: 'a', name: 'Desk' }
  assert.match(s.words(), /No computer/)
  s.report(pc, report('waiting'))
  const words = s.words()
  assert.match(words, /Desk:\n {2}Claude: waiting \(Opus 5\.6, Terminal\)/); assert.match(words, /\[x\] 2 steps done/); assert.match(words, /\[>\] Fix it, 3s/); assert.doesNotMatch(words, /hidden step/)
  assert.match(s.words({ computer: 'other' }), /No computer/); assert.match(s.words({ tool: 'codex' }), /nothing at work/)
  s.report(pc, report('idle')); assert.match(s.words(), /nothing at work/); assert.match(s.words({ all: true }), /Claude: idle/)
  assert.match(s.words({}, [{ id: 'z', name: 'Old', os: 'linux' }]), /Old: offline/)
  assert.ok(urgency('waiting') > urgency('working'))
})
