import assert from 'node:assert/strict'
import test from 'node:test'
import { DEFAULTS, settingsFrom } from '../lib/app.mjs'
import { KINDS as CONTACTS } from '../lib/contacts.mjs'
import { LANGUAGES } from '../public/languages.js'
import { WEB as SAME } from '../lib/activity.mjs'
import { RUNS } from '../lib/runs.mjs'
import { ago, alertWords, amount, arrange, barsOf, blocks, browse, coals, contactOf, costOf, dayName, dayRange, dayWords, docWords, entryWords, embers, eventOf, flowPlan, flows, flowWords, headline, highlight, httpsWords, jarPlan, KINDS, inOne, isAddress, isOwnOrder, languagesBy, lasted, limitsOf, lineOf, liveMood, MENU, loadOf, logOf, lookBy, togetherOf, wentOut, whoOf, lookupOf, memoryOf, money, moved, navBadges, offers, OTHERS, placeOf, planOf, presetsBy, runnersOf, runOf, sameEvery, reach, readingOf, reportOf, route, allOf, keyGroups, meaningFrom, meaningOf, setupOf, switchOf, shelfBy, shelfOf, short, shown, skillGroups, smallLoads, snippet, span, speed, stackedBarsOf, stepped, stretchWords, taskOf, timelineOf, timeOf, toolName, TOOLS, until, visible, waitingOf, warningsOf, WAYS, WEB, widgetName, WIDGETS, without, workedFor } from '../public/view.js'

const pc = (online, ...tools) => ({ online, tools: tools.map(([id, state, there = true]) => ({ id, name: id, state, there })) })
test('times in words', () => {
  const now = 1e12, m = 60_000
  assert.deepEqual([null, now, now - 5 * m, now - 120 * m, now - 3000 * m].map(a => ago(a, now)), ['never', 'just now', '5 min ago', '2 h ago', '2 d ago'])
  assert.deepEqual([until(now + m, now), until(now + 90_000, now)], ['1 more minute', '2 more minutes'])
})
test('an address leads to its page, its entry in the menu and its tab', () => {
  const at = (hash, has = true) => { const p = placeOf(hash, has); return [p.page, p.menu.filter(m => m.isOn).map(m => m.name).join(), p.tabs.map(t => t.isOn ? `[${t.name}]` : t.name).join(' ')] }
  assert.deepEqual(placeOf('', false).menu.map(m => m.name), ['Live', 'Tasks', 'Library', 'History', 'Activity', 'Vault', 'Connect', 'Settings', 'Help'])
  assert.deepEqual(placeOf('', true).menu.map(m => m.name), ['Live', 'Tasks', 'Library', 'History', 'Activity', 'Ask', 'Vault', 'Connect', 'Settings', 'Help'])
  // Every address there was before the entries were grouped.
  for (const [hash, ...is] of [['#live', 'live', 'Live', ''], ['#docs', 'docs', 'Library', '[Docs] Skills'], ['#history', 'history', 'History', ''], ['#tasks', 'tasks', 'Tasks', ''], ['#ask', 'ask', 'Ask', ''], ['#skills', 'skills', 'Library', 'Docs [Skills]'],
    ['#costs', 'costs', 'Activity', 'Your day Lookups [Costs]'], ['#vault', 'vault', 'Vault', ''], ['#connect', 'connect', 'Connect', ''], ['#activity', 'activity', 'Activity', 'Your day [Lookups] Costs'], ['#settings', 'settings', 'Settings', ''], ['#howto', 'howto', 'Help', '[How-to] About'], ['#about', 'about', 'Help', 'How-to [About]']]) assert.deepEqual(at(hash), is, hash)
  assert.deepEqual(at('#howto/live'), ['howto', 'Help', '[How-to] About']); assert.deepEqual(at('#day'), ['day', 'Activity', '[Your day] Lookups Costs'])
  // Without models, Ask is reached from the settings.
  assert.deepEqual(at('#ask', false), ['ask', 'Settings', ''])
  // With costs switched off nothing in the menu names them. Their old address still leads to a page that says so.
  const off = hash => { const p = placeOf(hash, false, false); return [p.page, p.menu.find(m => m.isOn).name, p.tabs.map(t => t.name).join(' ')] }
  assert.deepEqual([off('#day'), off('#activity'), off('#costs')], [['day', 'Activity', 'Your day Lookups'], ['activity', 'Activity', 'Your day Lookups'], ['costs', 'Settings', '']]); assert.equal(placeOf('', true, false).menu.find(m => m.name === 'Activity').tip, 'inActivityOnly'); assert.ok(MENU.find(e => e.name === 'Activity').pages.costs)
  assert.deepEqual(without({ left: ['a', 'costs'], hidden: ['costs'] }, 'costs'), { left: ['a'], hidden: [] })
  const dear = { name: 'Codex', pc: 'Desk', state: 'done', cost: 1.5, asked: 1000 }; assert.match(runOf(dear, 61_000).about, /\$1\.50/); assert.doesNotMatch(runOf(dear, 61_000, false).about, /\$/)
  for (const odd of ['', '#', '#nothing', '#/docs', '#constructor', '#__proto__']) assert.deepEqual(at(odd), ['live', 'Live', ''], odd)
  // Each entry of the menu opens the first of its own pages.
  for (const m of placeOf('', true).menu) assert.equal(placeOf('#' + m.to, true).menu.find(x => x.isOn).name, m.name)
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
test('in the jar what rests lies in the coals, what works floats above, and nothing touches', () => {
  const make = (lit, idle) => [...Array.from({ length: lit }, (_, i) => ({ id: 'u' + i, state: ['waiting', 'maybe', 'error', 'working'][i % 4] })), ...Array.from({ length: idle }, (_, i) => ({ id: 'r' + i, state: ['idle', 'quiet', 'none'][i % 3] }))]
  for (let lit = 0; lit <= 12; lit++) for (let idle = 0; lit + idle <= 12; idle++) {
    const p = jarPlan(make(lit, idle)), rest = p.rest.flat(), all = [...p.up, ...rest], name = `${lit} up, ${idle} at rest`
    assert.deepEqual([p.up.length, rest.length, p.more], [lit, idle, 0], name); assert.ok(p.up.every(e => e.isUp && e.y + e.r + 16 <= p.bed) && rest.every(e => !e.isUp && e.y - e.r >= p.bed), name)
    for (const e of all) assert.ok(e.r >= 13 && e.r <= 30 && e.y - e.r >= 124 && e.y + e.r + 16 <= 398 && e.x >= 98 && e.x <= 302, `${name}: ${JSON.stringify(e)}`)
    // Beside each other there is room for a name, and beneath each other for the name between them.
    for (const a of all) for (const b of all) if (a !== b) assert.ok(a.y === b.y ? Math.abs(a.x - b.x) >= 100 : Math.abs(a.y - b.y) >= a.r + b.r + 18, `${name}: ${a.id} ${b.id}`)
    for (const row of [...p.rest, ...Object.values(Object.groupBy(p.up, e => e.y))]) assert.equal(Math.round(row.reduce((n, e) => n + e.x, 0) / row.length), 200, `${name}: even about the middle`)
  }
  assert.deepEqual(jarPlan(make(0, 7)).rest.map(r => r.length), [2, 2, 3]); const many = jarPlan(make(3, 20)); assert.deepEqual([many.more, many.up.length, many.rest.flat().length], [12, 3, 8])
})
test('the bed of coals reaches from wall to wall, down to the floor, and is always the same', () => {
  for (const bed of [140, 260, 370, 398]) { const d = coals(bed); assert.deepEqual(d, coals(bed)); const at = d.join('').match(/-?[\d.]+ -?[\d.]+/g).map(p => p.split(' ').map(Number)), xs = at.map(p => p[0]), ys = at.map(p => p[1])
    assert.ok(d.every(p => /^M[-\d. MLZ]+Z$/.test(p))); assert.ok(Math.min(...xs) <= 40 && Math.max(...xs) >= 360 && Math.max(...ys) >= 424 && Math.min(...ys) >= bed - 16, String(bed)) }
})
test('lines behind one that is closed do not show', () => { const l = [{ key: 'k' }, { in: 'k' }, {}]; assert.equal(visible(l, () => false).length, 2); assert.equal(visible(l, k => k === 'k').length, 3) })
test('ready-made docs: each name once, or all versions of what is looked for', () => {
  const all = [{ name: 'Angular', version: '21' }, { name: 'Angular', version: '20' }, { name: 'CSS', version: '' }]
  assert.deepEqual(presetsBy(all, ' ').map(p => p.name + p.version), ['Angular', 'CSS']); assert.equal(presetsBy(all, 'angular').length, 2); assert.equal(presetsBy(all, 'ANGULAR 20')[0].version, '20')
})
test('each tool gets the address and the key in its own form', () => {
  for (const k of Object.keys(TOOLS)) { const s = snippet(k, 'http://jar/mcp', 'KEY'); assert.ok(s.includes(k === 'openai' ? 'http://jar/v1' : 'http://jar/mcp') && s.includes({ desktop: '"KEY"', openai: 'Key:     KEY', openwebui: 'Bearer:  KEY' }[k] ?? 'Bearer KEY'), k); assert.ok(!s.includes('undefined') && TOOLS[k].about.length > 20, k); if (s.startsWith('{')) JSON.parse(s) }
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

test('in the picture each computer has the same ways, and none touches another', () => {
  // Points along a way, as they are seen: what lies beneath the globe or the jar is not.
  const along = (way, plan) => way.slice(1).flatMap(([x, y], i) => { const [a, b] = way[i], n = Math.max(1, Math.ceil(Math.hypot(x - a, y - b))); return Array.from({ length: n + 1 }, (_, k) => [a + (x - a) * k / n, b + (y - b) * k / n]) })
    .filter(([x, y]) => Math.abs(y - plan.mid) > 38 || Math.abs(x - plan.net) > 38 && Math.abs(x - plan.jar) > 38)
  const near = (a, b) => Math.min(...a.map(([x, y]) => Math.min(...b.map(([u, v]) => Math.hypot(x - u, y - v)))))
  for (const n of [0, 1, 2, 3, 4]) {
    const plan = flowPlan(n), ways = [plan.main, ...plan.pcs.flatMap(p => [p.own, p.web])].map(w => along(w, plan))
    assert.equal(plan.pcs.length, n)
    ways.forEach((a, i) => { for (const b of ways.slice(i + 1)) assert.ok(near(a, b) >= 17.9, `${n} computers: ${near(a, b)}`); for (const [x, y] of a) assert.ok(x >= 8 && y >= 8 && x <= plan.wide - 8 && y <= plan.high - 8, `${n}: ${x} ${y}`) })
    // Each comes to its computer in the middle of the side, and none runs through a computer, its name or its speed.
    for (const p of plan.pcs) { assert.deepEqual([p.own.at(-1), p.web.at(-1), p.web.length], [[plan.pc - 42, p.y], [plan.pc + 42, p.y], 5]); for (const a of ways) for (const [x, y] of a) { const off = Math.abs(x - plan.pc), under = y - p.y; assert.ok(!(off < 42 && Math.abs(under) < 45) && !(off < 72 && under > 36 && under < 82), `${n}: ${x} ${y}`) } }
    // The way past Emberjar stays clear of its lid.
    for (const p of plan.pcs) for (const [x, y] of along(p.web, plan)) assert.ok(Math.abs(x - plan.jar) > 40 || y <= plan.mid - 53 - 8 - 4, `${n}: ${x} ${y}`)
    // The picture is even about the middle.
    plan.pcs.forEach((p, i) => { const q = plan.pcs[n - 1 - i]; assert.equal(p.y + q.y, 2 * plan.mid); assert.deepEqual(p.own.map(([x]) => x), q.own.map(([x]) => x)) })
  }
})
test('a line with round corners, and beside it one equally far away everywhere', () => {
  assert.equal(route([[0, 0], [50, 0]]), 'M0 0L50 0'); assert.equal(route([[0, 0], [0, 0], [50, 0]], 4), 'M0 4L50 4', 'to the right of its way')
  assert.equal(route([[0, 0], [50, 0], [50, 40]]), 'M0 0L36 0A14 14 0 0 1 50 14L50 40')
  assert.equal(route([[0, 0], [50, 0], [50, 40]], 4), 'M0 4L36 4A10 10 0 0 1 46 14L46 40', 'the inner lane has the smaller corner about the same middle')
  assert.equal(route([[0, 40], [50, 40], [50, 0]], 4), 'M0 44L36 44A18 18 0 0 0 54 26L54 0'); assert.equal(route([[0, 40], [50, 40], [50, 0]], -4), 'M0 36L36 36A10 10 0 0 0 46 26L46 0')
})
test('the Connect page says for each part and each tool what it is for', () => {
  assert.deepEqual(Object.keys(WAYS), ['tray', 'node', 'linux'])
  assert.ok(Object.values(WAYS).every(w => w.name && w.where && w.what.endsWith('.') && w.when.endsWith('.')))
  // Docs with each prompt: only where a tool lets a program add something to one.
  assert.deepEqual(Object.keys(TOOLS).filter(t => reach(t).startsWith('Docs without asking works')), ['claude', 'codex', 'gemini'])
  assert.deepEqual(Object.keys(TOOLS).filter(t => !reach(t).includes('Live page')), ['claude', 'codex', 'gemini', 'copilot', 'cursor', 'opencode', 'cline', 'roo', 'kilo', 'hermes'])
})

test('one-touch setup: what the page offers for a computer, and why it can not', () => {
  const setup = { may: true, docs: false, did: '', done: [], tools: [{ id: 'claude', name: 'Claude Code', on: true }, { id: 'codex', name: 'Codex', on: false }] }, c = { online: true, isAsked: false, setup }
  for (const [no, why] of [[{ ...c, online: false }, /Offline/], [{ ...c, setup: null }, /older/], [{ ...c, setup: { ...setup, may: false } }, /settings/], [{ ...c, setup: { ...setup, docs: null, tools: [] } }, /No AI tool/]]) { assert.match(setupOf(no).why, why); assert.equal(setupOf(no).tools.length + setupOf(no).switches.length, 0) }
  const all = setupOf(c); assert.equal(all.isAll, false); assert.deepEqual(all.tools.map(t => t.on), [true, false]); assert.deepEqual(all.switches.map(t => [t.id, t.on]), [['docs', false]])
  // One tick asks for just that, and leaves the rest as it is.
  assert.deepEqual(switchOf('codex', true), { tools: ['codex'], off: false }); assert.deepEqual(switchOf('codex', false), { tools: ['codex'], off: true })
  assert.deepEqual(switchOf('docs', true), { tools: [], docs: true, off: false }); assert.deepEqual(switchOf('docs', false), { tools: [], docs: true, off: true })
  assert.deepEqual(switchOf('first', true), { tools: [], first: true }); assert.deepEqual(switchOf('first', false), { tools: [], first: false })
  // All at once: what the person switched off stays off, unless nothing is connected yet.
  assert.deepEqual(allOf(all, true), { tools: ['claude', 'codex'], docs: false, off: false })
  const n = { ...c, setup: { ...setup, first: true, others: ['android-studio', 'chatgpt', 'unknown'] } }, v = setupOf(n); assert.deepEqual(v.switches.at(-1), { id: 'first', name: 'Look in Emberjar first', on: true })
  assert.deepEqual(allOf(v, false), { tools: ['claude', 'codex'], docs: true, off: true, first: false })
  const fresh = setupOf({ ...n, setup: { ...n.setup, first: false, tools: setup.tools.map(t => ({ ...t, on: false })) } }); assert.deepEqual(allOf(fresh, true), { tools: ['claude', 'codex'], docs: true, off: false, first: true })
  // What has to be done by hand is named.
  assert.deepEqual(v.others.map(o => [o.name, !!TOOLS[o.tool], !!o.why]), [['Android Studio', true, false], ['ChatGPT desktop app', false, true]]); for (const o of Object.values(OTHERS)) assert.ok(TOOLS[o.tool] ? !o.why : o.why, o.name)
  const bare = setupOf({ ...n, setup: { ...n.setup, tools: [], docs: false, first: false } }); assert.match(bare.why, /can be connected from here/); assert.equal(bare.others.length, 2)
  // Connected is about the tools. A switch that is off does not ask for anything.
  assert.equal(setupOf({ ...c, setup: { ...setup, tools: [setup.tools[0]] } }).isAll, true)
})

const pcs = [{ id: 'a'.repeat(12), name: 'Desk' }, { id: 'b'.repeat(12), name: 'Laptop' }], A = `pc:${pcs[0].id}`, B = `pc:${pcs[1].id}`
test('widgets: the usual layout, and each new one in its usual place', () => {
  const usual = arrange(undefined, pcs)
  assert.deepEqual(usual, { left: ['jar', 'lookups', 'system'], middle: ['waiting', A, B, 'day'], right: ['flow', 'handoffs', 'costs'], off: ['limits', 'docs', 'history'] })
  assert.deepEqual(arrange({ left: [], right: [], off: [] }, pcs), usual); assert.deepEqual(arrange({}, []).middle, ['waiting', 'day'])
  // Kept is what was chosen; what is gone, twice or unknown is left out; a new computer stands behind the others.
  const own = { left: ['flow', 'flow', 'nonsense'], right: [A, 'jar'], off: ['costs', 'pc:' + 'c'.repeat(12)] }, got = arrange(own, pcs)
  assert.deepEqual(got.left, ['lookups', 'system', 'flow']); assert.deepEqual([got.middle, got.right], [['waiting', A, B, 'day'], ['jar', 'handoffs']], 'kept with two columns: the computers go to the middle, all else stays');
  assert.deepEqual(arrange({ left: ['jar', A], right: ['server', B, 'flow'], off: ['lanes'] }, pcs), { left: ['jar', 'lookups', 'system', A], middle: ['waiting', B, 'day'], right: ['flow', 'handoffs', 'costs'], off: ['limits', 'docs', 'history'] })
  const put = arrange({ left: [], middle: [], right: [A], off: [] }, pcs); assert.deepEqual([put.middle, put.right.includes(A)], [['waiting', B, 'day'], true], 'with three it stays where it was put'); assert.ok(got.off.includes('costs') && got.off.includes('limits')); assert.ok(!JSON.stringify(got).includes('nonsense'))
  const all = Object.values(got).flat(); assert.equal(new Set(all).size, all.length); assert.equal(all.length, Object.keys(WIDGETS).length + 1); assert.deepEqual(arrange(got, pcs), got, 'it stays as it is')
})
test('widgets: a layout kept before some of them were put together', () => {
  // Three columns as 0.4.0 kept them, arranged by hand: only what is gone is left out, and nothing else moves.
  const old = { left: ['lookups', 'server', 'jar'], middle: ['day', B, 'contact', A], right: ['costs', 'lanes', 'waiting', 'flow', 'left'], off: ['handoffs', 'limits', 'docs', 'history', 'system'] }
  assert.deepEqual(arrange(old, pcs), { left: ['lookups', 'jar'], middle: ['day', B, A], right: ['costs', 'waiting', 'flow'], off: ['handoffs', 'limits', 'docs', 'history', 'system'] })
  // Two columns, from before 0.1.11.
  assert.deepEqual(arrange({ left: ['jar', 'server', 'flow'], right: [B, A, 'lanes', 'costs', 'contact', 'waiting', 'handoffs', 'lookups', 'system'], off: ['day', 'left', 'limits', 'docs', 'history'] }, pcs), { left: ['jar', 'flow'], middle: [B, A, 'waiting'], right: ['costs', 'handoffs', 'lookups', 'system'], off: ['day', 'limits', 'docs', 'history'] })
  // Who had hidden the picture and kept the list has both where the list was; who had hidden the list keeps the picture; and both hidden stays hidden.
  const only = arrange({ left: ['jar'], middle: ['waiting', A, 'lanes', B, 'day'], right: ['costs'], off: ['flow'] }, pcs); assert.deepEqual([only.middle, only.off.includes('flow')], [['waiting', A, 'flow', B, 'day'], false])
  assert.ok(arrange({ left: ['jar'], middle: [], right: ['flow'], off: ['lanes'] }, pcs).right.includes('flow')); assert.ok(arrange({ left: ['jar'], middle: [], right: [], off: ['flow', 'lanes'] }, pcs).off.includes('flow'))
})
test('widgets on a phone: what needs the person first, then the computers, unless they stand in an order of their own', () => {
  const usual = arrange(undefined, pcs); assert.deepEqual(inOne(usual), ['waiting', A, B, 'jar', 'lookups', 'system', 'day', 'flow', 'handoffs', 'costs'])
  assert.equal(isOwnOrder(undefined, pcs), false); assert.equal(isOwnOrder({ left: [], middle: [], right: [], off: [] }, pcs), false)
  assert.equal(isOwnOrder(moved(usual, 'jar', 'off'), pcs), false, 'one is hidden'); assert.equal(isOwnOrder(moved(usual, 'limits', 'right', 0), pcs), false, 'one is added')
  assert.equal(isOwnOrder({ left: ['jar', 'lookups', 'system', 'server'], middle: [A, B, 'contact', 'day'], right: ['flow', 'lanes', 'waiting', 'handoffs', 'costs'], off: ['left', 'limits', 'docs', 'history'] }, pcs), false, 'the usual one of 0.4.0')
  for (const own of [moved(usual, 'lookups', 'left', 0), moved(usual, 'jar', 'right'), moved(usual, B, 'middle', 0)]) assert.equal(isOwnOrder(own, pcs), true)
})
test('a lookup in one line', () => {
  const l = { tool: 'search_docs', about: 'form actions', who: 'Desk: Claude Code', ok: true }
  assert.deepEqual([lineOf(l), lineOf({ ...l, about: '', who: undefined })], [{ title: 'form actions', by: 'Claude Code' }, { title: 'Searched the docs', by: '' }])
  assert.equal(smallLoads({ cpu: 7, memory: null, disk: null }, 'Desk')[0].tip, 'Processor of Desk: 7 % in use')
})
test('widgets: moved by hand, by steps, and off', () => {
  const l = { left: ['jar', 'server'], middle: [], right: [A, 'flow'], off: ['docs'] }, m = { ...l, middle: [B] }
  assert.deepEqual(moved(l, 'flow', 'left', 1), { left: ['jar', 'flow', 'server'], middle: [], right: [A], off: ['docs'] }); assert.deepEqual(moved(l, 'jar', 'left', 1).left, ['server', 'jar']); assert.deepEqual(moved(l, 'jar', 'off').off, ['docs', 'jar']); assert.deepEqual(moved(l, 'jar', 'left', -5).left, ['jar', 'server'])
  assert.deepEqual(stepped(l, 'server', 'up').left, ['server', 'jar']); assert.deepEqual(stepped(l, 'jar', 'down').left, ['server', 'jar']); assert.equal(stepped(l, 'jar', 'up'), l); assert.equal(stepped(l, 'flow', 'down'), l); assert.equal(stepped(l, 'docs', 'up'), l)
  assert.deepEqual(stepped(l, A, 'up'), { left: ['jar', 'server'], middle: [A], right: ['flow'], off: ['docs'] }, 'on a phone one column stands beneath the other'); assert.deepEqual(stepped(m, 'server', 'down').middle, ['server', B]); assert.deepEqual([stepped(m, B, 'up').left, stepped(m, B, 'down').right], [['jar', 'server', B], [B, A, 'flow']])
  assert.deepEqual(stepped(m, 'server', 'right').middle, [B, 'server']); assert.deepEqual([stepped(m, B, 'right').right, stepped(m, B, 'left').left], [[B, A, 'flow'], [B, 'jar', 'server']]); assert.deepEqual([stepped(m, 'jar', 'left'), stepped(m, 'flow', 'right')], [m, m], 'not over the edge'); assert.deepEqual([widgetName(B, pcs), widgetName('jar', pcs), widgetName('pc:x', pcs)], ['Laptop', 'Ember jar', 'Computer'])
  for (const id of Object.values(arrange(null, pcs)).flat()) assert.deepEqual(settingsFrom(DEFAULTS, { live: { left: [], middle: [id], right: [], off: [] } }).live.middle, [id])
  assert.deepEqual(settingsFrom(DEFAULTS, { live: { left: ['jar'], right: [], off: [] } }).live, { left: ['jar'], right: [], off: [] }, 'from a page that was still open during the update')
  for (const bad of [null, 5, [], {}, { left: [], right: [] }, { left: [5], right: [], off: [] }, { left: ['<b>'], right: [], off: [] }, { left: Array(201).fill('jar'), right: [], off: [] }, { left: 'jar', right: [], off: [] }]) assert.throws(() => settingsFrom(DEFAULTS, { live: bad }), /no layout/, JSON.stringify(bad))
})
test('adding docs: what is offered while one types', () => {
  const presets = [['Python', '3.14'], ['Python', '3.13'], ['Angular', '20'], ['Angular', '19'], ['React', '19'], ['C++', ''], ['pytest', '']].map(([name, version]) => ({ name, version, slug: `${{ 'C++': 'cpp' }[name] ?? name.toLowerCase()}${version && `~${version}`}` }))
  const docs = [{ id: '1', library: 'react', version: '19', kind: 'devdocs', slug: 'react~19', state: 'ready' }, { id: '2', library: 'rust', version: '', kind: 'web', slug: '', state: 'ready' }, { id: '3', library: 'owner/reactor', version: '', kind: 'github', slug: '', state: 'ready' }], from = { languages: LANGUAGES, presets, docs }
  const names = f => offers(f, from).map(o => `${o.kind} ${o.name} ${o.here}/${o.of}`)
  const py = offers('pyth', from); assert.deepEqual([py[0].kind, py[0].key, py.filter(o => /^Python/.test(o.name)).length], ['language', 'python', 1], 'the language alone, not DevDocs’ own set of it')
  assert.deepEqual(names('python').slice(1), ['devdocs Python 3.14 0/1', 'devdocs Python 3.13 0/1'], 'the whole name brings its versions'); assert.deepEqual(names('python 3.13'), ['devdocs Python 3.13 0/1']); assert.deepEqual(names('angul'), ['devdocs Angular 0/1']); assert.deepEqual(names('ANGULAR 19'), ['devdocs Angular 19 0/1'])
  assert.deepEqual(names('react'), ['devdocs React 19 1/1', 'library owner/reactor 1/1']); const rust = offers('rust', from)[0]; assert.ok(rust.here === 1 && rust.of > 1); assert.equal(offers('c#', from)[0].name, 'C#'); assert.ok(offers('c', from).length === 8 && offers('c', from)[0].name === 'C', 'the best fit first')
  for (const none of ['', '  ', 'owner/repo', 'https://example.com/docs/', 'npm:zod', 'nothingLikeThat']) assert.deepEqual(offers(none, from), [], none)
  for (const [text, is] of [['https://a.example/x', true], ['http://a', true], ['owner/repo', true], ['github.com/owner/repo', true], ['pypi:httpx', true], ['devdocs:css', true], ['react', false], ['C#', false], ['c/c++', false], ['https://', false], ['game engine', false], ['', false]]) assert.equal(isAddress(text), is, text)
  const all = browse(LANGUAGES, presets); assert.deepEqual([all.languages.length, all.others.map(p => p.name)], [LANGUAGES.length, ['Angular', 'React', 'pytest']], 'each name once')
})
test('the library: found by name and by how it is doing, in one line each', () => {
  const now = Date.now(), d = (library, state = 'ready', more = {}) => ({ id: library, library, version: '', state, kind: 'web', url: '', every: 7, last: now - 3 * 86_400_000, error: '', ...more })
  const docs = [d('zod', 'ready', { kind: 'npm' }), d('astro', 'waiting'), d('mine', 'failed', { error: 'The site did not answer', url: 'https://docs.example.com/x' }), d('rust'), d('rust/book', 'reading'), d('notes', 'ready', { kind: 'upload', every: 0 })], shelf = shelfOf(docs), names = (...a) => shelfBy(shelf, ...a).map(e => e.name)
  assert.deepEqual(names(), ['mine', 'astro', 'notes', 'Rust', 'zod'], 'failed first'); assert.deepEqual([names('', 'failed'), names('', 'reading'), names(' ZO '), names('example.com'), names('book'), names('zod', 'failed')], [['mine'], ['astro', 'Rust'], ['zod'], ['mine'], ['Rust'], []])
  assert.deepEqual(shelfBy(shelf).map(entryWords), ['The site did not answer', 'Waits for its turn', 'Read 3 d ago, from a file', '2 sources, 1 being read', 'Read 3 d ago, from npm'])
  assert.equal(entryWords({ docs: [d('a', 'ready', { last: null }), d('b')] }), '2 sources, read 3 d ago'); assert.equal(entryWords({ docs: [d('a', 'ready', { last: null }), d('b', 'ready', { last: null })] }), '2 sources, read never'); assert.equal(docWords(d('a', 'reading')), 'Being read...'); assert.equal(docWords(d('a')), 'Read 3 d ago, from the web')
  assert.deepEqual([sameEvery(docs), sameEvery([...docs, d('b', 'ready', { every: 30 })]), sameEvery([])], [7, null, null])
})
test('a time that runs goes on between two reports', () => {
  assert.deepEqual([span(5), span(80), span(3700), span(-3)], ['5s', '1m 20s', '1h 1m', '0s'])
  assert.equal(timeOf({ time: '1m 20s · ≈ 50 s left', runs: 80 }, 1000, 6000), '1m 25s · ≈ 50 s left'); assert.equal(timeOf({ time: '1m 20s', runs: 80 }, 9000, 6000), '1m 20s', 'never back'); assert.equal(timeOf({ time: '5s', runs: 0 }, 0, 9e9), '5s')
})
const at = (name, tools, more) => ({ id: name, name, online: true, tools, ...more }), is = (name, state, lines = [], more) => ({ id: name, name, state, word: state, there: true, at: 5, lines, ...more }), head = (text, more) => ({ mark: 'head', text, about: '', time: '', state: null, ...more })
test('widgets: who waits, what is at work, and the limits', () => {
  const all = [at('Desk', [is('Claude', 'working', [head('shop', { about: 'done ~14:20', time: 'working', state: 'working' }), head('old', { state: 'idle' }), { mark: 'note', text: 'Session: 91 %', time: 'resets in 2 h' }, { mark: 'note', text: 'Half: 5 % of it', time: '' }, { mark: 'open', text: 'Raise it: 5 %', time: '' }]), is('Copilot', 'waiting')]), at('Lap', [is('Codex', 'working'), is('Gemini', 'waiting', [], { there: false })]), at('Off', [is('Claude', 'waiting')], { online: false })]
  assert.deepEqual(waitingOf(all), [{ computer: 'Desk', name: 'Copilot', state: 'waiting', word: 'waiting', at: 5 }])
  assert.deepEqual(limitsOf(all), [{ computer: 'Desk', name: 'Claude', all: [{ name: 'Session', used: 91, note: 'resets in 2 h' }] }])
})
test('what a computer sends is told in plain words', () => {
  const kind = (kind, minute, count = minute) => ({ kind, count, bytes: count * 1000, last: 1, minute, minuteBytes: minute * 1000 })
  const c = contactOf({ since: 0, why: [], at: 0, kinds: [kind('changed', 3), kind('regular', 1), kind('picture', 9), kind('docs', 2)] }); assert.equal(c.words, '4 status reports, 4 KB, in the last minute'); assert.equal(c.real, 2); assert.match(c.all[0].title, /something changed/)
  assert.equal(contactOf({ kinds: [kind('clock', 1)] }).words, '1 status report, 1 KB, in the last minute'); assert.equal(contactOf({ kinds: [kind('changed', 0, 5)] }).words, 'No status report in the last minute'); assert.deepEqual([contactOf(null).words, contactOf(null).all], ['Nothing since this server started', []])
  for (const k of CONTACTS) assert.ok(contactOf({ kinds: [kind(k, 1)] }).all[0].about, k); assert.equal(CONTACTS.length, 9)
})
test('a report is readable, and nothing in it is left out', () => {
  const raw = JSON.stringify({ v: 1, app: 'tray 0.13.0', os: 'windows', setup: { history: 'new', tools: [{ name: 'Codex', on: true }, { name: 'Cursor', on: false }] }, tools: [{ name: 'Claude', state: 'working', word: '', model: 'Opus', source: 'VS Code', at: '2026-12-28T12:00:00Z', there: true, web: { asked: 1000, got: 0, bytes: 5000 }, ai: { asked: 0, got: 1000 }, lines: [{ text: 'shop', depth: 0, about: '1 of 2', time: '' }, { text: 'Build', depth: 1, time: '5s' }] }, { name: 'Codex', there: false }] })
  const r = reportOf(raw); assert.deepEqual(r.map(p => p.title), ['The program', 'Claude', 'Not found there', 'How it is set up']); assert.deepEqual(r[1].points.slice(-2), ['shop (1 of 2)', '– Build, 5s']); assert.match(r[1].points[0], /^working, model Opus, in VS Code, last active /); assert.match(r[1].points[1], /5 KB so far/); assert.match(r[1].points[2], /at never, last answer/)
  assert.deepEqual(r[3].points, ['Connected here: Codex', 'Not connected: Cursor', 'Conversation history: on']); assert.deepEqual(reportOf('{"app":"x","os":"linux"}'), [{ title: 'The program', points: ['x on Linux'] }]); assert.deepEqual(reportOf('{"setup":{}}').at(-1).points, ['Connected here: none', 'Not connected: none', 'Conversation history: off'])
  assert.deepEqual(reportOf(JSON.stringify({ tools: [{ name: 'A', state: 'idle', there: true, web: { asked: 5 } }] }))[1].points.length, 2)
})
test('memory: two lines, from nothing up, and what the pointer finds', () => {
  assert.equal(memoryOf([]), null); assert.equal(memoryOf([{ at: 1, hub: 5, engine: 5 }]), null)
  const m = memoryOf([{ at: 0, hub: 50, engine: null }, { at: 100, hub: 75, engine: 150 }, { at: 200, hub: 100, engine: 170 }], 200, 100)
  assert.deepEqual([m.top, m.hub, m.engine, m.most], [200, 'M0 75L100 62.5L200 50', 'M100 25L200 15', { hub: 100, engine: 170 }]); assert.deepEqual(m.at(.6), { at: 100, hub: 75, engine: 150, x: 100 }); assert.deepEqual(m.ends, { hub: 50, engine: 15 })
  assert.equal(memoryOf([{ at: 0, hub: 4500, engine: null }, { at: 0, hub: 1, engine: null }]).top, 6000); assert.equal(memoryOf([{ at: 0, hub: 1, engine: null }, { at: 9, hub: 1, engine: null }]).ends.engine, null)
  assert.deepEqual([lasted(0, 59 * 60_000), lasted(0, 61 * 60_000), lasted(0, 1500 * 60_000)], ['59 min', '1 h 1 min', '1 d 1 h'])
})
test('the log by who asked, and routine traffic apart from the rest', () => {
  const log = [{ tool: 'credential' }, { tool: 'automatic lookup' }, { tool: 'search_docs' }, { tool: WEB }]; assert.deepEqual(Object.keys(KINDS).map(k => logOf(log, k).length), [4, 1, 1, 1, 1]); assert.equal(WEB, SAME)
  const lane = (what, on = true, more) => ({ link: pcs[0].id, way: 'up', what, on, at: 5, bytes: 10, rate: 5, ...more }), two = pcs.map(p => ({ ...p, online: true }))
  let f = flows([lane('live status'), lane('react docs', false)], two); assert.deepEqual([f.isIdle, f.isRoutine, f.ways.pcs[0].pc.up.isRoutine], [false, true, true])
  f = flows([lane('live status'), lane('react docs')], two); assert.deepEqual([f.isRoutine, f.ways.pcs[0].pc.up.isRoutine, f.lines.at(-1).what], [false, false, 'live status']); assert.equal(flows([], two).isRoutine, false)
})
test('a lookup says what for, where it went and why', () => {
  const of = l => { const w = lookupOf({ ok: true, about: 'q', library: '', ...l }); return [w.deed, w.where, w.why] }
  assert.deepEqual(of({ tool: 'search_docs', library: 'react', why: 'to write a form' }), ['Searched the docs', 'Emberjar’s own library (react), nothing went to the internet', 'to write a form'])
  assert.deepEqual(of({ tool: 'search_docs', to: 'devdocs.io' }), ['Searched the docs', 'Emberjar did not have it and gets it from devdocs.io', 'The AI tool gave no reason'])
  assert.match(of({ tool: 'fetch_page', to: 'x.example' })[1], /^Through Emberjar to x\.example$/); assert.match(of({ tool: 'fetch_page' })[1], /to the internet/)
  for (const [how, words] of [['once', /allowed it once/], ['no', /you said no/], ['odd', /^Asked/]]) assert.match(lookupOf({ tool: 'credential', how, to: 'github-token', ok: how === 'once' }).deed, words)
  assert.match(lookupOf({ tool: 'credential', how: 'once', to: 'github-token', ok: true, why: 'x' }).where, /^github-token, used on that computer/); assert.match(lookupOf({ tool: 'credential', how: 'no', to: 'a', ok: false }).where, /not used/); assert.match(lookupOf({ tool: 'list_credentials', ok: true }).where, /names only/)
  assert.match(of({ tool: 'search_history' })[1], /conversation history/); assert.match(of({ tool: 'agent_status' })[1], /live status/); assert.match(of({ tool: 'automatic lookup' })[2], /go along with the prompt/)
  assert.deepEqual(of({ tool: WEB, to: 'api.github.com', why: 'the latest version' }), ['Looked up on the internet', 'From the computer straight to api.github.com, past Emberjar', 'the latest version']); assert.match(of({ tool: WEB })[1], /straight to the internet/)
  assert.match(of({ tool: 'search_docs', ok: false })[1], /It failed$/); assert.equal(of({ tool: 'new_one' })[0], 'new_one')
  const found = (n, ok = true) => lookupOf({ tool: 'search_docs', ok, found: n }).found; assert.deepEqual([found(0), found(1), found(5), found(5, false), found()], ['nothing found', '1 passage found', '5 passages found', '', ''])
})
test('system resources in words, and only what is known', () => {
  const GB = 1024 ** 3
  assert.deepEqual(loadOf({ cpu: 7, memory: { used: 5.2 * GB, all: 16 * GB }, disk: { used: 375 * GB, all: 931 * GB } }), [{ name: 'Processor', used: 7, words: '' }, { name: 'Memory', used: 33, words: '5.2 of 16 GB' }, { name: 'Disk', used: 40, words: '375 of 931 GB' }])
  assert.deepEqual(loadOf({ cpu: null, memory: null, disk: null }), []); assert.deepEqual(loadOf(null), [])
  assert.deepEqual(smallLoads({ cpu: 7, memory: { used: 5.2 * GB, all: 16 * GB }, disk: null }), [{ name: 'CPU', used: 7, tip: 'Processor of this server: 7 % in use' }, { name: 'Memory', used: 33, tip: 'Memory of this server: 33 % in use, 5.2 of 16 GB' }]); assert.deepEqual(smallLoads(null), [])
  const words = reportOf(JSON.stringify({ v: 1, app: 'a', tools: [], pc: { cpu: 3, used: GB, memory: 2 * GB, filled: null, disk: null }, webs: [{ by: 'Claude', what: 'x', to: 'y', why: 'z' }, { by: 'Codex', what: 'x', to: 'y', why: '' }] }))
  assert.deepEqual(words.slice(1).map(p => p.points), [['processor 3 %, memory 1 of 2 GB'], ['Claude: x, at y, because: z', 'Codex: x, at y']])
})
test('the library: a language with its sources is one entry, and what is still to come is told', () => {
  const d = (library, state = 'ready', version = '') => ({ library, state, version })
  const shelf = shelfOf([d('zod'), d('rust/book', 'waiting'), d('rust', 'reading'), d('react', 'ready', '18'), d('react', 'ready', '19'), d('rust/other')])
  assert.deepEqual(shelf.map(e => [e.name, e.docs.length]), [['react', 1], ['react', 1], ['Rust', 2], ['rust/other', 1], ['zod', 1]])
  assert.equal(readingOf([d('a', 'reading'), d('b', 'waiting'), d('c', 'waiting'), d('d', 'failed'), d('e')]), '1 being read, 2 waiting for their turn, 1 failed'); assert.equal(readingOf([d('b', 'waiting')]), '1 waiting for its turn'); assert.equal(readingOf([d('a')]), '')
  assert.deepEqual(languagesBy(LANGUAGES, ' c# ').map(l => l.library), ['csharp']); assert.deepEqual(languagesBy(LANGUAGES, 'golang').map(l => l.name), ['Go']); assert.equal(languagesBy(LANGUAGES, '').length, LANGUAGES.length)
  assert.deepEqual([7, 1000, 97_654, 999_949, 1_250_000].map(short), ['7', '1k', '97.7k', '999.9k', '1.3M'])
})

test('warnings of all computers that are on, with what they are about', () => {
  const t = (id, lines) => ({ id, name: id, there: true, state: 'working', lines }), all = [
    { name: 'Desk', online: true, tools: [t('Claude', [{ mark: 'head', text: 'shop' }, { mark: 'warn', text: 'The same command 6 times' }]), t('Codex')] }, { name: 'Off', online: false, tools: [t('Claude', [{ mark: 'warn', text: 'x' }])] }]
  const found = warningsOf(all); assert.equal(found.length, 1); assert.equal(found[0].text, 'The same command 6 times'); assert.equal(found[0].computer, 'Desk'); assert.equal(found[0].name, 'Claude')
  assert.match(headline(all), /1 warning/); assert.doesNotMatch(headline(all), /1 warnings/)
})
test('money and tokens in words', () => {
  assert.deepEqual([0, 0.004, 1.5, 99.999, 1234.5].map(money), ['$0.00', 'under $0.01', '$1.50', '$100.00', '$1,235'])
  assert.equal(costOf({ cost: 0, tokens: 5, local: 5, isKnown: true }), 'free'); assert.equal(costOf({ cost: 0, tokens: 5, local: 0, isKnown: false }), 'price not known'); assert.equal(costOf({ cost: 2, tokens: 5, local: 0, isKnown: false }), '$2.00 or more'); assert.equal(costOf({ cost: 2, tokens: 5, local: 1, isKnown: true }), '$2.00')
  assert.deepEqual(['claude', 'codex', 'gemini', 'antigravity', 'new-one'].map(toolName), ['Claude Code', 'Codex', 'Gemini CLI', 'Antigravity', 'new-one'])
})
test('a bar for each day, the highest below a round number', () => {
  const day = (day, cost, by = {}) => ({ day, cost, by }), b = barsOf([day('2026-12-28', 0), day('2026-12-29', 3.4, { claude: 3, codex: 0.4, qwen: 0 }), day('2026-12-30', 0.001)], 300, 100)
  assert.equal(b.top, 5); assert.equal(b.bars[0].path, ''); assert.match(b.bars[1].path, /^M138 100V36Q138 32 142 32H158Q162 32 162 36V100Z$/); assert.match(b.bars[2].path, /V100Q/)
  assert.equal(dayWords(b.bars[1]), 'Claude Code $3.00, Codex $0.40'); assert.match(dayName('2026-12-30'), /30/)
  assert.equal(barsOf([day('2026-12-30', 0)]).top, 1); assert.equal(barsOf(Array.from({ length: 90 }, () => day('2026-12-30', 20))).top, 20)
})
test('skills by group, one\'s own first', () => {
  const s = (name, group, more = {}) => ({ name, group, isOn: false, isRead: false, isOwn: false, ...more }), all = [s('b', 'Testing', { isOn: true, isRead: true }), s('a', 'Languages'), s('c', 'Testing'), s('d', 'Your own', { isOwn: true, isRead: true, isOn: true })], of = show => skillGroups(all, show).map(g => `${g.name} ${g.on}/${g.all.length}`)
  assert.deepEqual(of(), ['Your own 1/1', 'Testing 1/2', 'Languages 0/1'], 'with something reviewed before the rest'); assert.deepEqual(of('read'), ['Testing 1/1']); assert.deepEqual(of('own'), ['Your own 1/1'])
})
test('code stands apart in an answer, also while it is being written', () => {
  assert.deepEqual(blocks('Do this:\n```js\nlet a = 1\n```\nDone.'), [{ text: 'Do this:' }, { code: 'let a = 1' }, { text: 'Done.' }]); assert.deepEqual(blocks('```\nx'), [{ code: 'x' }]); assert.deepEqual(blocks(''), [])
})
test('what the new abilities did stands in words, and each has its reason', () => {
  for (const tool of ['leave_handoff', 'list_handoffs', 'take_handoff', 'find_skill', 'read_skill']) { const l = lookupOf({ tool, ok: true, about: 'x' }); assert.ok(l.deed !== tool && l.isTold && /nothing went to the internet/.test(l.where), tool) }
  assert.match(lookupOf({ tool: 'find_skill', ok: true }).where, /skills/); assert.match(lookupOf({ tool: 'take_handoff', ok: true }).where, /history/)
  for (const k of ['lmstudio', 'jan', 'anythingllm', 'openwebui', 'openai']) assert.match(reach(k), /good with tools/)
  assert.ok(contactOf({ kinds: [{ kind: 'usage', minute: 1, bytes: 5, all: 1, sent: 5 }] }))
})

test('looking up beforehand is promised only where the question passes through the hub', () => {
  assert.match(reach('openai'), /looks up what fits/); assert.doesNotMatch(reach('openwebui'), /looks up what fits/); assert.match(reach('openwebui'), /good with tools/)
})

test('the timeline: only hours that have something, sessions at the same time beneath each other', () => {
  const H = 3_600_000, from = new Date(2026, 5, 1).getTime(), put = (a, b, state = 'working', title = 'Cart', project = 'shop') => ({ from: from + a * H, to: from + b * H, state, title, project })
  const day = (tools, more = {}) => ({ from, to: from + 24 * H, computers: [{ name: 'Desk', tools }], ...more })
  assert.equal(timelineOf(day([])), null)
  const t = timelineOf(day([{ name: 'Codex', worked: H, waited: 0, stretches: [put(9, 10)] }, { name: 'Claude', worked: 3 * H, waited: 0, stretches: [put(10, 12), put(8.5, 10), put(9, 11, 'waiting')] }]))
  assert.deepEqual([(t.from - from) / H, (t.to - from) / H], [8, 12]); assert.deepEqual(t.rows.map(r => [r.name, r.lanes]), [['Claude', 2], ['Codex', 1]], 'who worked most stands first')
  assert.deepEqual(t.rows[0].marks.map(m => [m.lane, m.x, m.wide]), [[0, 12.5, 37.5], [1, 25, 50], [0, 50, 50]]); assert.equal(t.ticks.length, 4)
  // A short stretch gets four hours around it, also at the end of a day, and can still be seen.
  const late = timelineOf(day([{ name: 'A', worked: 1, waited: 0, stretches: [put(23.5, 23.501)] }])); assert.deepEqual([(late.from - from) / H, (late.to - from) / H], [20, 24]); assert.equal(late.rows[0].marks[0].wide, .35)
  assert.deepEqual([[0, 24], [0, 11], [0, 17]].map(([a, b]) => { const x = timelineOf(day([{ name: 'A', worked: 1, waited: 0, stretches: [put(a, b)] }])).ticks; return (x[1].at - x[0].at) / H }), [4, 2, 3])
  // No more than five beneath each other: the rest shares a place with the one that ends first.
  assert.deepEqual(timelineOf(day([{ name: 'A', worked: 1, waited: 0, stretches: [1, 2, 3, 4, 5, 6].map(n => put(8, 8 + n)) }])).rows[0].marks.map(m => m.lane), [0, 1, 2, 3, 4, 0])
  const clock = at => String((at - from) / H)
  assert.equal(stretchWords(put(9, 10.5), clock), '9 to 10.5, 1 h 30 min: working. Cart, shop'); assert.equal(stretchWords(put(9, 9.1, 'stuck', 'shop', 'shop'), clock), '9 to 9.1, 6 min: stuck or stopped. shop'); assert.equal(stretchWords(put(9, 10, 'waiting', '', ''), clock), '9 to 10, 1 h: waiting for you')
  assert.deepEqual([0, 29_000, 59 * 60_000, 3 * H].map(workedFor), ['under 1 min', 'under 1 min', '59 min', '3 h'])
  const r = dayRange('2026-06-01'); assert.deepEqual([r.from, r.to], [from, new Date(2026, 5, 2).getTime()])
})
test('tasks: how each stands, whose it is, and what the person can do with it', () => {
  const need = (n, state) => ({ n, state }), task = (state, more) => ({ state, by: '', wants: '', branch: '', tries: 0, needs: [], isWaiting: false, isAhead: false, at: 1000, ...more }), of = (state, more) => taskOf(task(state, more), 61_000)
  assert.deepEqual(of('open'), { state: 'free', look: 'soft', about: '1 min ago', warning: '', can: ['drop'] }); assert.equal(of('open', { isWaiting: true, needs: [need(1, 'done'), need(2, 'open')] }).state, 'waits for 2'); assert.equal(of('open', { isWaiting: true, needs: [need(1, 'open'), need(2, 'open'), need(3, 'open')] }).state, 'waits for 1, 2 and 3')
  const t = of('taken', { by: 'Desk: Codex', wants: 'Codex', branch: 'cart', tries: 1, isAhead: true, needs: [need(1, 'open')] }); assert.deepEqual([t.look, t.about, t.warning, t.can], ['', 'taken by Desk: Codex, for Codex, branch cart, its claim ran out once, 1 min ago', 'Goes on, although 1 is not done any more', ['open', 'drop']])
  assert.match(of('done', { isAhead: true, needs: [need(1, 'open'), need(2, 'open')] }).warning, /1 and 2 are not/); assert.match(of('stuck', { by: 'A', tries: 3 }).about, /^last with A, its claim ran out 3 times/); assert.equal(of('open', { by: 'A' }).about, '1 min ago', 'whoever gave it back has it no more')
  assert.deepEqual(['review', 'done', 'stuck', 'dropped'].map(s => [of(s).look, of(s).can.join()]), [['noted', 'approve,back,drop'], ['good', 'open'], ['noted', 'open,drop'], ['soft', 'open']])
  const plan = (...states) => planOf({ tasks: states.map(state => ({ state })) }); assert.deepEqual(plan('done', 'taken', 'review', 'stuck', 'open', 'dropped'), { isOver: false, share: 20, words: '1 of 5 done, 1 at work, 2 need you' }); assert.deepEqual([plan('done', 'dropped').isOver, plan('dropped').share, plan('review', 'open').words], [true, 100, '0 of 2 done, 1 needs you'])
  assert.deepEqual([eventOf({ by: 'Codex', what: 'finished' }), eventOf({ by: 'You', what: 'taken back' }), eventOf({ by: 'X', what: 'new' })], ['Codex finished it', 'You took it back', 'X new'])
  for (const tool of ['plan_tasks', 'list_tasks', 'take_task', 'update_task', 'review_task']) { const l = lookupOf({ tool, ok: true, about: 'x' }); assert.ok(l.deed !== tool && l.isTold && /task board, nothing went to the internet/.test(l.where), tool) }
})
test('runs of a task: how each went, and who could be started', () => {
  const run = (state, more) => runOf({ name: 'Codex', pc: 'Desk', state, stop: false, word: '', commits: 0, cost: 0, approved: '', ran: '', base: '', ended: 0, started: 0, asked: 1000, ...more }, 61_000)
  assert.deepEqual(run('asked'), { title: 'Codex on Desk', state: 'waits for the computer to agree', look: 'soft', isLive: true, about: '1 min ago' }); assert.deepEqual([run('going').isLive, run('going', { stop: true }).isLive, run('going', { stop: true }).state], [true, false, 'is being stopped'])
  assert.equal(run('done', { commits: 2, cost: .417, approved: 'by hand', ran: 'codex 1.2', base: 'abcdef0123', ended: 1000 }).about, '2 commits, $0.42, agreed to: by hand, codex 1.2, from abcdef01, 1 min ago'); assert.match(run('failed', { word: 'It was ended.', commits: 1 }).about, /^It was ended\., 1 commit, /)
  assert.deepEqual(['done', 'failed', 'refused', 'stopped', 'lapsed', 'lost'].map(s => run(s).look), ['good', 'bad', 'bad', 'soft', 'bad', 'bad']); for (const s of RUNS) assert.ok(run(s).state, s)
  const t = { id: 'x', state: 'open', isWaiting: false, project: 'Shop' }, pc = (more = {}) => ({ id: 'd', name: 'Desk', projects: ['shop'], tools: [{ id: 'codex', name: 'Codex' }], why: '', ...more })
  assert.deepEqual(runnersOf(t, [pc()], []), { all: [{ computer: 'd', tool: 'codex', words: 'Run with Codex on Desk' }], why: '' }); assert.match(runnersOf(t, [pc({ why: 'It is busy.' })], []).why, /^Desk can not start it now\. It is busy/)
  for (const can of [[], [pc({ projects: ['site'] })]]) assert.match(runnersOf(t, can, []).why, /Take the Emberjar task x/)
  for (const [task, live] of [[{ ...t, state: 'done' }, []], [{ ...t, isWaiting: true }, []], [t, [{ task: 'x' }]]]) assert.deepEqual(runnersOf(task, [pc()], live), { all: [], why: '' })
})
test('https and messages say how they stand', () => {
  const date = () => 'May 1', v = more => ({ state: 'ready', name: 'a.duckdns.org', until: 1, error: '', ...more })
  assert.equal(httpsWords(v(), date).look, 'good'); assert.match(httpsWords(v(), date).text, /a\.duckdns\.org is good until May 1/); assert.deepEqual([httpsWords(v({ error: 'No.' }), date).look, /failed: No\./.test(httpsWords(v({ error: 'No.' }), date).text)], ['bad', true])
  assert.match(httpsWords(v({ state: 'getting' })).text, /^Getting/); assert.match(httpsWords(v({ state: 'failed', error: 'Wrong token.' })).text, /Wrong token\. It is tried again/); assert.match(httpsWords(v({ state: 'off' })).text, /^Off/); assert.match(httpsWords(v({ until: 0 })).text, /good until \d/)
  assert.match(alertWords({ state: 'off' }).text, /^Off/); assert.equal(alertWords({ state: 'ready', last: null }).text, 'On. None was sent yet.'); assert.match(alertWords({ state: 'ready', last: 1000 }, 61_000).text, /went out 1 min ago/); assert.deepEqual(alertWords({ state: 'failing', error: 'No.' }), { look: 'bad', text: 'The last message did not go out: No.' })
})
test('search by meaning: a model of one\'s own is chosen, and what is set otherwise stays as it is', () => {
  const c = { modelUrls: ['http://a:11434'], embedUrl: '', embedModel: '', embedKey: false }, found = [{ at: 'http://a:11434', id: 'nomic-embed-text:latest' }], ids = m => m.ways.map(w => w[0])
  assert.deepEqual([meaningOf(c).now, ids(meaningOf(c))], ['', ['', 'other']]); assert.deepEqual(ids(meaningOf(c, found)), ['', 'http://a:11434 nomic-embed-text:latest', 'other'])
  const way = 'http://a:11434 nomic-embed-text:latest', set = { ...c, ...meaningFrom(way) }; assert.deepEqual([set.embedUrl, set.embedModel, set.embedKey], ['http://a:11434/v1', 'nomic-embed-text:latest', ''])
  assert.equal(meaningOf(set, found).now, way); assert.equal(meaningOf(set, found).ways.length, 3); assert.ok(ids(meaningOf(set)).includes(way), 'also while its server is off')
  assert.deepEqual(meaningFrom(''), { embedUrl: '', embedModel: '', embedKey: '' })
  // Another server, a key of its own or an odd address: the fields show it as it was typed.
  for (const odd of [{ embedUrl: 'http://b:1/v1' }, { embedKey: true }, { embedUrl: 'http://a:11434' }, { modelUrls: [] }]) assert.equal(meaningOf({ ...set, ...odd }, found).now, 'other', JSON.stringify(odd))
  assert.match(meaningOf({ ...c, modelUrls: ['http://a:11434', 'http://b'] }, found).ways[1][1], /latest, at a:11434$/)
})
test('keys stand by the computer they were made for', () => {
  const keys = [{ id: '1', role: 'admin', name: 'Sign-in' }, { id: '2', role: 'tools', name: 'Desk: Codex', of: 'd' }, { id: '3', role: 'tools', name: 'AI tools' }, { id: '4', role: 'tools', name: 'Old: Codex', of: 'gone' }], g = keyGroups(keys, [{ id: 'd', name: 'Desk' }, { id: 'l', name: 'Laptop' }])
  assert.deepEqual(g.own.map(k => k.id), ['1']); assert.deepEqual(g.groups.map(x => [x.name, x.keys.map(k => k.name)]), [['Desk', ['Codex']], ['Made by hand', ['AI tools', 'Old: Codex']]])
})
test('who looked something up, and whether it went to the internet', () => {
  assert.deepEqual(whoOf({ who: 'Desk: Claude Code' }), { tool: 'Claude Code', computer: 'Desk' }); assert.deepEqual(whoOf({ who: 'Codex, Desk, upstairs', tool: WEB }), { tool: 'Codex, Desk', computer: 'upstairs' })
  assert.deepEqual([whoOf({ who: 'my, key' }), whoOf({})], [{ tool: 'my, key', computer: '' }, { tool: '', computer: '' }])
  assert.deepEqual([{ tool: 'credential', to: 'github-token' }, { tool: WEB }, { tool: 'fetch_page' }, { tool: 'search_docs', to: 'react.dev' }, { tool: 'search_docs' }].map(wentOut), [null, true, true, true, false])
})
test('what a tool asks in a row stands together', () => {
  const at = (min, who = 'A', tool = 'search_docs') => ({ at: min * 60_000, who, tool }), sizes = log => togetherOf(log).map(g => g.length)
  const log = [at(40), at(12), at(11), at(10, 'B'), at(9), at(8, 'A', 'credential'), at(7), at(6)]; assert.deepEqual(sizes(log), [1, 2, 1, 1, 1, 2]); assert.deepEqual(togetherOf(log).flat(), log)
  // At most ten. A new one changes no line but the newest.
  const many = Array.from({ length: 23 }, (_, i) => at(23 - i)); assert.deepEqual(sizes(many), [3, 10, 10]); assert.deepEqual(togetherOf([at(24), ...many]).slice(1), togetherOf(many).slice(1)); assert.deepEqual(togetherOf([]), [])
})
test('lookups are found by any word in them', () => {
  const log = [{ tool: 'search_docs', about: 'form actions', library: 'react', who: 'Desk: Codex', ok: true }, { tool: 'search_docs', about: 'rate limits', library: '', to: 'nginx.org', why: 'to fix the proxy', who: 'Lap: Claude Code', ok: true }], n = (...x) => lookBy(log, ...x).length
  assert.deepEqual([n(), n('REACT  form'), n('proxy nginx'), n('react proxy'), n('', 'Codex'), n('lap', 'Codex'), n('internet')], [2, 1, 1, 0, 1, 0, 1])
})
test('live mood and navigation badges summarize urgency and waiting work', () => {
  assert.equal(liveMood([]), null)
  assert.equal(liveMood([pc(false, ['a', 'working'])]), null)
  assert.deepEqual(liveMood([pc(true, ['a', 'idle'])]), { kind: 'good', label: 'Calm' })
  assert.deepEqual(liveMood([pc(true, ['a', 'working'])]), { kind: 'hot', label: 'Working' })
  assert.deepEqual(liveMood([pc(true, ['a', 'waiting'])]), { kind: 'need', label: 'Action needed' })
  assert.deepEqual(navBadges({ computers: [pc(true, ['a', 'idle'])], tasks: { review: 0, stuck: 0 }, history: { waiting: 0 } }), { live: null, tasks: null })
  assert.deepEqual(navBadges({ computers: [pc(true, ['a', 'working'], ['b', 'working'])], tasks: { review: 1, stuck: 2 }, history: { waiting: 1 } }), { live: { count: 2, kind: 'hot' }, tasks: { count: 4, kind: 'need' } })
  assert.deepEqual(navBadges({ computers: [pc(true, ['a', 'waiting'], ['b', 'error'])] }), { live: { count: 2, kind: 'need' }, tasks: null })
})
test('stacked cost bars group days by AI tool and mark the daily spend limit', () => {
  const days = [{ day: '2026-12-30', cost: 0, by: {} }, { day: '2026-12-31', cost: 4, by: { claude: 2.5, codex: 1, gemini: 0.3, qwen: 0.2, zero: 0 } }, { day: '2027-01-01', cost: 0 }]
  const b = stackedBarsOf(days, 5)
  assert.equal(b.top, 5)
  assert.equal(b.limitY, 0)
  assert.deepEqual(b.tools.map(([k]) => k), ['claude', 'codex', 'gemini', 'other'])
  assert.equal(b.bars[0].segs.length, 0)
  assert.deepEqual(b.bars[1].segs.map(s => s.key), ['claude', 'codex', 'gemini', 'other'])
  const empty = stackedBarsOf([{ day: '2027-01-01', cost: 0 }], 0)
  assert.equal(empty.limitY, null); assert.equal(empty.top, 1); assert.deepEqual(empty.tools, [])
})
test('search highlight splits matching terms safely without regex injection', () => {
  assert.deepEqual(highlight('Hello World', ''), [{ text: 'Hello World', hit: false }])
  assert.deepEqual(highlight('', 'abc'), [{ text: '', hit: false }])
  assert.deepEqual(highlight(undefined, undefined), [{ text: '', hit: false }])
  assert.deepEqual(highlight('Use form actions in React', 'a react form'), [
    { text: 'Use ', hit: false }, { text: 'form', hit: true }, { text: ' actions in ', hit: false }, { text: 'React', hit: true },
  ])
  assert.deepEqual(highlight('price is $10.00+', '$10.00+'), [{ text: 'price is ', hit: false }, { text: '$10.00+', hit: true }])
})
