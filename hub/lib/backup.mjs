// A backup of all that the hub keeps, as one file to download, and the way back from it.
//
// The file is an ordinary .tar.gz: first emberjar-backup.json, which tells what it is, then the files of the data folder under their own names.
// With a password that .tar.gz is locked as a whole:
//   16 bytes  "emberjar-backup" and the number of this format, 1
//   16 bytes  salt        scrypt(password in NFKC, salt, N 2^17, r 8, p 1) gives 48 bytes: the key (32) and the check (16)
//   16 bytes  check       tells a wrong password from a damaged file. Trying passwords on it is as slow as on the rest.
//   then pieces, each 65536 bytes under AES-256-GCM and its tag of 16 bytes. The last piece may be shorter.
//   The nonce of a piece is its number (11 bytes) and 1 for the last piece, else 0 (1 byte). The 48 bytes above are authenticated with each.
//   So a piece that is changed, left out, moved or cut off fits no more, and nothing of a piece is used before its tag was found good.
//
// In the data folder:  backup-work-*  copies while a backup is made      restore/  a backup that was read in: data/, ready.json, going.json
//                      before-restore-<time>  what was there before the last restore
import { closeSync, fsyncSync, mkdirSync, openSync, renameSync, rmdirSync, rmSync, statfsSync, unlinkSync, writeFileSync } from 'node:fs'
import { mkdir, open, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { createCipheriv, createDecipheriv, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { dirname, join, sep } from 'node:path'
import { PassThrough, pipeline as flow, Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { backup, DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { Worker } from 'node:worker_threads'
import { createGunzip, createGzip } from 'node:zlib'
import { listFiles, listJson, readJson } from './files.mjs'
import { isNewer } from './update.mjs'

export const FORMAT = 1, MANIFEST = 'emberjar-backup.json'
const MAGIC = Buffer.from(`emberjar-backup\x01`, 'latin1'), HEAD = 48, PIECE = 65536, TAG = 16
const MB = 1024 ** 2, BLOCK = 512, SMALL = MB, GULP = 256 * 1024
// So much stays free, so that the hub can go on writing.
export const SPARE = 200 * MB
// Each is read into memory to be checked. A full vault has some 45 MB.
const LARGEST_JSON = 64 * MB
const WORK = 'backup-work-', STAGED = 'restore', BEFORE = /^before-restore-(\d{1,16})$/
const EMPTY = Buffer.alloc(0)

/** Something the person is told as it stands. */
class NotSo extends Error {}
const TORN = 'The backup is damaged or was cut off.', NOT_OURS = 'This is not a backup of Emberjar.'
const must = (is, words) => { if (!is) throw new NotSo(words) }
const size = n => n >= 1024 * MB ? `${(n / 1024 / MB).toFixed(1)} GB` : `${Math.ceil(n / MB)} MB`
const shown = path => JSON.stringify(String(path).slice(0, 100))
/** In plain words what went wrong while a backup was read in. */
function plain(e) {
  // Of several errors at once the one that says it plainly.
  const told = [e, e.cause, ...(e.errors ?? [])].find(x => x instanceof NotSo)
  if (told) return told
  const words = /^(Z_|ERR_.*BUFFER)/.test(e.code) ? TORN : ['ERR_STREAM_PREMATURE_CLOSE', 'ECONNRESET'].includes(e.code) ? 'The upload was cut off.'
    : e.code === 'ENOSPC' ? 'The disk is full.' : ['EEXIST', 'ENOTDIR'].includes(e.code) ? 'The backup holds the same name twice.' : `The backup could not be read in: ${e.message}`
  return new NotSo(words, { cause: e })
}

// What belongs in a backup. The same list says what may come out of one. Left out are programs/ (fetched again), codes/ (good for a quarter of
// an hour), what begins with a dot (npm's own, as this folder is also the service's home), damaged databases put aside, and all that is half done.
const KEPT = [/^[\w-]+\.(?:db|json)$/, /^engine\.yaml$/, /^(?:keys|docs|skills)\/[\w-]+\.json$/, /^files\/uploads\/[^/]+$/]
const DOCS = [/^index\/[\w-]+\.db$/, /^files\/packages\/[^/]+$/, /^files\/devdocs\/.+$/]
const FOLDERS = ['', 'keys', 'skills', 'files/uploads'], DOCS_FOLDERS = ['files/packages', 'files/devdocs']
/** Whether a file of the data folder, named with slashes, goes into a backup. */
export const belongs = (path, withDocs = false) => path.length <= 500 && path !== MANIFEST && !/\.(?:part|new)$/.test(path)
  && path.split('/').every(p => /^[\w.~@+-]+$/.test(p) && p !== '.' && p !== '..') && (withDocs ? [...KEPT, ...DOCS] : KEPT).some(k => k.test(path))
// Names that Windows takes for a device, or changes.
const ODD = /(?:^|\/)(?:con|prn|aux|nul|com\d|lpt\d)(?:\.[^/]*)?(?:\/|$)|\.(?:\/|$)/i
const isData = path => path.endsWith('.json') && !path.startsWith('files/')

// ---- tar

const padding = n => (BLOCK - n % BLOCK) % BLOCK
function block(name, bytes, at, type) {
  const b = Buffer.alloc(BLOCK), put = (s, i) => b.write(s, i, 'latin1'), octal = (n, digits) => n.toString(8).padStart(digits, '0') + '\0'
  put(name.slice(0, 100), 0); put(octal(0o600, 7), 100); put(octal(0, 7), 108); put(octal(0, 7), 116)
  // Eight gigabytes do not fit in. The record before it has the right size then.
  put(octal(bytes < 8 ** 11 ? bytes : 0, 11), 124); put(octal(Math.max(0, Math.floor(at / 1000)), 11), 136)
  put(' '.repeat(8), 148); put(type, 156); put('ustar\x0000', 257)
  put(b.reduce((a, c) => a + c, 0).toString(8).padStart(6, '0') + '\0 ', 148)
  return b
}
function record(key, value) {
  const rest = ` ${key}=${value}\n`
  let n = rest.length
  while (n !== rest.length + String(n).length) n = rest.length + String(n).length
  return n + rest
}
/** What stands before the bytes of a file. */
export function heads(name, bytes, at) {
  const more = (name.length > 100 ? record('path', name) : '') + (bytes >= 8 ** 11 ? record('size', bytes) : '')
  return Buffer.concat([...(more ? [block('more', more.length, at, 'x'), Buffer.from(more), Buffer.alloc(padding(more.length))] : []), block(name, bytes, at, '0')])
}
const whole = (name, body, at) => Buffer.concat([heads(name, body.length, at), body, Buffer.alloc(padding(body.length))])

function parse(b) {
  const text = (i, n) => { const s = b.toString('latin1', i, i + n); return s.includes('\0') ? s.slice(0, s.indexOf('\0')) : s }
  const number = (i, n) => { const s = text(i, n).trim(); return /^[0-7]{1,12}$/.test(s) ? parseInt(s, 8) : NaN }
  const sum = b.reduce((a, c, i) => a + (i >= 148 && i < 156 ? 32 : c), 0), bytes = number(124, 12)
  must(sum === number(148, 8) && text(257, 5) === 'ustar' && !Number.isNaN(bytes), TORN)
  const before = text(345, 155)
  return { name: (before && before + '/') + text(0, 100), bytes, type: text(156, 1) || '0' }
}
function records(body) {
  const out = {}
  for (let i = 0; i < body.length;) {
    const n = Number(/^\d{1,5}(?= )/.exec(body.toString('latin1', i, i + 6))?.[0] ?? 0), m = /^\d+ (path|size)=([^\n]+)\n$/.exec(body.toString('latin1', i, i + n))
    must(m, 'The backup holds something that Emberjar does not put into one.')
    out[m[1]] = m[2]; i += n
  }
  if (out.size !== undefined) { out.size = /^\d{1,15}$/.test(out.size) ? Number(out.size) : NaN; must(!Number.isNaN(out.size), TORN) }
  return out
}

/** Hands out a stream in portions, and stops once more came than there is room for. */
class Portions {
  constructor(from, room) { this.from = from[Symbol.asyncIterator](); this.room = room; this.have = EMPTY }
  spend(n) { must((this.room -= n) >= 0, 'The disk has too little room for what is in this backup.') }
  async next() { const { done, value } = await this.from.next(); if (done) return false; this.spend(value.length); this.have = value; return true }
  async *part(n) {
    while (n > 0) {
      if (!this.have.length && !await this.next()) throw new NotSo(TORN)
      const p = this.have.subarray(0, n)
      this.have = this.have.subarray(p.length); n -= p.length
      yield p
    }
  }
  async take(n) { const all = []; for await (const p of this.part(n)) all.push(p); return Buffer.concat(all) }
}

// ---- the lock

const NONCE = (n, isLast) => { const b = Buffer.alloc(12); b.writeBigUInt64BE(BigInt(n), 3); b[11] = isLast ? 1 : 0; return b }
async function unlockKey(password, salt) {
  const k = await promisify(scrypt)(password.normalize('NFKC'), salt, 48, { N: 2 ** 17, r: 8, p: 1, maxmem: 160 * MB })
  return { key: k.subarray(0, 32), check: k.subarray(32) }
}
async function* lock(from, password) {
  const salt = randomBytes(16), { key, check } = await unlockKey(password, salt), head = Buffer.concat([MAGIC, salt, check])
  const shut = (piece, n, isLast) => { const c = createCipheriv('aes-256-gcm', key, NONCE(n, isLast)).setAAD(head); return Buffer.concat([c.update(piece), c.final(), c.getAuthTag()]) }
  yield head
  let have = EMPTY, n = 0
  for await (const p of from) {
    have = Buffer.concat([have, p])
    // Only once more has come it is sure that this piece is not the last.
    while (have.length > PIECE) { yield shut(have.subarray(0, PIECE), n++, false); have = have.subarray(PIECE) }
  }
  yield shut(have, n, true)
}
/**
 * The pieces of an upload, until it ends or the signal comes, also while nothing arrives. The upload itself is not torn down with the first
 * thing that is wrong: whoever sent it has to be told.
 */
async function* arriving(from, signal) {
  const pieces = (from.iterator?.({ destroyOnReturn: false }) ?? from)[Symbol.asyncIterator]()
  try {
    for (;;) {
      signal.throwIfAborted()
      const { done, value } = await new Promise((yes, no) => {
        const stop = () => no(signal.reason)
        signal.addEventListener('abort', stop, { once: true })
        pieces.next().then(yes, no).finally(() => signal.removeEventListener('abort', stop))
      })
      if (done) return
      yield value
    }
  // Not waited for: it would be until the next piece comes.
  } finally { pieces.return?.().catch(() => {}) }
}
/** The .tar.gz in an uploaded file, whether it is locked or not. */
async function* unlock(from, password) {
  let have = EMPTY, n = 0, key = null, head = null, isOpen = false
  const show = (piece, isLast) => {
    must(piece.length >= TAG, TORN)
    const d = createDecipheriv('aes-256-gcm', key, NONCE(n++, isLast), { authTagLength: TAG }).setAAD(head).setAuthTag(piece.subarray(-TAG)), out = d.update(piece.subarray(0, -TAG))
    try { d.final() } catch { throw new NotSo(TORN) }
    return out
  }
  const begin = async () => {
    if (have[0] === 0x1f && have[1] === 0x8b) { isOpen = true; return }
    must(have.length >= HEAD && have.subarray(0, 15).equals(MAGIC.subarray(0, 15)), NOT_OURS)
    must(have[15] === MAGIC[15], 'This backup was made by a newer Emberjar. Update this one first.')
    must(password, 'This backup has a password. Type it in.')
    head = Buffer.from(have.subarray(0, HEAD)); have = have.subarray(HEAD)
    const k = await unlockKey(password, head.subarray(16, 32))
    must(timingSafeEqual(k.check, head.subarray(32)), 'That is not the password of this backup.')
    key = k.key
  }
  for await (const p of from) {
    have = Buffer.concat([have, p])
    if (!isOpen && !key) { if (have.length < HEAD) continue; await begin() }
    if (isOpen) { yield have; have = EMPTY; continue }
    while (have.length > PIECE + TAG) { yield show(have.subarray(0, PIECE + TAG), false); have = have.subarray(PIECE + TAG) }
  }
  if (!isOpen && !key) await begin()
  if (isOpen) yield have; else yield show(have, true)
}

// ---- databases

// Beside the hub's own work: with a large database it takes a while, in which the hub would stand still.
const LOOK = `const { workerData, parentPort } = require('node:worker_threads'), { DatabaseSync } = require('node:sqlite')
let said
try {
  const db = new DatabaseSync(new URL(workerData), { readOnly: true })
  try { db.exec('PRAGMA trusted_schema = OFF; PRAGMA cell_size_check = ON'); said = db.prepare('PRAGMA quick_check(1)').get().quick_check } finally { db.close() }
} catch (e) { said = e.message }
parentPort.postMessage(said)`
/** Whether a database that nobody writes to is sound. */
const isSound = path => new Promise((yes, no) => { new Worker(LOOK, { eval: true, workerData: `${pathToFileURL(path).href}?immutable=1` }).once('message', said => yes(said === 'ok')).once('error', no) })

// All that is left in one step. SQLite itself takes -1 for that, but newer versions of Node.js refuse it.
export const WHOLE = 2 ** 31 - 1, STEPS = [4000, 40_000, WHOLE]

/** Copies a database that others write to. `steps`: so many pages at a time, and what to go on with when writers keep coming between. */
async function copy(from, to, steps) {
  // Not for reading only: after a crash whoever opens a database has to put it right first. It is never made anew where it is gone.
  const db = new DatabaseSync(new URL(`${pathToFileURL(from).href}?mode=rw`), { timeout: 5000 })
  try {
    // With a log beside it (WAL) a reader is in nobody's way, and one step sees one state. Else a step keeps writers waiting, so it has to be
    // short, but each write between two steps makes the copy begin anew. After some such the steps get larger, and at last it is a single one.
    const all = db.prepare('PRAGMA journal_mode').get().journal_mode === 'wal' ? [WHOLE] : steps
    for (const [i, rate] of all.entries()) {
      let left = Infinity, again = 0
      const isLast = i === all.length - 1, tired = new Error('others keep writing')
      try { return await backup(db, to, { rate, progress: p => { if (p.remainingPages >= left && ++again >= 3 && !isLast) throw tired; left = p.remainingPages } }) }
      catch (e) { if (e !== tired) throw e; rmSync(to, { force: true }) }
    }
  } finally { db.close() }
}

// ---- the docs

/**
 * Puts docs into the line to be read from the start, as the engine has nothing of them, or something half done. Docs.tick begins those that
 * are `waiting`, `whole` makes it read all, and `later` lets what somebody adds meanwhile go first. Without `last` no search counts on them.
 */
function again(doc, isGone) {
  // What the last reading left behind, and without the index also under which names the engine had it.
  const { got: _g, cuts: _c, tried: _t, next: _n, thin: _h, ...rest } = doc, { store: _s, drop: _d, fresh: _f, ...bare } = rest
  return { ...(isGone ? { ...bare, last: null } : rest), state: 'waiting', whole: true, later: true, job: '', error: '' }
}
const rootOf = data => pathToFileURL(join(data, 'files') + sep).href

// ---- what finish does on the disk, one by one, so that a test can let the power fail at each

function sync(at) { let f; try { f = openSync(at, 'r'); fsyncSync(f) } catch { /* Windows can not do that with a folder */ } finally { if (f !== undefined) closeSync(f) } }
function keep(path, value) {
  const f = openSync(path + '.new', 'w', 0o600)
  try { writeFileSync(f, JSON.stringify(value)); fsyncSync(f) } finally { closeSync(f) }
  renameSync(path + '.new', path); sync(dirname(path))
}
const clear = path => rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
export const DISK = { move: renameSync, keep, clear, sync, unlink: unlinkSync, mkdir: path => mkdirSync(path, { recursive: true, mode: 0o700 }) }
const times = data => listFiles(data).map(n => BEFORE.exec(n)).filter(Boolean).map(m => Number(m[1])).sort((a, b) => b - a)

export class Backup {
  // free: the bytes left on the disk. steps: see copy.
  constructor({ data, version, now = Date.now, log = () => {}, free = at => { const d = statfsSync(at); return d.bavail * d.bsize }, platform = process.platform, steps = STEPS }) {
    Object.assign(this, { data, version, now, log, free, platform, steps, reading: null })
  }
  /** Not every place tells how full it is. */
  room() { try { return this.free(this.data) - SPARE } catch { return Infinity } }

  /**
   * One file with all that is worth keeping. When it returns, the copies of the databases are made and good; the rest is read while the stream
   * is. The stream has to be read to its end or destroyed (pipeline does that), as only then the copies are taken away.
   */
  async make({ password = '', withDocs = false } = {}) {
    const at = this.now(), work = join(this.data, WORK + randomBytes(6).toString('hex'))
    const bases = [...listFiles(this.data), ...(withDocs ? listFiles(join(this.data, 'index')).map(n => `index/${n}`) : [])].filter(n => n.endsWith('.db') && belongs(n, withDocs))
    const copies = []
    let docs
    try {
      let need = 0
      for (const n of bases) for (const end of ['', '-wal']) need += (await stat(join(this.data, n + end)).catch(() => null))?.size ?? 0
      const room = this.room()
      must(need <= room, `The disk has too little room to make a backup. It needs ${size(need)} for a while, and ${size(Math.max(0, room))} can be used.`)
      const before = this.docs()
      await mkdir(work, { mode: 0o700 })
      for (const [i, name] of bases.entries()) {
        const to = join(work, `${i}.db`)
        await copy(join(this.data, name), to, this.steps)
        must(await isSound(to), `${name} is damaged, so no good backup can be made of it.`)
        copies.push({ name, from: to })
      }
      // What the list says and what the index has must fit together. Whatever was being read while the index was copied is read again.
      docs = [...this.docs().values()].map(d => { const b = before.get(d.id); return withDocs && (!b || [b, d].some(x => x.state === 'reading') || b.last !== d.last) ? again(d) : d })
    } catch (e) { clear(work); this.log(`No backup was made: ${e.message}`); throw e }
    const out = new PassThrough(), end = e => { clear(work); if (e) this.log(`The backup was not finished: ${e.message}`) }
    const parts = [Readable.from(this.tar({ at, withDocs, copies, docs }), { objectMode: false }), createGzip({ chunkSize: GULP })]
    flow(...parts, ...(password ? [from => lock(from, password)] : []), out, end)
    return { name: `emberjar-backup-${new Date(at).toISOString().slice(0, 10)}.tar.gz${password ? '.enc' : ''}`, stream: out }
  }
  docs() { return new Map(listJson(join(this.data, 'docs')).filter(d => belongs(`docs/${d.id}.json`)).map(d => [d.id, d])) }

  async *tar({ at, withDocs, copies, docs }) {
    const json = v => Buffer.from(JSON.stringify(v, null, 1))
    // Where the files lay is needed because the index names them by their full address.
    yield whole(MANIFEST, json({ format: FORMAT, version: this.version, at, withDocs, root: rootOf(this.data), databases: copies.map(c => c.name) }), at)
    for (const d of docs) yield whole(`docs/${d.id}.json`, json(d), at)
    for (const f of withDocs ? [...FOLDERS, ...DOCS_FOLDERS] : FOLDERS) yield* this.folder(f, withDocs)
    for (const c of copies) yield* this.file(c.name, c.from)
    yield Buffer.alloc(2 * BLOCK)
  }
  async *folder(name, withDocs) {
    for (const e of await readdir(join(this.data, name), { withFileTypes: true }).catch(e => { if (e.code === 'ENOENT') return []; throw e })) {
      const path = name ? `${name}/${e.name}` : e.name
      if (e.isDirectory()) { if (path.startsWith('files/devdocs/')) yield* this.folder(path, withDocs) }
      // Never opened here: to close a database's file would take away the locks that the hub has on it.
      else if (e.isFile() && belongs(path, withDocs) && !path.endsWith('.db')) yield* this.file(path, join(this.data, path))
    }
  }
  async *file(name, from) {
    let f
    // Deleted meanwhile.
    try { f = await open(from, 'r') } catch (e) { if (e.code === 'ENOENT') return; throw e }
    try {
      const { size: bytes, mtimeMs } = await f.stat()
      if (bytes <= SMALL) { yield whole(name, await f.readFile(), mtimeMs); return }
      yield heads(name, bytes, mtimeMs)
      for (let left = bytes; left > 0;) {
        const { bytesRead, buffer } = await f.read(Buffer.allocUnsafe(Math.min(GULP, left)))
        if (!bytesRead) throw new Error(`${name} was changed while it was copied.`)
        left -= bytesRead
        yield buffer.subarray(0, bytesRead)
      }
      if (padding(bytes)) yield Buffer.alloc(padding(bytes))
    } finally { await f.close() }
  }

  /**
   * Reads an uploaded backup in and checks all of it. Then it lies ready, and the next start puts it in place; the data in use is not touched.
   * One that was read in before goes. What is left of the stream after an error is not read.
   */
  async take(stream, { password = '' } = {}) {
    if (this.reading) throw new NotSo('Another backup is being read in right now.')
    const { signal } = this.reading = new AbortController(), box = join(this.data, STAGED), inside = join(box, 'data')
    // An upload that breaks off after this gave up is nobody's concern any more.
    stream.on?.('error', () => {})
    let work = null
    try {
      clear(box)
      await mkdir(inside, { recursive: true, mode: 0o700 })
      await pipeline(unlock(arriving(stream, signal), password), createGunzip({ chunkSize: GULP }), from => work = this.unpack(from, inside), { signal })
      const { about, paths, bytes } = await work
      await this.check(inside, about, paths, signal)
      signal.throwIfAborted()
      const ready = { version: about.version, at: about.at, withDocs: about.withDocs, files: paths.length, bytes }
      keep(join(box, 'ready.json'), ready)
      return ready
    } catch (e) {
      // It may still have a file open.
      await work?.catch(() => {})
      clear(box)
      const told = plain(e)
      this.log(`A backup was not taken: ${told.message}`)
      throw told
    } finally { this.reading = null }
  }

  async unpack(from, inside) {
    const r = new Portions(from, this.room()), paths = []
    let about = null, bytes = 0
    for (;;) {
      const b = await r.take(BLOCK)
      if (about && b.every(c => c === 0)) break
      let h
      try { h = parse(b) } catch (e) { throw about ? e : new NotSo(NOT_OURS) }
      if (!about) { must(h.name === MANIFEST && h.type === '0' && h.bytes <= SMALL, NOT_OURS); about = this.manifest(await r.take(h.bytes)); await r.take(padding(h.bytes)); continue }
      if (h.type === 'x') {
        must(h.bytes <= 4096, TORN)
        const more = records(await r.take(h.bytes))
        await r.take(padding(h.bytes))
        h = parse(await r.take(BLOCK))
        h = { type: h.type, name: more.path ?? h.name, bytes: more.size ?? h.bytes }
      }
      must(h.type === '0', `The backup holds something that is not a plain file: ${shown(h.name)}`)
      must(belongs(h.name, about.withDocs) && !(this.platform === 'win32' && ODD.test(h.name)), `The backup holds a file that does not belong there: ${shown(h.name)}`)
      // Said to be larger than there is room for: not even begun. A small file takes a whole block of the disk.
      must(h.bytes <= r.room + r.have.length, 'The disk has too little room for what is in this backup.')
      r.spend(h.bytes % 4096 || !h.bytes ? 4096 - h.bytes % 4096 : 0)
      const to = join(inside, ...h.name.split('/'))
      await mkdir(dirname(to), { recursive: true, mode: 0o700 })
      const f = await open(to, 'wx', 0o600)
      try { for await (const p of r.part(h.bytes)) await f.writeFile(p) } finally { await f.close() }
      await r.take(padding(h.bytes))
      paths.push(h.name); bytes += h.bytes
    }
    // To the very end, as only there it shows whether all has come.
    do must(r.have.every(c => c === 0), TORN); while (await r.next())
    return { about, paths, bytes }
  }
  manifest(body) {
    let m; try { m = JSON.parse(body) } catch { throw new NotSo(NOT_OURS) }
    must(Number.isInteger(m?.format) && /^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(m.version) && Number.isSafeInteger(m.at) && typeof m.withDocs === 'boolean', NOT_OURS)
    must(m.format <= FORMAT && !isNewer(m.version, this.version), `This backup was made by a newer Emberjar, ${m.version}. Update this one first.`)
    return m
  }

  /** Looks into what was unpacked, and makes the docs ready to be read again where that is needed. */
  async check(inside, about, paths, signal) {
    const isMoved = about.root !== rootOf(this.data)
    for (const path of paths) {
      signal.throwIfAborted()
      const at = join(inside, path)
      if (path.endsWith('.db') && !path.startsWith('files/')) must(await isSound(at), `The database ${path} in the backup is damaged.`)
      if (!isData(path)) continue
      must((await stat(at)).size <= LARGEST_JSON, `The file ${path} in the backup is too large.`)
      let v; try { v = JSON.parse(await readFile(at, 'utf8')) } catch { throw new NotSo(`The file ${path} in the backup is damaged.`) }
      const [folder, name] = path.slice(0, -5).split('/')
      if (!name) continue
      // The hub makes the path of a file from what stands in it, and would not start with a list that it can not sort.
      const isRight = v && (folder === 'skills' ? v.name === name : v.id === name && (folder === 'keys' ? typeof v.role === 'string' : typeof v.library === 'string' && typeof v.version === 'string'))
      must(isRight, `The file ${path} in the backup is not what its name says.`)
      if (folder !== 'docs') continue
      // Without the index nothing of any is there. One that never came to an end and failed stays as it is.
      if (!about.withDocs) { if (v.last !== null || v.state !== 'failed') await writeFile(at, JSON.stringify(again(v, true), null, 1)) }
      // The index knows these by where their files lay on the other server.
      else if (isMoved && ['npm', 'pypi', 'devdocs', 'upload'].includes(v.kind)) await writeFile(at, JSON.stringify(again(v), null, 1))
    }
    // On the disk for good before anything says that it is ready.
    const folders = new Set([inside])
    for (const path of paths) {
      signal.throwIfAborted()
      const f = await open(join(inside, path), 'r+')
      try { await f.sync() } finally { await f.close() }
      for (let d = dirname(path); d !== '.'; d = dirname(d)) folders.add(join(inside, d))
    }
    for (const d of folders) sync(d)
  }

  /** Throws away what was read in, or stops the reading: then take() ends with an error. */
  cancel() {
    if (this.reading) return this.reading.abort(new NotSo('The restore was cancelled.'))
    clear(join(this.data, STAGED, 'ready.json')); clear(join(this.data, STAGED))
  }
  /** Only after this does the next start put it in place: a restart for an update must not do it. */
  confirm() { must(this.view().staged, 'There is no backup to restore.'); keep(join(this.data, STAGED, 'yes.json'), {}) }
  view() { return { staged: this.reading ? null : readJson(join(this.data, STAGED, 'ready.json')), previous: times(this.data)[0] ?? null } }

  /** At the start: what the person said yes to is put in place, and what they did not is forgotten. */
  static start(data, more = {}) {
    const box = join(data, STAGED)
    if (readJson(join(box, 'ready.json')) && !readJson(join(box, 'yes.json')) && !readJson(join(box, 'going.json'))) { clear(join(box, 'ready.json')); more.log?.('A backup that was read in but not confirmed was forgotten.') }
    return Backup.finish(data, more)
  }
  /**
   * Puts a backup that lies ready in the place of the data. To be called at the start, before anything opens the data. Each step is a rename,
   * and going.json tells which way they go:  out  all that is in the data folder is old and moves to before-restore-<time>
   *                                          in   all that is there is new, and the rest of it follows from restore/data
   * So after a power cut the next start goes on where this one ended. What can't be moved undoes the whole. Throws only when that fails too:
   * then the hub must not start, as its data is in two places. The next start tries again.
   */
  static finish(data, { log = () => {}, now = Date.now, disk = DISK } = {}) {
    const box = join(data, STAGED), inside = join(box, 'data'), mark = join(box, 'ready.json'), notes = join(box, 'going.json')
    // Programs are fetched again if they are missing, but they are no data: they stay. So does what belongs to npm or to the disk itself.
    const movable = () => listFiles(data).filter(n => !(n === STAGED || n === 'programs' || n === 'lost+found' || n.startsWith('.') || n.startsWith(WORK) || BEFORE.test(n)))
    const move = (names, from, to) => { for (const n of names) disk.move(join(from, n), join(to, n)); disk.sync(to); disk.sync(from) }
    const drop = () => { disk.unlink(mark); disk.sync(box) }
    const ready = readJson(mark)
    let going = readJson(notes), did = { did: 'nothing' }
    if (ready && (going || listFiles(inside).length)) {
      // Never older than one that is there, also after the clock was set back.
      going ??= { way: 'out', before: `before-restore-${Math.max(now(), (times(data)[0] ?? 0) + 1)}` }
      const before = join(data, going.before)
      try {
        if (going.way === 'out') {
          disk.keep(notes, going)
          disk.mkdir(before)
          move(movable(), data, before)
          disk.keep(notes, going = { ...going, way: 'in' })
        }
        move(listFiles(inside), inside, data)
        drop()
        did = { did: 'restored', ...ready, before: going.before }
        log(`The backup of ${new Date(ready.at).toISOString()} was restored. What was here before is in ${going.before}.`)
      } catch (e) {
        try {
          if (going.way === 'in') { move(movable(), data, inside); disk.keep(notes, going = { ...going, way: 'out' }) }
          move(listFiles(before), before, data)
          drop()
        } catch (e2) { throw new Error(`A restore stands half way, and the next start tries to go on: ${e2.message}`, { cause: e }) }
        did = { did: 'undone', why: e.message }
        log(`The backup could not be restored, so all is as it was: ${e.message}`)
      }
    }
    // Tidying up. What can't be deleted now is deleted at another start.
    const tidy = (work, path) => { try { work(path) } catch (e) { log(`${path} could not be deleted: ${e.message}`) } }
    for (const n of listFiles(data)) if (n === STAGED || n.startsWith(WORK)) tidy(disk.clear, join(data, n))
    // An empty one is left of a restore that was undone, and must not count as the newest.
    for (const t of times(data)) try { rmdirSync(join(data, `before-restore-${t}`)) } catch { /* not empty */ }
    const last = did.before ?? `before-restore-${times(data)[0]}`
    for (const t of times(data)) if (`before-restore-${t}` !== last) tidy(disk.clear, join(data, `before-restore-${t}`))
    return did
  }
}
