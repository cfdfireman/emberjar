import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { Costs, dayOf } from '../lib/costs.mjs'
import { pick, plain, Prices, SOURCE } from '../lib/prices.mjs'
import { folder, hub } from './kit.mjs'

const NOW = Date.parse('2026-12-30T12:00:00'), near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`)
const big = (more = {}) => ({ sample_spec: {}, 'claude-opus-9': { litellm_provider: 'anthropic', mode: 'chat', input_cost_per_token: 5e-6, output_cost_per_token: 25e-6, cache_read_input_token_cost: 5e-7, cache_creation_input_token_cost: 6.25e-6, cache_creation_input_token_cost_above_1hr: 1e-5, provider_specific_entry: { us: 1.1, fast: 6 } },
  'gemini/gemini-9': { litellm_provider: 'gemini', mode: 'chat', input_cost_per_token: 1e-6, output_cost_per_token: 4e-6, input_cost_per_token_above_200k_tokens: 2e-6, output_cost_per_token_above_200k_tokens: 6e-6 }, ...more })
const bundled = { at: 5, models: pick(big()) }

test('a model has one name, however a tool writes it', () => {
  assert.deepEqual(['anthropic/claude-opus-9.5-20261101', 'Claude-Opus-9-5[1m]', 'claude-opus-9-5@20261101', 'openrouter/x/gpt-9:free', 'gpt-9-2026-11-01', 'gemini-9-latest'].map(plain), ['claude-opus-9-5', 'claude-opus-9-5', 'claude-opus-9-5', 'gpt-9', 'gpt-9', 'gemini-9'])
})
test('of the big list only sound prices of the makers are taken, their own before those of others', () => {
  const p = pick(big({ 'openrouter/anthropic/claude-opus-9': { litellm_provider: 'openrouter', mode: 'chat', input_cost_per_token: 9e-6, output_cost_per_token: 9e-6 }, 'claude-opus-9-20261101': { litellm_provider: 'anthropic', mode: 'chat', input_cost_per_token: 8e-6, output_cost_per_token: 8e-6 },
    painter: { litellm_provider: 'openai', mode: 'image_generation', input_cost_per_token: 1e-6 }, wild: { litellm_provider: 'openai', mode: 'chat', input_cost_per_token: 7, output_cost_per_token: 'x' }, other: { litellm_provider: 'bedrock', mode: 'chat', input_cost_per_token: 1e-6, output_cost_per_token: 1e-6 }, none: null }))
  assert.equal(p['claude-opus-9'].i, 5); assert.equal(p['claude-opus-9'].o, 25); assert.deepEqual(Object.keys(p).sort(), ['claude-opus-9', 'gemini-9'])
})
test('what tokens cost: cached, long, quick, in one country, one\'s own, and unknown', t => {
  const p = new Prices({ path: join(folder(t), 'p.json'), bundled }), M = 1e6, of = more => p.cost({ model: 'claude-opus-9', day: '2026-12-30', i: 0, r: 0, w: 0, l: 0, o: 0, ...more })
  near(of({ i: M }), 5); near(of({ r: M }), 0.5); near(of({ w: M }), 6.25); near(of({ l: M }), 10); near(of({ o: M }), 25); near(of({ o: M, kind: 'us fast' }), 25 * 6.6)
  near(of({ model: 'gemini-9', i: M, o: M }), 5); near(of({ model: 'gemini-9', i: M, o: M, kind: '200k' }), 8); near(of({ model: 'gemini-9', i: M, kind: '100k' }), 1); near(of({ model: 'gemini-9', r: M, w: M, l: M }), 3)
  assert.equal(of({ model: 'who-knows', i: M }), null); assert.equal(of({ model: 'who-knows', i: M, local: 1 }), 0); assert.equal(of({ i: M, kind: 'here' }), 0)
})
test('new prices count from their day on, and a list that looks wrong is not taken', async t => {
  const path = join(folder(t), 'p.json'), said = []; let answer = () => Response.json(big()), now = NOW, isOn = true
  const p = new Prices({ path, bundled, now: () => now, log: l => said.push(l), isOn: () => isOn, fetch: async at => { assert.equal(at, SOURCE); return answer() } })
  assert.equal(await p.refresh(), true); assert.equal(p.at, NOW)
  const dearer = big({ 'gpt-new': { litellm_provider: 'openai', mode: 'chat', input_cost_per_token: 1e-6, output_cost_per_token: 1e-6 } }); dearer['claude-opus-9'].input_cost_per_token = 6e-6
  answer = () => Response.json(dearer); now += 86_400_000; assert.equal(await p.refresh(), true)
  assert.deepEqual([p.priceOf('claude-opus-9', '2026-12-30').i, p.priceOf('claude-opus-9', '2027-01-02').i, p.priceOf('gpt-new', '2026-01-01').i], [5, 6, 1])
  dearer['claude-opus-9'].input_cost_per_token = 7e-6; assert.equal(await p.refresh(), true); assert.equal(p.priceOf('claude-opus-9', '2027-01-02').i, 7); assert.equal(p.models['claude-opus-9'].length, 2)
  for (const bad of [() => Response.json({}), () => new Response('', { status: 500 }), () => new Response('<html>'), () => new Response('x'.repeat(40_000_001)), () => { throw new Error('no net') }]) { answer = bad; assert.equal(await p.refresh(), false) }
  assert.equal(said.length, 5); assert.match(said[0], /could not be fetched, the ones from 2026-12-31 stay/)
  isOn = false; assert.equal(await p.refresh(), false); assert.equal(said.length, 5)
  assert.equal(new Prices({ path, bundled }).priceOf('claude-opus-9', '2027-01-02').i, 7, 'kept over a restart')
})
test('the list that comes with the hub knows the common models', t => {
  const p = new Prices({ path: join(folder(t), 'p.json') })
  for (const m of ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5']) assert.ok(p.priceOf(m, '2026-12-30')?.o > 0, m)
  assert.ok(Object.keys(p.models).length > 200)
})

const S1 = 'a'.repeat(16), S2 = 'b'.repeat(16), use = (more = {}) => ({ tool: 'claude', session: S1, day: '2026-12-30', model: 'claude-opus-9', kind: '', local: false, project: 'shop', n: [1e6, 0, 0, 0, 0], ...more })
const made = (t, now = () => NOW) => { const c = new Costs({ path: ':memory:', prices: new Prices({ path: join(folder(t), 'p.json'), bundled }), now }); t.after(() => c.close()); return c }

test('sums by day, tool, model, project and computer', t => {
  const c = made(t); let told = 0; const end = c.listen(() => told++)
  assert.deepEqual(c.put('Desk', { v: 1, day: '2026-12-30', rows: [use(), use({ session: S2, day: '2026-12-29', project: 'site', n: [0, 0, 0, 0, 1e6] }), use({ tool: 'lmstudio', model: 'qwen', local: true, project: '', n: [10, 0, 0, 0, 5] }), use({ tool: 'codex', model: 'who-knows', n: [7, 0, 0, 0, 0] })] }), { today: 5, week: 30, tokens: 1e6 + 22, local: 15 })
  assert.equal(told, 1); end(); c.count({ tool: 'ask', session: S1, model: 'qwen', project: '', n: [1, 0, 0, 0, 1] }); c.count({ tool: 'ask', session: S1, model: 'qwen', project: '', n: [1, 0, 0, 0, 1] }); c.count({}); assert.equal(told, 1)
  const v = c.view(30)
  assert.equal(v.days.length, 30); assert.equal(v.days.at(-1).day, '2026-12-30'); assert.deepEqual(v.days.at(-2).by, { claude: 25 }); assert.equal(v.cost, 30); assert.equal(v.local, 19)
  assert.deepEqual(v.projects.map(p => [p.name, p.cost]).slice(0, 2), [['site', 25], ['shop', 5]]); assert.deepEqual(v.computers.map(x => x.name), ['Desk', 'Emberjar']); assert.deepEqual(v.unknown, [{ model: 'who-knows', tokens: 7 }])
  assert.equal(v.models.find(m => m.name === 'who-knows').isKnown, false); assert.equal(v.tools.find(x => x.name === 'ask').got, 2); assert.equal(v.pricesAt, 5)
})
test('told again, nothing counts twice, and a shorter log takes nothing away', t => {
  const c = made(t); c.put('Desk', { v: 1, rows: [use()] }); c.put('Desk again', { v: 1, rows: [use()] }); c.put('Desk', { v: 1, rows: [use({ n: [5, 0, 0, 0, 0] })] })
  assert.equal(c.view(7).tokens, 1e6); c.put('Desk', { v: 1, rows: [use({ n: [2e6, 0, 0, 0, 0] })] }); assert.equal(c.view(7).tokens, 2e6)
})
test('what is no count is not taken', t => {
  const c = made(t); for (const bad of [null, {}, { v: 2, rows: [] }, { v: 1 }]) assert.equal(c.put('Desk', bad), null)
  c.put('Desk', { v: 1, rows: [null, use({ tool: 'A b' }), use({ session: 'x' }), use({ day: '2026-13-01' }), use({ day: '2027-02-01' }), use({ day: '2020-01-01' }), use({ model: '<>' }), use({ kind: 'a;b' }), use({ n: [1] }), use({ n: [-1, 0, 0, 0, 0] }), use({ n: [1.5, 0, 0, 0, 0] }), use({ n: [1e14, 0, 0, 0, 0] })] }); assert.equal(c.view(90).tokens, 0)
})
test('the day is that of the computers, as long as they tell it, and old counts go', t => {
  let now = NOW; const c = made(t, () => now); assert.equal(dayOf(NOW), '2026-12-30')
  c.put('Desk', { v: 1, day: '2026-12-31', rows: [use({ day: '2026-12-31' })] }); assert.equal(c.today(), '2026-12-31'); assert.equal(c.brief().today, 5)
  now += 400_000; assert.equal(c.today(), '2026-12-30'); c.put('Desk', { v: 1, day: '2030-01-01', rows: [] }); assert.equal(c.today(), '2026-12-30')
  now += 800 * 86_400_000; c.trim(); assert.equal(c.view(30, '2026-12-31').tokens, 0)
})
test('the dearest model is worked out piece by piece, and the pieces make its sum', t => {
  const c = made(t); assert.equal(c.view(7).work, null)
  c.put('Desk', { v: 1, rows: [use({ n: [1e6, 2e6, 0, 0, 1e6] }), use({ session: S2, day: '2026-12-29', n: [1e6, 0, 0, 0, 0] }), use({ tool: 'lmstudio', model: 'qwen', local: true, n: [9e9, 0, 0, 0, 9] })] })
  const v = c.view(7), m = v.models[0]; assert.equal(v.work.model, m.name); assert.deepEqual(v.work.all.map(x => x.what), ['i', 'r', 'o']); assert.ok(Math.abs(v.work.cost - m.cost) < 1e-9, `${v.work.cost} ${m.cost}`); assert.equal(v.work.all[0].tokens, 2e6)
  for (const x of v.work.all) assert.ok(Math.abs(x.price * x.tokens / 1e6 - x.cost) < 1e-9)
  let told = 0; c.listen(() => told++); assert.ok(c.clear() >= 3); assert.equal(told, 1); assert.equal(c.view(7).tokens, 0)
})
test('switched off, nothing is counted, taken or shown, and what was there stays until it is deleted', async t => {
  const h = await hub(t), pc = h.keys.make('computer', 'Desk').token, day = dayOf(Date.now()), send = () => h.ask('POST', '/api/usage', { v: 1, day, rows: [use({ day, model: 'claude-opus-5-6' })] }, { token: pc })
  await send(); const set = costs => h.ask('PUT', '/api/settings', { costs }); assert.equal((await set('no')).status, 400); assert.equal((await set(false)).json.costs, null)
  assert.equal((await send()).status, 403); assert.equal(await h.prices.refresh(), false); assert.ok((await h.ask('GET', '/api/costs?days=7')).json.tokens > 0)
  await set(true); assert.ok((await h.ask('GET', '/api/state')).json.costs.today > 0); await set(false); assert.equal((await h.ask('DELETE', '/api/costs')).json.removed, 1); await set(true); assert.equal((await h.ask('GET', '/api/state')).json.costs.week, 0); assert.equal((await send()).status, 200)
  assert.equal((await h.ask('DELETE', '/api/costs', undefined, { token: pc })).status, 403)
})
test('counts from a computer reach the page, and nobody else can send or see them', async t => {
  const h = await hub(t), pc = h.keys.make('computer', 'Desk').token, tools = h.keys.make('tools', 'x').token, day = dayOf(Date.now()), body = { v: 1, day, rows: [use({ day, model: 'claude-opus-5-6' })] }
  const back = await h.ask('POST', '/api/usage', body, { token: pc }); assert.equal(back.status, 200); assert.ok(back.json.today > 0); assert.equal((await h.ask('POST', '/api/usage', {}, { token: pc })).status, 400)
  for (const token of [tools, h.admin]) assert.equal((await h.ask('POST', '/api/usage', body, { token })).status, 403)
  for (const token of [tools, pc]) assert.equal((await h.ask('GET', '/api/costs', undefined, { token })).status, 403)
  assert.equal((await h.ask('GET', '/api/state')).json.costs.today, back.json.today); assert.equal((await h.ask('GET', '/api/costs?days=7')).json.days.length, 7); assert.equal((await h.ask('GET', '/api/costs?days=abc&day=x')).json.days.length, 30); assert.equal((await h.ask('GET', '/api/costs?day=2026-01-05')).json.days.at(-1).day, '2026-01-05')
  assert.equal((await h.ask('POST', '/api/prices', {})).status, 502, 'the list is not to be had in a test'); assert.ok(!readFileSync(join(h.data, 'usage.db')).includes('ej_'))
})
