import assert from 'node:assert/strict'
import test from 'node:test'
import { branchOf, Runs, SILENT, WAITS } from '../lib/runs.mjs'
import { clean } from '../lib/status.mjs'
import { CLAIM, Tasks } from '../lib/tasks.mjs'
import { hub, report } from './kit.mjs'

const NOW = Date.UTC(2026, 11, 31, 12), MIN = 60_000, one = (key, more) => ({ key, title: `Do ${key}`, text: `How to do ${key}`, ...more })
const CLAUDE = { id: 'k1', name: 'Desk: Claude Code', of: 'desk', tool: 'claude' }, CODEX = { id: 'k2', name: 'Desk: Codex', of: 'desk', tool: 'codex' }
/** A board, a computer that may start tools, and in place of the program there what it would say. */
function world(t, more = {}) {
  const w = { at: NOW, keys: [CLAUDE, CODEX], pcs: [{ id: 'desk', name: 'Desk', online: true, isSafe: true, runner: { tools: ['claude', 'codex', 'gemini'], projects: ['Shop'], most: 1 }, tools: [], ...more }] }
  w.tasks = new Tasks({ path: ':memory:', now: () => w.at, key: id => w.keys.find(k => k.id === id) }); t.after(() => w.tasks.close())
  w.start = () => { w.runs = new Runs({ tasks: w.tasks, keys: () => w.keys, computers: () => w.pcs, now: () => w.at }) }; w.start()
  w.plan = tasks => { const p = w.tasks.plan(CLAUDE, { title: 'Cart', goal: 'It adds up', project: 'shop', tasks }); return { plan: p.id, ...Object.fromEntries(p.tasks.map(x => [x.key, x.id])) } }
  w.ask = (id, tool = 'codex', computer = 'desk') => { w.runs.ask(id, { computer, tool }); return w.runs.of(id)[0].id }
  w.tell = (run, what, m) => w.runs.tell('desk', { run, do: what, ...m }); w.task = id => w.tasks.read(id); w.last = id => { const { state, word } = w.runs.of(id)[0]; return [state, word] }
  w.begin = (id, tool) => { const run = w.ask(id, tool); return { run, ...w.tell(run, 'take', { approved: 'by hand', ran: 'codex 1.2' }) } }
  return w
}

test('from the button to the review: the computer agrees, the tool works, and what it did waits for a look', t => {
  const w = world(t), { a } = w.plan([one('a', { files: ['src/a.js'] })]), run = w.ask(a); assert.deepEqual(w.last(a), ['asked', '']); assert.equal(w.task(a).state, 'open', 'claimed only once it begins'); assert.equal(w.runs.has('desk'), true)
  const [given] = w.runs.give('desk'); assert.deepEqual([given.id, given.task, given.tool, given.project, given.title, given.state, given.stop], [run, a, 'codex', 'shop', 'Do a', 'asked', false]); assert.match(given.text, /The goal of the plan: It adds up\n\nHow to do a\n\nFiles it is about: src\/a\.js/); assert.ok(!('claim' in given)); assert.doesNotMatch(given.text, /claim code/)
  assert.deepEqual(Object.keys(given).sort(), ['id', 'project', 'state', 'stop', 'task', 'text', 'title', 'tool'], 'no command, no flag, no path')
  const got = w.tell(run, 'take', { approved: 'by hand', ran: 'codex 1.2 --key password=hunter2222' }); assert.equal(got.text, `${given.text} The claim code is ${got.claim}.`, 'what was agreed to is what the tool is told'); assert.deepEqual([w.task(a).state, w.task(a).by], ['taken', 'Desk: Codex'])
  assert.deepEqual(w.tell(run, 'say', { base: 'abc1234', cost: .5, tail: `the code is ${got.claim}, token=abc123456` }), { stop: false }); const r = w.runs.of(a)[0]; assert.deepEqual([r.base, r.cost, r.approved, r.by, r.tail, r.branch], ['abc1234', .5, 'by hand', 'You', 'the code is [secret], token=[secret]', `emberjar/${a}`]); assert.ok(!/hunter2222/.test(r.ran))
  w.tell(run, 'end', { exit: 0, commits: 2, cost: .75 }); const after = w.task(a); assert.deepEqual([after.state, after.branch], ['review', branchOf(a)]); assert.match(after.result, /^It ended without a report, with 2 commits\. Look at them\.\n\nThe last it wrote:\nthe code/); assert.deepEqual([w.last(a)[0], w.runs.of(a)[0].exit, w.runs.of(a)[0].commits, w.runs.of(a)[0].cost], ['done', 0, 2, .75])
  assert.throws(() => w.tasks.review(CODEX, { id: a, ok: true }), /did this task yourself/); assert.deepEqual([w.runs.give('desk'), w.runs.has('desk')], [[], false])
  assert.deepEqual(after.events.map(e => [e.by, e.what]), [['Desk: Claude Code', 'planned'], ['You', 'run'], ['Desk: Codex', 'taken'], ['Desk: Codex', 'finished']]); assert.ok(!JSON.stringify([w.runs.of(a), w.runs.view()]).includes('"claim"'))
})
test('what the tool itself reported stands, whatever its program ends with', t => {
  const w = world(t), p = w.plan([one('a', { review: true }), one('b')]); for (const [k, exit, to] of [['a', 0, 'review'], ['b', 1, 'done']]) { const { run, claim } = w.begin(p[k]); w.tasks.update(CODEX, { id: p[k], claim, state: 'finished', text: 'All done', branch: 'mine' }); assert.deepEqual(w.tell(run, 'say', {}), { stop: false }, 'it may tidy up'); w.tell(run, 'end', { exit, commits: 1 }); assert.deepEqual([w.task(p[k]).state, w.task(p[k]).result, w.task(p[k]).branch], [to, 'All done', 'mine']) }
})
test('a tool that fails, does nothing, crashes or is gone leaves the task to the person', t => {
  for (const [m, why, state] of [[{ exit: 3, commits: 2 }, /^It ended with the error 3\./, 'failed'], [{ exit: 0 }, /without a report and without a commit/, 'done'], [{ exit: 0, commits: -1 }, /without a commit/, 'done'], [{}, /^It was ended\./, 'failed'], [{ exit: 0, commits: 1, lost: true }, /^It was gone when/, 'failed']]) {
    const w = world(t), { a } = w.plan([one('a')]), { run } = w.begin(a); w.tell(run, 'end', { tail: 'Boom', ...m }); assert.equal(w.task(a).state, 'stuck'); assert.match(w.task(a).events.at(-1).text, why); assert.match(w.task(a).events.at(-1).text, /The last it wrote:\nBoom$/); assert.equal(w.last(a)[0], state)
    assert.throws(() => w.tell(run, 'end', m), /This run is over/); w.tasks.decide(a, 'open'); assert.ok(w.ask(a), 'it can be tried again')
  }
})
test('silence: a request lapses, a run is lost, and one that comes back goes on', t => {
  const w = world(t), p = w.plan([one('a'), one('b')]), late = w.ask(p.a); w.at += WAITS - 1; w.runs.look(); assert.equal(w.last(p.a)[0], 'asked'); w.at += 1; w.runs.look(); assert.equal(w.last(p.a)[0], 'lapsed'); assert.throws(() => w.tell(late, 'take', {}), /is over/, 'nothing begins hours later'); assert.equal(w.task(p.a).state, 'open')
  const { run } = w.begin(p.a); w.at += SILENT - 1; w.runs.look(); assert.equal(w.last(p.a)[0], 'going'); w.at += 1; assert.equal(w.runs.give('desk')[0].state, 'lost'); assert.equal(w.runs.has('desk'), true, 'the computer still has to say what became of it')
  assert.deepEqual(w.tell(run, 'say', { cost: 1 }), { stop: false }); assert.deepEqual(w.last(p.a), ['going', '']); assert.equal(w.runs.of(p.a)[0].ended, 0)
  // Hung for ever: its claim runs out by itself, somebody else takes the task, and it has to stop.
  w.at += CLAIM; w.runs.look(); w.tasks.expire(); assert.equal(w.task(p.a).state, 'open'); assert.equal(w.runs.give('desk')[0].stop, false, 'nobody else has it yet'); w.tasks.take(CLAUDE, { id: p.a }); assert.equal(w.runs.give('desk')[0].stop, true); assert.deepEqual(w.tell(run, 'say', {}), { stop: true }); w.tell(run, 'end', { exit: 0, commits: 1 }); assert.deepEqual([w.task(p.a).state, w.task(p.a).by], ['taken', 'Desk: Claude Code'], 'and it takes nothing from whoever has it')
})
test('a run that is at work keeps its claim', t => {
  const w = world(t), { a } = w.plan([one('a')]), { run } = w.begin(a); for (let i = 0; i < 200; i += 4) { w.at += 4 * MIN; w.tell(run, 'say', {}); w.tasks.expire() } assert.equal(w.task(a).state, 'taken', '200 minutes'); for (let i = 0; i < 48; i += 4) { w.at += 4 * MIN; w.tell(run, 'say', {}); w.tasks.expire() } assert.equal(w.task(a).state, 'open', 'four hours after the last word of the tool itself')
  w.tell(run, 'end', { exit: 0, commits: 1 }); assert.equal(w.task(a).state, 'review', 'as long as nobody else took it')
})
test('the person stops a run, before it began and while it goes', t => {
  const w = world(t), { a } = w.plan([one('a')]), first = w.ask(a); assert.equal(w.runs.stop(first), true); assert.deepEqual([w.last(a)[0], w.runs.give('desk')], ['stopped', []]); assert.throws(() => w.runs.stop(first), /is over/); assert.equal(w.runs.stop('nope'), false)
  const { run } = w.begin(a); w.runs.stop(run); assert.equal(w.runs.give('desk')[0].stop, true); assert.equal(w.runs.view().live[0].stop, true); w.tell(run, 'end', { exit: 0, commits: 3 }); assert.deepEqual(w.last(a), ['stopped', 'You stopped it.']); assert.equal(w.task(a).state, 'stuck')
  // Taken back on the page, dropped, or its plan deleted: it has nothing to do any more.
  for (const act of [id => w.tasks.decide(id, 'open'), id => w.tasks.decide(id, 'drop'), (id, plan) => w.tasks.remove(plan)]) { const p = w.plan([one('x')]), { run } = w.begin(p.x); act(p.x, p.plan); assert.equal(w.runs.give('desk')[0].stop, true); assert.equal(w.tell(run, 'say', {}).stop, true); w.tell(run, 'end', {}) }
  const gone = w.plan([one('y')]), asked = w.ask(gone.y); w.tasks.remove(gone.plan); assert.deepEqual(w.runs.give('desk'), []); w.tell(asked, 'refuse', {}); w.runs.trim(); assert.equal(w.tasks.db.prepare('SELECT COUNT(*) AS c FROM runs WHERE NOT EXISTS (SELECT 1 FROM tasks WHERE id = task)').get().c, 0)
})
test('the computer says no, or somebody was quicker', t => {
  const w = world(t), p = w.plan([one('a'), one('b'), one('c')]); w.tell(w.ask(p.a), 'refuse', { why: 'Not now, token=abc123456' }); assert.deepEqual(w.last(p.a), ['refused', 'Not now, token=[secret]']); assert.deepEqual([w.task(p.a).state, w.task(p.a).events.at(-1).what, w.task(p.a).events.at(-1).by], ['open', 'refused', 'Desk']); w.tell(w.ask(p.a), 'refuse', { why: 5 }); assert.match(w.last(p.a)[1], /did not allow it/)
  const run = w.ask(p.b); w.tasks.take(CLAUDE, { id: p.b }); assert.throws(() => w.tell(run, 'take', {}), /Claude Code has this task already/); assert.equal(w.last(p.b)[0], 'failed'); const c = w.ask(p.c); w.keys = [CLAUDE]; assert.throws(() => w.tell(c, 'take', {}), /not connected with Emberjar any more/); assert.equal(w.task(p.c).state, 'open')
})
test('nothing is asked of a computer that it did not offer', t => {
  const w = world(t), p = w.plan([one('a'), one('b', { after: ['a'] }), one('c')]), no = (id, why, tool, pc) => assert.throws(() => w.ask(id, tool, pc), why), set = more => { w.pcs = [{ ...w.pcs[0], ...more }] }, had = w.pcs[0]
  no(p.a, /not there right now/, 'codex', 'laptop'); no(p.a, /does not start this tool/, 'gemini'); no(p.a, /does not start this tool/, 'cursor'); no(p.b, /can not be begun now/); no('nope', /no task/); assert.throws(() => w.runs.ask(p.a), /not there/)
  for (const [more, why] of [[{ online: false }, /not there/], [{ runner: null }, /does not start tools/], [{ isSafe: false }, /without encryption/], [{ runner: { ...had.runner, projects: ['site'] } }, /project shop is not allowed on Desk/]]) { set(more); no(p.a, why); w.pcs = [had] }
  w.ask(p.a); no(p.c, /busy with as many/); set({ runner: { ...had.runner, most: 2 } }); no(p.a, /has a run already/); w.ask(p.c); assert.deepEqual(w.runs.can().map(c => [c.tools, c.why.slice(0, 10)]), [[[{ id: 'claude', name: 'Claude Code' }, { id: 'codex', name: 'Codex' }], 'It is busy']])
})
test('of a run only its own computer can tell, and only what fits', t => {
  const w = world(t), { a } = w.plan([one('a')]), run = w.ask(a); assert.throws(() => w.runs.tell('laptop', { run, do: 'take' }), /no such run on this computer/); for (const m of [null, {}, { run: 'x', do: 'take' }]) assert.throws(() => w.runs.tell('desk', m), /no such run/); assert.throws(() => w.tell(run, 'say', {}), /not begun/); for (const what of ['give', 'constructor', undefined]) assert.throws(() => w.tell(run, what), /one can tell/)
  w.tell(run, 'take', {}); assert.throws(() => w.tell(run, 'take', {}), /going already/, 'never begun twice'); w.tell(run, 'say', { base: '$(rm)', cost: -1, tail: 'x'.repeat(9000) }); w.tell(run, 'say', { base: 5, cost: 'x', tail: 5 }); const r = w.runs.of(a)[0]; assert.deepEqual([r.base, r.cost, r.tail.length], ['', 0, 4000])
  // The hub starts anew: all is still there, and the page notices.
  const { stamp } = w.runs.view(); w.at += MIN; w.start(); assert.notEqual(w.runs.view().stamp, stamp); assert.equal(w.runs.give('desk')[0].state, 'going'); w.tell(run, 'end', { exit: 0, commits: 1 }); assert.equal(w.task(a).state, 'review')
})
test('the copy of a task can go once it is done, dropped or not there any more', t => {
  const w = world(t), p = w.plan([one('a'), one('b'), one('c'), one('d')]), over = tasks => w.runs.tell('desk', { do: 'over', tasks }).over; assert.deepEqual(over([p.a, p.b, p.c, p.d]), []); const { run, claim } = w.begin(p.a); assert.deepEqual(over([p.a]), [])
  w.tasks.update(CODEX, { id: p.a, claim, state: 'finished', text: 'Done' }); w.tell(run, 'end', { exit: 0 }); w.tasks.decide(p.b, 'drop'); assert.deepEqual(over([p.a, p.b, p.c, 'f'.repeat(16), 5, null]), [p.a, p.b, 'f'.repeat(16)]); for (const x of [undefined, 'x', {}]) assert.deepEqual(over(x), [])
})
test('the task names the branch of the run from the start, and the tool is told not to commit', t => {
  const w = world(t), { a } = w.plan([one('a')]), { text } = w.begin(a); assert.equal(w.task(a).branch, branchOf(a)); assert.match(text, new RegExp(`on the branch ${branchOf(a)}\\. Stay in this folder`)); assert.match(text, /do not commit or push yourself/); assert.doesNotMatch(text, /Work on a branch of your own/)
})
test('what a computer says of itself is cut to what is known', () => {
  const of = runner => clean({ v: 1, tools: [], runner }).runner
  assert.deepEqual(of({ on: true, tools: ['codex', 'codex', 5, ' '], projects: ['shop', 'a\u0000b'], most: 99, command: 'rm' }), { tools: ['codex'], projects: ['shop', 'ab'], most: 4 }); assert.deepEqual(of({ on: true }), { tools: [], projects: [], most: 1 }); for (const r of [undefined, null, 'x', {}, { on: 1 }, { on: false, tools: ['codex'] }]) assert.equal(of(r), null)
})
test('through the hub: only encrypted, only by the computer, and only the person presses Run', async t => {
  const h = await hub(t), pc = h.keys.make('computer', 'Desk'), codex = h.keys.connect(pc, { tool: 'codex', name: 'Codex' }), safe = { 'x-forwarded-proto': 'https' }, tell = (body, headers = safe) => h.ask(body ? 'POST' : 'GET', '/api/runs', body, { token: pc.token, headers }), says = (headers, more = {}) => h.ask('POST', '/api/report', { ...report(), runner: { on: true, tools: ['codex'], projects: ['shop'], most: 1 }, ...more }, { token: pc.token, headers })
  const { tasks: [{ id }] } = h.tasks.plan({ name: 'Me' }, { title: 'Cart', goal: 'g', project: 'shop', tasks: [one('a')] }), run = token => h.ask('POST', `/api/tasks/${id}/run`, { computer: pc.id, tool: 'codex' }, token && { token }), can = async () => (await h.ask('GET', '/api/state')).json.runs.can
  await says(safe); assert.match((await can())[0].why, /without encryption/, 'the word of anybody on the way is not enough'); assert.match((await run()).text, /without encryption/); assert.equal((await tell()).status, 403)
  await h.ask('PUT', '/api/settings', { publicUrl: 'https://jar.example' }); await says({}); assert.match((await can())[0].why, /without encryption/); assert.equal((await says(safe)).headers.get('emberjar-wants'), null); assert.equal((await can())[0].why, '')
  for (const token of [codex, pc.token]) assert.equal((await run(token)).status, 403); const asked = await run(); assert.equal(asked.status, 200); assert.deepEqual([asked.json.runs[0].state, asked.json.runs[0].name], ['asked', 'Codex']); assert.equal((await run()).status, 400)
  assert.equal((await says(safe)).headers.get('emberjar-wants'), 'runs'); await h.ask('PUT', '/api/settings', { webLog: true }); assert.equal((await says(safe)).headers.get('emberjar-wants'), 'webs, runs'); assert.equal((await says({})).headers.get('emberjar-wants'), 'webs'); await says(safe)
  const [given] = (await tell()).json.runs; assert.equal(given.task, id); assert.equal((await tell({ run: given.id, do: 'take' }, {})).status, 403); for (const token of [codex, h.admin]) assert.equal((await h.ask('GET', '/api/runs', undefined, { token, headers: safe })).status, 403); assert.equal((await h.ask('DELETE', '/api/runs', undefined, { token: pc.token, headers: safe })).status, 405)
  const got = (await tell({ run: given.id, do: 'take', approved: 'by hand' })).json; assert.match(got.claim, /^[\w-]{24}$/); assert.equal(got.runs[0].state, 'going'); assert.ok(!JSON.stringify((await h.ask('GET', `/api/tasks/${id}`)).json).includes(got.claim))
  assert.equal((await h.ask('DELETE', `/api/runs/${given.id}`)).json.stopped, 1); assert.equal((await h.ask('DELETE', `/api/runs/${'f'.repeat(16)}`)).status, 404); assert.equal((await tell({ run: given.id, do: 'say' })).json.stop, true); assert.deepEqual((await tell({ run: given.id, do: 'end', exit: 1 })).json.runs, [])
  const full = (await h.ask('GET', `/api/tasks/${id}`)).json; assert.deepEqual([full.state, full.runs[0].state], ['stuck', 'stopped']); assert.equal((await h.ask('PUT', `/api/tasks/${id}`, { do: 'open' })).json.runs.length, 1)
  assert.equal((await h.ask('PUT', '/api/settings', { runner: true })).status, 400, 'nothing here switches it on'); assert.ok((await h.ask('GET', '/api/state')).json.computers[0].contact.kinds.some(k => k.kind === 'runs'))
})
