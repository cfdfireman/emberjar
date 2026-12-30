// Messages, the timeline, backups and https as the page and the computers get at them.
import assert from 'node:assert/strict'
import { createHash, createHmac } from 'node:crypto'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { DEFAULTS, settingsFrom } from '../lib/app.mjs'
import { ownAddress } from '../lib/hub.mjs'
import { hub, report, till } from './kit.mjs'

const pair = async (h, name = 'PC') => (await h.ask('POST', '/api/pair', { code: (await h.ask('POST', '/api/code', {})).json.code, name, os: 'windows' }, { token: null })).json.token

test('a computer’s work comes into the timeline, and out again', async t => {
  const h = await hub(t), pc = await pair(h), now = Date.now()
  await h.ask('POST', '/api/report', report(), { token: pc }); await h.ask('POST', '/api/report', report(), { token: pc })
  const get = () => h.ask('GET', `/api/timeline?from=${now - 3_600_000}&to=${now + 3_600_000}&ahead=0`)
  const day = await till(async () => { const { json } = await get(); return json.computers.length && json })
  assert.deepEqual([day.computers[0].name, day.computers[0].tools[0].name, day.computers[0].tools[0].stretches[0].state, day.days.length], ['PC', 'Claude', 'working', 1])
  assert.equal((await h.ask('GET', '/api/timeline?from=5&to=1')).status, 400); assert.equal((await h.ask('GET', '/api/timeline', undefined, { token: pc })).status, 403, 'only for whoever signs in')
  assert.equal(typeof (await h.ask('DELETE', '/api/timeline')).json.removed, 'number')
})
test('messages: tried, sent when a tool waits, and the token never told', async t => {
  const sent = [], h = await hub(t, { fetch: async (at, o) => { if (String(at).startsWith('https://ntfy.example/')) { sent.push({ at: String(at), ...JSON.parse(o.body), by: new Headers(o.headers).get('authorization') }); return Response.json({ id: 'x', event: 'message' }) } return String(at).startsWith('http://127.0.0.1') ? fetch(at, o) : new Response('', { status: 404 }) } })
  assert.equal((await h.ask('POST', '/api/alerts/test', {})).status, 400); assert.equal((await h.ask('GET', '/api/state')).json.alerts.state, 'off')
  const s = await h.ask('PUT', '/api/settings', { alertUrl: 'https://ntfy.example/made-up', alertToken: 'tk_madeup', spendDay: 5 })
  assert.deepEqual([s.json.settings.alertToken, s.json.alerts.state, s.text.includes('tk_madeup')], [true, 'ready', false])
  const did = await h.ask('POST', '/api/alerts/test', {}); assert.equal(did.status, 200); assert.ok(did.json.alerts.last); assert.deepEqual([sent[0].topic, sent[0].by], ['made-up', 'Bearer tk_madeup'])
  for (const bad of [{ alertUrl: 'https://ntfy.example/' }, { alertOn: ['all'] }, { alertOn: 'waiting' }, { alertAfter: -1 }, { spendDay: '5' }, { alertToken: 'a b' }]) assert.equal((await h.ask('PUT', '/api/settings', bad)).status, 400, JSON.stringify(bad))
})
test('a backup is made, fetched once, read in and put in place at the next start', async t => {
  const h = await hub(t), pc = await pair(h)
  const made = (await h.ask('POST', '/api/backup', { password: 'a made-up pass' })).json; assert.match(made.name, /^emberjar-backup-.*\.tar\.gz\.enc$/)
  assert.ok((await fetch(h.url + made.at)).status >= 400, 'the link alone is not enough')
  const r = await fetch(h.url + made.at, { headers: { authorization: `Bearer ${h.admin}` } }), file = Buffer.from(await r.arrayBuffer())
  assert.match(r.headers.get('content-disposition'), /attachment; filename="emberjar-backup-/); assert.ok(file.length > 500); assert.ok(!file.includes('emberjar-backup.json'), 'it is locked')
  assert.equal((await h.ask('GET', made.at)).status, 404, 'only once'); assert.equal((await h.ask('POST', '/api/backup', { password: 5 })).status, 400); assert.equal((await h.ask('POST', '/api/backup', {}, { token: pc })).status, 403)
  assert.equal((await h.ask('POST', '/api/restore/start', {})).status, 409)
  const wrong = await h.ask('POST', '/api/restore', file, { headers: { 'emberjar-password': 'nope' } }); assert.equal(wrong.status, 400); assert.match(wrong.json.error, /password/i)
  assert.equal((await h.ask('POST', '/api/restore', file, { headers: { 'emberjar-password': '%' } })).status, 400)
  const good = await h.ask('POST', '/api/restore', file, { headers: { 'emberjar-password': encodeURIComponent('a made-up pass') } }); assert.equal(good.status, 200, good.text); assert.equal(good.json.backup.staged.withDocs, false)
  assert.equal((await h.ask('DELETE', '/api/restore')).json.backup.staged, null); assert.ok(existsSync(join(h.data, 'keys')), 'nothing was replaced')
  // One that nobody fetches goes by itself.
  const left = await hub(t, { patience: 30 }), at = (await left.ask('POST', '/api/backup', {})).json.at
  await new Promise(r => setTimeout(r, 200)); assert.ok(!readdirSync(left.data).some(n => n.startsWith('backup-work-'))); assert.equal((await left.ask('GET', at)).status, 404); assert.equal((await left.ask('POST', '/api/restore/start', {})).status, 409)
})
test('a hub of the installer starts anew by itself for a restore; one started by hand says that it does not', async t => {
  let left = 0
  const h = await hub(t, { home: 'somewhere', leave: () => { left++ } }), file = await (async () => { const { at } = (await h.ask('POST', '/api/backup', {})).json; return Buffer.from(await (await fetch(h.url + at, { headers: { authorization: `Bearer ${h.admin}` } })).arrayBuffer()) })()
  assert.equal((await h.ask('GET', '/api/state')).json.canRestart, true); await h.ask('POST', '/api/restore', file)
  assert.equal((await h.ask('POST', '/api/restore/start', {})).status, 202); await till(() => left === 1)
  assert.ok(existsSync(join(h.data, 'restore/yes.json')))
  const by = await hub(t); await by.ask('POST', '/api/restore', file); const no = await by.ask('POST', '/api/restore/start', {}); assert.deepEqual([no.status, no.json], [202, { byHand: true }])
})
test('https: what is wrong is said at once, and nothing is asked for before the terms are accepted', async t => {
  const asked = [], h = await hub(t, { fetch: async (at, o) => { if (!String(at).startsWith('http://127.0.0.1')) { asked.push(String(at)); return new Response('KO') } return fetch(at, o) }, address: () => '192.168.1.20' })
  const token = 'made-up-token-of-duckdns', put = more => h.ask('PUT', '/api/settings', more)
  assert.equal((await put({ httpsProvider: 'duckdns', httpsName: 'jar.example.com', httpsToken: token })).status, 400)
  const s = await put({ httpsProvider: 'duckdns', httpsName: 'jar.duckdns.org', httpsToken: token }); assert.deepEqual([s.json.https.state, s.json.https.at, s.json.settings.httpsToken, s.text.includes(token)], ['off', '', true, false])
  assert.ok(!asked.some(a => a.includes('duckdns')), asked.join())
  await put({ httpsAgreed: true }); await till(() => asked.some(a => a.startsWith('https://www.duckdns.org/update?')))
  const v = await till(async () => { const { https } = (await h.ask('GET', '/api/state')).json; return https.state === 'failed' && https }); assert.match(v.error, /token is wrong/); assert.ok(!h.said.join().includes(token))
  // Another provider has other terms and another token.
  const before = { ...DEFAULTS, httpsProvider: 'duckdns', httpsName: 'jar.duckdns.org', httpsToken: token, httpsAgreed: true }
  assert.equal(settingsFrom(before, { httpsProvider: '' }).httpsAgreed, false); assert.equal(settingsFrom(before, { onlyHttps: true }).httpsAgreed, true)
})
test('to its computers the hub proves its https address, and that http will do', async t => {
  const h = await hub(t), token = await pair(h), [, id, secret] = /^ej_(\w{12})_(.+)$/.exec(token), nonce = 'cd'.repeat(16), ask = async () => (await h.ask('POST', '/api/prove', { id, nonce }, { token: null })).json
  const want = of => createHmac('sha256', createHash('sha256').update(secret).digest('hex')).update(`emberjar-hub\n${nonce}\n${of}`).digest('hex'), here = new URL(h.url), at = `https://jar.duckdns.org:${here.port}`
  assert.deepEqual(await ask(), { proof: want(here.host), plain: want(`${here.host} plain`) }); assert.equal((await h.ask('POST', '/api/report', report(), { token })).headers.get('emberjar-https'), null)
  // As if the certificate were there.
  h.certificate.view = () => ({ state: 'ready', name: 'jar.duckdns.org', until: 1, error: '' })
  assert.deepEqual(await ask(), { proof: want(here.host), https: want(at), plain: want(`${here.host} plain`) }); assert.equal((await h.ask('POST', '/api/report', report(), { token })).headers.get('emberjar-https'), at)
  await h.ask('PUT', '/api/settings', { onlyHttps: true }); assert.deepEqual(await ask(), { proof: want(here.host), https: want(at) }, 'only https: nobody may be told that http will do')
})
test('the address of this machine: the first one others can reach it at', () => {
  const v4 = (address, internal = false) => ({ family: 'IPv4', address, internal })
  assert.equal(ownAddress({ lo: [v4('127.0.0.1', true)], a: [{ family: 'IPv6', address: 'fe80::1', internal: false }, v4('169.254.1.1')], b: [v4('192.168.1.20')] }), '192.168.1.20'); assert.equal(ownAddress({}), ''); assert.equal(typeof ownAddress(), 'string')
})
