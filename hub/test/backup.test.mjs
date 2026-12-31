// The backup and the way back: round trips, files that were tampered with, and a power cut at every step of a restore.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { PassThrough, Readable, Writable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import test from 'node:test'
import { gunzipSync, gzipSync } from 'node:zlib'
import { Backup, belongs, DISK, FORMAT, heads, MANIFEST, SPARE, STEPS, WHOLE } from '../lib/backup.mjs'
import { Docs } from '../lib/docs.mjs'
import { History } from '../lib/history.mjs'
import { Keys } from '../lib/keys.mjs'
import { folder, hub } from './kit.mjs'

const AT = Date.UTC(2026, 11, 30, 12), GB = 1024 ** 3
const put = (at, body) => { mkdirSync(dirname(at), { recursive: true }); writeFileSync(at, typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)) }
const read = at => JSON.parse(readFileSync(at, 'utf8'))
const all = async stream => { const parts = []; for await (const p of stream) parts.push(p); return Buffer.concat(parts) }
const made = async (b, o) => all((await b.make(o)).stream)
const leftovers = data => readdirSync(data).filter(n => /^(backup-work-|restore$)/.test(n))
const doc = (id, more) => ({ id: id.repeat(16), library: `lib-${id}`, version: '', kind: 'web', url: 'https://docs.example/', slug: '', file: '', every: 7, maxPages: 10, added: 1, last: 5, state: 'ready', error: '', job: '', ...more })
function base(path, mode, words) { mkdirSync(dirname(path), { recursive: true }); const db = new DatabaseSync(path); db.exec(`PRAGMA journal_mode = ${mode}; CREATE TABLE a (id INTEGER PRIMARY KEY, words TEXT)`); db.prepare('INSERT INTO a (words) VALUES (?)').run(words); db.close() }
const words = path => { const db = new DatabaseSync(path); try { return db.prepare('SELECT words FROM a').all().map(r => r.words) } finally { db.close() } }
/** A data folder with something of everything, all made up. */
function filled(data, mark = 'old') {
  put(join(data, 'settings.json'), { mark, githubToken: 'made-up' }); put(join(data, 'engine.yaml'), 'a: 1\n'); put(join(data, 'activity.json'), [])
  const key = new Keys(data).make('admin', mark)
  put(join(data, 'skills', 'my-skill.json'), { name: 'my-skill', about: 'a', text: 't' })
  put(join(data, 'docs', `${'a'.repeat(16)}.json`), doc('a', { store: `emberjar-${'a'.repeat(16)}`, drop: ['lib-a'], tried: 3, cuts: 1 }))
  put(join(data, 'docs', `${'b'.repeat(16)}.json`), doc('b', { kind: 'upload', url: '', file: 'my-notes.md' }))
  put(join(data, 'docs', `${'c'.repeat(16)}.json`), doc('c', { last: null, state: 'failed', error: 'no' }))
  put(join(data, 'files/uploads/my-notes.md'), `notes ${mark}`); put(join(data, 'files/uploads/large.pdf'), Buffer.alloc(3 * 1024 ** 2 + 7, mark))
  put(join(data, 'files/packages/abc-1.0.tgz'), 'package'); put(join(data, `files/devdocs/react/${'long-name/'.repeat(12)}index.html`), '<main>x</main>'); put(join(data, 'files/devdocs/react.mtime'), '1')
  base(join(data, 'history.db'), 'TRUNCATE', mark); base(join(data, 'future.db'), 'WAL', mark); base(join(data, 'index/documents.db'), 'WAL', mark)
  // None of these goes along.
  for (const n of ['programs/tray.exe', 'codes/x.json', '.npm/cache', 'settings.json.ab12.new', 'files/uploads/half.pdf.part', 'history.db.broken-5', 'history.db-journal', 'index/installation.id', MANIFEST]) put(join(data, n), 'left out')
  return key
}
/** What a file has in it. */
const names = tar => {
  const out = []
  for (let i = 0, long = null; tar[i];) {
    const n = parseInt(tar.toString('latin1', i + 124, i + 135), 8), type = tar.toString('latin1', i + 156, i + 157), body = tar.toString('latin1', i + 512, i + 512 + n)
    if (type === 'x') long = /path=(.*)\n/.exec(body)[1]; else { out.push(long ?? tar.toString('latin1', i, i + 100).replace(/\0.*$/s, '')); long = null }
    i += 512 + Math.ceil(n / 512) * 512
  }
  return out
}
// ---- archives made by hand
const about = more => ({ format: FORMAT, version: '1.0.0', at: AT, withDocs: false, root: '', ...more })
const sum = b => { b.write(' '.repeat(8), 148); b.write(b.reduce((a, c) => a + c, 0).toString(8).padStart(6, '0') + '\0 ', 148); return b }
const pad = b => Buffer.concat([b, Buffer.alloc((512 - b.length % 512) % 512)])
const entry = (name, body = 'x', { type = '0', bytes, long } = {}) => {
  const b = Buffer.from(body), h = heads('n', bytes ?? b.length, AT).subarray(-512)
  h.fill(0, 0, 100); h.write(name, 0, 100); h.write(type, 156); if (type === '2') h.write('/etc/passwd', 157)
  return Buffer.concat([...(long ? [entry('more', long, { type: 'x' })] : []), sum(h), pad(b)])
}
const tar = (entries, first = about()) => Buffer.concat([entry(MANIFEST, JSON.stringify(first)), ...entries, Buffer.alloc(1024)])
const fresh = (t, more) => { const data = join(folder(t), 'data'); mkdirSync(data); return new Backup({ data, version: '1.0.0', now: () => AT, ...more }) }
const refuses = async (b, file, why, o) => { await assert.rejects(b.take(file instanceof Readable ? file : Readable.from([file]), o), e => { assert.match(e.message, why); return true }); assert.deepEqual(leftovers(b.data), []); assert.equal(b.view().staged, null) }

test('a backup without docs: what is in it, that ordinary tar reads it, and the way back', async t => {
  const data = join(folder(t), 'data'), key = filled(data), b = new Backup({ data, version: '1.0.0', now: () => AT })
  const { name, stream } = await b.make()
  assert.equal(name, 'emberjar-backup-2026-12-30.tar.gz')
  const file = await all(stream), inside = names(gunzipSync(file))
  assert.equal(inside[0], MANIFEST)
  assert.deepEqual(inside.slice(1).sort(), [`docs/${'a'.repeat(16)}.json`, `docs/${'b'.repeat(16)}.json`, `docs/${'c'.repeat(16)}.json`, 'activity.json', 'engine.yaml', 'files/uploads/large.pdf', 'files/uploads/my-notes.md', 'future.db', 'history.db', `keys/${key.id}.json`, 'settings.json', 'skills/my-skill.json'].sort())
  assert.deepEqual(leftovers(data), [])

  const other = fresh(t), to = other.data
  filled(to, 'new')
  const taken = await other.take(Readable.from([file.subarray(0, 10), file.subarray(10)]))
  assert.deepEqual([taken.version, taken.at, taken.withDocs, taken.files], ['1.0.0', AT, false, inside.length - 1]); assert.ok(taken.bytes > 3 * 1024 ** 2)
  assert.deepEqual(other.view(), { staged: taken, previous: null })
  assert.equal(read(join(to, 'settings.json')).mark, 'new', 'the data in use is not touched')
  const said = [], did = Backup.finish(to, { now: () => AT, log: l => said.push(l) })
  assert.deepEqual(did, { did: 'restored', ...taken, before: `before-restore-${AT}` }); assert.match(said[0], /was restored/)
  assert.deepEqual(other.view(), { staged: null, previous: AT })
  assert.equal(read(join(to, 'settings.json')).mark, 'old'); assert.deepEqual(words(join(to, 'history.db')), ['old']); assert.deepEqual(words(join(to, 'future.db')), ['old'])
  assert.equal(readFileSync(join(to, 'files/uploads/my-notes.md'), 'utf8'), 'notes old'); assert.deepEqual(readFileSync(join(to, 'files/uploads/large.pdf')), readFileSync(join(data, 'files/uploads/large.pdf')))
  assert.ok(new Keys(to).check(key.token), 'the key of then opens it'); assert.equal(new Keys(to).list().length, 1)
  // No index of before is left, and all docs wait to be read.
  assert.ok(!existsSync(join(to, 'index'))); assert.ok(existsSync(join(to, `before-restore-${AT}`, 'index/documents.db'))); assert.ok(existsSync(join(to, 'programs/tray.exe'))); assert.ok(existsSync(join(to, '.npm/cache')))
  const again = { state: 'waiting', whole: true, later: true, last: null, job: '', error: '' }
  assert.deepEqual(read(join(to, 'docs', `${'a'.repeat(16)}.json`)), doc('a', again)); assert.equal(read(join(to, 'docs', `${'b'.repeat(16)}.json`)).state, 'waiting'); assert.equal(read(join(to, 'docs', `${'c'.repeat(16)}.json`)).state, 'failed')
  if (process.platform !== 'win32') { assert.equal(statSync(join(to, 'history.db')).mode & 0o777, 0o600); assert.equal(statSync(join(to, 'keys')).mode & 0o777, 0o700) }
  assert.deepEqual(Backup.finish(to), { did: 'nothing' }, 'once is enough')

  const at = join(folder(t), 'b.tar.gz'); writeFileSync(at, file)
  const listed = spawnSync('tar', ['tzf', 'b.tar.gz'], { cwd: dirname(at), encoding: 'utf8' })
  if (listed.error) t.diagnostic('there is no tar here'); else { assert.equal(listed.status, 0, listed.stderr); assert.deepEqual(listed.stdout.trim().split(/\r?\n/), inside) }
})

test('the docs that were restored without their index are read again by themselves', async t => {
  const from = fresh(t), b = fresh(t); filled(from.data); await b.take((await from.make()).stream); Backup.finish(b.data)
  const calls = [], docs = new Docs({ folder: b.data, engine: { state: 'ready', call: async (n, a) => { calls.push([n, a.library]); return n === 'scrape_docs' ? `ID: ${'1'.repeat(8)}-1111-1111-1111-${'1'.repeat(12)}` : 'Status: running' } }, free: () => 100 * GB, now: () => 10 })
  await docs.tick(); await Promise.all(docs.busy)
  assert.deepEqual(calls.filter(c => c[0] === 'scrape_docs').map(c => c[1]).sort(), ['lib-a', 'lib-b'])
})

test('with docs and a password: the index and what was downloaded come along, and nothing can be read in the file', async t => {
  const from = fresh(t), b = fresh(t); filled(from.data)
  const { name, stream } = await from.make({ password: 'Grüße 1', withDocs: true }), file = await all(stream)
  assert.equal(name, 'emberjar-backup-2026-12-30.tar.gz.enc'); assert.equal(file.toString('latin1', 0, 16), 'emberjar-backup\x01'); assert.throws(() => gunzipSync(file))
  await refuses(b, file, /^That is not the password of this backup\.$/, { password: 'x' }); await refuses(b, file, /has a password/)
  // The same letters, put together in another way, as another system may type them.
  const taken = await b.take(Readable.from(file), { password: 'Grüße 1'.normalize('NFD') })
  assert.equal(taken.withDocs, true); assert.equal(Backup.finish(b.data).did, 'restored')
  assert.deepEqual(words(join(b.data, 'index/documents.db')), ['old']); assert.ok(existsSync(join(b.data, 'files/devdocs/react', 'long-name/'.repeat(12), 'index.html'))); assert.ok(existsSync(join(b.data, 'files/packages/abc-1.0.tgz')))
  const [a, u] = ['a', 'b'].map(i => read(join(b.data, 'docs', `${i.repeat(16)}.json`)))
  assert.equal(a.state, 'ready', 'the index has it'); assert.equal(a.store, `emberjar-${'a'.repeat(16)}`); assert.deepEqual([u.state, u.whole, u.last], ['waiting', true, 5], 'its file lies elsewhere now')

  for (const [what, spoil] of Object.entries({ 'a changed byte': f => { f[f.length >> 1] ^= 1; return f }, 'a changed end': f => { f[f.length - 1] ^= 1; return f }, 'cut off': f => f.subarray(0, f.length - 5), 'only the head': f => f.subarray(0, 48), 'something added': f => Buffer.concat([f, Buffer.from('more')]) }))
    await t.test(what, () => refuses(b, spoil(Buffer.from(file)), /damaged or was cut off/, { password: 'Grüße 1' }))
  await refuses(b, Buffer.concat([Buffer.from('emberjar-backup\x02'), Buffer.alloc(50)]), /newer Emberjar/, { password: 'x' })
})
test('of a locked file with several pieces none can be left out, moved or taken for the last', async t => {
  const from = fresh(t), b = fresh(t); put(join(from.data, 'files/uploads/noise.zip'), randomBytes(200_000))
  const file = await made(from, { password: 'p' }), head = file.subarray(0, 48), pieces = []
  for (let i = 48; i < file.length; i += 65552) pieces.push(file.subarray(i, i + 65552))
  assert.equal(pieces.length, 4)
  const [p, q, r, s] = pieces
  for (const wrong of [[p, q, r], [q, p, r, s], [p, r, s], [p, p, q, r, s], [p, q, r, s, s]]) await refuses(b, Buffer.concat([head, ...wrong]), /damaged or was cut off/, { password: 'p' })
  assert.equal((await b.take(Readable.from([Buffer.concat([head, ...pieces])]), { password: 'p' })).files, 1)
})

test('databases that are being written to are copied whole, both kinds, also when writers never rest', async t => {
  const from = fresh(t, { steps: [2, 4, WHOLE] }), b = fresh(t), open = {}
  for (const [name, mode] of [['history.db', 'TRUNCATE'], ['index/documents.db', 'WAL']]) {
    mkdirSync(dirname(join(from.data, name)), { recursive: true })
    const db = open[name] = new DatabaseSync(join(from.data, name))
    db.exec(`PRAGMA busy_timeout = 5000; PRAGMA journal_mode = ${mode}; PRAGMA synchronous = OFF; CREATE TABLE a (n INTEGER, fill TEXT); CREATE TABLE b (n INTEGER)`)
  }
  let n = 0, isOn = true
  // Both tables change in one go: a copy that has one without the other is not consistent.
  const write = () => { for (const db of Object.values(open)) { db.exec('BEGIN'); db.prepare('INSERT INTO a VALUES (?, ?)').run(n, 'x'.repeat(2000)); db.prepare('INSERT INTO b VALUES (?)').run(n); db.exec('COMMIT') } n++ }
  for (let i = 0; i < 200; i++) write()
  const writer = (async () => { while (isOn) { write(); await new Promise(r => setImmediate(r)) } })()
  let file; try { file = await made(from, { withDocs: true }) } finally { isOn = false; await writer; for (const db of Object.values(open)) db.close() }
  assert.ok(n > 205, 'it was written to meanwhile')
  await b.take(Readable.from([file])); Backup.finish(b.data)
  for (const name of Object.keys(open)) {
    const db = new DatabaseSync(join(b.data, name)), [x, y] = ['a', 'b'].map(t => db.prepare(`SELECT COUNT(*) AS c, MAX(n) AS m FROM ${t}`).get())
    assert.deepEqual({ ...x }, { ...y }); assert.ok(x.c >= 200); assert.equal(x.c, x.m + 1); db.close()
  }
})
test('the real history survives with its search', async t => {
  const from = fresh(t), b = fresh(t), h = new History({ path: join(from.data, 'history.db') })
  h.db.exec("INSERT INTO said (talk, n, role, at, text) VALUES ('t', 0, 'user', 1, 'a purple elephant')")
  const file = await made(from); h.close()
  await b.take(Readable.from([file])); Backup.finish(b.data)
  const back = new History({ path: join(b.data, 'history.db') }); assert.equal(back.broken, undefined); assert.equal(back.q.with.all('elephant', 5).length, 1); back.close()
})
test('so many pages at a time as every version of Node.js takes: 24.18 still took -1, later ones do not', () => {
  for (const n of [...STEPS, WHOLE]) assert.ok(Number.isInteger(n) && n > 0 && n < 2 ** 31, String(n))
  assert.ok(!/rate: -|, -1\]|\[-1/.test(readFileSync(new URL('../lib/backup.mjs', import.meta.url), 'utf8')))
})
test('docs that were being read while the index was copied are read again after a restore', async t => {
  const from = fresh(t), b = fresh(t), at = i => join(from.data, 'docs', `${i.repeat(16)}.json`)
  base(join(from.data, 'index/documents.db'), 'WAL', 'x')
  for (const [i, d] of Object.entries({ a: {}, b: { state: 'reading', job: 'j', next: 'emberjar-b' }, c: {}, d: {} })) put(at(i), doc(i, d))
  const docs = from.docs.bind(from); let times = 0
  from.docs = () => { if (times++) { put(at('c'), doc('c', { last: 6 })); put(at('e'), doc('e')); rmSync(at('d')) } return docs() }
  const { stream } = await from.make({ withDocs: true }); from.docs = docs
  assert.equal(read(at('b')).state, 'reading', 'the data in use stays as it is')
  await b.take(stream); Backup.finish(b.data)
  const state = Object.fromEntries(readdirSync(join(b.data, 'docs')).map(n => [n[0], read(join(b.data, 'docs', n))]))
  assert.deepEqual(Object.entries(state).map(([k, d]) => k + d.state).sort(), ['aready', 'bwaiting', 'cwaiting', 'ewaiting']); assert.equal(state.b.next, undefined)
})

test('a download that is cut off, a disk that is too full, a damaged database: nothing is left behind', async t => {
  const said = [], b = fresh(t, { log: l => said.push(l) }); filled(b.data)
  const { stream } = await b.make(); assert.equal(leftovers(b.data).length, 1)
  stream.once('data', () => stream.destroy()); await new Promise(r => stream.once('close', r)); for (let i = 0; i < 100 && leftovers(b.data).length; i++) await new Promise(r => setTimeout(r, 20))
  assert.deepEqual(leftovers(b.data), []); assert.match(said.at(-1), /not finished/)
  b.free = () => SPARE + 100; await assert.rejects(b.make(), /too little room to make a backup\. It needs 1 MB for a while, and 1 MB can be used/)
  b.free = () => { throw new Error('unknown') }; assert.equal(b.room(), Infinity)
  put(join(b.data, 'history.db'), Buffer.concat([readFileSync(join(b.data, 'history.db')).subarray(0, 4096), Buffer.alloc(4096, 7)])); await assert.rejects(b.make()); assert.deepEqual(leftovers(b.data), [])
  assert.ok(Backup.prototype.room.call({ data: b.data, free: new Backup({ data: b.data, version: '1.0.0' }).free }) !== Infinity)
})
test('files that change or go while they are read', async t => {
  const b = fresh(t), read = async g => { for await (const _ of g); }
  await read(b.file('x', join(b.data, 'gone'))); await assert.rejects(read(b.file('x', b.data + '\0')))
  put(join(b.data, 'big'), Buffer.alloc(3 * 1024 ** 2))
  const g = b.file('big', join(b.data, 'big')); await g.next(); truncateSync(join(b.data, 'big'), 10); await assert.rejects(read(g), /was changed while/)
  put(join(b.data, 'keys'), 'no folder'); await assert.rejects(made(b)); assert.deepEqual(leftovers(b.data), [])
})
test('links are not followed', async t => {
  const b = fresh(t); put(join(b.data, 'settings.json'), {}); put(join(b.data, '..', 'secret'), 's'); mkdirSync(join(b.data, 'files/uploads'), { recursive: true })
  try { symlinkSync(join(b.data, '..', 'secret'), join(b.data, 'files/uploads/link.txt')) } catch { return t.skip('no links may be made here') }
  assert.deepEqual(names(gunzipSync(await made(b))), [MANIFEST, 'settings.json'])
})

test('hostile and broken archives are refused with a plain sentence, and nothing of them stays', async t => {
  const b = fresh(t, { platform: 'win32' }), zip = (e, first) => gzipSync(tar(e, first)), good = entry('settings.json', '{}')
  put(join(b.data, 'settings.json'), { mark: 'mine' })
  const STRANGE = /does not belong there/, cases = {
    'garbage': [randomBytes(3000), /not a backup/], 'nothing': [Buffer.alloc(0), /not a backup/], 'a short word': [Buffer.from('hi'), /not a backup/],
    'gzip of garbage': [gzipSync(randomBytes(3000)), /not a backup/], 'gzip of little': [gzipSync('x'), /damaged/], 'a torn gzip': [Buffer.concat([Buffer.from([0x1f, 0x8b]), randomBytes(100)]), /damaged/],
    'another tar': [gzipSync(Buffer.concat([good, Buffer.alloc(1024)])), /not a backup/], 'a manifest that is no JSON': [gzipSync(Buffer.concat([entry(MANIFEST, '{'), Buffer.alloc(1024)])), /not a backup/],
    'a manifest that says nothing': [zip([], {}), /not a backup/], 'null': [zip([], null), /not a backup/],
    'a newer version': [zip([], about({ version: '1.0.1' })), /newer Emberjar, 1\.0\.1/], 'a newer format': [zip([], about({ format: 2 })), /newer Emberjar/],
    'up and away': [zip([entry('../evil.json', '{}')]), STRANGE], 'up from within': [zip([entry('files/uploads/../../../x', 'x')]), STRANGE], 'from the root': [zip([entry('/etc/cron.d/x')]), STRANGE],
    'a drive': [zip([entry('C:/x.json')]), STRANGE], 'a drive without a slash': [zip([entry('C:x.json')]), STRANGE], 'backslashes': [zip([entry('files\\..\\..\\x.json')]), STRANGE], 'a stream beside a file': [zip([entry('files/uploads/a.md:x')]), STRANGE],
    'a device': [zip([entry('files/uploads/NUL.txt')]), STRANGE], 'a dot at the end': [zip([entry('files/uploads/a.')]), STRANGE], 'an empty part': [zip([entry('files//uploads/a')]), STRANGE], 'no name': [zip([entry('')]), STRANGE],
    'an unknown folder': [zip([entry('programs/x.exe')]), STRANGE], 'an unknown file': [zip([entry('run.sh')]), STRANGE], 'docs that were not announced': [zip([entry('index/documents.db')]), STRANGE], 'a hidden file': [zip([entry('.bashrc')]), STRANGE], 'a second manifest': [zip([entry(MANIFEST, '{}')]), STRANGE],
    'up by a long name': [zip([entry('x.json', '{}', { long: '24 path=../../evil.json\n' })]), STRANGE],
    'a link': [zip([entry('settings.json', '', { type: '2' })]), /not a plain file/], 'a hard link': [zip([entry('settings.json', '', { type: '1' })]), /not a plain file/], 'a device entry': [zip([entry('settings.json', '', { type: '3' })]), /not a plain file/], 'a folder': [zip([entry('keys', '', { type: '5' })]), /not a plain file/],
    'a link by a long name': [zip([entry('x', '', { type: '2', long: '22 path=settings.json\n' })]), /not a plain file/],
    'other notes': [zip([entry('x', '', { long: '21 linkpath=/etc/pas\n' })]), /does not put into one/], 'notes that are none': [zip([entry('x', '', { long: 'hello' })]), /does not put into one/], 'a size that is none': [zip([entry('x', '', { long: '11 size=ab\n' })]), /damaged/], 'endless notes': [zip([entry('x', '', { long: 'x'.repeat(5000) })]), /damaged/],
    'the same twice': [zip([good, good]), /same name twice/], 'a file and a folder of one name': [zip([entry('files/devdocs/a'), entry('files/devdocs/a/b')], about({ withDocs: true })), /twice|could not be read/],
    'no end': [gzipSync(tar([good]).subarray(0, -1024)), /damaged/], 'more after the end': [gzipSync(Buffer.concat([tar([good]), Buffer.from('more')])), /damaged/], 'a wrong sum': [gzipSync((() => { const x = tar([good]); x[1024] ^= 1; return x })()), /damaged/],
    'JSON that is none': [zip([entry('settings.json', '{')]), /settings\.json in the backup is damaged/], 'a database that is none': [zip([entry('history.db', 'x'.repeat(5000))]), /history\.db in the backup is damaged/],
    'a key with a name that leads away': [zip([entry('keys/abc.json', '{"id":"../../x","role":"admin"}')]), /not what its name says/], 'a key without a role': [zip([entry('keys/abc.json', '{"id":"abc"}')]), /not what its name says/],
    'docs without a name': [zip([entry('docs/abc.json', '{"id":"abc"}')]), /not what its name says/], 'a skill of another name': [zip([entry('skills/abc.json', '{"name":"x"}')]), /not what its name says/], 'a key that is null': [zip([entry('keys/abc.json', 'null')]), /not what its name says/],
  }
  for (const [what, [file, why]] of Object.entries(cases)) await t.test(what, () => refuses(b, file, why))
  assert.deepEqual(readdirSync(b.data), ['settings.json']); assert.equal(read(join(b.data, 'settings.json')).mark, 'mine'); assert.deepEqual(readdirSync(join(b.data, '..')), ['data'])
  // On Linux those are names like any other.
  b.platform = 'linux'; if (process.platform !== 'win32') assert.equal((await b.take(Readable.from([zip([entry('files/uploads/NUL.txt')])]))).files, 1)
})
test('sizes: what is said to be huge is not begun, and what grows huge is stopped', async t => {
  const b = fresh(t, { free: () => SPARE + 20 * 1024 ** 2 }), FULL = /too little room for what is in this backup/
  await refuses(b, gzipSync(Buffer.concat([entry(MANIFEST, JSON.stringify(about())), entry('history.db', 'x', { bytes: 7 * GB })])), FULL)
  await refuses(b, gzipSync(Buffer.concat([entry(MANIFEST, JSON.stringify(about())), heads('history.db', 9 * GB, AT)])), FULL)
  // 60 MB of nothing make 60 kB.
  await refuses(b, gzipSync(tar([entry('files/uploads/a.zip', Buffer.alloc(60 * 1024 ** 2))])), FULL)
  await refuses(b, gzipSync(Buffer.concat([tar([]), Buffer.alloc(60 * 1024 ** 2)])), FULL)
  await refuses(b, gzipSync(tar(Array.from({ length: 6000 }, (_, i) => entry(`files/uploads/${i}.md`, '')))), FULL)
  b.free = () => 100 * GB
  await refuses(b, gzipSync(Buffer.concat([entry(MANIFEST, JSON.stringify(about())), heads('history.db', 9 * GB, AT)])), /damaged or was cut off/)
  await refuses(b, gzipSync(tar([entry('settings.json', Buffer.alloc(65 * 1024 ** 2, ' '))])), /settings\.json in the backup is too large/)
})
test('ordinary tar puts a path into two parts', async t => {
  const b = fresh(t), e = entry('a.md'); e.write('files/uploads', 345); sum(e.subarray(0, 512))
  assert.equal((await b.take(Readable.from([gzipSync(tar([e]))]))).files, 1); assert.ok(existsSync(join(b.data, 'restore/data/files/uploads/a.md')))
})

test('an upload that breaks off, one that is cancelled, one at a time, and one thrown away', async t => {
  const b = fresh(t), from = fresh(t); put(join(from.data, 'files/uploads/noise.zip'), randomBytes(500_000)); const file = await made(from)
  const cut = new PassThrough(); cut.write(file.subarray(0, 300_000)); setTimeout(() => cut.destroy(), 50); await refuses(b, cut, /upload was cut off/)
  const torn = new PassThrough(); torn.write(file.subarray(0, 300_000)); setTimeout(() => torn.destroy(Object.assign(new Error('aborted'), { code: 'ECONNRESET' })), 50); await refuses(b, torn, /upload was cut off/)
  const odd = new PassThrough(); setTimeout(() => odd.destroy(new Error('odd')), 20); await refuses(b, odd, /could not be read in: odd/)
  await refuses(b, Readable.from((async function* () { yield file.subarray(0, 1000); throw Object.assign(new Error('x'), { code: 'ENOSPC' }) })()), /disk is full/)
  const slow = new PassThrough(); slow.write(file.subarray(0, 300_000)); const going = b.take(slow)
  await assert.rejects(b.take(Readable.from([file])), /Another backup is being read/); assert.equal(b.view().staged, null)
  setTimeout(() => b.cancel(), 50); await assert.rejects(going, /restore was cancelled/); assert.deepEqual(leftovers(b.data), [])
  // Whoever sent it can still be told: the stream is left alone.
  const wrong = new PassThrough(); wrong.write(Buffer.alloc(100)); await assert.rejects(b.take(wrong), /not a backup/); assert.equal(wrong.destroyed, false); wrong.destroy(new Error('later')); await new Promise(r => setTimeout(r, 10))
  await b.take(Readable.from([file])); assert.ok(b.view().staged); b.cancel(); assert.equal(b.view().staged, null); assert.deepEqual(leftovers(b.data), []); assert.deepEqual(Backup.finish(b.data), { did: 'nothing' })
  // Cancelled when all has come and is being looked through.
  const late = b.take(Readable.from([file])), check = b.check; b.check = async (...a) => { b.cancel(); return check.apply(b, a) }; await assert.rejects(late, /restore was cancelled/); delete b.check
  // One that failed also ends the one before it.
  await b.take(Readable.from([file])); await refuses(b, Buffer.from('x'), /not a backup/)
})

/** All that is in a folder, so that two can be compared. */
const print = (data, sub = '') => readdirSync(join(data, sub), { withFileTypes: true }).filter(e => sub || !/^(before-restore|restore$|backup-work)/.test(e.name)).sort((a, b) => a.name < b.name ? -1 : 1).flatMap(e => e.isDirectory() ? print(data, join(sub, e.name)) : [join(sub, e.name), readFileSync(join(data, sub, e.name), 'latin1')])
const little = (data, mark) => { put(join(data, 'settings.json'), { mark }); put(join(data, 'keys/abc.json'), { id: 'abc', role: 'admin', mark }); put(join(data, 'history.db'), mark); put(join(data, 'programs/p'), 'p'); if (mark === 'old') { put(join(data, 'index/documents.db'), mark); put(join(data, 'history.db-journal'), 'j') } }
/** One backup that lies ready beside other data. */
function lying(t) { const data = join(folder(t), 'data'); little(data, 'old'); little(join(data, 'restore/data'), 'new'); rmSync(join(data, 'restore/data/programs'), { recursive: true }); put(join(data, 'restore/ready.json'), { version: '1.0.0', at: AT, withDocs: false, files: 3, bytes: 9 }); put(join(data, 'backup-work-x/0.db'), 'x'); put(join(data, 'before-restore-5/x'), 'x'); put(join(data, 'before-restore-4/x'), 'x'); return data }
/** A disk whose power fails at the nth thing done to it, before or in the middle of it. Nothing works after that. */
const failing = (at, isMiddle) => {
  let n = 0, isDead = false
  const dead = () => { throw new Error('no power') }
  return { count: () => n, isDead: () => isDead, disk: Object.fromEntries(Object.entries(DISK).map(([name, work]) => [name, (path, ...more) => {
    if (isDead) dead()
    if (++n === at) {
      isDead = true
      if (isMiddle && name === 'clear') { const f = readdirSync(path).at(-1); if (f) rmSync(join(path, f), { recursive: true }) }
      if (isMiddle && name === 'keep') writeFileSync(path + '.new', '{"wa')
      dead()
    }
    return work(path, ...more)
  }])) }
}
test('a power cut at any step of a restore leaves the old or the new data whole', async t => {
  const whole = {}; for (const mark of ['old', 'new']) { const d = join(folder(t), 'data'); little(d, mark); whole[mark] = print(d) }
  const steps = failing(Infinity), clean = lying(t); Backup.finish(clean, { disk: steps.disk, now: () => AT }); assert.deepEqual(print(clean), whole.new); assert.deepEqual(readdirSync(clean).filter(n => n.startsWith('before')), [`before-restore-${AT}`])
  assert.ok(steps.count() > 15)
  for (const isMiddle of [false, true]) for (let i = 1; i <= steps.count(); i++) {
    const data = lying(t), power = failing(i, isMiddle)
    let ended; try { ended = Backup.finish(data, { disk: power.disk, now: () => AT }) } catch (e) { assert.match(e.message, /stands half way/) }
    assert.ok(power.isDead())
    // Only when it says so may the hub start, and then all is whole at once.
    if (ended) assert.deepEqual(print(data), whole[ended.did === 'restored' ? 'new' : 'old'], `step ${i}`)
    // A second cut while the next start goes on.
    const second = failing(3, isMiddle); try { Backup.finish(data, { disk: second.disk, now: () => AT + 1 }) } catch { /* no power */ }
    Backup.finish(data, { now: () => AT + 2 })
    assert.deepEqual(print(data), whole.new, `step ${i}`); assert.deepEqual(leftovers(data), [])
    const kept = readdirSync(data).filter(n => n.startsWith('before')); assert.equal(kept.length, 1); assert.deepEqual(print(join(data, kept[0])), whole.old.filter((_, k, a) => !a[k - k % 2].startsWith('programs')), `step ${i}`)
  }
})
test('what can not be moved undoes the restore, wherever that shows', async t => {
  const total = failing(Infinity); Backup.finish(lying(t), { disk: total.disk })
  const old = join(folder(t), 'data'); little(old, 'old')
  let undone = 0
  for (let i = 1; i <= total.count(); i++) {
    const data = lying(t), said = []; let n = 0
    const disk = Object.fromEntries(Object.entries(DISK).map(([k, work]) => [k, (...a) => { if (k !== 'sync' && ++n === i) throw new Error('in use'); return work(...a) }])), did = Backup.finish(data, { disk, log: l => said.push(l) })
    if (did.did === 'undone') { undone++; assert.equal(did.why, 'in use'); assert.deepEqual(print(data), print(old)); assert.match(said[0], /all is as it was/); assert.deepEqual(readdirSync(data).filter(n => n.startsWith('before')), ['before-restore-5']) }
    else if (said.length > 1) assert.match(said[1], /could not be deleted: in use/)
    assert.deepEqual(Backup.finish(data), { did: 'nothing' }); assert.deepEqual(leftovers(data), [])
  }
  assert.ok(undone > 10)
})
test('finish with nothing to do, with half a restore, and with a clock that was set back', t => {
  assert.deepEqual(Backup.finish(join(folder(t), 'none')), { did: 'nothing' })
  const data = lying(t); rmSync(join(data, 'restore/ready.json')); assert.deepEqual(Backup.finish(data), { did: 'nothing' }); assert.equal(read(join(data, 'settings.json')).mark, 'old'); assert.deepEqual(leftovers(data), []); assert.ok(existsSync(join(data, 'before-restore-5')))
  const empty = lying(t); rmSync(join(empty, 'restore/data'), { recursive: true }); assert.deepEqual(Backup.finish(empty), { did: 'nothing' }); assert.equal(read(join(empty, 'settings.json')).mark, 'old')
  const back = lying(t); assert.equal(Backup.finish(back, { now: () => 1 }).before, 'before-restore-6'); assert.deepEqual(readdirSync(back).filter(n => n.startsWith('before')), ['before-restore-6'])
})

test('memory stays small with 200 MB', async t => {
  const from = fresh(t), b = fresh(t), size = 200 * 1024 ** 2, file = join(folder(t), 'b.tar.gz')
  mkdirSync(join(from.data, 'files/uploads'), { recursive: true }); writeFileSync(join(from.data, 'files/uploads/zero.zip'), ''); truncateSync(join(from.data, 'files/uploads/zero.zip'), size)
  let most = 0; const start = process.memoryUsage().rss, clock = setInterval(() => { most = Math.max(most, process.memoryUsage().rss - start) }, 10)
  await pipeline((await from.make()).stream, createWriteStream(file)); await b.take(createReadStream(file)); clearInterval(clock)
  assert.equal(statSync(join(b.data, 'restore/data/files/uploads/zero.zip')).size, size); t.diagnostic(`${Math.round(most / 1024 ** 2)} MB more at most`); assert.ok(most < 150 * 1024 ** 2, `${most} bytes`)
})
test('a slow reader is waited for', async t => {
  const b = fresh(t); put(join(b.data, 'files/uploads/noise.zip'), randomBytes(20 * 1024 ** 2)); let given = 0
  const tarOf = b.tar.bind(b); b.tar = async function* (o) { for await (const p of tarOf(o)) { given += p.length; yield p } }
  const { stream } = await b.make(); let got = 0; stream.once('data', () => stream.pause()); await new Promise(r => setTimeout(r, 300)); assert.ok(given < 5 * 1024 ** 2, `${given} bytes were read ahead`)
  await pipeline(stream, new Writable({ write(p, _, done) { got += p.length; done() } })); assert.ok(got > 15 * 1024 ** 2)
})

test('all that a running hub keeps is either in a backup or left out on purpose', async t => {
  const h = await hub(t); h.keys.makeCode(); await h.ask('PUT', '/api/settings', { webLog: true })
  const out = ['codes', 'programs', 'index', 'docs', 'files'], b = new Backup({ data: h.data, version: h.version }), inside = names(gunzipSync(await made(b)))
  const missing = readdirSync(h.data).filter(n => !out.includes(n) && !n.startsWith('.') && !/-(journal|wal|shm)$/.test(n) && !inside.some(i => i === n || i.startsWith(n + '/')))
  assert.deepEqual(missing, [], 'something new lies in the data folder: say in lib/backup.mjs whether it belongs in a backup')
  assert.ok(inside.includes('tasks.db') && inside.includes('history.db') && inside.includes('usage.db') && inside.includes('settings.json'))
  assert.equal(belongs('https-cert.json'), true)
})
test('one that nobody said yes to is forgotten at the next start, so that an update restores nothing', () => {
  // Not confirmed.
  const t = { after: f => ends.push(f) }, ends = []
  try {
    const no = lying(t), said = []; assert.deepEqual(Backup.start(no, { log: l => said.push(l) }), { did: 'nothing' }); assert.equal(read(join(no, 'settings.json')).mark, 'old'); assert.deepEqual(leftovers(no), []); assert.match(said[0], /not confirmed/)
    const yes = lying(t); new Backup({ data: yes, version: '1.0.0' }).confirm(); assert.equal(Backup.start(yes, { now: () => AT }).did, 'restored'); assert.equal(read(join(yes, 'settings.json')).mark, 'new')
    assert.throws(() => new Backup({ data: yes, version: '1.0.0' }).confirm(), /no backup to restore/)
    // One that a power cut stopped half way goes on.
    const half = lying(t); put(join(half, 'restore/going.json'), JSON.stringify({ way: 'out', before: 'before-restore-9' })); assert.equal(Backup.start(half, { now: () => AT }).did, 'restored')
  } finally { for (const f of ends) f() }
})
