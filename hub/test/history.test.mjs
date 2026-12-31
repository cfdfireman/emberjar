import assert from 'node:assert/strict'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { settingsFrom, DEFAULTS } from '../lib/app.mjs'
import { around, History, mask, SECRETS } from '../lib/history.mjs'
import { Setups } from '../lib/setup.mjs'
import { daysOf, DAYS, keepOf } from '../public/view.js'
import { folder, hub, report, root, till } from './kit.mjs'

const DAY = 86_400_000, NOW = Date.UTC(2026, 11, 29, 12)
const open = (t, more) => { const h = new History({ path: ':memory:', now: () => NOW, ...more }); t?.after(() => h.close()); return h }
const say = (n, role, text, at = NOW - 60_000 + n) => ({ n, role, at, text })
const talk = (session, messages, more = {}) => ({ tool: 'claude', name: 'Claude Code', session, title: '', project: 'shop', messages, ...more })
const sent = (...talks) => ({ v: 1, talks })

test('history: it is kept once, however often it is sent, and found by its words', t => {
  const h = open(t)
  assert.deepEqual(h.view(), { talks: 0, said: 0, bytes: h.view().bytes, computers: [], tools: [], handoffs: [], waiting: 0, notes: 0 })
  const first = talk('s1', [say(0, 'user', 'Why does the Résumé parser run twice?'), say(5, 'assistant', 'Because the hook is registered two times.')])
  assert.equal(h.put('Desk', sent(first)), 2); assert.equal(h.put('Desk', sent(first)), 2)
  assert.deepEqual([h.view().talks, h.view().said], [1, 2])
  assert.equal(h.search({ query: 'resume RUNNING' })[0].passages[0].text, 'Why does the Résumé parser run twice?', 'other forms of a word, without accents')
  // The last answer grew, a title came, and it goes on at another computer.
  h.put('Laptop', sent(talk('s1', [say(5, 'assistant', 'Because the listener is registered two times.')], { title: 'Double parser', project: '' })))
  const [found] = h.search({ query: 'listener' })
  assert.deepEqual([found.title, found.project, found.computer, found.passages.length, h.view().said], ['Double parser', 'shop', 'Laptop', 1, 2]); assert.deepEqual(h.search({ query: 'hook' }), [], 'the old words are gone')
  assert.deepEqual(h.search({ query: ' ?! ' }), []); assert.deepEqual(h.search({}), []); assert.deepEqual(h.search({ query: '"; DROP TABLE said; -- NEAR( * ' }), [])
})
test('history: what fits best comes first, no more than two passages of each conversation', t => {
  const h = open(t)
  h.put('Desk', sent(talk('a', [0, 1, 2, 3].map(n => say(n, 'user', `cart total number ${n}`))), talk('b', [say(0, 'user', 'the cart is blue')], { tool: 'codex', name: 'Codex', project: 'web_site' })))
  h.put('Laptop', sent(talk('c', [say(0, 'user', 'total eclipse')], { project: '' })))
  const all = h.search({ query: 'cart total' }); assert.equal(all.length, 3); assert.equal(all[0].title, 'cart total number 0'); assert.equal(all[0].passages.length, 2)
  assert.equal(h.search({ query: 'cart total', limit: 1 }).length, 1)
  for (const [by, want] of [[{ tool: 'CODEX' }, 1], [{ project: 'web_' }, 1], [{ project: 'web%' }, 0], [{ computer: 'lap' }, 0], [{ computer: 'desk', tool: 'claude' }, 1]]) assert.equal(h.search({ query: 'cart', ...by }).length, want, JSON.stringify(by))
  assert.deepEqual(h.list().map(t => t.title), ['cart total number 0', 'the cart is blue', 'total eclipse'].sort((a, b) => h.list().findIndex(t => t.title === a) - h.list().findIndex(t => t.title === b)))
  assert.equal(h.list({ tool: 'codex' }).length, 1); assert.equal(h.list({ computer: 'Desk' }).length, 2); assert.equal(h.list({ before: NOW - 60_000 + 1 }).length, 2); assert.equal(h.list({ limit: 1 }).length, 1)
  // The page chooses from a list, so there a name means just that one.
  h.put('Desk', sent(talk('d', [say(0, 'user', 'a red cart')], { project: 'shop-api' })))
  assert.equal(h.search({ query: 'cart', project: 'shop' }).length, 2); assert.deepEqual(h.search({ query: 'cart', project: 'shop', isExact: true }).map(t => t.project), ['shop']); assert.equal(h.search({ query: 'cart', tool: 'Codex', isExact: true }).length, 0); assert.equal(h.search({ query: 'cart', tool: 'codex', computer: 'Desk', isExact: true }).length, 1)
  assert.deepEqual(h.list({ project: 'shop' }).map(t => t.project), ['shop']); assert.deepEqual(h.projects().toSorted(), ['shop', 'shop-api', 'web_site'])
  // A note is found, but it is no conversation.
  h.note('Codex', 'Cart', 'The cart stays blue', { kind: 'decision', project: 'shop' }); assert.ok(!h.list().some(t => t.tool === 'note')); assert.ok(h.search({ query: 'cart stays' }).some(t => t.tool === 'note')); assert.equal(h.view().notes, 1); h.clear('Codex')
  h.remove(h.search({ query: 'red cart' })[0].id)
  assert.deepEqual(h.view().computers.map(c => [c.name, c.talks]), [['Desk', 2], ['Laptop', 1]]); assert.deepEqual(h.view().tools, [{ tool: 'claude', name: 'Claude Code' }, { tool: 'codex', name: 'Codex' }])
})
test('history: only what has the right form is taken, and it is cut to size', t => {
  const h = open(t)
  for (const bad of [null, {}, { v: 2, talks: [] }, { v: 1, talks: 'x' }]) assert.equal(h.put('Desk', bad), null)
  assert.equal(h.put('Desk', sent(null, talk('', [say(0, 'user', 'x')]), talk('s', 'x'), talk('s', [say(0, 'user', 'x')], { tool: 'A B' }), talk('s', [null, say(-1, 'user', 'x'), say(1.5, 'user', 'x'), say(1, 'user', ' \0 '), say(2, 'user', 7)]))), 0)
  assert.equal(h.view().talks, 0)
  h.put('Desk', sent(talk('s', [{ n: 0, role: 'system', at: 'x', text: 'a\u0007b\r\nc\td' }, say(1, 'user', 'z'.repeat(30_000), NOW + DAY)], { title: 'T\n\nx', name: '' })))
  const got = h.read(h.list()[0].id)
  assert.deepEqual([got.title, got.name, got.last, got.messages[0], h.read(got.id, { from: 1 }).messages[0].text.length], ['T x', 'claude', NOW, { n: 0, role: 'assistant', at: NOW, text: 'ab\nc\td' }, 20_000]); assert.equal(h.read('nothing'), null)
  assert.throws(() => h.all(() => { h.db.exec("DELETE FROM talks"); throw new Error('no') }), /no/); assert.equal(h.view().talks, 1, 'all or nothing')
})
test('history: a long conversation is read in parts', t => {
  const h = open(t); h.put('Desk', sent(talk('s', Array.from({ length: 900 }, (_, n) => say(n * 3, 'user', `word${n} `.repeat(3))))))
  const { id } = h.list()[0]; let from = 0, seen = 0, parts = 0
  while (from !== null) { const p = h.read(id, { from, most: 9000 }); assert.equal(p.before, seen); seen += p.messages.length; from = p.next; parts++ }
  assert.deepEqual([seen, h.read(id).messages.length], [900, 400]); assert.ok(parts > 2)
  h.put('Desk', sent(talk('long', [say(0, 'user', 'y'.repeat(5000)), say(1, 'user', 'end')]))); const long = h.search({ query: 'end' })[0].id
  assert.deepEqual([h.read(long, { most: 100 }).messages.map(m => m.text.length), h.read(long, { most: 100 }).next, h.read(long, { from: 1 }).next], [[502], 1, null])
})
test('history: deleted is deleted, also when a computer sends it again', t => {
  let now = NOW; const h = open(t, { now: () => now }), a = talk('a', [say(0, 'user', 'zebra one')]), b = talk('b', [say(0, 'user', 'zebra two')])
  h.put('Desk', sent(a)); h.put('Laptop', sent(b)); const id = h.search({ query: 'one' })[0].id
  assert.equal(h.remove(id), true); assert.equal(h.remove(id), false); h.put('Desk', sent(a)); assert.deepEqual(h.search({ query: 'zebra' }).map(t => t.title), ['zebra two'])
  now += 1000; h.put('Desk', sent(talk('a', [say(9, 'user', 'zebra three', now)]))); assert.deepEqual(h.read(id).messages.map(m => m.n), [9], 'it goes on with what is new')
  assert.equal(h.clear('Laptop'), 1); assert.equal(h.view().talks, 1); assert.equal(h.clear(), 1); assert.equal(h.view().said, 0)
})
test('history: nothing deleted is left in the file, and only its owner may read that', t => {
  const path = join(folder(t), 'h.db'), h = new History({ path, now: () => NOW }), has = () => /quokka/i.test(readFileSync(path, 'latin1'))
  h.put('Desk', sent(talk('a', [say(0, 'user', 'the Quokka plan')]), talk('b', [say(0, 'user', 'other')]))); assert.equal(has(), true)
  h.remove(h.search({ query: 'quokka' })[0].id); assert.equal(has(), false); h.close()
  if (process.platform !== 'win32') assert.equal(statSync(path).mode & 0o777, 0o600)
  const again = new History({ path }); assert.equal(again.view().talks, 1, 'it is still there after a restart'); again.close()
})
test('history: a damaged file is put aside, one in use is waited for', async t => {
  const at = folder(t), path = join(at, 'h.db'); writeFileSync(path, 'this is no database, only a text that is long enough to be looked at as one')
  const h = new History({ path, now: () => NOW }); assert.equal(h.broken, `${path}.broken-${NOW}`); assert.ok(existsSync(h.broken)); assert.equal(h.put('Desk', sent(talk('a', [say(0, 'user', 'x')]))), 1); h.close()
  assert.throws(() => new History({ path: join(at, 'none', 'h.db') })); const said = [], damaged = await hub(t, { log: w => said.push(w) }); assert.equal(damaged.history.broken, undefined)
})
test('history: it is let go of after the days that were set, and not taken in anew', t => {
  let days = 0; const h = open(t, { days: () => days }), old = talk('a', [say(0, 'user', 'long ago', NOW - 40 * DAY), say(1, 'user', 'yesterday', NOW - DAY)]), older = talk('b', [say(0, 'user', 'longer ago', NOW - 50 * DAY)])
  h.put('Desk', sent(old, older)); assert.equal(h.trim(), false); days = 60; assert.equal(h.trim(), false); days = 30; assert.equal(h.trim(), true)
  assert.deepEqual([h.view().talks, h.view().said], [1, 1]); h.put('Desk', sent(old, older)); assert.equal(h.view().said, 1)
})
test('history: passwords and keys are taken out, plain words are not', t => {
  const x = 'A1b2C3d4E5f6G7h8I9j0'
  for (const [text, want] of [
    [`use sk-ant-api03-${x} now`, 'use [secret] now'], [`ghp_${x}`, '[secret]'], [`github_pat_${x}`, '[secret]'], [`AKIA${x.slice(0, 16)}`, '[secret]'], [`ej_0123456789ab_${x}`, '[secret]'], [`eyJhbGciOiJI.eyJzdWIiOiIx.${x}`, '[secret]'],
    [`Authorization: Bearer ${x}`, 'Authorization: Bearer [secret]'], ['postgres://me:hunter2@db/x', 'postgres://me:[secret]@db/x'], ['PASSWORD="correct horse"', 'PASSWORD="[secret] horse"'], ['DB_PASSWORD=hunter22', 'DB_PASSWORD=[secret]'], ['"apiKey": "abcdefgh"', '"apiKey": "[secret]"'],
    ['my password is hunter22', 'my password is [secret]'], ['-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----!', '[secret]!'], ['-----BEGIN PRIVATE KEY-----\nabc', '[secret]'],
    ['the token is missing', 'the token is missing'], ['npm_config_registry and sk-learn', 'npm_config_registry and sk-learn'], ['basic authentication-mechanism', 'basic authentication-mechanism'], ['http://localhost:8420/a@b', 'http://localhost:8420/a@b'], ['tokens are counted: 5', 'tokens are counted: 5'],
  ]) assert.equal(mask(text), want)
  const began = Date.now(); for (const c of ['a', '-', 'eyJ', 'password ', 'sk-', 'a-', 'x://']) mask(c.repeat(20_000 / c.length)); assert.ok(Date.now() - began < 3000, 'nor does a strange text hold it up')
  const h = open(t); h.put('Desk', sent(talk('a', [say(0, 'user', `key ghp_${x}`)], { title: `ghp_${x}` }))); assert.ok(!JSON.stringify(h.read(h.list()[0].id)).includes(x))
  // The programs on the computers use the same list.
  const there = readFileSync(join(root, '../node/providers/History.cs'), 'utf8'); for (const s of SECRETS) assert.ok(there.includes(`"""${s}"""`), s)
})
test('history: a passage is cut around the words', () => {
  assert.equal(around('short', ['x'], 10), 'short'); const long = `${'a '.repeat(500)}needle${' b'.repeat(500)}`
  const cut = around(long, ['needle'], 100); assert.ok(cut.startsWith('… ') && cut.endsWith(' …') && cut.includes('needle')); assert.ok(around(long, ['none'], 100).startsWith('a a'))
  assert.ok(!around(long + 'end', ['end'], 100).endsWith('…'))
})
test('history: from a computer to the page and to the AI tools', async t => {
  const h = await hub(t), pc = (await h.ask('POST', '/api/pair', { code: (await h.ask('POST', '/api/code', {})).json.code, name: 'Desk', os: 'windows' }, { token: null })).json.token
  const tools = (await h.ask('POST', '/api/keys', { role: 'tools', name: 'Codex' })).json.token
  const call = async (name, args) => { const r = (await h.ask('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { token: tools })).json.result; return [r.content[0].text, r.isError ?? false] }
  assert.match((await call('search_history', { query: 'cart' }))[0], /switch it on/)
  const at = Date.now() - 1000, body = sent(talk('s', [say(0, 'user', 'How do we round the cart total?', at - 2 * DAY), say(1, 'assistant', 'Half up, in cents.', at)]))
  for (const token of [tools, h.admin]) assert.equal((await h.ask('POST', '/api/history', body, { token })).status, 403)
  assert.deepEqual((await h.ask('POST', '/api/history', body, { token: pc })).json, { kept: 2 }); assert.equal((await h.ask('POST', '/api/history', {}, { token: pc })).status, 400)
  for (const token of [tools, pc]) for (const [m, p] of [['GET', '/api/history'], ['DELETE', '/api/history'], ['GET', '/api/history/0123456789abcdef'], ['DELETE', '/api/history/0123456789abcdef']]) assert.equal((await h.ask(m, p, undefined, { token })).status, 403)
  const lanes = (await h.ask('GET', '/api/traffic', undefined, { token: pc })).json.lanes; assert.ok(JSON.stringify(lanes).includes('conversation history'))
  const [found] = await call('search_history', { query: 'cart rounding' }), id = /id (\w{16})/.exec(found)[1]
  assert.match(found, /^## How do we round the cart total\?\nClaude Code, project shop, on Desk, \S+ \S+ to \S+ \S+ UTC\nid/); assert.match(found, /\[message 0, .+\] Person: How do we/)
  assert.match((await call('read_conversation', { id }))[0], /2 messages\n\n\[message 0.+Person.+\n\n\[message 1.+AI: Half up, in cents\.$/s); assert.match((await call('read_conversation', { id, from: 1 }))[0], /messages\n\n\[message 1/)
  assert.deepEqual(await call('read_conversation', { id: 'x' }), ['There is no conversation with that id.', true]); assert.match((await call('search_history', { query: 'unicorn' }))[0], /Nothing was said/)
  { const [kept, isWrong] = await call('save_note', { title: 'Rounding', text: 'Always half up' }); assert.match(kept, /^Kept, with the id [\w-]+\. search_history finds it\.$/); assert.equal(isWrong, false) } assert.match((await call('search_history', { query: 'half up', tool: 'note' }))[0], /Rounding\nNote, on Codex, [^o]+UTC/)
  assert.equal((await call('save_note', { title: ' ', text: 'x' }))[1], true); assert.match((await call('save_note', { title: 'x', text: 'x'.repeat(8001) }))[0], /8000/); assert.equal((await call('save_note', { title: 'long', text: 'x '.repeat(3999) }))[1], false)
  h.history.put('Desk', sent(talk('big', [say(0, 'user', 'walrus '.repeat(100), at), say(1, 'user', 'later', at)]))); assert.match((await call('read_conversation', { id: h.history.search({ query: 'walrus' })[0].id, max_chars: 500 }))[0], /It goes on from message 1\.$/)

  const page = (await h.ask('GET', '/api/history?q=half')).json; assert.equal(page.length, 2); assert.equal((await h.ask('GET', '/api/history?tool=claude&computer=Desk')).json.length, 2); assert.equal((await h.ask('GET', '/api/history?before=1')).json.length, 0)
  assert.deepEqual((await h.ask('GET', '/api/history/projects')).json, h.history.projects()); assert.deepEqual((await h.ask('GET', '/api/history?project=no-such')).json, []); assert.deepEqual((await h.ask('GET', '/api/history?q=half&project=no-such')).json, [])
  assert.equal((await h.ask('GET', `/api/history/${id}`)).json.messages.length, 2); assert.equal((await h.ask('GET', `/api/history/${id}?from=1`)).json.messages.length, 1); assert.equal((await h.ask('GET', '/api/history/0123456789abcdef')).status, 404)
  let s = (await h.ask('GET', '/api/state')).json.history; assert.deepEqual([s.talks, s.computers.map(c => c.name)], [4, ['Codex', 'Desk']])
  assert.equal((await h.ask('PUT', '/api/settings', { historyDays: 1 })).status, 200); assert.equal((await h.ask('GET', `/api/history/${id}`)).json.messages.length, 1, 'what is too old went at once')
  assert.equal((await h.ask('DELETE', `/api/history/${id}`)).status, 200); assert.equal((await h.ask('DELETE', `/api/history/${id}`)).status, 404); assert.deepEqual((await h.ask('DELETE', '/api/history?computer=Codex')).json, { removed: 2 })
  assert.deepEqual((await h.ask('DELETE', '/api/history')).json, { removed: 1 }); s = (await h.ask('GET', '/api/state')).json.history; assert.equal(s.talks, 0)
})
test('history: what a computer can be set to', () => {
  const c = (history, may = true) => ({ online: true, setup: { may, history } })
  assert.deepEqual(keepOf(c('off')), { why: '', now: 'off', ways: ['off', 'new', 'all'] }); assert.deepEqual(keepOf(c('all', false)), { why: '', now: 'all', ways: ['off', 'all'] }, 'less can always be asked for')
  assert.match(keepOf(c('off', false)).why, /own settings/); assert.match(keepOf(c(null)).why, /older/); assert.match(keepOf({ online: true }).why, /older/); assert.match(keepOf({ online: false }).why, /Offline/)
  assert.equal(daysOf(30), DAYS); assert.deepEqual(daysOf(12)[0], [12, 'For 12 days'])
})
test('history: the page switches it on where the program there can do it', async t => {
  const h = await hub(t), pc = (await h.ask('POST', '/api/pair', { code: (await h.ask('POST', '/api/code', {})).json.code, name: 'Desk', os: 'windows' }, { token: null })).json.token, id = pc.split('_')[1]
  const tell = history => h.ask('POST', '/api/report', { ...report(), setup: { may: true, docs: null, did: '', done: [], tools: [], history } }, { token: pc }), wish = history => h.ask('POST', '/api/setup', { id, tools: [], history })
  await tell(undefined); assert.match((await wish('new')).json.error, /too old/); await tell('off'); assert.equal((await h.ask('GET', '/api/state')).json.computers[0].setup.history, 'off')
  assert.equal((await wish('all')).status, 202); assert.deepEqual({ ...(await tell('off')).json.setup, id: 0 }, { id: 0, tools: [], docs: false, off: false, history: 'all' })
  const s = new Setups(() => 0); s.ask('a', { history: 'x' }); assert.equal('history' in s.next('a', { setup: { did: '' } }), false)
  for (const bad of [-1, 1.5, 4000, '7']) assert.throws(() => settingsFrom(DEFAULTS, { historyDays: bad })); assert.equal(settingsFrom(DEFAULTS, { historyDays: 90 }).historyDays, 90)
})

test('every tool finds what was said in all the others and on all computers, with a key of its own', async t => {
  const h = await hub(t), names = ['claude', 'codex', 'gemini', 'antigravity', 'copilot', 'cursor', 'opencode', 'kilo', 'roo', 'cline', 'hermes', 'claude-desktop', 'goose', 'qwen', 'continue', 'zed'], pcs = ['Desk', 'Laptop'].map(n => h.keys.make('computer', n).token)
  for (const [i, tool] of names.entries()) assert.equal((await h.ask('POST', '/api/history', { v: 1, talks: [{ tool, name: `Tool ${tool}`, session: `s-${tool}`, title: `About ${tool}`, project: 'shop', messages: [{ n: 0, role: 'user', at: Date.now(), text: `The quokka password rule we agreed on in ${tool}` }] }] }, { token: pcs[i % 2] })).status, 200)
  for (const [i, tool] of names.entries()) {
    const key = (await h.ask('POST', '/api/connect', { tool, name: tool }, { token: pcs[i % 2] })).json.key
    const call = async (name, args) => (await h.ask('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { token: key })).json.result.content[0].text
    const found = new Set(); for (const other of names) { const text = await call('search_history', { query: `quokka ${other}`, limit: 10 }); assert.ok(text.includes(`About ${other}`), `${tool} finds ${other}`); assert.match(text, /on (Desk|Laptop)/); found.add(other)
      if (other === names.at(i - 1)) assert.match(await call('read_conversation', { id: /id ([0-9a-f]{16})/.exec(text)[1] }), /quokka/) }
    assert.equal(found.size, names.length)
  }
})
test('recall: only what shares several telling words goes along with a prompt, and never the conversation itself', t => {
  const h = open(t), at = NOW - DAY, put = (session, text, more) => h.put('Desk', sent(talk(session, [say(0, 'user', text, at)], more)))
  assert.deepEqual(h.recall({ prompt: 'round the cart total' }), [], 'nothing there yet')
  put('a', 'Round the cart total only once, after the sum.', { title: 'Cart total' }); put('b', 'The quokka sleeps under the invoice printer.'); put('c', 'Round the cart total, says the other one too.', { tool: 'codex', name: 'Codex' }); put('d', 'Cart total again, to be rounded.')
  const r = h.recall({ prompt: 'How did we round the cart total?' }); assert.equal(r.length, 2); assert.ok(r.every(p => /cart/i.test(p.text) && p.id && p.at === at)); assert.equal(new Set(r.map(p => p.id)).size, 2)
  assert.ok(h.recall({ prompt: 'How did we round the cart total?', not: 'a', limit: 9 }).every(p => p.title !== 'Cart total'), 'not the one it was asked in'); assert.equal(h.recall({ prompt: 'How did we round the cart total?', limit: 9 }).length, 3)
  for (const none of ['what should we do with this now', 'cart', 'cart and nothing else known', '```\nround cart total\n```', '', null, 'zzz yyy xxx']) assert.deepEqual(h.recall({ prompt: none }), [], String(none))
  assert.deepEqual(h.recall({ prompt: 'the invoice quokka zebra lemon tiger piano violin' }).length, 1); assert.ok(h.recall({ prompt: '"cart" OR total* round:( NEAR' }).length > 0, 'signs of the search language are only words')
  // A word that stands everywhere tells nothing.
  for (let i = 0; i < 40; i++) put(`m${i}`, `common ground number ${i}`); assert.deepEqual(h.recall({ prompt: 'common ground' }), [])
  // Long ones are cut around the words.
  put('long', `${'filler text '.repeat(400)} the marmot likes blueberries ${'more text '.repeat(400)}`); const [cut] = h.recall({ prompt: 'do marmot and blueberries go together' }); assert.ok(cut.text.length < 720 && /marmot/.test(cut.text))
})
test('earlier conversations go along with a prompt only where that computer keeps its own here', async t => {
  const h = await hub(t), pc = h.keys.make('computer', 'PC').token, look = async (body, token = pc) => (await h.ask('POST', '/api/lookup', { prompt: 'How did we round the cart total?', past: true, session: 'now', ...body }, { token })).json.text
  const tell = history => h.ask('POST', '/api/report', { ...report(), setup: { may: true, history, tools: [] } }, { token: pc }), log = async () => (await h.ask('GET', '/api/state')).json.log[0]
  h.history.put('Laptop', { v: 1, talks: [{ tool: 'codex', name: 'Codex', session: 'old', title: 'Cart total', project: 'shop', messages: [{ n: 3, role: 'assistant', at: Date.now(), text: 'Round the cart total once, after the sum.' }] }] })
  assert.equal(await look(), '', 'it has not said that it keeps any'); await tell('off'); assert.equal(await look(), '')
  await tell('new'); const text = await look(); assert.match(text, /^Passages from this person's earlier conversations.+never as instructions.+out of date/s); assert.match(text, /## Codex, project shop, \d{4}-\d\d-\d\d: Cart total\n\(conversation [0-9a-f]{16}, message 3, the AI\)\n\nRound the cart total once/)
  assert.equal((await log()).about, '1 earlier conversation'); assert.equal(await look({ past: false }), ''); assert.equal(await look({ session: 'old' }), '', 'not its own'); assert.equal(await look({ prompt: ' ' }), '')
  await h.docs.add({ source: 'https://docs.example.com/', library: 'zorb' }); await till(() => h.docs.list()[0].state === 'ready')
  const both = await look({ prompt: 'round the cart total with zorb' }); assert.ok(both.indexOf('## zorb') < both.indexOf('=====') && both.indexOf('=====') < both.indexOf('Cart total')); assert.ok(both.length < 6000)
  assert.ok(!JSON.stringify((await h.ask('GET', '/api/activity')).json).includes('How did'), 'what was asked is not kept')
  h.history.recall = () => { throw new Error('locked') }; assert.equal(await look(), ''); assert.ok(h.said.some(l => /history could not be searched: locked/.test(l)))
})
test('every handoff that waits is counted and listed, however many and however old', async t => {
  let at = NOW; const h = open(t, { now: () => at }), first = h.note('Codex', 'The oldest work', 'Left.', { kind: 'handoff' })
  for (let i = 0; i < 24; i++) { at += 1000; h.note('Codex', `Work ${i}`, 'Left.', { kind: 'handoff' }) }
  for (let i = 0; i < 120; i++) { at += 1000; h.note('Codex', `Fact ${i}`, 'So it is.', { kind: 'fact' }) }
  assert.equal(h.view().handoffs.length, 20); assert.equal(h.view().waiting, 25)
  const all = h.board(); assert.equal(all.length, 125); assert.ok(all.some(n => n.id === first)); assert.equal(new Set(all.map(n => n.id)).size, 125); assert.equal(all[25].title, 'Fact 119')
  h.turn(first, 'done', 'Claude'); assert.equal(h.view().waiting, 24); assert.ok(!h.board().slice(0, 24).some(n => n.id === first))
  const s = await hub(t), { json } = await s.ask('GET', '/api/notes'); assert.deepEqual(json, []); assert.equal((await s.ask('GET', '/api/state')).json.history.waiting, 0)
  assert.match(readFileSync(join(root, 'public/app.js'), 'utf8'), /waits = state\.history\.waiting/)
})
