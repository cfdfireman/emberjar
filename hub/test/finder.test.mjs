import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { Finder, matchOf } from '../lib/finder.mjs'
import { folder } from './kit.mjs'

test('a question in the words of the index', () => {
  assert.equal(matchOf('how to use the "hooks" - ?'), '"how to use the hooks" OR "how" OR "use" OR "hooks"')
  assert.deepEqual([matchOf('is it'), matchOf('Array.map'), matchOf(' "" ?! ')], ['"is it" OR "is" OR "it"', '"Array.map"', ''])
})
test('it names the libraries with the best passages, while the engine writes, and says nothing where it can not look', async t => {
  const at = folder(t), path = join(at, 'documents.db'), said = [], finder = new Finder({ path, log: m => said.push(m) })
  assert.equal(await finder.near('buffer', 5), null, 'there is no index yet'); assert.equal(finder.worker, null)
  const db = new DatabaseSync(path)
  db.exec(`PRAGMA journal_mode = WAL; CREATE TABLE libraries (id INTEGER PRIMARY KEY, name TEXT); CREATE TABLE versions (id INTEGER PRIMARY KEY, library_id INT, name TEXT); CREATE TABLE pages (id INTEGER PRIMARY KEY, version_id INT);
    CREATE TABLE documents (id INTEGER PRIMARY KEY, page_id INT); CREATE VIRTUAL TABLE documents_fts USING fts5(content, title, url, path, tokenize='porter unicode61')`)
  const add = (id, name, version, content) => { db.prepare('INSERT INTO libraries VALUES (?, ?)').run(id, name); db.prepare('INSERT INTO versions VALUES (?, ?, ?)').run(id, id, version); db.prepare('INSERT INTO pages VALUES (?, ?)').run(id, id); db.prepare('INSERT INTO documents VALUES (?, ?)').run(id, id); db.prepare('INSERT INTO documents_fts(rowid, content, title, url, path) VALUES (?, ?, ?, ?, ?)').run(id, content, '', '', '') }
  add(1, 'WebGPU', '', 'a buffer and a shader'); add(2, 'react', '18', 'hooks and state'); add(3, 'c', null, 'a buffer of bytes in memory that is much longer than the other one')
  assert.deepEqual([...await finder.near('make buffers', 5)], ['webgpu@', 'c@'])
  add(4, 'zorb', '1', 'buffer buffer buffer'); assert.ok((await finder.near('buffer', 5)).has('zorb@1'), 'also what came since'); assert.deepEqual([...await finder.near('zebra', 5)], [])
  assert.equal(await finder.near('?', 5), null)
  // The thread ends, and is there again the next time.
  // The question does not get there: a fast machine would answer it first.
  finder.worker.postMessage = () => {}; const waits = finder.near('buffer', 5); await finder.worker.terminate(); assert.equal(await waits, null); assert.match(said.at(-1), /it ended/); assert.ok(await finder.near('buffer', 5))
  finder.patience = 0; const { worker } = finder; worker.postMessage = () => {}; assert.equal(await finder.near('buffer', 5), null); assert.match(said.at(-1), /too long/); finder.answer(999, null)
  const odd = join(at, 'odd.db'); writeFileSync(odd, 'x'.repeat(5000)); const other = new Finder({ path: odd, log: m => said.push(m) }); assert.equal(await other.near('buffer', 5), null); assert.match(said.at(-1), /could not be looked into: .*not a database/); await other.close(); await finder.close(); db.close()
})
