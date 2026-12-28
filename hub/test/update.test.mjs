import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { HUB, isNewer, pick, Programs, Releases, TRAY, Update } from '../lib/update.mjs'
import { folder, net } from './kit.mjs'

const sum = b => createHash('sha256').update(b).digest('hex')
const rel = (version, body = 'x', { place = HUB, ...more } = {}) => ({ tag_name: place.tag + version, assets: [{ name: place.file, browser_download_url: `https://github.com/${place.repo}/releases/download/${place.tag}${version}/${place.file}`, digest: 'sha256:' + sum(body) }], ...more })
const LIST = 'https://api.github.com/repos/'

test('only a finished, newer release of this project with a checksum counts', () => {
  assert.equal(pick([rel('0.2.0'), rel('0.10.0'), rel('0.9.0')], HUB, '0.1.0').version, '0.10.0')
  const evil = rel('9.0.0'); evil.assets[0].browser_download_url = 'https://evil.example/x'
  const bare = rel('9.0.0'); delete bare.assets[0].digest
  for (const r of [rel('0.1.0'), rel('9.0.0', 'x', { draft: true }), rel('9.0.0', 'x', { prerelease: true }), evil, bare, { tag_name: 'v9.0.0' }, {}, { tag_name: 'vnext' }]) assert.equal(pick([r], HUB, '0.1.0'), null)
  assert.equal(pick({ message: 'no' }, HUB), null); assert.equal(pick([rel('0.0.1')], HUB).version, '0.0.1')
  assert.deepEqual([isNewer('1.0.0', '1.0.0'), isNewer('x', '1.0.0'), isNewer('1.0.1', '1.0.0')], [false, false, true])
})
function setUp(t, { list, body = Buffer.from('tar'), fails = '', possible = true, version = '0.1.0' } = {}) {
  const home = folder(t), ran = [], said = []; let left = 0
  if (possible) for (const v of ['0.0.8', '0.0.9', '0.1.0']) mkdirSync(join(home, 'releases', v), { recursive: true })
  const releases = new Releases({ fetch: net({ [LIST]: list, 'https://github.com/': body }) })
  const run = async (p, a, o) => { ran.push([p, a[0], o?.cwd]); if (a.includes(fails) || p === fails) throw new Error(`${p} failed`); if (p === 'tar') writeFileSync(join(o.cwd, a[3], 'package.json'), '{}') }
  return { home, ran, said, left: () => left, u: new Update({ home, version, releases, run, leave: () => left++, log: l => said.push(l) }) }
}
test('an update is tried first, then takes over, and the one before stays', async t => {
  const { u, home, ran, left } = setUp(t, { list: [rel('0.2.0', 'tar')] })
  const s = await u.check()
  assert.deepEqual([s.word, s.busy, left()], ['Updated to 0.2.0. It starts again now.', false, 1])
  assert.deepEqual(ran.map(r => r[1]), ['-xzf', 'ci', 'server.mjs'])
  assert.equal(realpathSync(join(home, 'current')), realpathSync(join(home, 'releases/0.2.0'))); assert.ok(existsSync(join(home, 'current/package.json')))
  assert.deepEqual(readdirSync(join(home, 'releases')).sort(), ['0.1.0', '0.2.0'])
  u.point(join(home, 'releases/0.1.0')); assert.equal(realpathSync(join(home, 'current')), realpathSync(join(home, 'releases/0.1.0')), 'and back')
})
test('one that is not right changes nothing', async t => {
  for (const [o, why] of [[{ body: Buffer.from('other') }, /not the file/], [{ fails: 'npm' }, /npm failed/], [{ fails: '--check' }, /failed/], [{ body: 404 }, /could not be fetched/], [{ list: 503 }, /answered 503/]]) {
    const { u, home, left } = setUp(t, { list: [rel('0.2.0', 'tar')], ...o }), s = await u.check()
    assert.match(s.word, why); assert.deepEqual([left(), s.busy, existsSync(join(home, 'current')), readdirSync(join(home, 'releases')).sort()], [0, false, false, ['0.0.8', '0.0.9', '0.1.0']])
  }
})
test('nothing newer, only looked at, or not set up by the installer', async t => {
  assert.equal((await setUp(t, { list: [rel('0.1.0')] }).u.check()).word, 'Up to date'); assert.equal((await setUp(t, { list: 404 }).u.check()).word, 'Up to date')
  const a = setUp(t, { list: [rel('0.2.0', 'tar')] }); assert.deepEqual([(await a.u.check({ install: false })).next, a.ran.length], ['0.2.0', 0])
  const b = setUp(t, { list: [rel('0.2.0', 'tar')], possible: false }); assert.equal((await b.u.check()).word, 'Version 0.2.0 is there'); assert.equal(b.left(), 0)
  const c = setUp(t, { list: [rel('0.2.0', 'tar')] }), first = c.u.check(); assert.equal((await c.u.check()).busy, true, 'never two at once'); await first; assert.equal(c.left(), 1)
})
test('a real archive is unpacked by the real tar', async t => {
  const at = folder(t); writeFileSync(join(at, 'package.json'), '{"version":"0.2.0"}'); execFileSync('tar', ['-czf', 'hub.tar.gz', 'package.json'], { cwd: at })
  const body = readFileSync(join(at, 'hub.tar.gz')), { home } = setUp(t, { list: [] }), releases = new Releases({ fetch: net({ [LIST]: [rel('0.2.0', body)], 'https://github.com/': body }) })
  const s = await new Update({ home, version: '0.1.0', releases, leave() {} }).check()
  // There is no lock file in it, so npm refuses: what npm says is what the page says.
  assert.match(s.word, /^The update failed: npm/)
})
test('programs: the hub\'s own first, else the released one, fetched once and kept', async t => {
  const at = folder(t), asked = [], tray = { place: TRAY }
  let list = [rel('0.6.0', 'old', tray), rel('0.7.0', 'exe', tray)]
  const releases = new Releases({ fetch: net({ [`${LIST}${TRAY.repo}`]: () => list instanceof Error ? Promise.reject(list) : Response.json(list), [`${LIST}${HUB.repo}`]: [], 'https://github.com/': Buffer.from('exe') }, asked) })
  mkdirSync(join(at, 'dist')); writeFileSync(join(at, 'dist/emberjar-node-linux-x64'), 'own')
  const p = new Programs({ folder: join(at, 'kept'), bundled: join(at, 'dist'), releases })
  assert.equal((await p.get('emberjar-node-linux-x64')).sha256, sum('own')); assert.equal(await p.get('../../etc/passwd'), null); assert.equal(await p.get('constructor'), null)
  assert.equal(await p.get('emberjar-node-linux-arm64'), null)
  const [a, b] = await Promise.all([p.get('LiveStatusTray.exe'), p.get('LiveStatusTray.exe')]); assert.equal(a.sha256, sum('exe')); assert.equal(a, b)
  await p.get('LiveStatusTray.exe'); assert.equal(asked.filter(x => x.includes('/download/')).length, 1)
  list = new Error('no net'); assert.equal((await p.get('LiveStatusTray.exe')).sha256, sum('exe'), 'without the net the kept one')
  await assert.rejects(new Programs({ folder: join(at, 'none'), bundled: at, releases }).get('LiveStatusTray.exe'), /no net/)
  list = [rel('0.6.0', 'exe', tray)]; assert.equal(await new Programs({ folder: join(at, 'none'), bundled: at, releases }).get('LiveStatusTray.exe'), null, 'one that knows no hub is of no use')
})
