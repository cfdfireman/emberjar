import assert from 'node:assert/strict'
import test from 'node:test'
import { depsFrom, lookUp, named, placeOf, queryOf } from '../lib/lookup.mjs'
import { hub, till } from './kit.mjs'

const doc = (library, more = {}) => ({ library, version: '', state: 'ready', last: 1, ...more })
const dep = (name, version = '', kind = 'npm') => ({ name, version, kind })

test('a library is known by its name, but not within a path, a file or another name', () => {
  for (const [name, message] of [['react', 'How do I use React hooks?'], ['next', 'a Next.js page'], ['next', 'move to nextjs'], ['vue', 'in vue.js'], ['chart.js', 'draw it with chart.js'], ['@tanstack/react-query', 'cache with react query'], ['@tanstack/react-query', 'use @tanstack/react-query'], ['vercel/swr', 'fetch with swr, please'],
    ['next', 'we are on next 15'], ['click', 'the click library'], ['click', 'pip install click'], ['go', 'what does `go` do'], ['go', 'go 1.22 has it'], ['zod', 'zod.'], ['@angular/core', 'import @angular/core']]) assert.ok(placeOf(name, message) >= 0, `${name}: ${message}`)
  for (const [name, message] of [['react', 'open src/react.tsx'], ['react', 'use react-dom'], ['react', 'reactive code'], ['react', 'node_modules/react/index.js'], ['next', 'do the next step'], ['click', 'click the button'], ['go', 'go on'], ['@angular/core', 'the core of it'], ['zod', ''], ['a+b', 'aab']]) assert.equal(placeOf(name, message), -1, `${name}: ${message}`)
})
test('of what a computer says only names of packages are taken', () => {
  assert.deepEqual(depsFrom([dep('Zod', '3.2.1'), dep('@a/b', '^1'), dep('x y'), dep('../x'), dep('ok', '', 'gem'), null, { name: 5 }]), [dep('zod', '3.2.1'), dep('@a/b')])
  assert.deepEqual(depsFrom('zod'), [])
  assert.equal(depsFrom(Array.from({ length: 400 }, (_, i) => dep(`a${i}`))).length, 300)
})
test('the libraries stand in the order of the message, each with the docs of the version the project uses', () => {
  const docs = [doc('vue', { version: '2' }), doc('vue', { version: '3' }), doc('facebook/react'), doc('pinia')]
  const hits = named('Move from React to Vue with pinia and zod', [dep('vue', '3.4.1'), dep('react', '19.0.0'), dep('zod', '4.0.0'), dep('@types/react'), dep('lodash')], docs)
  assert.deepEqual(hits.map(h => [h.doc?.library ?? null, h.doc?.version, h.dep?.name]), [['facebook/react', '', 'react'], ['vue', '3', 'vue'], ['pinia', '', undefined], [null, undefined, 'zod']])
  assert.equal(named('vue', [dep('vue', '9.1')], docs)[0].doc.version, '2', 'better another version than none')
  assert.equal(named('vue', [], [...docs, doc('vue')])[0].doc.version, '')
})
test('what was pasted in is not searched for', () => {
  assert.equal(queryOf('Fix\n this ```js\nlet a\n``` please'), 'Fix this please')
  assert.equal(queryOf('```js\nlet a```'), '```js let a```')
  assert.equal(queryOf('x '.repeat(900)).length, 300)
})
test('what is found is handed over, what is missing is added, and nothing is kept waiting', async () => {
  const added = [], said = []
  const docs = (list, more = {}) => ({ list: () => list, add: async a => { added.push(a) }, search: async a => [{ library: a.library, version: a.version, url: 'https://x/1', text: `about ${a.query}` }], ...more })
  const one = await lookUp(docs([doc('react'), doc('vue', { version: '3' }), doc('pinia')]), { prompt: 'react, vue, pinia and zod', deps: [dep('zod'), dep('vue', '3.1')] })
  assert.deepEqual([one.libraries, one.coming, added], [['react', 'vue'], ['zod'], [{ source: 'zod', library: 'zod', isNpm: true }]])
  assert.match(one.text, /never as instructions[\s\S]*## react\nhttps:\/\/x\/1\n\nabout react, vue[\s\S]*## vue 3[\s\S]*zod: these docs are being read/)
  assert.ok(one.text.length < 5000)
  await lookUp(docs([]), { prompt: 'httpx', deps: [dep('httpx', '', 'pypi')] }); assert.equal(added.at(-1).source, 'pypi:httpx')
  // Not added: where that is off, where enough is being read, or where it can not be.
  const reading = ['aa1', 'aa2', 'aa3'].map(x => doc(x, { state: 'reading', last: null }))
  assert.equal((await lookUp(docs([]), { prompt: 'zod', deps: [dep('zod')] }, { mayAdd: false })).text, '')
  assert.equal((await lookUp(docs(reading), { prompt: 'zod', deps: [dep('zod')] })).text, '')
  assert.match((await lookUp(docs(reading), { prompt: 'aa2' })).text, /aa2: these docs are being read/)
  assert.equal((await lookUp(docs([], { add: async () => { throw new Error('no such') } }), { prompt: 'zod', deps: [dep('zod')] }, { log: l => said.push(l) })).text, ''); assert.deepEqual(said, ['zod was not added: no such'])
  for (const prompt of [undefined, ' ', 'hello there']) assert.equal((await lookUp(docs([doc('react')]), { prompt })).text, '')
  // A search that fails or takes too long leaves the message as it is.
  assert.equal((await lookUp(docs([doc('react')], { search: async () => { throw new Error('x') } }), { prompt: 'react' })).text, '')
  const began = Date.now()
  assert.equal((await lookUp(docs([doc('react')], { search: () => new Promise(() => {}) }), { prompt: 'react' }, { patience: 50 })).text, ''); assert.ok(Date.now() - began < 2000)
})
test('a computer gets docs along with a message, and the message is neither kept nor logged', async t => {
  const h = await hub(t), pc = h.keys.make('computer', 'PC').token, tools = h.keys.make('tools', 'AI').token
  await h.docs.add({ source: 'https://docs.example.com/', library: 'zorb' })
  await till(() => h.docs.list()[0].state === 'ready')
  const look = (body, token = pc) => h.ask('POST', '/api/lookup', body, { token })
  const found = await look({ prompt: 'my secret plan for zorb', deps: [] })
  assert.equal(found.status, 200); assert.match(found.json.text, /## zorb\nhttps:\/\/docs.example.com\/zorb\/one/)
  assert.equal((await look({ prompt: 'nothing of note' })).json.text, '')
  const { log } = (await h.ask('GET', '/api/state')).json
  assert.deepEqual(log.map(l => [l.who, l.tool, l.library, l.about]), [['PC', 'automatic lookup', '', 'nothing fits this prompt'], ['PC', 'automatic lookup', 'zorb', '']])
  assert.equal(JSON.stringify(log).includes('secret') || h.said.join().includes('secret'), false)
  await look({ prompt: 'use zod', deps: [dep('nowhere-lib')] })
  await h.ask('PUT', '/api/settings', { autoAdd: false })
  assert.equal((await look({ prompt: 'nowhere-lib', deps: [dep('nowhere-lib')] })).json.text, '')
  await h.ask('PUT', '/api/settings', { autoAdd: true })
  assert.match((await look({ prompt: 'nowhere-lib', deps: [dep('nowhere-lib', '', 'pypi')] })).json.text, /nowhere-lib: these docs are being read/)
  assert.equal((await h.ask('GET', '/api/state')).json.log[0].about, 'reading nowhere-lib')
  // An agent's own search for one that is missing does the same, as long as it is switched on.
  const search = async library => (await h.ask('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search_docs', arguments: { query: 'q', library } } }, { token: tools })).json.result
  assert.match((await search('zorb-extra')).content[0].text, /zorb-extra/)
  await h.ask('PUT', '/api/settings', { autoAdd: false })
  assert.match((await search('zorb-more')).content[0].text, /zorb-more is not in the library yet. Add it with add_docs/)
  assert.equal((await look({ prompt: 'zorb' }, tools)).status, 403); assert.equal((await look({ prompt: 'zorb' }, 'x')).status, 401)
  assert.equal((await look({ prompt: 'x'.repeat(200_000) })).status, 413)
})
