// The task board as AI tools, the page and the computers get at it.
import assert from 'node:assert/strict'
import test from 'node:test'
import { CLAIM } from '../lib/tasks.mjs'
import { planned } from '../lib/lookup.mjs'
import { hub, report, till } from './kit.mjs'

const idIn = text => /\b[0-9a-f]{16}\b/.exec(text)[0], codeIn = text => /claim code is ([\w-]{24})\./.exec(text)[1]
const one = (key, more) => ({ key, title: `Do ${key}`, text: `How to do ${key}`, ...more })
/** A hub with two computers, an AI tool on each, and a way to call. */
async function board(t, more) {
  const h = await hub(t, more), pc = name => { const made = h.keys.make('computer', name); return { ...made, id: made.id } }, desk = pc('Desk'), laptop = pc('Laptop')
  const claude = h.keys.connect(desk, { tool: 'claude', name: 'Claude Code' }), codex = h.keys.connect(laptop, { tool: 'codex', name: 'Codex' })
  const call = async (token, name, args) => { const r = (await h.ask('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { token })).json.result; return r.isError ? `ERROR ${r.content[0].text}` : r.content[0].text }
  const plan = async (tasks, args) => { const said = await call(claude, 'plan_tasks', { title: 'Cart', goal: 'It adds up', project: 'C:\\work\\Shop\\', tasks, ...args }); return Object.fromEntries([['said', said], ['plan', /has the id (\w{16})/.exec(said)?.[1]], ...[...said.matchAll(/^(\w+): (\w{16})$/gm)].map(m => [m[1], m[2]])]) }
  return { ...h, desk, laptop, claude, codex, call, plan }
}

test('a job goes from the tool that plans it to the one that does it, and back for review', async t => {
  const { call, plan, claude, codex, activity } = await board(t)
  assert.equal(await call(codex, 'list_tasks', {}), 'There are no tasks.'); assert.equal(await call(codex, 'list_tasks', { project: 'x' }), 'There are no tasks for that.')
  const p = await plan([one('api', { review: true, files: ['src/api.js'], text: 'Sum it. token=abc123456' }), one('page', { after: ['api'], to: 'Codex' })]); assert.match(p.said, /^Stored\. /)
  const list = await call(codex, 'list_tasks', { project: '/home/me/shop' }); assert.match(list, new RegExp(`^## Cart\\nplan ${p.plan}, project Shop, by Desk: Claude Code, .* UTC\\n1\\. ${p.api}: Do api, open\\n2\\. ${p.page}: Do page, waits for 1, for Codex$`)); assert.equal(await call(codex, 'list_tasks', { plan: p.plan }), list)
  assert.match(await call(codex, 'take_task', {}), /^ERROR Give the id of a task, or a project/); assert.match(await call(codex, 'take_task', { id: p.page }), /^ERROR This task waits for “Do api”, which is open/)
  const got = await call(codex, 'take_task', { project: 'shop' }), claim = codeIn(got); assert.match(got, /^You have this task now\./); assert.match(got, /The goal of the plan: It adds up\n\nSum it\. token=\[secret\]\n\nFiles it is about: src\/api\.js/); assert.doesNotMatch(got, /What was said of it before/)
  assert.match(got, /Work on a branch of your own, and push it if another computer needs it\. Look at the files as they are now .+ Do nothing beyond what the person asked for\.$/)
  assert.match(await call(claude, 'take_task', { id: p.api }), /^ERROR Laptop: Codex has this task already/); assert.match(await call(claude, 'update_task', { id: p.api, claim: 'x', state: 'finished', text: 'x' }), /^ERROR That is not the claim code/)
  assert.match(await call(codex, 'update_task', { id: p.api, claim, state: 'working', text: 'Half way' }), /another hour/); assert.match(await call(codex, 'update_task', { id: p.api, claim, state: 'finished' }), /^ERROR Say in text what changed/); assert.match(await call(codex, 'list_tasks', {}), /taken by Laptop: Codex/)
  assert.match(await call(codex, 'update_task', { id: p.api, claim, state: 'finished', text: `Summed. ${'x'.repeat(5000)}`, branch: 'cart' }), /waits for review now/); assert.match(await call(codex, 'review_task', { id: p.api, ok: true, text: 'Fine' }), /^ERROR You did this task yourself/)
  assert.match(await call(claude, 'review_task', { id: p.api, ok: false, text: 'No test' }), /^Sent back/); const again = await call(codex, 'take_task', { id: p.api }); assert.match(again, /### What was said of it before\n[^]*Desk: Claude Code, back: No test/)
  await call(codex, 'update_task', { id: p.api, claim: codeIn(again), state: 'finished', text: `Summed. ${'x'.repeat(5000)}`, branch: 'cart' }); assert.match(await call(claude, 'review_task', { id: p.api, ok: true, text: 'Good' }), /^Approved/)
  const page = await call(codex, 'take_task', { project: 'shop' }); assert.match(page, /### Done before: Do api, branch cart\nSummed\. x{3992} …\n/, 'the result it stands on, not longer than need be'); assert.match(await call(claude, 'list_tasks', { id: p.page }), /, for Codex\n\nThe goal of the plan[^]+2\. \w+: Do page, taken by Laptop: Codex, for Codex\n\n\[.+\] Desk: Claude Code, planned\n\[.+\] Laptop: Codex, taken$/)
  assert.match(await call(codex, 'update_task', { id: p.page, claim: codeIn(page), state: 'release' }), /given back/); const last = codeIn(await call(codex, 'take_task', { id: p.page })); assert.match(await call(codex, 'update_task', { id: p.page, claim: last, state: 'stuck', text: 'No access' }), /waits for the person now/); assert.match(await call(claude, 'list_tasks', { id: 'nope' }), /^ERROR There is no task/)
  const more = await plan([one('docs', { after: [p.api] })], { title: undefined, goal: undefined, project: undefined, plan: ` ${p.plan} ` }); assert.equal(more.plan, p.plan); const docs = codeIn(await call(claude, 'take_task', { id: more.docs })); assert.equal(await call(claude, 'update_task', { id: more.docs, claim: docs, state: 'finished', text: 'Written' }), 'Noted. The task is done.')
  // What the page tells of it names the task, not its text.
  assert.deepEqual(activity.all.slice(0, 3).map(l => [l.tool, l.about]), [['update_task', 'Do docs: finished'], ['take_task', 'Do docs'], ['plan_tasks', 'Cart']]); assert.ok(!JSON.stringify(activity.all).includes(docs), 'and never the code')
})
test('a plan that is not right stores nothing, and says where', async t => {
  const { call, plan, codex, tasks } = await board(t)
  for (const [bad, why] of [[[one('a'), { key: 'b', title: 'B' }], /tasks 2 \(b\): text is missing/], [[one('a', { after: ['b'] }), one('b', { after: ['a'] })], /in a circle: a, b/], [[one('a', { after: ['x'] })], /task 1 \(a\): after names “x”/], [[], /a list of 1 to 20/]]) { const { said } = await plan(bad); assert.match(said, /^ERROR /); assert.match(said, why) }
  assert.match((await plan([one('a')], { project: ' ' })).said, /a title, a goal and a project/); assert.equal(await call(codex, 'list_tasks', {}), 'There are no tasks.'); assert.equal(tasks.view().plans, 0)
})
test('the report of a computer extends the claim of its tool, and clearing the history leaves tasks alone', async t => {
  const { ask, call, plan, claude, desk, tasks, history } = await board(t), { a } = await plan([one('a')]), claim = codeIn(await call(claude, 'take_task', { id: a })), until = () => tasks.read(a).until, ago = 10 * 60_000
  tasks.db.prepare('UPDATE tasks SET until = until - ?').run(ago); const before = until(); await ask('POST', '/api/report', { ...report(), tools: report().tools.map(x => ({ ...x, id: 'codex' })) }, { token: desk.token }); assert.equal(until(), before, 'another tool')
  await ask('POST', '/api/report', report(), { token: desk.token }); assert.ok(until() > before && until() <= Date.now() + CLAIM)
  await call(claude, 'save_note', { title: 'a', text: 'b' }); await ask('DELETE', '/api/history'); assert.equal(history.view().talks, 0); history.trim(); assert.match(await call(claude, 'update_task', { id: a, claim, state: 'finished', text: 'Done' }), /The task is done/)
})
test('the person sees the plans, decides on tasks and deletes a plan, and nobody else can', async t => {
  const { ask, call, plan, claude, codex, desk } = await board(t), state = async () => (await ask('GET', '/api/state')).json.tasks, put = (id, what, text) => ask('PUT', `/api/tasks/${id}`, { do: what, text }), stamp = (await state()).stamp
  const p = await plan([one('a', { review: true }), one('b', { after: ['a'] })]), now = await state(); assert.deepEqual([now.plans, now.open], [1, 2]); assert.notEqual(now.stamp, stamp)
  const claim = codeIn(await call(codex, 'take_task', { id: p.a })); await call(codex, 'update_task', { id: p.a, claim, state: 'finished', text: 'Done' })
  const list = await ask('GET', '/api/tasks'), full = await ask('GET', `/api/tasks/${p.a}`); assert.deepEqual(list.json[0].tasks.map(x => [x.id, x.state]), [[p.a, 'review'], [p.b, 'open']]); assert.deepEqual([full.json.text, full.json.result, full.json.events.length], ['How to do a', 'Done', 3]); for (const r of [list, full]) assert.ok(!r.text.includes('"claim"') && !r.text.includes('"key"'))
  assert.equal((await put(p.a, 'back')).status, 400); assert.equal((await put(p.a, 'back', 'No test')).json.state, 'open'); assert.equal((await put(p.b, 'drop')).json.state, 'dropped'); assert.equal((await put(p.b, 'approve')).status, 400); assert.equal((await put(p.b, 'odd')).status, 400); assert.equal((await put('f'.repeat(16), 'drop')).status, 404); assert.equal((await ask('GET', `/api/tasks/${'f'.repeat(16)}`)).status, 404)
  for (const token of [desk.token, codex]) for (const [m, at] of [['GET', '/api/tasks'], ['GET', `/api/tasks/${p.a}`], ['PUT', `/api/tasks/${p.a}`], ['DELETE', `/api/plans/${p.plan}`]]) assert.equal((await ask(m, at, m === 'PUT' ? { do: 'drop' } : undefined, { token })).status, 403, at)
  assert.equal((await ask('GET', '/api/tasks', undefined, { token: null })).status, 401); assert.equal((await call(desk.token, 'list_tasks', {}).catch(() => 'refused')), 'refused', 'nor by MCP')
  assert.equal((await ask('DELETE', `/api/plans/${p.plan}`)).json.removed, 1); assert.equal((await ask('DELETE', `/api/plans/${p.plan}`)).status, 404); assert.equal((await state()).plans, 0); assert.match(await call(claude, 'list_tasks', {}), /no tasks/)
})
test('a conversation that begins in the project is told once of up to three free tasks, and not to begin one', async t => {
  const { ask, call, plan, codex, desk, activity } = await board(t), look = async more => (await ask('POST', '/api/lookup', { prompt: 'fix the header', session: 's1', project: ['src', 'SHOP'], ...more }, { token: desk.token })).json.text
  const p = await plan([one('a', { to: 'Codex' }), one('b', { after: ['a'] }), one('c'), one('d'), one('e'), one('f')]), told = await look()
  assert.match(told, /free in this project[^]+- “Do a” of the plan “Cart” for Codex, id \w{16}\n- “Do c”[^]+- “Do d”[^\n]+\nAnd 2 more, see list_tasks\.\nDo not begin one unless the message asks for it\./); assert.ok(told.includes(p.a)); assert.doesNotMatch(told, /Do b|How to do/); assert.equal(activity.all[0].about, 'tasks for this project')
  assert.equal(await look(), '', 'once'); assert.equal(await look({ session: 's2', project: 'other' }), ''); assert.equal(await look({ session: 's3', project: undefined }), ''); assert.equal(await look({ session: undefined }), '')
  for (const k of ['c', 'd', 'e', 'f']) await call(codex, 'take_task', { id: p[k] }); const last = await look({ session: 's4' }); assert.match(last, /Do a/); assert.doesNotMatch(last, /more, see/); assert.equal(planned([]), '')
})
test('a task that waits for the person comes to the phone, from the board itself', async t => {
  const got = [], h = await board(t, { answers: { 'https://ntfy.example/': () => { got.push(1); return Response.json({ event: 'message' }) } } }); await h.ask('PUT', '/api/settings', { alertUrl: 'https://ntfy.example/topic', alertOn: ['tasks'] })
  const { a } = await h.plan([one('a')]); await h.call(h.codex, 'update_task', { id: a, claim: codeIn(await h.call(h.codex, 'take_task', { id: a })), state: 'stuck', text: 'No access' }); h.tasks.db.exec('UPDATE tasks SET at = at - 30000')
  await h.ask('POST', '/api/report', report(), { token: h.desk.token }); await till(() => got.length === 1)
})
