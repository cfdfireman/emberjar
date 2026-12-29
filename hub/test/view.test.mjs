import assert from 'node:assert/strict'
import test from 'node:test'
import { ago, embers, headline, presetsBy, shown, snippet, TOOLS, until, visible } from '../public/view.js'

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
