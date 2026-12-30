import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { Skills } from '../lib/skills.mjs'
import { folder, hub, net, root } from './kit.mjs'

const shelf = join(root, 'skills'), made = (t, answers) => { const data = folder(t); return { data, s: new Skills({ folder: shelf, data, fetch: net(answers ?? {}) }) } }
const RAW = 'https://raw.githubusercontent.com/o/r/main/skills/', page = text => () => new Response(text)

test('the catalogue is whole: each skill has its text, its files and its license', t => {
  const { s } = made(t), all = s.list()
  assert.equal(all.length, 328); assert.equal(all.filter(x => x.isOn).length, 11); assert.ok(all.every(x => x.isOn === x.isRead && !x.isOwn))
  for (const x of all) { assert.ok(s.text(x.name).trim().length > 50, x.name); assert.ok(x.about && x.group, x.name); for (const f of x.files) assert.ok(existsSync(join(shelf, x.name, f)) && !f.includes('..'), `${x.name} ${f}`) }
  assert.match(readFileSync(join(shelf, 'LICENSE'), 'utf8'), /MIT License[\s\S]+Affaan Mustafa/); assert.match(s.from, /^https:\/\/github\.com\/affaan-m\/ECC/)
})
test('the skill that fits is found by what is to be done', t => {
  const { s } = made(t), first = q => s.find(q)[0]?.name
  assert.equal(first('write unit tests for a C# class'), 'csharp-testing'); assert.match(first('kotlin coroutines and flows'), /^kotlin-coroutines/); assert.deepEqual(s.find('zzzz qqqq'), []); assert.deepEqual(s.find(''), [])
})
test('an AI tool gets only what is switched on, and is told who can change that', t => {
  const { s, data } = made(t), off = s.list().find(x => !x.isOn).name
  assert.match(s.read('csharp-testing'), /^This is guidance the person chose/); assert.throws(() => s.read(off), /switched off\. Only the person/); assert.throws(() => s.read('none'), /no skill of that name/); assert.throws(() => s.read('csharp-testing', '../index.json'), /no such file/)
  s.switch([off], true); assert.ok(s.read(off)); s.switch(['csharp-testing'], false); assert.throws(() => s.read('csharp-testing'), /switched off/); assert.match(s.found('test a c# class'), /switched off: .*csharp-testing/)
  const again = new Skills({ folder: shelf, data }); assert.ok(again.read(off)); assert.equal(again.view().on, 11)
  assert.match(s.found('zzzz'), /No skill that is switched on fits/)
  for (const [names, on] of [[['none'], true], ['x', true], [[off], 'yes']]) assert.throws(() => s.switch(names, on), /no such skill/)
  const many = s.list().find(x => x.files.length && x.name !== off); s.switch([many.name], true); assert.match(s.read(many.name), /has further files/); assert.ok(s.read(many.name, many.files[0]))
})
test('one\'s own skill is on at once, takes the place of one that came along, and goes again', t => {
  const { s, data } = made(t); s.save({ name: 'csharp-testing', about: 'Ours', text: 'Our way' })
  assert.equal(s.text('csharp-testing'), 'Our way'); assert.equal(s.text('csharp-testing', 'x.md'), null); assert.equal(s.list().length, 328); assert.ok(s.list().find(x => x.name === 'csharp-testing').isOwn); assert.equal(new Skills({ folder: shelf, data }).text('csharp-testing'), 'Our way')
  s.switch(['csharp-testing'], false); s.save({ name: 'csharp-testing', about: 'Ours', text: 'Newer' }); assert.match(s.read('csharp-testing'), /Newer/)
  assert.equal(s.remove('csharp-testing'), true); assert.equal(s.remove('csharp-testing'), false); assert.notEqual(s.text('csharp-testing'), 'Newer')
  for (const [bad, why] of [[{ name: 'A b', about: 'x', text: 'x' }, /small letters/], [{ name: '../x', about: 'x', text: 'x' }, /small letters/], [{ name: 'a', about: '', text: 'x' }, /sentence/], [{ name: 'a', about: 'x', text: 'x'.repeat(100_001) }, /100,000/], [{}, /small letters/]]) assert.throws(() => s.save(bad), why)
  for (let i = 0; i < 500; i++) s.mine.set(`x${i}`, {}); assert.throws(() => s.save({ name: 'one-more', about: 'x', text: 'x' }), /500/)
})
test('a skill from GitHub is shown and not kept', async t => {
  const { s } = made(t, { [`${RAW}good/SKILL.md`]: page('---\r\nname: "Good One"\r\ndescription: Use when it is good.\r\n---\r\n# Do it\r\n'), [`${RAW}bare/SKILL.md`]: page('Just text'), [`${RAW}long/SKILL.md`]: page('x'.repeat(100_001)), [`${RAW}busy/SKILL.md`]: 429 })
  assert.deepEqual(await s.fetchFrom(' https://github.com/o/r/tree/main/skills/good '), { name: 'good-one', about: 'Use when it is good.', text: '# Do it', from: `${RAW}good/SKILL.md` }); assert.equal(s.list().length, 328)
  assert.deepEqual(await s.fetchFrom(`${RAW}bare/SKILL.md`), { name: 'bare', about: '', text: 'Just text', from: `${RAW}bare/SKILL.md` })
  for (const [at, why] of [['https://github.com/o/r/blob/main/skills/none/SKILL.md', /no skill at that/], ['https://github.com/o/r/tree/main/skills/long', /longer/], ['https://github.com/o/r/tree/main/skills/busy', /429/], ['nothing', /address of a skill/], ['http://192.168.1.1/a/b/c/d', /not the address/], ['https://github.com/o/r', /not the address/]]) await assert.rejects(s.fetchFrom(at), why)
})
test('skills by way of the hub: the page switches them, AI tools only fetch them', async t => {
  const h = await hub(t, { answers: { [`${RAW}good/SKILL.md`]: page('---\nname: good\ndescription: Good\n---\nText') } }), tools = h.keys.make('tools', 'Codex').token
  const call = async (name, args) => { const { result } = (await h.ask('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { token: tools })).json; return [result.content[0].text, result.isError === true] }
  const list = (await h.ask('GET', '/api/skills')).json; assert.equal(list.all.length, 328); assert.match(list.from, /ECC/); const off = list.all.find(x => !x.isOn).name
  assert.match((await call('find_skill', { task: 'test a C# class' }))[0], /csharp-testing: /); assert.match((await call('read_skill', { name: 'csharp-testing' }))[0], /guidance the person chose/); assert.deepEqual((await call('read_skill', { name: off }))[1], true)
  assert.equal((await h.ask('PUT', '/api/skills', { names: [off], on: true })).status, 200); assert.equal((await call('read_skill', { name: off }))[1], false); assert.equal((await h.ask('PUT', '/api/skills', { names: ['none'], on: true })).status, 400)
  assert.ok((await h.ask('GET', '/api/skills?q=test%20C%23')).json.all.some(x => x.name === 'csharp-testing')); assert.ok((await h.ask('GET', '/api/skills/csharp-testing')).json.text); assert.equal((await h.ask('GET', '/api/skills/none')).status, 404); assert.equal((await h.ask('GET', '/api/skills/csharp-testing?file=..%2Findex.json')).status, 404)
  const got = (await h.ask('POST', '/api/skills/fetch', { url: 'https://github.com/o/r/tree/main/skills/good' })).json; assert.equal((await h.ask('POST', '/api/skills', got)).status, 200); assert.match((await call('read_skill', { name: 'good' }))[0], /Text$/); assert.equal((await h.ask('POST', '/api/skills/fetch', { url: 'x' })).status, 400); assert.equal((await h.ask('POST', '/api/skills', {})).status, 400)
  assert.equal((await h.ask('DELETE', '/api/skills/good')).status, 200); assert.equal((await h.ask('DELETE', '/api/skills/good')).status, 404); assert.equal((await h.ask('GET', '/api/state')).json.skills.all, 328)
  for (const [m, p] of [['GET', '/api/skills'], ['PUT', '/api/skills'], ['POST', '/api/skills'], ['POST', '/api/skills/fetch'], ['DELETE', '/api/skills/good'], ['GET', '/api/skills/csharp-testing']]) assert.equal((await h.ask(m, p, m === 'GET' || m === 'DELETE' ? undefined : {}, { token: tools })).status, 403, `${m} ${p}`)
})
