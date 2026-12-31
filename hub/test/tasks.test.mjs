import assert from 'node:assert/strict'
import { readdirSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { AT_ONCE, CLAIM, isFor, KEPT, LONGEST, MOST, Tasks } from '../lib/tasks.mjs'
import { folder } from './kit.mjs'

const NOW = Date.UTC(2026, 11, 31, 12), MIN = 60_000
const CLAUDE = { id: 'a1', name: 'Desk: Claude Code', of: 'desk', tool: 'claude' }, CODEX = { id: 'b2', name: 'Laptop: Codex', of: 'laptop', tool: 'codex' }, HAND = { id: 'c3', name: 'My script' }
const open = (t, { path = ':memory:' } = {}) => { let at = NOW; const b = new Tasks({ path, now: () => at, key: id => [CLAUDE, CODEX, HAND].find(k => k.id === id) ?? null }); t.after(() => { try { b.close() } catch { /* closed by the test */ } }); b.later = ms => { at += ms }; return b }
const one = (key, more) => ({ key, title: `Do ${key}`, text: `How to do ${key}`, ...more })
/** A plan, and the ids of its tasks by their keys. */
const planned = (b, tasks, more) => { const p = b.plan(CLAUDE, { title: 'Shop', goal: 'A cart that adds up', project: 'shop', tasks, ...more }); return { plan: p.id, ...Object.fromEntries(p.tasks.map(t => [t.key, t.id])) } }
const stateOf = (b, id) => b.read(id).state
const what = (b, id) => b.read(id).events.map(e => e.what)
const at = (id, tool, state, more) => [{ id, online: true, tools: [{ id: tool, there: true, state }], ...more }]

test('a plan is kept as it was given, with its tasks in order', t => {
  const b = open(t), heard = []; b.listen(() => heard.push(1))
  const p = planned(b, [one('api', { files: ['src/api.js', ' '], to: 'Codex' }), one('page', { after: ['api', 'api'], review: true })])
  const [had] = b.list(); assert.deepEqual([had.title, had.goal, had.project, had.by, had.made], ['Shop', 'A cart that adds up', 'shop', 'Desk: Claude Code', NOW])
  assert.deepEqual(had.tasks.map(x => [x.n, x.title, x.state, x.wants, x.files, x.review, x.isWaiting]), [[1, 'Do api', 'open', 'Codex', ['src/api.js'], false, false], [2, 'Do page', 'open', '', [], true, true]])
  assert.deepEqual(had.tasks[1].needs, [{ id: p.api, n: 1, title: 'Do api', state: 'open' }]); assert.equal(had.tasks[0].text, undefined, 'long texts only one by one'); assert.equal(b.read(p.api).text, 'How to do api')
  assert.equal(heard.length, 1); assert.deepEqual(b.view(), { plans: 1, open: 2, taken: 0, review: 0, done: 0, stuck: 0, dropped: 0, stamp: '1 2' }); assert.equal(b.view(), b.view(), 'worked out once')
  // More can come later, and stand on what is there.
  const more = b.plan(CODEX, { plan: p.plan, tasks: [one('docs', { after: [p.page] })] }); assert.deepEqual([more.id, more.tasks[0].n], [p.plan, 3]); assert.equal(b.list({ plan: p.plan })[0].tasks[2].needs[0].id, p.page)
  assert.deepEqual([b.list({ project: 'SHOP' }).length, b.list({ project: 'other' }).length, b.list({ plan: 'no' }).length, b.read('no')], [1, 0, 0, null])
})
test('what is wrong with a plan is said, and nothing of it is stored', t => {
  const b = open(t), p = planned(b, [one('old'), one('gone')]); b.decide(p.gone, 'drop'); const before = b.view()
  const bad = (tasks, why, more) => assert.throws(() => planned(b, tasks, more), e => { assert.match(e.message, /^Nothing was stored: /); assert.match(e.message, why); return true })
  bad([one('a'), one('b', { after: ['c'] }), one('c', { after: ['b'] }), one('d', { after: ['c'] })], /in a circle: b, c, d\./); bad([one('a', { after: ['a'] })], /circle: a\./)
  bad([one('a'), one('b', { after: ['x'] })], /task 2 \(b\): after names “x”, and there is no such task/); bad([one('a', { after: [p.old] })], /no such task/, { plan: '' })
  bad([one('a', { after: [p.gone] })], /was dropped/, { plan: p.plan }); bad([one('a')], /no plan with that id/, { plan: 'nope' })
  bad([one('a'), one('a')], /task 2: there is another task with the key a/); bad([one(' ')], /task 1: key is empty/); bad([one('a', { title: ' ' })], /task 1 \(a\): title is empty/); bad([one('a'), one('b', { text: '\n' })], /task 2 \(b\): text is empty/)
  for (const more of [{ title: ' ' }, { goal: '' }, { project: undefined }]) bad([one('a')], /a title, a goal and a project/, more)
  bad([], /1 to 20 tasks/); bad(Array.from({ length: AT_ONCE + 1 }, (_, i) => one(`k${i}`)), /1 to 20 tasks/); assert.deepEqual(b.view(), before)
  const many = i => Array.from({ length: AT_ONCE }, (_, k) => one(`${i}-${k}`)), big = planned(b, many(0)); for (let i = 1; i < MOST / AT_ONCE; i++) planned(b, many(i), { plan: big.plan })
  bad([one('a')], /at most 100 tasks/, { plan: big.plan })
  // Should the disk fail half way, the first ones are gone too.
  b.q.link = { run() { throw new Error('disk') } }; const n = b.view().open; b.known = null; assert.throws(() => planned(b, [one('a'), one('b', { after: ['a'] })]), /disk/); assert.equal(b.view().open, n)
})
test('two sessions with the same key claim one task, and exactly one gets it', t => {
  const b = open(t), { a } = planned(b, [one('a')]), got = b.take(CLAUDE, { id: a })
  assert.throws(() => b.take(CLAUDE, { id: a }), /Desk: Claude Code has this task already/); assert.throws(() => b.take(CODEX, { id: a }), /Desk: Claude Code has/)
  assert.match(got.claim, /^[\w-]{24}$/); assert.equal(got.text, 'How to do a'); assert.ok(!JSON.stringify([b.list(), b.read(a)]).includes('claim'), 'the code is told once')
  assert.ok(!JSON.stringify(b.q.task.get(a)).includes(got.claim), 'only its hash is kept')
  // Also where the other one was a moment quicker, between looking and claiming.
  const { x } = planned(b, [one('x')]), task = b.q.task; b.q.task = { get: id => ({ ...task.get(id), state: 'open' }) }; b.take(CODEX, { id: x }); assert.throws(() => b.take(CLAUDE, { id: x }), /can not be taken/); b.q.task = task
  assert.equal(b.read(x).by, 'Laptop: Codex'); assert.throws(() => b.take(CODEX, { id: 'nope' }), /no task with that id/)
})
test('a wrong or replaced code changes nothing', t => {
  const b = open(t), { a } = planned(b, [one('a')]), { claim } = b.take(CLAUDE, { id: a }), before = b.read(a), say = (code, state = 'finished') => b.update(CLAUDE, { id: a, claim: code, state, text: 'x' })
  for (const code of ['', 'wrong', `${claim}x`, b.q.task.get(a).claim, undefined]) assert.throws(() => say(code), /not the claim code/); assert.deepEqual(b.read(a), before)
  say(claim, 'release'); assert.throws(() => say(claim), /do not hold this task: it is open/); const next = b.take(CODEX, { id: a }).claim
  for (const s of ['working', 'finished', 'stuck', 'release']) assert.throws(() => say(claim, s), /Laptop: Codex has now/); say(next); assert.throws(() => say(next), /it is done/)
  assert.throws(() => b.update(CLAUDE, { id: 'nope', claim, state: 'working' }), /no task/)
})
test('what the holder says: progress, a result, a problem, or that it gives up', t => {
  const b = open(t), p = planned(b, [one('a', { review: true }), one('b'), one('c'), one('d')]), hold = k => { const { claim } = b.take(CODEX, { id: p[k] }); return (state, text, branch) => b.update(CODEX, { id: p[k], claim, state, text, branch }) }
  const a = hold('a'); b.later(50 * MIN); assert.equal(a('working', 'Half way', 'cart').until, NOW + 50 * MIN + CLAIM); assert.throws(() => a('finished', ' '), /what changed, what was tested/)
  let r = a('finished', 'Did it. Tests pass.'); assert.deepEqual([r.state, r.result, r.branch, r.until], ['review', 'Did it. Tests pass.', 'cart', 0])
  assert.equal(hold('b')('finished', 'Done').state, 'done', 'nobody asked for a review')
  const c = hold('c'); assert.throws(() => c('stuck'), /what the problem is/); assert.equal(c('stuck', 'No access').state, 'stuck'); r = hold('d')('release'); assert.deepEqual([r.state, r.tries], ['open', 0])
  assert.deepEqual(b.calls().map(x => [x.title, x.state, x.project]), [['Do a', 'review', 'shop'], ['Do c', 'stuck', 'shop']]); assert.deepEqual(what(b, p.a), ['planned', 'taken', 'working', 'finished'])
})
test('a claim ends after an hour of silence, and at the third time the task is stuck', t => {
  const b = open(t), { a } = planned(b, [one('a')]), codes = []
  for (const [i, after] of ['open', 'open', 'stuck'].entries()) { codes.push(b.take(HAND, { id: a }).claim); b.later(CLAIM - 1); b.expire(); assert.equal(stateOf(b, a), 'taken'); b.later(1); b.look([]); assert.deepEqual([stateOf(b, a), b.read(a).tries], [after, i + 1]) }
  assert.match(b.read(a).events.at(-1).text, /3 times/); for (const claim of codes) assert.throws(() => b.update(HAND, { id: a, claim, state: 'finished', text: 'x' }), /stuck and needs the person/); assert.throws(() => b.take(HAND, { id: a }), /can not be taken: it is stuck/)
  // Once the person opens it, it has all its tries again.
  assert.deepEqual([b.decide(a, 'open').state, b.read(a).tries], ['open', 0]); b.take(HAND, { id: a }); b.later(CLAIM); b.list(); assert.equal(stateOf(b, a), 'open', 'found by whoever looks')
})
test('work that can be seen extends a claim, up to four hours after the last word', t => {
  const b = open(t), { a, h } = planned(b, [one('a'), one('h')]), pass = (min, computers) => { for (let i = 0; i < min; i++) { b.later(MIN); b.look(computers) } }
  const { claim } = b.take(CLAUDE, { id: a })
  for (const state of ['working', 'waiting', 'maybe']) { pass(59, at('desk', 'claude', state)); assert.equal(stateOf(b, a), 'taken', state) }
  pass(62, at('desk', 'claude', 'working')); assert.equal(stateOf(b, a), 'taken', '239 minutes'); pass(1, at('desk', 'claude', 'working')); assert.equal(stateOf(b, a), 'open', `never past ${LONGEST / MIN}`)
  assert.equal(b.update(CLAUDE, { id: a, claim, state: 'working' }).state, 'taken'); pass(200, at('desk', 'claude', 'working')); assert.equal(stateOf(b, a), 'taken', 'counted from the last word'); b.update(CLAUDE, { id: a, claim, state: 'release' })
  // Another tool, another computer, one at rest or gone, and a key made by hand do not count.
  for (const [who, seen] of [[CLAUDE, at('desk', 'codex', 'working')], [CLAUDE, at('laptop', 'claude', 'working')], [CLAUDE, at('desk', 'claude', 'idle')], [CLAUDE, at('desk', 'claude', 'working', { online: false })], [CLAUDE, [{ id: 'desk', online: true, tools: [{ id: 'claude', there: false, state: 'working' }] }]], [HAND, at(undefined, undefined, 'working')], [{ id: 'gone', name: 'Gone' }, at('desk', 'claude', 'working')]]) {
    b.take(who, { id: h }); pass(59, seen); assert.equal(stateOf(b, h), 'taken'); pass(1, seen); assert.equal(stateOf(b, h), 'open', JSON.stringify(seen)); b.db.exec('UPDATE tasks SET tries = 0')
  }
})
test('a late report counts while nobody else has the task, and not after', t => {
  const b = open(t), p = planned(b, [one('a'), one('b'), one('c')]), late = k => { const { claim } = b.take(CLAUDE, { id: p[k] }); b.later(CLAIM); b.expire(); assert.equal(stateOf(b, p[k]), 'open'); return (state, text) => b.update(CLAUDE, { id: p[k], claim, state, text }) }
  const a = late('a')('finished', 'After all'); assert.deepEqual([a.state, a.result, a.tries], ['done', 'After all', 1]); assert.deepEqual(what(b, p.a), ['planned', 'taken', 'expired', 'finished'])
  const again = late('b'); assert.equal(again('working').state, 'taken'); assert.throws(() => b.take(CODEX, { id: p.b }), /has this task already/); assert.equal(again('release').state, 'open')
  const c = late('c'); b.take(CODEX, { id: p.c }); assert.throws(() => c('finished', 'Mine'), /Laptop: Codex has now/); assert.equal(b.read(p.c).result, '')
})
test('a task can be begun once all it needs are done, and gets their results', t => {
  const b = open(t), p = planned(b, [one('a', { review: true }), one('b'), one('c', { after: ['a', 'b'] })]), finish = (k, text) => b.update(CODEX, { id: p[k], claim: b.take(CODEX, { id: p[k] }).claim, state: 'finished', text, branch: `on-${k}` })
  finish('b', 'B is so'); finish('a', 'A is so'); assert.throws(() => b.take(CODEX, { id: p.c }), /waits for “Do a”, which is waiting for review\./); assert.deepEqual(b.ready(), [])
  b.review(CLAUDE, { id: p.a, ok: true }); assert.deepEqual(b.ready('SHOP').map(x => x.id), [p.c]); assert.deepEqual(b.take(CODEX, { id: p.c }).results, [{ title: 'Do a', result: 'A is so', branch: 'on-a' }, { title: 'Do b', result: 'B is so', branch: 'on-b' }])
  // Opened anew, what was built on it goes on, and that shows.
  b.decide(p.a, 'open'); const c = b.list()[0].tasks[2]; assert.deepEqual([c.state, c.isAhead, c.isWaiting], ['taken', true, false])
})
test('the next task: for this tool first, then for nobody, never one for another, and none that is in the way', t => {
  const b = open(t), p = planned(b, [one('any', { files: ['src/cart.js'] }), one('codex', { to: 'Codex' }), one('same', { files: ['.\\SRC\\cart.js'] }), one('folder', { files: ['src/'] }), one('free', { files: ['src2/x'] })]), q = planned(b, [one('else', { files: ['src/cart.js'] })], { project: 'site' })
  assert.equal(b.take(CODEX, { project: 'Shop' }).id, p.codex); assert.equal(b.take(CLAUDE, { project: 'shop' }).id, p.any); assert.equal(b.take(CLAUDE, { project: 'shop' }).id, p.free, 'the others touch the same file')
  assert.throws(() => b.take(CLAUDE, { project: 'shop' }), /No task is free there/); assert.equal(b.take(CLAUDE, { project: 'site' }).id, q.else, 'another project has other files')
  planned(b, [one('g', { to: 'Gemini' })], { project: 'third' }); assert.throws(() => b.take(CODEX, { project: 'third' }), /meant for another tool: Gemini/); assert.throws(() => b.take(CODEX, { project: 'none' }), /No task is free/)
  assert.deepEqual([['Claude Code', CLAUDE], ['claude', CLAUDE], ['OpenAI Codex', CODEX], ['my-script', HAND], ['Codex', CLAUDE], ['', CLAUDE], ['desk', CLAUDE], ['Gemini', HAND]].map(([w, who]) => isFor(w, who)), [true, true, true, true, false, false, false, false])
})
test('whoever did it does not approve it', t => {
  const b = open(t), { a, b: other } = planned(b, [one('a', { review: true }), one('b')]), finish = who => b.update(who, { id: a, claim: b.take(who, { id: a }).claim, state: 'finished', text: 'Done' })
  finish(CLAUDE); for (const who of [CLAUDE, { ...CLAUDE, id: 'anew' }]) assert.throws(() => b.review(who, { id: a, ok: true }), /did this task yourself/); assert.equal(stateOf(b, a), 'review')
  assert.throws(() => b.review(CODEX, { id: a, ok: false }), /what is missing or wrong/); assert.equal(b.review(CODEX, { id: a, ok: false, text: 'No tests' }).state, 'open'); assert.deepEqual(b.read(a).events.at(-1), { at: NOW, by: 'Laptop: Codex', what: 'back', text: 'No tests' })
  finish(CLAUDE); assert.equal(b.review(CODEX, { id: a, ok: true }).state, 'done'); assert.throws(() => b.review(CODEX, { id: a, ok: true }), /This one is done/); assert.throws(() => b.review(CODEX, { id: other, ok: true }), /This one is open/); assert.throws(() => b.review(CODEX, { id: 'nope', ok: true }), /no task/)
})
test('what the person decides, and what can not be done', t => {
  const b = open(t), p = planned(b, [one('a', { review: true }), one('b')]), { claim } = b.take(CLAUDE, { id: p.a })
  assert.equal(b.decide(p.a, 'open', 'I need it').state, 'open'); assert.throws(() => b.update(CLAUDE, { id: p.a, claim, state: 'finished', text: 'x' }), /do not hold/, 'taken back is taken back'); assert.deepEqual([what(b, p.a).at(-1), b.read(p.a).events.at(-1).text], ['taken back', 'I need it'])
  b.update(HAND, { id: p.a, claim: b.take(HAND, { id: p.a }).claim, state: 'finished', text: 'x' }); assert.throws(() => b.decide(p.a, 'back'), /missing or wrong/); assert.equal(b.decide(p.a, 'back', 'Again').state, 'open')
  b.update(HAND, { id: p.a, claim: b.take(HAND, { id: p.a }).claim, state: 'finished', text: 'x' }); assert.equal(b.decide(p.a, 'approve').state, 'done'); assert.throws(() => b.decide(p.a, 'drop'), /can not be done with a task that is done/); assert.equal(b.decide(p.a, 'open').state, 'open')
  assert.throws(() => b.decide(p.b, 'open'), /a task that is open/); assert.throws(() => b.decide(p.b, 'odd'), /can not/); assert.throws(() => b.decide(p.b, 'constructor'), /can not/); assert.equal(b.decide('nope', 'drop'), null)
})
test('a task that is dropped leaves those that wait for it to the person', t => {
  const b = open(t), p = planned(b, [one('a'), one('b', { after: ['a'] }), one('c', { after: ['b'] }), one('d')])
  b.decide(p.a, 'drop'); assert.deepEqual(['a', 'b', 'c'].map(k => stateOf(b, p[k])), ['dropped', 'stuck', 'open'], 'only what waits for it directly'); assert.match(b.read(p.b).events.at(-1).text, /was dropped/)
  const r = b.decide(p.b, 'open'); assert.deepEqual([r.state, r.needs, r.isWaiting], ['open', [], false])
  // One that was at work already finds out when its claim ends.
  const q = planned(b, [one('x'), one('y', { after: ['x'] })]); b.update(HAND, { id: q.x, claim: b.take(HAND, { id: q.x }).claim, state: 'finished', text: 'x' }); const { claim } = b.take(HAND, { id: q.y }); b.decide(q.x, 'open'); b.decide(q.x, 'drop'); assert.equal(stateOf(b, q.y), 'taken')
  b.update(HAND, { id: q.y, claim, state: 'release' }); assert.equal(stateOf(b, q.y), 'stuck')
})
test('no secret is stored, wherever it stands', t => {
  const b = open(t), s = 'password=hunter2222', p = planned(b, [one('a', { title: `T ${s}`, text: `x ${s}`, files: [s], review: true })], { title: `P ${s}`, goal: `G ${s}` }), { claim } = b.take(CLAUDE, { id: p.a })
  b.update(CLAUDE, { id: p.a, claim, state: 'working', text: s, branch: s }); b.update(CLAUDE, { id: p.a, claim, state: 'finished', text: `did ${s}` }); b.review(CODEX, { id: p.a, ok: false, text: s }); b.decide(p.a, 'drop', s)
  const all = JSON.stringify(['plans', 'tasks', 'events'].map(n => b.db.prepare(`SELECT * FROM ${n}`).all())); assert.doesNotMatch(all, /hunter2222/); assert.match(b.read(p.a).text, /^x password=\[secret\]$/)
})
test('a tool that talks without end does not fill the disk', t => {
  const b = open(t), { a } = planned(b, [one('a')]), { claim } = b.take(CLAUDE, { id: a })
  for (let i = 0; i < 210; i++) b.update(CLAUDE, { id: a, claim, state: 'working', text: `${i} ${'x'.repeat(i ? 1 : 13_000)}` }); const { events } = b.read(a); assert.deepEqual([events.length, events[0].text], [200, '10 x'])
})
test('a plan goes by itself 90 days after its last task was over, or at once by hand', t => {
  const b = open(t), p = planned(b, [one('a'), one('b')]), q = planned(b, [one('c')]); b.decide(p.a, 'drop'); b.later(KEPT); b.trim(); assert.equal(b.list().length, 2)
  b.decide(p.b, 'drop'); b.later(KEPT); b.trim(); assert.equal(b.list().length, 2, 'not a moment sooner'); b.later(1); b.trim(); assert.deepEqual(b.list().map(x => x.id), [q.plan], 'what is not over stays')
  const { stamp } = b.view(); assert.equal(b.remove(q.plan), true); assert.equal(b.remove(q.plan), false); assert.notEqual(b.view().stamp, stamp); for (const n of ['plans', 'tasks', 'needs', 'events']) assert.equal(b.db.prepare(`SELECT COUNT(*) AS c FROM ${n}`).get().c, 0, n)
})
test('a restart keeps it all, and a damaged file is put aside', t => {
  const at = folder(t), path = join(at, 'tasks.db'), b = open(t, { path }), { a } = planned(b, [one('a')]), { claim } = b.take(CLAUDE, { id: a }); b.close()
  if (process.platform !== 'win32') assert.equal(statSync(path).mode & 0o777, 0o600)
  const again = open(t, { path }); assert.equal(again.update(CLAUDE, { id: a, claim, state: 'finished', text: 'After the restart' }).state, 'done'); again.close()
  writeFileSync(path, 'no database at all '.repeat(99)); const anew = open(t, { path }); assert.deepEqual(anew.list(), []); assert.equal(anew.broken, `${path}.broken-${NOW}`); assert.ok(readdirSync(at).includes(`tasks.db.broken-${NOW}`)); anew.close()
  assert.throws(() => new Tasks({ path: join(at, 'no', 'folder.db') }), /unable to open/)
})
