import assert from 'node:assert/strict'
import test from 'node:test'
import { ago, amount, embers, flows, flowWords, headline, PARTS, presetsBy, reach, shown, snippet, TOOLS, until, visible, WAYS } from '../public/view.js'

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
  assert.deepEqual(f.on, { net: { down: true, up: false }, pc: { down: false, up: true }, web: { down: true, up: false } })
  assert.equal(flowWords(f), 'Data is flowing: Internet to PC, Claude: web page; Internet to Emberjar, react docs; PC to Emberjar, live status')
  assert.deepEqual([flows([], []).isIdle, flowWords(flows([], []))], [true, 'No data is flowing right now'])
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
