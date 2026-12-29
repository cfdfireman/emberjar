import assert from 'node:assert/strict'
import test from 'node:test'
import { ago, amount, embers, flows, flowWords, headline, PARTS, presetsBy, reach, setupOf, shown, snippet, speed, TOOLS, until, visible, wantedOf, WAYS } from '../public/view.js'

const pc = (online, ...tools) => ({ online, tools: tools.map(([id, state, there = true]) => ({ id, name: id, state, there })) })
test('times in words', () => {
  const now = 1e12, m = 60_000
  assert.deepEqual([null, now, now - 5 * m, now - 120 * m, now - 3000 * m].map(a => ago(a, now)), ['never', 'just now', '5 min ago', '2 h ago', '2 d ago'])
  assert.deepEqual([until(now + m, now), until(now + 90_000, now)], ['1 more minute', '2 more minutes'])
})
test('the headline says the most urgent first', () => {
  assert.equal(headline([]), 'The jar is still empty'); assert.equal(headline([pc(false, ['a', 'working'])]), 'No computer is online'); assert.equal(headline([pc(true, ['a', 'idle'])]), 'All is calm')
  assert.equal(headline([pc(true, ['a', 'working'], ['b', 'waiting'], ['c', 'maybe'], ['d', 'error'], ['e', 'waiting'])]), '2 need you, 1 may need you, 1 stopped with an error, 1 at work')
  assert.equal(headline([pc(true, ['a', 'waiting'])]), '1 needs you')
})
test('one ember for each tool, by its most urgent state', () => {
  assert.deepEqual(embers([pc(true, ['b', 'idle'], ['a', 'idle'], ['x', 'none'], ['y', 'idle', false]), pc(true, ['b', 'working']), pc(false, ['z', 'waiting'])]).map(e => [e.id, e.state]), [['b', 'working'], ['a', 'idle']])
  assert.deepEqual(shown(pc(true, ['b', 'idle'], ['a', 'idle'], ['c', 'waiting'])).map(t => t.id), ['c', 'a', 'b'])
})
test('lines behind one that is closed do not show', () => { const l = [{ key: 'k' }, { in: 'k' }, {}]; assert.equal(visible(l, () => false).length, 2); assert.equal(visible(l, k => k === 'k').length, 3) })
test('ready-made docs: each name once, or all versions of what is looked for', () => {
  const all = [{ name: 'Angular', version: '21' }, { name: 'Angular', version: '20' }, { name: 'CSS', version: '' }]
  assert.deepEqual(presetsBy(all, ' ').map(p => p.name + p.version), ['Angular', 'CSS']); assert.equal(presetsBy(all, 'angular').length, 2); assert.equal(presetsBy(all, 'ANGULAR 20')[0].version, '20')
})
test('each tool gets the address and the key in its own form', () => {
  for (const k of Object.keys(TOOLS)) { const s = snippet(k, 'http://jar/mcp', 'KEY'); assert.ok(s.includes('http://jar/mcp') && s.includes('Bearer KEY'), k); if (s.startsWith('{')) JSON.parse(s) }
  assert.equal(JSON.parse(snippet('cursor', 'u', 'k')).mcpServers.emberjar.url, 'u')
  // VS Code reads its own mcp.json only until February 2027: this is the file of its Copilot, and of the Copilot CLI.
  assert.deepEqual(JSON.parse(snippet('copilot', 'u', 'k')).mcpServers.emberjar, { type: 'http', url: 'u', headers: { Authorization: 'Bearer k' }, tools: ['*'] }); assert.match(TOOLS.copilot.about, /\.copilot\/mcp-config\.json/)
  // Antigravity does not know the httpUrl of Gemini CLI and Android Studio.
  assert.deepEqual(JSON.parse(snippet('antigravity', 'u', 'k')).mcpServers.emberjar, { serverUrl: 'u', headers: { Authorization: 'Bearer k' } }); assert.match(TOOLS.antigravity.about, /\.gemini\/config\/mcp_config\.json/)
  // Android Studio takes `url` for the older way of connecting.
  assert.deepEqual(JSON.parse(snippet('studio', 'u', 'k')).mcpServers.emberjar, { httpUrl: 'u', headers: { Authorization: 'Bearer k' } })
})
test('amounts of data in words', () => assert.deepEqual([0, 999, 1500, 999_400, 999_600, 12_340_000, 2.5e9].map(amount), ['0 B', '999 B', '2 KB', '999 KB', '1 MB', '12.3 MB', '2.5 GB']))
test('which way data flows, the newest first and the constant reports last', () => {
  const l = (link, way, what, at, on, bytes = 0, isPart = false) => ({ link, way, what, at, on, bytes, isPart }), pcs = [{ id: 'a', name: 'PC' }]
  const f = flows([l('a', 'up', 'live status', 9, true, 1200), l('net', 'down', 'react docs', 5, true, 0, true), l('a', 'down', 'zod docs', 7, false, 5000), l('web a', 'down', 'Claude: web page', 6, true, 2000, true), l('other', 'up', 'list of docs', 1, false, 10)], pcs)
  assert.deepEqual(f.lines.map(x => `${x.from}>${x.to} ${x.what} ${x.much}`.trim()), ['Internet>PC Claude: web page 2 KB or more', 'Internet>Emberjar react docs', 'Emberjar>PC zod docs 5 KB', 'another AI tool>Emberjar list of docs 10 B', 'PC>Emberjar live status 1 KB'])
  const bits = w => ['down', 'up'].filter(k => w[k].on).join('+')
  assert.deepEqual([bits(f.ways.net), ...f.ways.pcs.map(p => `${p.name} ${bits(p.pc)} ${bits(p.web)}`)], ['down', 'PC up down', 'Another AI tool  '])
  assert.equal(flowWords(f), 'Data is flowing: Internet to PC, Claude: web page; Internet to Emberjar, react docs; PC to Emberjar, live status')
  assert.deepEqual([flows([], []).isIdle, flowWords(flows([], []))], [true, 'No data is flowing right now'])
  // One's own network, the talk with an AI model, and how fast.
  const g = flows([{ ...l('lan', 'down', 'search by meaning', 3, true, 10), rate: 900 }, { ...l('ai a', 'up', 'Claude: AI model', 2, true), rate: 0 }, { ...l('net', 'up', 'x', 1, true, 5), rate: 1500 }], pcs)
  assert.deepEqual(g.lines.map(x => `${x.from}>${x.to}`), ['Your network>Emberjar', 'PC>Internet', 'Emberjar>Internet']); assert.deepEqual([g.ways.net.up.rate, g.ways.net.down.on, g.ways.pcs[0].web.up.on, g.ways.pcs.length], [1500, false, true, 1])
  assert.deepEqual([speed(0), speed(1500), speed(40)], ['', '2 KB/s', '40 B/s'])
  // Each computer by itself; from five on the last ones share a place.
  const many = 'abcde'.split('').map((id, i) => ({ id, name: id.toUpperCase(), online: i === 4 })), of = flows([l('b', 'down', 'x', 1, true), l('e', 'up', 'x', 1, true), l('web d', 'down', 'x', 1, true)], many).ways.pcs
  assert.deepEqual(of.map(p => `${p.name} ${p.online} ${bits(p.pc)} ${bits(p.web)}`), ['A false  ', 'B false down ', 'C false  ', '2 more true up down'])
  const six = flows([l('other', 'down', 'x', 1, true)], many).ways.pcs; assert.deepEqual([six.length, six[3].name, bits(six[3].pc), bits(six[0].pc)], [4, '3 more', 'down', ''])
})

test('the Connect page says for each part and each tool what it is for', () => {
  assert.ok(PARTS.rows.every(r => r.length === PARTS.heads.length + 1 && r.every(c => c.length > 3)))
  assert.deepEqual(Object.keys(WAYS), ['tray', 'node', 'linux'])
  assert.ok(Object.values(WAYS).every(w => w.name && w.where && w.what.endsWith('.') && w.when.endsWith('.')))
  // Docs with each prompt: only where a tool lets a program add something to one.
  assert.deepEqual(Object.keys(TOOLS).filter(t => reach(t).startsWith('Docs without asking works')), ['claude', 'codex', 'gemini'])
  assert.deepEqual(Object.keys(TOOLS).filter(t => reach(t).includes('Live page')), ['antigravity', 'studio'])
  const last = PARTS.rows.find(r => r[0] === 'Works with')
  assert.equal(last[3], 'Claude Code, Codex and Gemini CLI'); assert.match(last[2], /Antigravity and Android Studio/)
})

test('one-touch setup: what the page offers for a computer, and why it can not', () => {
  const setup = { may: true, docs: false, did: '', done: [], tools: [{ id: 'claude', name: 'Claude Code', on: true }, { id: 'codex', name: 'Codex', on: false }] }, c = { online: true, isAsked: false, setup }
  for (const [no, why] of [[{ ...c, online: false }, /Offline/], [{ ...c, setup: null }, /older/], [{ ...c, setup: { ...setup, may: false } }, /settings/], [{ ...c, setup: { ...setup, docs: null, tools: [] } }, /No AI tool/]]) { assert.match(setupOf(no).why, why); assert.equal(setupOf(no).items.length, 0) }
  const all = setupOf(c); assert.equal(all.button, 'Connect everything'); assert.equal(all.isAll, false)
  assert.deepEqual(wantedOf(all.items), { tools: ['claude', 'codex'], docs: true, off: false })
  const some = setupOf(c, new Set(['claude', 'docs'])); assert.equal(some.button, 'Connect 1 of 3'); assert.deepEqual(wantedOf(some.items, true), { tools: ['codex'], docs: false, off: true })
  assert.equal(setupOf({ ...c, isAsked: true }).button, 'Setting up…')
  assert.equal(setupOf({ ...c, setup: { ...setup, docs: null, tools: [setup.tools[0]] } }).isAll, true)
})
