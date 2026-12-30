// The certificate for the hub, got from a stand-in for Let's Encrypt that checks what the real one checks. Nothing here goes out to the net.
import assert from 'node:assert/strict'
import { createHash, createPublicKey, generateKeyPairSync, randomBytes, sign, verify, X509Certificate } from 'node:crypto'
import { createSocket } from 'node:dgram'
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { get as getSecure } from 'node:https'
import { join } from 'node:path'
import test from 'node:test'
import { altName, Certificate, checkHttps, der, ES256, oid, request, txtRecords } from '../lib/cert.mjs'
import { readJson, writeJson } from '../lib/files.mjs'
import { createFront } from '../lib/front.mjs'
import { folder } from './kit.mjs'

const DAY = 86_400_000, NAME = 'my-hub.duckdns.org', TOKEN = 'made-up/token-0001', IP = '192.168.1.20', LE = 'https://acme.test/'
const sha = text => createHash('sha256').update(text).digest('base64url')

/** Reads DER back, on its own and not with the code under test. */
function parse(b) {
  let size = b[1], at = 2
  if (size > 127) { at += size - 128; size = Number(`0x${b.subarray(2, at).toString('hex')}`) }
  const body = b.subarray(at, at + size), kids = []
  assert.equal(body.length, size, 'cut off')
  if (b[0] & 0x20) for (let i = 0; i < body.length;) { const k = parse(body.subarray(i)); kids.push(k); i += k.all.length }
  return { tag: b[0], body, kids, all: b.subarray(0, at + size) }
}
/** What a request asks for. Throws where its signature is not by the key in it. */
function readRequest(csr) {
  const [what, , signature] = parse(csr).kids, [version, subject, key, more] = what.kids
  assert.deepEqual([version.body[0], subject.body.length, more.tag], [0, 0, 0xa0])
  assert.ok(verify('sha256', what.all, createPublicKey({ key: key.all, format: 'der', type: 'spki' }), signature.body.subarray(1)), 'the request is signed')
  const [kind, wishes] = more.kids[0].kids, [ext] = wishes.kids[0].kids
  assert.equal(kind.all.toString('hex'), '06092a864886f70d01090e'); assert.equal(ext.kids[0].all.toString('hex'), '0603551d11')
  return { key: key.all, names: parse(ext.kids[1].body).kids.map(k => { assert.equal(k.tag, 0x82); return k.body.toString() }) }
}
const pem = b => `-----BEGIN CERTIFICATE-----\n${b.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`
const when = ms => der(0x17, new Date(ms).toISOString().replace(/\.\d+|[-:T]/g, '').slice(2))
function authority() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' }), self = der(0x30, der(0x31, der(0x30, oid('2.5.4.3'), der(12, 'Stand-in CA'))))
  const make = (subject, key, exts, from, until) => {
    const what = der(0x30, der(0xa0, der(2, [2])), der(2, [1, ...randomBytes(8)]), ES256, self, der(0x30, when(from), when(until)), subject, key, der(0xa3, der(0x30, ...exts)))
    return pem(der(0x30, what, ES256, der(3, [0], sign('sha256', what, privateKey))))
  }
  const root = make(self, publicKey.export({ type: 'spki', format: 'der' }), [der(0x30, oid('2.5.29.19'), der(1, [255]), der(4, der(0x30, der(1, [255]))))], Date.now() - DAY, Date.now() + 400 * DAY)
  return { root, issue: (name, key, from, until) => make(der(0x30), key, [altName(name)], from, until) }
}

/** Let's Encrypt, DuckDNS and Cloudflare in one, behind `fetch`. What a test wants to go wrong, it says in `wrong`. */
function world(t, { provider = 'duckdns', name = NAME, ...more } = {}) {
  const ca = authority(), txt = new Map(), nonces = new Set(), accounts = new Map(), said = [], asked = [], acme = [], at = folder(t)
  const w = { ca, txt, said, asked, acme, at, now: Date.now(), ip: {}, wrong: {}, order: null, proven: false, changes: 0, waits: [], days: 90, accounts, set: { httpsName: name, httpsProvider: provider, httpsToken: TOKEN, httpsAgreed: true }, zones: [{ id: 'z1', name: 'example.org', status: 'active' }], records: [], ids: 0 }
  const answer = (status, body, headers = {}) => { const nonce = randomBytes(9).toString('base64url'); nonces.add(nonce); return new Response(body === null ? null : typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'replay-nonce': nonce, ...headers } }) }
  const no = (type, detail, status = 400, headers = {}) => answer(status, { type: `urn:ietf:params:acme:error:${type}`, detail }, headers)
  const decode = s => JSON.parse(Buffer.from(s, 'base64url'))

  function letsEncrypt(path, url, o) {
    if (path === 'directory') return answer(200, { newNonce: `${LE}nonce`, newAccount: `${LE}account`, newOrder: `${LE}order` })
    if (path === 'nonce') { assert.equal(o.method, 'HEAD'); return answer(200, null) }
    assert.equal(o.method, 'POST'); assert.equal(o.headers['content-type'], 'application/jose+json'); assert.ok(o.headers['user-agent'])
    const { protected: head, payload, signature } = JSON.parse(o.body), h = decode(head)
    assert.equal(h.alg, 'ES256'); assert.equal(h.url, url); assert.notEqual(Boolean(h.jwk), Boolean(h.kid), 'the key or the account, not both')
    if (w.wrong.nonces > 0) { w.wrong.nonces--; nonces.clear() }
    if (!nonces.delete(h.nonce)) return no('badNonce', 'That number is not known.')
    const jwk = h.jwk ?? accounts.get(h.kid)
    if (!jwk) return no('accountDoesNotExist', 'No such account.')
    assert.ok(verify('sha256', Buffer.from(`${head}.${payload}`), { key: createPublicKey({ key: jwk, format: 'jwk' }), dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url')), 'signed with the key of the account')
    const thumb = sha(JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y })), body = payload && decode(payload)
    if (path === 'account') {
      assert.equal(jwk.d, undefined, 'the private half stays at home'); assert.equal(body.termsOfServiceAgreed, true)
      const had = [...accounts].find(([, j]) => j.x === jwk.x)?.[0], kid = had ?? `${LE}account/${accounts.size + 1}`
      accounts.set(kid, jwk); return answer(had ? 200 : 201, { status: 'valid' }, { location: kid })
    }
    assert.ok(h.kid)
    if (path === 'order') { w.order = { name: body.identifiers[0].value, status: w.proven ? 'ready' : 'pending', token: randomBytes(16).toString('base64url') }; assert.equal(body.identifiers[0].type, 'dns') }
    const order = w.order, view = () => ({ status: order.status, authorizations: [`${LE}proof`], finalize: `${LE}finalize`, ...(order.cert && { certificate: `${LE}cert` }), ...(order.error && { error: order.error }) })
    if (path === 'order') return answer(201, view(), { location: `${LE}order/1` })
    if (path === 'order/1') { if (order.status === 'processing' && !w.wrong.slow) order.status = 'valid'; const v = view(); if (w.wrong.order && order.cert) return answer(200, { status: 'invalid', error: { detail: 'We do not like it' } }); return answer(200, v, w.wrong.slow ? { 'retry-after': '20' } : {}) }
    if (path === 'proof') {
      const c = { type: 'dns-01', url: `${LE}go`, token: order.token, status: 'pending', ...(order.bad && { error: { detail: order.bad } }) }
      return answer(200, { status: order.bad ? 'invalid' : order.status === 'pending' ? 'pending' : 'valid', challenges: w.wrong.noDns ? [{ type: 'http-01' }] : [{ type: 'http-01' }, c] })
    }
    if (path === 'go') {
      assert.deepEqual(body, {})
      if ((txt.get(`_acme-challenge.${order.name}`) ?? []).includes(sha(`${order.token}.${thumb}`)) && !w.wrong.proof) order.status = 'ready'; else order.bad = 'Incorrect TXT record'
      return answer(200, {})
    }
    if (path === 'finalize') {
      assert.equal(order.status, 'ready')
      const r = readRequest(Buffer.from(body.csr, 'base64url')); assert.deepEqual(r.names, [order.name])
      const cert = ca.issue(w.wrong.name ?? order.name, r.key, w.now - 3_600_000, w.now - 3_600_000 + w.days * DAY)
      Object.assign(order, { cert: cert + ca.root, status: 'processing' }); return answer(200, view())
    }
    assert.equal(path, 'cert'); assert.equal(payload, ''); return answer(200, order.cert, { 'content-type': 'application/pem-certificate-chain' })
  }
  function duck(q) {
    if (q.get('token') !== TOKEN || q.get('domains') !== 'my-hub') return new Response('KO')
    const key = `_acme-challenge.${NAME}`
    if (q.has('txt')) { if (q.get('clear') === 'true') txt.delete(key); else txt.set(key, [q.get('txt')]) } else w.ip.duck = q.get('ip') ?? q.get('ipv6')
    return new Response('OK')
  }
  function cloud(path, q, { method = 'GET', headers, body }) {
    const good = result => Response.json({ success: true, errors: [], result }), bad = (status, message) => Response.json({ success: false, errors: [{ code: 9109, message }], result: null }, { status })
    if (headers.authorization !== `Bearer ${TOKEN}`) return bad(403, 'Invalid access token')
    if (path === 'zones') return good(w.zones.filter(z => z.name === q.get('name')))
    const id = /^zones\/z1\/dns_records\/?(.*)$/.exec(path)[1], sent = body && JSON.parse(body), full = () => { for (const r of w.records) txt.delete(r.name); for (const r of w.records) if (r.type === 'TXT') txt.set(r.name, [...txt.get(r.name) ?? [], r.content.replaceAll('"', '')]) }
    if (method === 'GET') return good(w.records.filter(r => r.type === q.get('type') && r.name === q.get('name')))
    if (method === 'POST') w.records.push({ id: `r${++w.ids}`, ...sent })
    if (method === 'PATCH') Object.assign(w.records.find(r => r.id === id), sent)
    if (method === 'DELETE') { const i = w.records.findIndex(r => r.id === id); txt.delete(w.records[i].name); w.records.splice(i, 1) }
    full(); return good({})
  }
  w.fetch = async (url, o = {}) => {
    const u = new URL(url), path = u.pathname.slice(1), step = `${u.host}/${path}`
    asked.push(`${o.method ?? 'GET'} ${step}${u.search}`)
    if (u.host === 'acme.test') acme.push(path)
    const wrong = w.wrong[step] ?? w.wrong[u.host]
    if (wrong) { const r = wrong(u, o); if (r instanceof Error) throw r; if (r) return r }
    if (u.host === 'acme.test') return letsEncrypt(path, url, o)
    if (u.host === 'www.duckdns.org') { assert.equal(path, 'update'); return duck(u.searchParams) }
    assert.equal(u.host, 'api.cloudflare.com'); return cloud(path.replace('client/v4/', ''), u.searchParams, o)
  }
  w.no = no
  w.make = o => new Certificate({ folder: at, settings: () => w.set, fetch: w.fetch, now: () => w.now, log: l => said.push(l), lookUp: async n => txt.get(n) ?? [], pause: async ms => { w.waits.push(ms); w.now += ms }, directory: `${LE}directory`, changed: () => { w.changes++ }, ...more, ...o })
  return Object.assign(w, { c: w.make() })
}
const failed = async (w, like) => { await w.c.look(IP); const v = w.c.view(); assert.equal(v.state, 'failed', JSON.stringify(v)); assert.match(v.error, like); assert.ok(!JSON.stringify([v, w.said]).includes(TOKEN), 'never the token'); assert.equal(w.c.get(), null); return v }

test('DER: short and long forms, large numbers', () => {
  assert.equal(der(4, 'ab').toString('hex'), '04026162'); assert.equal(der(4, Buffer.alloc(200)).subarray(0, 3).toString('hex'), '0481c8'); assert.equal(der(4, Buffer.alloc(300)).subarray(0, 4).toString('hex'), '0482012c')
  assert.equal(oid('1.2.840.10045.4.3.2').toString('hex'), '06082a8648ce3d040302')
  const key = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' }), long = `${'a'.repeat(60)}.${'b'.repeat(60)}.${'c'.repeat(60)}.example.org`
  assert.deepEqual(readRequest(request(long, key)).names, [long])
})
test('settings that cannot work are told in a sentence', () => {
  const s = (httpsName, httpsProvider = 'cloudflare', httpsToken = TOKEN) => ({ httpsName, httpsProvider, httpsToken })
  assert.equal(checkHttps({ httpsProvider: '' }), null); assert.equal(checkHttps(), null)
  assert.deepEqual(checkHttps(s(' My-Hub.DuckDNS.org ', 'duckdns', ` ${TOKEN}\n`)), { name: NAME, provider: 'duckdns', token: TOKEN })
  for (const good of ['hub.example.org', 'a.b.c.xn--p1ai', 'x.de']) assert.equal(checkHttps(s(good)).name, good)
  for (const bad of ['', undefined, 'hub', 'https://hub.example.org', 'hub.example.org:8420', 'hub.example.org/x', '-a.org', 'a-.org', 'a..org', 'hub.example.org.', '192.168.1.20', '*.example.org', 'a_b.org', 'hüb.org', 'a b.org', `${'a'.repeat(64)}.org`, `${'a.'.repeat(120)}org`]) assert.throws(() => checkHttps(s(bad)), /whole name/, String(bad))
  for (const bad of ['hub.example.org', 'duckdns.org', 'myduckdns.org']) assert.throws(() => checkHttps(s(bad, 'duckdns')), /ends in/)
  for (const bad of ['', undefined, 'short', `${TOKEN} x`, `${TOKEN}\nx`, `${TOKEN}ä`]) assert.throws(() => checkHttps({ ...s('x.org'), httpsToken: bad }), /token/)
  for (const bad of ['other', 'constructor']) assert.throws(() => checkHttps(s('x.org', bad)), /Choose/)
})
test('with DuckDNS: from nothing to a page a browser trusts', async t => {
  const w = world(t); let during
  w.wrong['acme.test/finalize'] = () => { during = w.c.view() }
  assert.deepEqual(w.c.view(), { state: 'getting', name: NAME, until: null, error: '' }); assert.equal(w.c.get(), null)
  await w.c.look(IP)
  assert.equal(during.state, 'getting'); const v = w.c.view(); assert.deepEqual([v.state, v.error, w.changes, w.ip.duck], ['ready', '', 1, IP]); assert.ok(Math.abs(v.until - w.now - 90 * DAY) < 2 * 3_600_000)
  assert.equal(w.txt.size, 0, 'the record is taken away again'); assert.equal(w.accounts.size, 1)
  for (const f of ['https-cert.json', 'https-account.json']) { const p = join(w.at, f); assert.ok(!readFileSync(p, 'utf8').includes(TOKEN)); if (process.platform !== 'win32') assert.equal(statSync(p).mode & 0o777, 0o600) }
  assert.ok(!JSON.stringify(v).includes('KEY')); assert.ok(!w.said.join().includes(TOKEN))
  const front = createFront((q, a) => a.end(`${q.socket.encrypted} ${q.url}`), { secure: () => w.c.get() }); await new Promise(r => front.listen(0, '127.0.0.1', r)); t.after(() => { front.closeAllConnections(); front.close() })
  const { port } = front.address(), ask = o => new Promise((yes, no) => getSecure({ host: '127.0.0.1', port, path: '/x', servername: NAME, agent: false, ...o }, async a => { let s = ''; for await (const c of a) s += c; yes(s) }).on('error', no))
  assert.equal(await ask({ ca: w.ca.root }), 'true /x'); await assert.rejects(ask({}), /certificate/); await assert.rejects(ask({ ca: w.ca.root, servername: 'other.duckdns.org' }), /altnames/)
  assert.equal(await (await fetch(`http://127.0.0.1:${port}/y`)).text(), 'undefined /y')
})
test('off, or the terms not accepted: nobody is asked anything', async t => {
  const w = world(t); w.set = { ...w.set, httpsAgreed: false }; await w.c.look(IP); assert.equal(w.c.view().state, 'off')
  w.set = { httpsProvider: '' }; await w.c.look(IP); assert.deepEqual(w.c.view(), { state: 'off', name: '', until: null, error: '' }); assert.deepEqual(w.asked, [])
  w.set = { httpsProvider: 'duckdns', httpsName: 'x.org', httpsAgreed: true }; await failed(w, /ends in/); assert.deepEqual(w.asked, [])
})
test('only an address others can reach is given out', async t => {
  const w = world(t)
  for (const bad of ['', undefined, 'my.host', '127.0.0.1', '0.0.0.0', '::1', '::', 'fe80::1', 'fd00::1%eth0', '169.254.1.1', '1.2.3', '1.2.3.4&x=1', '::ffff:127.0.0.1']) { await w.c.look(bad); assert.match(w.c.view().error, /not an address/, String(bad)) }
  assert.deepEqual(w.asked, []); await w.c.look(`::ffff:${IP}`); assert.equal(w.ip.duck, IP); await w.c.look('fd00::20'); assert.equal(w.ip.duck, 'fd00::20')
})
test('renewed in its last third; one that fails keeps the old; one that ran out is none', async t => {
  const w = world(t); await w.c.look(IP); const first = w.c.get(), { until } = w.c.view(), n = w.acme.length
  w.now += 59 * DAY; await w.c.look('192.168.1.21'); assert.equal(w.acme.length, n); assert.equal(w.ip.duck, '192.168.1.21', 'the address is kept up all the time')
  w.now += 2 * DAY; w.wrong['acme.test'] = () => new Error('gone'); await w.c.look(IP); assert.deepEqual([w.c.view().state, w.c.get().cert, w.changes], ['ready', first.cert, 1]); assert.match(w.c.view().error, /could not be reached: gone/)
  // After a start it is all still known.
  w.c = w.make(); assert.equal(w.c.get().cert, first.cert); assert.match(w.c.view().error, /gone/)
  w.wrong = {}; w.proven = true; w.now += DAY; await w.c.look(IP); assert.notEqual(w.c.get().cert, first.cert); assert.deepEqual([w.c.view().error, w.changes, w.accounts.size], ['', 2, 1]); assert.ok(w.c.view().until > until)
  assert.equal(w.acme.filter(p => p === 'go').length, 1, 'a name that is still proven is not proven again')
  w.now = w.c.view().until; assert.equal(w.c.get(), null); assert.equal(w.c.view().until, null); assert.equal(w.c.view().state, 'getting')
  writeFileSync(join(w.at, 'https-cert.json'), '{"name":"x"}'); assert.equal(w.make().get(), null)
})
test('another name: the old certificate is no longer given out, the new one is got at once', async t => {
  const w = world(t); await w.c.look(IP); w.set = { ...w.set, httpsProvider: 'cloudflare', httpsName: 'hub.example.org' }
  assert.equal(w.c.get(), null); assert.equal(w.c.view().state, 'getting'); await w.c.look(IP); assert.equal(new X509Certificate(w.c.get().cert).checkHost('hub.example.org'), 'hub.example.org')
  w.set = { ...w.set, httpsProvider: '' }; assert.equal(w.c.get(), null, 'off is off')
})
test('settings changed in the middle: that attempt is dropped, the next one begins', async t => {
  const w = world(t), old = w.set
  w.wrong['acme.test/order'] = () => { if (w.set === old) { w.set = { ...old, httpsProvider: 'cloudflare', httpsName: 'hub.example.org' }; const p = w.c.look(IP); assert.equal(p, w.c.busy, 'one at a time') } }
  await w.c.look(IP); assert.deepEqual([w.c.view().state, w.c.view().name, w.changes], ['ready', 'hub.example.org', 1]); assert.ok(!w.said.join().includes('changed'))
  const o = world(t), c = o.make({ lookUp: () => { o.set = { ...o.set, httpsAgreed: false }; return [] } }); await c.look(IP)
  assert.equal(c.view().state, 'off'); assert.ok(!o.acme.includes('go')); assert.equal(o.txt.size, 0); assert.equal(o.waits.length, 1); assert.equal(readJson(join(o.at, 'https-tries.json')), null)
})
test('with Cloudflare: only what the hub made is touched', async t => {
  const name = 'hub.home.example.org', proof = `_acme-challenge.${name}`, w = world(t, { provider: 'cloudflare', name })
  w.records = [{ id: 'old', type: 'TXT', name: proof, content: '"left over"', comment: 'Made by Emberjar' }, { id: 'mine', type: 'TXT', name: proof, content: '"other"' }]
  await w.c.look(IP); assert.equal(w.c.view().state, 'ready', w.c.view().error); assert.deepEqual(w.records.map(r => [r.type, r.content, r.proxied]), [['TXT', '"other"', undefined], ['A', IP, false]])
  assert.deepEqual(w.asked.filter(a => a.includes('/zones?')).slice(0, 3).map(a => a.split('name=')[1]), [name, 'home.example.org', 'example.org'])
  const writes = () => w.asked.filter(a => /^(POST|PATCH|DELETE) api/.test(a)).length, n = writes(); await w.c.look(IP); assert.equal(writes(), n, 'nothing to change')
  await w.c.look('192.168.1.21'); assert.equal(w.records[1].content, '192.168.1.21'); w.records[1].proxied = true; await w.c.look('192.168.1.21'); assert.equal(w.records[1].proxied, false)
  await w.c.look('fd00::20'); assert.equal(w.records[2].type, 'AAAA')
  // Somebody's own: one into the home network is taken over, a public one is not.
  w.records = [{ id: 'a', type: 'A', name, content: '172.20.0.5' }]; await w.c.look(IP); assert.equal(w.records[0].content, IP)
  w.records = [{ id: 'a', type: 'A', name, content: '203.0.113.5' }]; await w.c.look(IP); assert.equal(w.records[0].content, '203.0.113.5'); assert.match(w.c.view().error, /already leads to 203\.0\.113\.5/); assert.equal(w.c.view().state, 'ready')
  w.records = ['10.0.0.1', '10.0.0.2'].map((content, i) => ({ id: `${i}`, type: 'A', name, content })); await w.c.look(IP); assert.match(w.c.view().error, /already leads/)
})
test('what Cloudflare can object to', async t => {
  const w = world(t, { provider: 'cloudflare', name: 'hub.example.org' })
  w.set = { ...w.set, httpsToken: 'made-up-but-wrong' }; await failed(w, /did not accept the token.*Invalid access token/); w.set = { ...w.set, httpsToken: TOKEN }
  w.zones[0].status = 'pending'; await failed(w, /"pending"/); w.zones = []; await failed(w, /Zone Read and DNS Write/)
  w.wrong['api.cloudflare.com'] = () => new Response('<html>', { status: 502 }); await failed(w, /could not do it: error 502/); assert.deepEqual(w.acme, [], "Let's Encrypt is not bothered")
})
test('what DuckDNS can object to', async t => {
  const w = world(t); w.set = { ...w.set, httpsToken: 'made-up-but-wrong' }; await failed(w, /name or the token is wrong/); await w.c.look(IP); assert.equal(w.said.length, 1, 'said once'); w.set = { ...w.set, httpsToken: TOKEN }
  w.wrong['www.duckdns.org'] = () => new Response('', { status: 503 }); await failed(w, /problem of its own \(503\)/)
  w.wrong['www.duckdns.org'] = u => new Error(`cannot open ${u} with ${TOKEN}`); await failed(w, /DuckDNS could not be reached.*\(token\)/)
  w.wrong['www.duckdns.org'] = () => Object.assign(new Error('fetch failed'), { cause: { code: 'ENOTFOUND' } }); await failed(w, /ENOTFOUND/)
  w.wrong['www.duckdns.org'] = () => Object.assign(new Error('fetch failed'), { cause: new Error('odd') }); await failed(w, /odd/)
  w.wrong['www.duckdns.org'] = () => new DOMException('x', 'TimeoutError'); await failed(w, /no answer within 30 seconds/); assert.deepEqual(w.acme, [])
  w.wrong['www.duckdns.org'] = u => u.searchParams.has('clear') && new Error('gone'); await w.c.look(IP); assert.equal(w.c.view().state, 'ready'); assert.match(w.said.join('\n'), /still there: DuckDNS could not be reached: gone/)
})
test('after a failure it waits longer each time, also after a start; a new token is tried at once', async t => {
  const w = world(t), tries = () => w.acme.filter(p => p === 'directory').length; w.wrong['acme.test'] = () => new Response('<html>', { status: 500 })
  await failed(w, /Let's Encrypt refused: error 500/); await w.c.look(IP); assert.equal(tries(), 1)
  for (const [i, minutes] of [1, 10, 100, 1440, 1440].entries()) {
    w.now += minutes * 60_000 - 1; await w.c.look(IP); assert.equal(tries(), i + 1, `not before ${minutes} minutes`)
    w.c = w.make(); w.now += 1; await w.c.look(IP); assert.equal(tries(), i + 2)
  }
  w.set = { ...w.set, httpsToken: 'made-up-token-0002' }; w.wrong = { 'acme.test': w.wrong['acme.test'], 'www.duckdns.org': () => new Response('OK') }; assert.equal(w.c.view().state, 'getting'); await w.c.look(IP); assert.equal(tries(), 7)
})
test('too many attempts: as long as the server says', async t => {
  const w = world(t), tries = () => w.acme.filter(p => p === 'order').length, limit = after => () => w.no('rateLimited', 'too many certificates (5) already issued', 429, after && { 'retry-after': after })
  w.wrong['acme.test/order'] = limit('7200'); await failed(w, /allows no more attempts for now: too many certificates/); w.now += 7_199_000; await w.c.look(IP); assert.equal(tries(), 1)
  w.now += 1000; w.wrong['acme.test/order'] = limit(new Date(w.now + 3 * DAY).toUTCString()); await w.c.look(IP); assert.equal(tries(), 2); w.now += 3 * DAY - 2000; await w.c.look(IP); assert.equal(tries(), 2)
  w.now += 2000; w.wrong['acme.test/order'] = limit('soon'); await w.c.look(IP); assert.equal(tries(), 3); w.now += 100 * 60_000; w.wrong = {}; await w.c.look(IP); assert.equal(w.c.view().state, 'ready')
})
test('a number that is too old is asked for anew, once', async t => {
  const w = world(t); w.wrong.nonces = 1; await w.c.look(IP); assert.equal(w.c.view().state, 'ready')
  const o = world(t); o.wrong.nonces = 2; await failed(o, /That number is not known/)
  const p = world(t); p.wrong['acme.test/nonce'] = () => new Response(null, { status: 503, headers: { 'retry-after': '60' } }); await failed(p, /error 503/)
})
test('a record that does not show up: Let’s Encrypt is not sent to look, and it is taken away', async t => {
  const w = world(t); let asked = 0
  w.c = w.make({ lookUp: () => { if (asked++ % 2) throw new Error('no net'); return ['of before'] } }); await failed(w, /did not show up/)
  assert.ok(!w.acme.includes('go')); assert.equal(w.txt.size, 0); assert.equal(w.waits.reduce((a, b) => a + b), 300_000)
})
test('what can go wrong on the way to the certificate', async t => {
  const one = async (wrong, like, more) => { const w = world(t, more); Object.assign(w.wrong, wrong); await failed(w, like); assert.equal(w.txt.size, 0); assert.equal(w.changes, 0); return w }
  await one({ proof: true }, /could not confirm the name: Incorrect TXT record/); await one({ order: true }, /We do not like it/); await one({ noDns: true }, /no proof by DNS/)
  await one({ 'acme.test/order/1': () => new Response('{"status":"invalid"}') }, /no reason/); await one({ 'acme.test/order/1': () => new Response('<html>') }, /cannot be read/)
  await one({ name: 'other.example.org' }, /does not fit/); await one({ 'acme.test/account': () => Response.json({ type: 'x:unauthorized', detail: 'main', subproblems: [{ detail: 'the terms\n have changed' }] }, { status: 403 }) }, /refused: the terms have changed/)
  const slow = await one({ slow: true }, /did not finish in time/); assert.ok(slow.waits.every(ms => ms === 20_000)); assert.ok(slow.waits.length <= 15)
})
test('an account that is gone is made anew, one that is damaged too', async t => {
  const w = world(t); await w.c.look(IP); w.accounts.clear(); w.now += 61 * DAY; await w.c.look(IP); assert.deepEqual([w.changes, w.accounts.size, w.c.view().error], [2, 1, ''])
  writeJson(join(w.at, 'https-account.json'), { directory: `${LE}directory`, key: 'x', url: 'y' }); w.now += 61 * DAY; await w.c.look(IP); assert.deepEqual([w.changes, w.accounts.size], [3, 2])
})
test('look never throws, whatever the parts around it do', async t => {
  const w = world(t); w.c = w.make({ changed: () => { throw new Error('front') } }); await w.c.look(IP); assert.equal(w.c.view().state, 'ready'); assert.match(w.said.at(-1), /front/); assert.equal(w.c.busy, null)
})
test('left to itself it waits for real and keeps quiet', async t => {
  // Its own waiting does not keep a program alive, so the test has to.
  const w = world(t), awake = setInterval(() => {}, 1000); t.after(() => clearInterval(awake)); let slow = true
  w.wrong['acme.test/order/1'] = () => { if (slow) { slow = false; return new Response('{"status":"pending"}', { headers: { 'retry-after': '0', 'replay-nonce': 'old' } }) } }
  const c = new Certificate({ folder: w.at, settings: () => w.set, fetch: w.fetch, lookUp: async n => w.txt.get(n) ?? [], directory: `${LE}directory` }), at = Date.now(); await c.look(IP); assert.equal(c.view().state, 'ready', c.view().error); assert.ok(Date.now() - at >= 990)
  assert.match(new Certificate({ folder: w.at, settings: () => w.set }).directory, /^https:\/\/acme-v02\.api\.letsencrypt\.org\/directory$/)
})

/** Name servers on 127.0.0.x, all on one port. `answers` maps "TYPE name" to values; a missing name does not exist. */
async function dns(t, hosts) {
  const pack = name => Buffer.concat([...name.split('.').map(l => Buffer.from([l.length, ...Buffer.from(l)])), Buffer.from([0])]), types = { 1: 'A', 2: 'NS', 16: 'TXT' }, asked = []; let port = 0
  for (const [host, answers] of Object.entries(hosts)) {
    const s = createSocket('udp4'); t.after(() => s.close())
    s.on('message', (m, from) => {
      let at = 12; const labels = []; while (m[at]) { labels.push(m.toString('latin1', at + 1, at + 1 + m[at])); at += m[at] + 1 }
      const type = m.readUInt16BE(at + 1), key = `${types[type]} ${labels.join('.')}`, found = answers[key]; asked.push(`${host} ${key}`)
      if (found === 'silent') return
      const rows = (Array.isArray(found) ? found : []).map(v => { const data = type === 1 ? Buffer.from(v.split('.').map(Number)) : type === 2 ? pack(v) : Buffer.concat([v].flat().map(p => Buffer.from([p.length, ...Buffer.from(p)]))), h = Buffer.from([0xc0, 12, 0, type, 0, 1, 0, 0, 0, 1, 0, data.length]); return Buffer.concat([h, data]) })
      const head = Buffer.from([m[0], m[1], 0x81, found === 'broken' ? 0x82 : found ? 0x80 : 0x83, 0, 1, 0, rows.length, 0, 0, 0, 0]); s.send(Buffer.concat([head, m.subarray(12, at + 5), ...rows]), from.port, from.address)
    })
    await new Promise((yes, no) => s.once('error', no).bind(port, host, yes)); port = s.address().port
  }
  return { port, asked, servers: [`127.0.0.1:${port}`] }
}
const TXT = `TXT _acme-challenge.${NAME}`, zone = { 'NS duckdns.org': ['ns1.duckdns.org', 'ns2.duckdns.org'], 'A ns1.duckdns.org': ['127.0.0.2'], 'A ns2.duckdns.org': ['127.0.0.3'] }
test('the name servers in charge are asked, and all have to know the record', { skip: process.platform === 'darwin' && 'only 127.0.0.1 is there' }, async t => {
  const second = { [TXT]: [] }, d = await dns(t, { '127.0.0.1': zone, '127.0.0.2': { [TXT]: [['ab', 'cd'], 'x'] }, '127.0.0.3': second }), ask = () => txtRecords(`_acme-challenge.${NAME}`, { ...d, timeout: 200 })
  assert.deepEqual(await ask(), []); second[TXT] = ['abcd']; assert.deepEqual(await ask(), ['abcd']); assert.ok(!d.asked.includes(`127.0.0.1 ${TXT}`), 'not the router, which would remember'); second[TXT] = 'broken'; assert.deepEqual(await ask(), ['abcd', 'x'], 'one that has a problem does not count')
})
test('where only the router answers, it has to do', async t => {
  const answers = { ...zone, 'A ns1.duckdns.org': [], 'A ns2.duckdns.org': 'broken', [TXT]: ['v'] }, d = await dns(t, { '127.0.0.1': answers }), ask = () => txtRecords(`_acme-challenge.${NAME}`, { ...d, timeout: 200 })
  assert.deepEqual(await ask(), ['v']); delete answers[TXT]; assert.deepEqual(await ask(), []); answers[TXT] = 'broken'; await assert.rejects(ask())
  answers['NS duckdns.org'] = 'broken'; answers[TXT] = ['w']; assert.deepEqual(await ask(), ['w'])
})
