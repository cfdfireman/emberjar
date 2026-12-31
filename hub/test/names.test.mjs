import assert from 'node:assert/strict'
import test from 'node:test'
import { docsOf, encoded, sourceFor } from '../lib/names.mjs'
import { net } from './kit.mjs'

const NPM = 'https://registry.npmjs.org/', USES = 'https://api.npmjs.org/downloads/point/last-week/', PYPI = 'https://pypi.org/pypi/', STARS = 'https://api.github.com/repos/'
const page = (url = '', type = 'text/html; charset=utf-8') => () => { const r = new Response('<p>', { headers: { 'content-type': type } }); if (url) Object.defineProperty(r, 'url', { value: url }); return r }
const project = (repo, stars, home = '', more = {}) => ({ repo, stars, home, isOld: false, ...more })
/** What a name is taken for, in one line. `all`: what GitHub finds, or null where it does not answer. */
async function pick(name, answers = {}, all = [], more = {}) {
  const asked = [], r = await sourceFor(name, { fetch: net(answers, asked), github: async () => { asked.push('github'); if (!all) throw new Error('403'); return all }, ...more })
  if (r) assert.equal(r.library, name)
  return Object.assign([r && `${r.kind} ${r.url}`], { asked })
}
const is = async (expected, ...a) => assert.equal((await pick(...a))[0], expected)
const npm = (name, about, uses) => ({ [NPM + name]: about, [USES + name]: typeof uses === 'number' ? { downloads: uses } : uses ?? 500 })

test('a package that is used goes by its site, its repository, or itself', async () => {
  await is('web https://zod.dev', 'zod', npm('zod', { homepage: 'https://zod.dev', repository: { url: 'git+https://github.com/colinhacks/zod.git' } }, 4e8))
  await is('github https://github.com/tj/commander.js', 'commander', npm('commander', { homepage: 'https://github.com/tj/commander.js#readme', repository: { url: 'git+https://github.com/tj/commander.js.git' } }, 3e8))
  await is('github https://github.com/c/d', 'thing', npm('thing', { homepage: 'https://github.com/c/d#readme' }, 2e4))
  await is('npm https://www.npmjs.com/package/thing', 'thing', npm('thing', {}, 2e6))
  await is('npm https://www.npmjs.com/package/thing', 'thing', npm('thing', { homepage: 'javascript:alert(1)' }, 2e6))
})
test('a forgotten package does not stand in for the project everybody knows by that name', async () => {
  // As it was found: npm's ntfy, caddy and pydantic are something else.
  const ntfy = { ...npm('ntfy', { homepage: 'https://github.com/ffflorian/node-packages#readme' }, 975), [`${PYPI}ntfy/json`]: { info: { project_urls: { Homepage: 'https://github.com/dschep/ntfy' } } }, 'https://docs.ntfy.sh/': page() }
  await is('web https://docs.ntfy.sh/', 'ntfy', ntfy, [project('sansan0/TrendRadar', 65087), project('binwiederhier/ntfy', 36486, 'https://ntfy.sh'), project('dschep/ntfy', 4993)])
  await is('github https://github.com/x/caddy', 'caddy', npm('caddy', { repository: { url: 'github.com/other/caddy' } }, 246), [project('x/caddy', 80658)])
  await is('github https://github.com/pydantic/pydantic', 'pydantic', npm('pydantic', {}, 64), [project('pydantic/pydantic', 25000)])
  // Neither one that is given up, nor one that few know.
  for (const p of [project('a/old', 9e4, '', { isOld: true }), project('a/old', 999)]) await assert.rejects(pick('old', npm('old', { homepage: 'https://old.dev' }, 5), [p]), /not clear what old means/)
})
test('a famous project goes before a package that is used a fair bit, but not before one that everybody uses', async () => {
  const httpx = uses => npm('httpx', { repository: { url: 'https://github.com/JacksonTian/httpx' } }, uses)
  await is('github https://github.com/encode/httpx', 'httpx', httpx(347363), [project('encode/httpx', 14000)])
  await is('github https://github.com/encode/httpx', 'httpx', httpx(), [project('encode/httpx', 14000)])
  await is('github https://github.com/jacksontian/httpx', 'httpx', httpx(347363), [project('encode/httpx', 9000)])
  await is('github https://github.com/jacksontian/httpx', 'httpx', httpx(5e6), [project('encode/httpx', 14000)])
  // Both by the same people: the program itself, not the package that talks to it.
  await is('github https://github.com/ollama/ollama', 'ollama', npm('ollama', { repository: { url: 'https://github.com/ollama/ollama-js' } }, 1183883), [project('ollama/ollama', 192027)])
  // The package of the project is the project, however few use it.
  await is('web https://n8n.io', 'n8n', npm('n8n', { homepage: 'https://n8n.io', repository: { url: 'https://github.com/n8n-io/n8n' } }, 3), [project('n8n-io/n8n', 150000)])
  await is('web https://own.dev/', 'own', npm('own', { homepage: 'https://own.dev/' }, 3), [project('a/own', 2e4, 'https://www.own.dev')])
  // A client that names the site of its server is not the server.
  await is('github https://github.com/elastic/elasticsearch', 'elasticsearch', npm('elasticsearch', { homepage: 'https://www.elastic.co/js', repository: { url: 'https://github.com/elastic/elasticsearch-js-legacy' } }, 166436), [project('elastic/elasticsearch', 79691, 'https://www.elastic.co/products')])
})
test('where GitHub does not answer, only a package that everybody uses is taken for granted', async () => {
  const about = { homepage: 'https://a.dev' }
  await is('web https://a.dev', 'thing', npm('thing', about, 2e6), null)
  for (const uses of [90247, 500, 5, 404]) await assert.rejects(pick('thing', npm('thing', about, uses), null), /did not answer: try again in a minute/)
  await is('web https://a.dev', 'thing', npm('thing', about, 90247), [])
  await is('web https://a.dev', 'thing', { ...npm('thing', about), [USES]: new Error('no net') }, [])
  await assert.rejects(pick('thing', npm('thing', about, 404), []), /not clear/)
})
test('a Python package: where npm has none, or where people like the project behind it', async () => {
  const python = (urls, more = {}) => ({ [`${PYPI}lib/json`]: { info: { project_urls: urls, ...more } } }), own = 'pypi https://pypi.org/project/lib/'
  await is(own, 'lib', { [`${PYPI}lib/json`]: {} }); await is(own, 'lib', python(null)); await is(own, 'lib', python({}), null)
  await is('web https://lib.dev/docs/', 'lib', python({ Documentation: 'https://lib.dev/docs/' })); await is(own, 'lib', python({ Documentation: 'https://github.com/a/lib#readme' })); await is(own, 'lib', python({ Docs: 'http://lib.dev' }))
  const both = { ...npm('lib', { description: 'Something\n else  entirely' }, 310), ...python({ Funding: 'https://github.com/sponsors/someone', Homepage: 'https://github.com/a/lib-python', Documentation: 'https://lib.dev/docs/sdk/' }, { summary: 'x'.repeat(200) }) }
  await is('web https://lib.dev/docs/sdk/', 'lib', { ...both, [`${STARS}a/lib-python`]: { stargazers_count: 899 } })
  // Not clear: all that is known is told, so that whoever asked can choose.
  for (const stars of [{ stargazers_count: 12 }, 403, new Error('no net')]) await assert.rejects(pick('lib', { ...both, [`${STARS}a/lib-python`]: stars }), e => {
    assert.match(e.message, /npm has a package lib \(“Something else entirely”\), and PyPI has one \(“x{89}…”\) with docs at https:\/\/lib\.dev\/docs\/sdk\/, but/); assert.match(e.message, /or npm:lib, or pypi:lib for the package\.$/); assert.doesNotMatch(e.message, /did not answer/); return true })
  await assert.rejects(pick('lib', { ...npm('lib', {}, 3), ...python({ Homepage: 'https://lib.dev' }) }), /PyPI has one, but/)
  await assert.rejects(pick('lib', { ...both, [`${STARS}a/lib-python`]: { stargazers_count: 899 } }, null), /did not answer/)
})
test('a certain version comes from the registry that has it', async () => {
  const js = (uses, ...v) => ({ [NPM + 'lib']: { homepage: 'https://lib.dev', versions: Object.fromEntries(v.map(x => [x, {}])) }, [USES + 'lib']: { downloads: uses } })
  const py = (...v) => ({ [`${PYPI}lib/json`]: { info: { project_urls: { Code: 'https://github.com/a/lib' } }, releases: Object.fromEntries(v.map(x => [x, []])) } })
  const known = [project('a/lib', 2e4)], asNpm = 'npm https://www.npmjs.com/package/lib', asPython = 'pypi https://pypi.org/project/lib/', at = version => ({ version })
  await is(asNpm, 'lib', js(5e6, '3.1.0'), [], at('3')); await is(asNpm, 'lib', { ...js(5e6, '3.1.0'), ...py('3.1.0') }, known, at('3.1'))
  await is(asPython, 'lib', { ...js(5e6, '3.1.0'), ...py('0.27.2') }, known, at('0.27')); await is(asPython, 'lib', { ...js(9, '2.0.0'), ...py('2.0.0') }, known, at('2.0.0'))
  await is(asPython, 'lib', py('1.0'), [], at('1.0')); await is(null, 'lib', {}, known, at('1'))
  // 2 is not the beginning of 20.
  await is(asNpm, 'lib', { ...js(5e6, '2.0.0'), ...py('20.1') }, known, at('2'))
  await assert.rejects(pick('lib', js(9, '1.0.0'), known, at('1')), /not clear what lib 1 means\. npm has a package lib, but .*or npm:lib for the package/)
})
test('what a project lists as npm’s, and a name with a scope, are npm’s without asking anybody else', async () => {
  const caddy = await pick('caddy', { [NPM]: { homepage: 'https://node-caddy.dev' } }, [], { isNpm: true }); assert.deepEqual([...caddy, caddy.asked], ['web https://node-caddy.dev', [NPM + 'caddy']])
  const scoped = await pick('@a/b', { [NPM]: {} }); assert.deepEqual([...scoped, scoped.asked], ['npm https://www.npmjs.com/package/@a/b', [`${NPM}@a%2fb`]]); assert.equal(encoded('@a/b'), '@a%2fb')
  assert.deepEqual([...await pick('@a/b')], [null])
})
test('what no registry has may be a project, and otherwise it is nothing', async () => {
  await is('github https://github.com/janhq/jan', 'jan', {}, [project('janhq/jan', 46991)]); await is(null, 'jan', {}, [project('other/thing', 9e4)]); await is(null, 'jan', {}, null)
  await is('github https://github.com/a/old', 'old', {}, [project('a/old', 5000, '', { isOld: true })])
  await is('github https://github.com/a/c++', 'c++', {}, [project('a/c++', 5000)])
})
test('the docs of a project are its site for docs, or else its files', async () => {
  const at = async (home, answers = {}, repo = 'a/thing') => { const asked = [], r = await docsOf({ repo, home }, net(answers, asked)); return [`${r.kind} ${r.url}`, asked.length] }
  const files = 'github https://github.com/a/thing'
  // Known by its address without a look.
  assert.deepEqual(await at('https://docs.thing.dev'), ['web https://docs.thing.dev/', 0]); assert.deepEqual(await at('https://thing.readthedocs.io/en/latest/?x#y'), ['web https://thing.readthedocs.io/en/latest/', 0])
  assert.deepEqual(await at('https://pydantic.dev/docs/validation'), ['web https://pydantic.dev/docs/validation/', 0]); assert.deepEqual(await at('https://thing.dev/docs/index.html'), ['web https://thing.dev/docs/index.html', 0])
  for (const home of ['', 'not an address', 'https://github.com/a/thing', 'http://docs.thing.dev']) assert.deepEqual(await at(home), [files, 0])
  // Beside its site, or below it, and as a whole where a page of it answers.
  assert.deepEqual(await at('https://www.thing.dev/start?x', { 'https://docs.thing.dev/': page('https://docs.thing.dev/latest/intro') }), ['web https://docs.thing.dev/', 2])
  assert.deepEqual(await at('https://thing.dev', { 'https://thing.dev/docs/': page('https://thing.dev/docs/getting-started') }), ['web https://thing.dev/docs/', 3])
  assert.deepEqual(await at('https://docs-less.dev/', { 'https://docs.docs-less.dev/': page('https://docs-less.dev/docs/guide/') }), ['web https://docs-less.dev/docs/', 2])
  // A site that many share: only the folder of this one.
  assert.deepEqual(await at('https://hub.co/thing', { 'https://hub.co/thing': page('https://hub.co/docs/Thing/index') }), ['web https://hub.co/docs/Thing/', 1])
  // The front page for everything, another's site, no page at all, or trouble.
  for (const answer of [page('https://thing.dev/'), page('https://docs.elsewhere.com/'), page('https://docs.notthing.dev/'), page('', 'application/json'), page('', ''), 500, new Error('no net'), () => new Response(null, { headers: { 'content-type': 'text/plain' } })])
    assert.deepEqual(await at('https://thing.dev/', { 'https://': answer }), [files, 3])
})
