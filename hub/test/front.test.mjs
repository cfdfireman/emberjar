// Both http and https on one port, with real connections on this computer.
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import test from 'node:test'
import tls from 'node:tls'
import { altName, der, ES256, oid } from '../lib/cert.mjs'
import { createFront } from '../lib/front.mjs'
import { till } from './kit.mjs'

const NAME = 'my-hub.duckdns.org'
/** A certificate that vouches for itself, and so is its own `ca`. */
function pair(name = NAME) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' }), self = der(0x30, der(0x31, der(0x30, oid('2.5.4.3'), der(12, name)))), when = ms => der(0x17, new Date(ms).toISOString().replace(/\.\d+|[-:T]/g, '').slice(2))
  const what = der(0x30, der(0xa0, der(2, [2])), der(2, [1, ...randomBytes(8)]), ES256, self, der(0x30, when(Date.now() - 86_400_000), when(Date.now() + 86_400_000)), self, publicKey.export({ type: 'spki', format: 'der' }), der(0xa3, der(0x30, altName(name))))
  return { cert: `-----BEGIN CERTIFICATE-----\n${der(0x30, what, ES256, der(3, [0], sign('sha256', what, privateKey))).toString('base64')}\n-----END CERTIFICATE-----\n`, key: privateKey.export({ type: 'pkcs8', format: 'pem' }) }
}
const one = pair(), two = pair()
async function front(t, handler, o = {}) {
  const s = createFront(handler, { secure: () => one, name: () => NAME, ...o }); await new Promise((yes, no) => s.once('error', no).listen(0, '127.0.0.1', yes))
  t.after(async () => { s.closeAllConnections(); await new Promise(r => s.close(r)) })
  const { port } = s.address()
  const open = (kind, o) => (kind === 'https' ? https : http).request({ host: '127.0.0.1', port, agent: false, ...(kind === 'https' && { ca: one.cert, servername: NAME }), ...o })
  const ask = (kind, path = '/', { body, ...o } = {}) => new Promise((yes, no) => { const q = open(kind, { path, ...o }).on('error', no).on('response', async a => { const parts = []; try { for await (const c of a) parts.push(c) } catch (e) { return no(e) } yes({ status: a.statusCode, headers: a.headers, body: Buffer.concat(parts), text: String(Buffer.concat(parts)) }) }); q.end(body) })
  return { s, port, open, ask }
}
const count = s => new Promise(r => s.getConnections((e, n) => r(n)))
const closed = socket => new Promise(r => { socket.on('error', () => {}).once('close', r).resume() })
const secureSocket = (port, o) => new Promise((yes, no) => { const s = tls.connect({ host: '127.0.0.1', port, ca: one.cert, servername: NAME, ...o }, () => yes(s)).on('error', no) })

test('both on one port, and the handler can tell which', async t => {
  const f = await front(t, async (q, a) => { let n = 0; for await (const c of q) n += c.length; a.end(JSON.stringify([q.method, q.url, n, Boolean(q.socket.encrypted), q.socket.remoteAddress, q.socket.localAddress, q.socket.localPort])) })
  const all = await Promise.all(Array.from({ length: 20 }, (_, i) => f.ask(i % 2 ? 'https' : 'http', `/${i}`, { method: 'POST', body: Buffer.alloc(300_000) })))
  for (const [i, r] of all.entries()) assert.deepEqual(JSON.parse(r.text), ['POST', `/${i}`, 300_000, i % 2 === 1, '127.0.0.1', '127.0.0.1', f.port])
})
test('several requests over one connection, and one that comes in pieces', async t => {
  const f = await front(t, (q, a) => a.end(q.url))
  for (const kind of ['http', 'https']) {
    const agent = new (kind === 'http' ? http : https).Agent({ keepAlive: true, maxSockets: 1 }), ports = new Set()
    for (let i = 0; i < 3; i++) await new Promise(r => f.open(kind, { path: `/${i}`, agent }).on('socket', s => ports.add(s)).on('response', a => a.resume().on('end', r)).end())
    assert.equal(ports.size, 1); agent.destroy()
  }
  const s = net.connect(f.port, '127.0.0.1'); let got = ''; s.on('data', d => { got += d }); s.write('G'); await new Promise(r => setTimeout(r, 30)); s.write('ET /a HTTP/1.1\r\nhost: x\r\n\r\nGET /b HTTP/1.1\r\nhost: x\r\n\r\n')
  await till(() => got.includes('/a') && got.includes('/b')); s.destroy()
})
test('without a certificate it is plain http; one that comes later is used, one that goes too, one that is broken never', async t => {
  let has = null; const f = await front(t, (q, a) => a.end('hello'), { secure: () => has, onlySecure: () => true })
  assert.equal(f.s.renew(), false); assert.equal((await f.ask('http')).text, 'hello'); await assert.rejects(f.ask('https'))
  has = one; assert.equal(f.s.renew(), true); assert.equal((await f.ask('https')).text, 'hello'); assert.equal((await f.ask('http')).status, 308)
  has = { cert: 'x', key: 'y' }; assert.equal(f.s.renew(), false); await assert.rejects(f.ask('https')); assert.equal((await f.ask('http')).text, 'hello'); has = null; await assert.rejects(f.ask('https'))
})
test('a new certificate without a restart: open connections go on', async t => {
  let has = one; const f = await front(t, (q, a) => { if (q.url !== '/slow') return a.end('new'); a.write('a'); go.then(() => a.end('b')) }, { secure: () => has }); let on; const go = new Promise(r => { on = r })
  const old = await new Promise(r => f.open('https', { path: '/slow' }).on('response', r).end()); has = two; f.s.renew()
  await assert.rejects(f.ask('https', '/', { ca: one.cert }), /certificate/); assert.equal((await f.ask('https', '/', { ca: two.cert })).text, 'new'); on(); let s = ''; for await (const c of old) s += c; assert.equal(s, 'ab')
})
test('only https: who comes by http is sent on, or told', async t => {
  let name = NAME, only = true; const f = await front(t, (q, a) => a.end('in'), { onlySecure: () => only, name: () => name }), to = (r, at) => assert.deepEqual([r.status, r.headers.location, r.headers['cache-control'], r.text], [308, at, 'no-store', ''])
  to(await f.ask('http', '/a?b=1'), `https://${NAME}:${f.port}/a?b=1`); to(await f.ask('http', '/a', { method: 'HEAD' }), `https://${NAME}:${f.port}/a`)
  to(await f.ask('http', '//evil.example/x', { headers: { host: 'evil.example:9000' } }), `https://${NAME}:9000//evil.example/x`); to(await f.ask('http', 'http://evil.example/x', { headers: { host: 'evil.example' } }), `https://${NAME}:80/`)
  const s = net.connect(f.port, '127.0.0.1', () => s.write('GET /old HTTP/1.0\r\n\r\n')); let got = ''; for await (const c of s) got += c; assert.match(got, new RegExp(`https://${NAME}:${f.port}/old`))
  const no = await f.ask('http', '/api', { method: 'POST', body: Buffer.alloc(2_000_000) }); assert.equal(no.status, 426); assert.match(JSON.parse(no.text).error, /only to be reached by https now.*https:\/\/my-hub/); assert.equal((await f.ask('http', '/healthz', { method: 'POST' })).status, 426)
  for (const p of ['/healthz', '/healthz?x']) assert.equal((await f.ask('http', p)).text, 'in'); assert.equal((await f.ask('http', '/healthz/x')).status, 308); assert.equal((await f.ask('https', '/a')).text, 'in')
  // Told only once all has arrived. Before, whoever was still sending lost the answer now and then.
  const slow = net.connect(f.port, '127.0.0.1'); let told = ''; slow.on('data', d => { told += d }); slow.write('POST /api HTTP/1.1\r\nhost: x\r\ncontent-length: 10\r\n\r\nhalf.')
  await new Promise(r => setTimeout(r, 120)); assert.equal(told, ''); slow.write('.half'); await till(() => told.startsWith('HTTP/1.1 426')); slow.destroy()
  name = ''; assert.equal((await f.ask('http', '/a')).status, 426); only = false; assert.equal((await f.ask('http', '/a')).text, 'in')
  const plain = createFront(() => {}, { secure: () => null }); assert.equal(plain.renew(), false)
})
test('events come through one by one, and the handler hears when the reader leaves', async t => {
  let left = 0; const f = await front(t, (q, a) => { a.writeHead(200, { 'content-type': 'text/event-stream' }); let n = 0; const clock = setInterval(() => a.write(`data: ${n++}\n\n`), 10); a.on('close', () => { left++; clearInterval(clock) }) })
  for (const kind of ['http', 'https']) { const a = await new Promise(r => f.open(kind).on('response', r).end()); let got = ''; for await (const c of a) { got += c; if (got.includes('data: 3')) break } assert.match(got, /^data: 0\n\ndata: 1\n\n/) }
  await till(() => left === 2)
})
test('a large download waits for a slow reader and arrives whole', async t => {
  const block = randomBytes(1 << 20), sum = createHash('sha256'); for (let i = 0; i < 30; i++) sum.update(block); const whole = sum.digest('hex'); let sent = 0
  const f = await front(t, async (q, a) => { for (let i = 0; i < 30; i++) { sent++; if (!a.write(block)) await new Promise(r => a.once('drain', r)) } a.end() })
  for (const kind of ['http', 'https']) {
    sent = 0; const a = await new Promise(r => f.open(kind).on('response', r).end()); await new Promise(r => setTimeout(r, 150)); assert.ok(sent < 30, `${kind}: held back, ${sent} sent`)
    const got = createHash('sha256'); for await (const c of a) got.update(c); assert.equal(got.digest('hex'), whole)
  }
})
test('who says nothing, or only half a greeting, is let go; nothing broken brings it down', async t => {
  const f = await front(t, (q, a) => a.end('ok'), { patience: 120 }), at = Date.now(), dial = say => { const s = net.connect(f.port, '127.0.0.1', () => say?.(s)); return closed(s) }
  await Promise.all([dial(), dial(s => s.write(Buffer.from([0x16]))), dial(s => s.write(Buffer.from([0x16, 3, 1, 0, 5, 1, 2, 3, 4, 5]))), dial(s => s.write(Buffer.concat([Buffer.from([0x16, 3, 1, 2, 0]), randomBytes(512)]))), dial(s => s.write(Buffer.from([0, 1, 2]))), dial(s => s.end()), dial(s => s.resetAndDestroy()), dial(s => { s.write(Buffer.from([0x16, 3])); setTimeout(() => s.resetAndDestroy(), 20) })])
  assert.ok(Date.now() - at < 2000); await till(async () => await count(f.s) === 0)
  const raw = net.connect(f.port, '127.0.0.1'), kept = await secureSocket(f.port, { socket: raw }); await new Promise(r => setTimeout(r, 200)); assert.equal(kept.destroyed, false, 'the limit is for the greeting only'); kept.on('error', () => {}); raw.resetAndDestroy(); await till(async () => await count(f.s) === 0)
  for (const kind of ['http', 'https']) assert.equal((await f.ask(kind)).text, 'ok')
})
test('it can be stopped with all kinds of connections open, and says when its port is taken', async t => {
  const s = createFront((q, a) => a.write('x'), { secure: () => one }); await new Promise(r => s.listen(0, '127.0.0.1', r)); const { port } = s.address()
  await assert.rejects(new Promise((yes, no) => createFront(() => {}, { secure: () => null }).once('error', no).listen(port, '127.0.0.1', yes)), { code: 'EADDRINUSE' })
  const silent = net.connect(port, '127.0.0.1'), half = net.connect(port, '127.0.0.1', () => half.write(Buffer.from([0x16]))), idle = await secureSocket(port), busy = await secureSocket(port), plain = net.connect(port, '127.0.0.1')
  for (const b of [busy, plain]) { b.write('GET / HTTP/1.1\r\nhost: x\r\n\r\n'); await new Promise(r => b.once('data', r)) }
  await till(async () => await count(s) === 5); const all = Promise.all([silent, half, idle, busy, plain].map(closed)); s.closeAllConnections(); await new Promise(r => s.close(r)); await all
  const q = createFront(() => {}, { secure: () => one }); await new Promise(r => q.listen(0, '127.0.0.1', r)); const quiet = net.connect(q.address().port, '127.0.0.1'), gone = closed(quiet); await till(async () => await count(q) === 1); await new Promise(r => q.close(r)); await gone
})
