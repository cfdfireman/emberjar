import assert from 'node:assert/strict'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { command } from '../lib/commands.mjs'
import { listJson, readJson } from '../lib/files.mjs'
import { cleanName, Keys } from '../lib/keys.mjs'
import { folder } from './kit.mjs'

test('a key opens only with its secret, which is kept nowhere', t => {
  const at = folder(t), keys = new Keys(at), k = keys.make('tools', '  My\n tool ')
  assert.equal(keys.check(k.token).name, 'My tool')
  assert.ok(!readFileSync(join(at, 'keys', k.id + '.json'), 'utf8').includes(k.token.split('_').slice(2).join('_')))
  for (const wrong of [null, undefined, '', 'x', k.token.slice(0, -1) + (k.token.endsWith('A') ? 'B' : 'A'), k.token + 'x', `ej_../../../x_${'a'.repeat(32)}`, `ej_000000000000_${'a'.repeat(32)}`]) assert.equal(keys.check(wrong), null)
  assert.equal(keys.list()[0].hash, undefined)
  assert.throws(() => keys.make('root', 'x'), /no such role/)
})
test('a code works once, for a quarter of an hour, however it is typed', t => {
  let now = 1e12
  const keys = new Keys(folder(t), () => now), { code } = keys.makeCode()
  assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/)
  assert.equal(keys.pair('AAAA-AAAA-AAAA', 'PC'), null)
  const made = keys.pair(` ${code.toLowerCase().replaceAll('-', ' ')} `, 'PC', 'linux')
  assert.deepEqual([keys.check(made.token).role, keys.check(made.token).os], ['computer', 'linux'])
  assert.equal(keys.pair(code, 'PC'), null)
  const late = keys.makeCode().code
  now += 15 * 60_000 + 1
  assert.equal(keys.pair(late, 'PC'), null)
  keys.makeCode()
  assert.equal(readdirSync(join(keys.codes)).length, 1, 'old codes go')
})
test('a computer paired anew takes the place of the old one', t => {
  const keys = new Keys(folder(t)), pair = n => keys.pair(keys.makeCode().code, n)
  const a = pair('PC'), b = pair('PC'); pair('Other'); pair(null)
  assert.equal(keys.check(a.token), null)
  assert.ok(keys.check(b.token))
  assert.deepEqual(keys.list().map(k => k.name).sort(), ['Computer', 'Other', 'PC'])
})
test('the last sign-in key can not be taken away', t => {
  const keys = new Keys(folder(t)), a = keys.make('admin', 'a')
  assert.throws(() => keys.revoke(a.id), /last sign-in key/)
  keys.make('admin', 'b')
  assert.equal(keys.revoke(a.id), true)
  assert.equal(keys.revoke(a.id), false)
  assert.equal(keys.revoke('../x'), false)
})
test('the command line', t => {
  const keys = new Keys(folder(t)), said = [], run = (...a) => command(keys, a, l => said.push(l))
  assert.equal(run('key', 'admin'), 0); assert.equal(keys.check(said.at(-1)).role, 'admin')
  assert.equal(run('key', 'tools', 'My', 'tool'), 0); assert.equal(keys.check(said.at(-1)).name, 'My tool')
  assert.equal(run('key', 'tools'), 0)
  assert.equal(run('code'), 0); assert.match(said.at(-1), /-.*once/)
  said.length = 0; run('list'); assert.equal(said.length, 3)
  const id = keys.list().find(k => k.role === 'tools').id
  assert.deepEqual([run('revoke', id), run('revoke', id), run('what'), run('key', 'root')], [0, 1, 2, 2])
})
test('files: none is none, a broken one counts as none, names are cleaned', t => {
  const at = folder(t)
  assert.deepEqual(listJson(join(at, 'none')), [])
  writeFileSync(join(at, 'x.json'), '{"a":')
  assert.equal(readJson(join(at, 'x.json'), 7), 7)
  assert.throws(() => readJson(at)); assert.throws(() => listJson(join(at, 'x.json')))
  assert.equal(cleanName('a\u202eb\t c' + 'x'.repeat(99)).length, 60)
})
