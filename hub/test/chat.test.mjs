import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'
import { Chat, isHome, modelUrl } from '../lib/chat.mjs'
import { hub, till } from './kit.mjs'

/** A stand-in for Ollama or LM Studio. `answer(body, n)` gives the pieces of the nth answer, or { status, error }. */
async function models(t, answer, list = ['qwen', 'nomic-embed-text', 'big-cloud', 'gpt-oss:120b-cloud']) {
  const asked = [], server = createServer(async (q, r) => {
    if (q.url === '/v1/models') return r.end(JSON.stringify({ data: list.map(id => ({ id })) }))
    let text = ''; for await (const c of q) text += c
    const body = JSON.parse(text); asked.push({ body, auth: q.headers.authorization })
    const back = answer(body, asked.length - 1)
    if (back.status) { r.writeHead(back.status); return r.end(typeof back.error === 'string' ? back.error : JSON.stringify({ error: back.error })) }
    for (const d of back) r.write(typeof d === 'string' ? d : `data: ${JSON.stringify(d.usage || d.error ? d : { choices: [{ delta: d }] })}\n\n`)
    if (!back.isOpen) r.end('data: [DONE]\n\n')
  })
  await new Promise(r => server.listen(0, '127.0.0.1', r)); t.after(() => { server.closeAllConnections(); server.close() })
  return { asked, at: `http://127.0.0.1:${server.address().port}` }
}
const USED = { usage: { prompt_tokens: 100, completion_tokens: 20 } }, TOOL = { type: 'function', function: { name: 'search_docs', parameters: {} } }, wants = (name, args, more = {}) => ({ tool_calls: [{ index: 0, id: 'c1', function: { name, arguments: args }, ...more }] })
const chat = (at, more = {}) => new Chat({ urls: () => [at], tools: () => [TOOL], use: async (name, args) => `${name} found ${args.query}`, ahead: async () => ({ text: 'What fits', what: 'docs of react' }), ...more })
const all = async (c, asked) => { const out = []; for await (const p of c.talk({ model: 'qwen', messages: [{ role: 'user', content: 'How?' }], ...asked }, {})) out.push(p); return out }
const textOf = parts => parts.map(p => p.text ?? '').join('')

test('only addresses at home are asked', () => {
  for (const h of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.5', '100.64.0.1', '169.254.1.1', '[::1]', 'fd00::1', 'fe80::1', 'desk', 'desk.local', 'desk.lan', 'x.ts.net']) assert.ok(isHome(h), h)
  for (const h of ['8.8.8.8', '172.32.0.1', '100.128.0.1', '2001:db8::1', 'api.openai.com', 'desk.local.evil.com', 'evil-lan.com']) assert.ok(!isHome(h), h)
  assert.deepEqual([' http://192.168.1.20:11434/ ', 'http://desk:1234/v1', 'http://desk/api/v1/'].map(modelUrl), ['http://192.168.1.20:11434', 'http://desk:1234', 'http://desk/api'])
  for (const bad of ['x', 'ftp://desk', 'http://me:pw@desk', 'http://desk?a=1']) assert.throws(() => modelUrl(bad), /looks like/); assert.throws(() => modelUrl('https://api.openai.com/v1'), /not in your home network/)
})
test('the models of all servers, without those that can\'t chat or are in a cloud', async t => {
  const m = await models(t, () => []), c = chat(m.at, { urls: () => [m.at, 'http://127.0.0.1:9', m.at], key: () => 'k' }), v = await c.models()
  assert.deepEqual(v.all, [{ id: 'qwen', at: m.at }]); assert.deepEqual(v.embeds.map(e => e.id), ['nomic-embed-text', 'nomic-embed-text']); assert.deepEqual(v.problems.map(p => p.at), ['http://127.0.0.1:9']); assert.equal(await c.models(), v)
  const bad = await chat('http://x', { fetch: async () => new Response('', { status: 500 }) }).models(); assert.match(bad.problems[0].error, /500/)
  const slow = await chat('http://x', { fetch: async () => { throw Object.assign(new Error('t'), { name: 'TimeoutError' }) } }).models(); assert.match(slow.problems[0].error, /5 seconds/)
  await assert.rejects(all(c, { model: 'none' }), /no model none/)
})
test('it looks something up, then answers', async t => {
  const m = await models(t, (_, n) => n === 0 ? [{ reasoning: 'Hm' }, { content: 'Let me look.' }, wants('search_docs', '{"que'), { tool_calls: [{ index: 0, function: { arguments: 'ry":"react"}' } }] }, USED] : [{ content: 'Like ' }, 'data: {broken\n\n', { content: 'this.' }, USED]), c = chat(m.at, { key: () => 'secret' }), out = await all(c)
  assert.deepEqual(out.filter(p => p.look), [{ look: { tool: 'search_docs', about: 'react' } }]); assert.equal(textOf(out), 'Let me look.\n\nLike this.'); assert.deepEqual(out.slice(0, 2), [{ note: 'Looked up beforehand: docs of react' }, { think: 'Hm' }]); assert.deepEqual(out.at(-1), { done: { sent: 200, got: 40 } })
  const [first, second] = m.asked.map(a => a.body.messages); assert.match(first[0].content, /tools of Emberjar[\s\S]+\n\nWhat fits$/); assert.equal(second.at(-1).content, 'search_docs found react'); assert.equal(second.at(-1).tool_call_id, 'c1'); assert.equal(m.asked[0].auth, 'Bearer secret'); assert.equal(c.busy, 0)
})
test('two calls under one number, arguments as an object, wrong ones, and far too much text', async t => {
  const m = await models(t, (_, n) => n === 0 ? [wants('search_docs', { query: 'a' }), { tool_calls: [{ index: 0, id: 'c2', function: { name: 'search_docs', arguments: '[1]' } }] }, { tool_calls: [{ index: 2, function: { name: 'x', arguments: '{' } }] }] : [{ content: 'ok' }]), c = chat(m.at, { use: async () => 'y'.repeat(9000) })
  await all(c, { messages: [{ role: 'system', content: 'Be brief.' }, { role: 'user', content: 'How?' }] }); const said = m.asked[1].body.messages
  assert.match(said[0].content, /^Be brief\.\n\nYou can use/); const back = said.filter(x => x.role === 'tool').map(x => x.content); assert.equal(back.length, 3); assert.match(back[0], /\(cut here\)$/); assert.ok(back[0].length < 6100); assert.equal(back.filter(b => /no JSON object/.test(b)).length, 2)
})
test('a model that can\'t use tools has at least what was looked up beforehand', async t => {
  const m = await models(t, b => b.tools ? { status: 400, error: { message: 'qwen does not support tools' } } : [{ content: 'So.' }]), out = await all(chat(m.at))
  assert.deepEqual(out.filter(p => p.note).map(p => p.note), ['Looked up beforehand: docs of react', 'This model can’t look things up by itself']); assert.equal(textOf(out), 'So.'); assert.deepEqual(m.asked[1].body.messages, [{ role: 'system', content: 'What fits' }, { role: 'user', content: 'How?' }])
  assert.deepEqual((await all(chat(m.at, { ahead: async () => ({ text: '', what: '' }) }))).filter(p => p.note).length, 1); assert.equal(m.asked.at(-1).body.messages.length, 1)
})
test('a program with tools of its own gets the calls back', async t => {
  const m = await models(t, () => [wants('their_tool', '{}')]), out = await all(chat(m.at), { more: { tools: [{ type: 'function', function: { name: 'their_tool' } }], temperature: 0 } })
  assert.equal(out[0].calls[0].function.name, 'their_tool'); assert.equal(m.asked.length, 1); assert.equal(m.asked[0].body.messages.length, 1); assert.equal(m.asked[0].body.temperature, 0)
})
test('it does not go on for ever, and says what went wrong', async t => {
  const m = await models(t, b => b.tools ? [wants('search_docs', '{}')] : [{ content: 'Enough.' }]); assert.equal(textOf(await all(chat(m.at))), 'Enough.'); assert.equal(m.asked.length, 7)
  for (const [back, why] of [[{ status: 500, error: 'out of memory' }, /says: out of memory/], [{ status: 404, error: { message: 'gone' } }, /says: gone/], [[{ error: { message: 'broke off' } }], /broke off/], [[{ error: 'just so' }], /just so/]]) { const x = await models(t, () => back), c = chat(x.at); await assert.rejects(all(c), why); assert.equal(c.busy, 0) }
  const c = chat(m.at); c.busy = 4; await assert.rejects(all(c), /Four chats/)
  await assert.rejects(all(chat('http://x', { fetch: async at => String(at).endsWith('models') ? Response.json({ data: [{ id: 'qwen' }] }) : new Response('x'.repeat(5_000_001)) })), /can't be read/)
})
test('the page Ask and programs that speak as to OpenAI, by way of the hub', async t => {
  const m = await models(t, b => b.messages.at(-1).role === 'tool' || !b.tools ? [{ reasoning: 'Hm' }, { content: 'Half up.' }, USED] : b.tools[0].function.name === 'mine' ? [wants('mine', '{}'), USED] : [wants('search_history', '{"query":"rounding"}'), USED])
  const h = await hub(t), tools = h.keys.make('tools', 'Program').token, pc = h.keys.make('computer', 'Desk').token
  assert.equal((await h.ask('PUT', '/api/settings', { modelUrls: ['https://api.openai.com'] })).status, 400); assert.equal((await h.ask('PUT', '/api/settings', { modelUrls: 'x' })).status, 400)
  const s = await h.ask('PUT', '/api/settings', { modelUrls: [`${m.at}/v1`], modelKey: 'hidden-key' }); assert.equal(s.status, 200); assert.ok(!s.text.includes('hidden-key')); assert.equal((await h.ask('GET', '/api/models')).json.all[0].id, 'qwen')
  const q = { session: 'abcdefgh1234', model: 'qwen', messages: [{ role: 'user', content: 'How do we round the cart total?' }] }, lines = (await h.ask('POST', '/api/ask', q)).text.trim().split('\n').map(l => JSON.parse(l))
  assert.equal(textOf(lines), 'Half up.'); assert.ok(lines.some(l => l.look?.tool === 'search_history')); assert.equal(m.asked[0].auth, 'Bearer hidden-key'); assert.ok(m.asked[0].body.tools.length < 12)
  assert.ok(!lines.some(l => l.note), 'nothing is there yet'); const kept = (await h.ask('GET', '/api/history?q=round')).json; assert.equal(kept[0].tool, 'ask'); assert.equal((await h.ask('GET', '/api/costs')).json.local, 240)
  // Looked up beforehand for the next one: the earlier chat, but not the one that is going on.
  const more = m => ({ ...q, session: m, messages: [{ role: 'user', content: 'Say again: how is the cart total made?' }] }), again = (await h.ask('POST', '/api/ask', more('another-chat'))).text; assert.match(again, /Looked up beforehand: 1 earlier conversation"/); assert.doesNotMatch((await h.ask('POST', '/api/ask', more('abcdefgh1234'))).text, /2 earlier/)
  assert.ok((await h.ask('GET', '/api/state')).json.log.some(l => l.tool === 'automatic lookup' && /1 earlier/.test(l.about)))
  assert.ok((await h.ask('GET', '/api/state')).json.log.some(l => l.tool === 'search_history')); assert.match((await h.ask('POST', '/api/ask', { ...q, model: 'none' })).text, /"error":"There is no model none/)
  for (const bad of [{}, { ...q, session: 'x' }, { ...q, messages: [{ role: 'assistant', content: 'x' }] }, { ...q, messages: [{ role: 'robot', content: 'x' }] }]) assert.equal((await h.ask('POST', '/api/ask', bad)).status, 400); assert.equal((await h.ask('POST', '/api/ask', q, { token: tools })).status, 403)

  const v1 = (path, body, token = tools) => h.ask(body ? 'POST' : 'GET', path, body, { token }), base = { model: 'qwen', messages: [{ role: 'user', content: 'Hi' }] }
  assert.deepEqual((await v1('/v1/models')).json.data.map(x => x.id), ['qwen']); for (const token of [pc, 'ej_wrong', '']) assert.equal((await v1('/v1/models', undefined, token)).status, 401); assert.equal((await v1('/v1/other')).status, 404)
  const whole = (await v1('/v1/chat/completions', base)).json; assert.equal(whole.choices[0].message.content, 'Half up.'); assert.deepEqual(whole.usage, { prompt_tokens: 200, completion_tokens: 40, total_tokens: 240 })
  const flow = (await v1('/v1/chat/completions', { ...base, stream: true, stream_options: { include_usage: true } })).text; assert.match(flow, /"content":"Half up\."/); assert.match(flow, /"reasoning_content":"Hm"/); assert.match(flow, /"total_tokens":240/); assert.ok(flow.endsWith('data: [DONE]\n\n'))
  const theirs = { ...base, tools: [{ type: 'function', function: { name: 'mine' } }] }, call = (await v1('/v1/chat/completions', theirs)).json.choices[0]; assert.equal(call.finish_reason, 'tool_calls'); assert.equal(call.message.tool_calls[0].function.name, 'mine'); assert.match((await v1('/v1/chat/completions', { ...theirs, stream: true })).text, /"tool_calls":\[\{"index":0/)
  const no = await v1('/v1/chat/completions', { ...base, model: 'none' }); assert.equal(no.status, 400); assert.match(no.json.error.message, /no model none/); assert.equal((await v1('/v1/chat/completions', {})).status, 400)
})
test('whoever goes away does not let the model work on', async t => {
  const m = await models(t, () => Object.assign([{ content: 'and so on' }], { isOpen: true })), h = await hub(t); await h.ask('PUT', '/api/settings', { modelUrls: [m.at] })
  const stop = new AbortController(), r = await fetch(`${h.url}/api/ask`, { method: 'POST', signal: stop.signal, headers: { authorization: `Bearer ${h.admin}` }, body: JSON.stringify({ session: 'abcdefgh1234', model: 'qwen', messages: [{ role: 'user', content: 'Go' }] }) })
  await r.body.getReader().read(); stop.abort(); await till(() => h.h.chat ? h.h.chat.busy === 0 : true); assert.equal((await h.ask('GET', '/healthz')).status, 200)
})
test('a key can be offered the main abilities only', async t => {
  const h = await hub(t), names = async token => (await h.ask('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' }, { token })).json.result.tools.map(x => x.name)
  const made = (await h.ask('POST', '/api/keys', { role: 'tools', name: 'LM Studio', few: true })).json, id = (await h.ask('GET', '/api/state')).json.keys.find(k => k.name === 'LM Studio').id, few = await names(made.token)
  assert.ok(few.includes('search_docs') && few.includes('search_history') && few.length < 12); const s = await h.ask('PATCH', `/api/keys/${id}`, { few: false }); assert.equal(s.status, 200); assert.ok((await names(made.token)).length > few.length)
  for (const [at, body] of [['ffffffffffff', { few: true }], [id, { few: 'x' }]]) assert.ok((await h.ask('PATCH', `/api/keys/${at}`, body)).status >= 400)
})
