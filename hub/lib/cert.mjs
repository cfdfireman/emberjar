// A certificate that every computer trusts, for a hub that only the home network reaches. Let's Encrypt gives one to whoever can put a
// TXT record under a name (ACME, RFC 8555, with its dns-01 challenge), so nothing has to be opened to the internet. DuckDNS or
// Cloudflare hold the record, and the name leads to the hub's private address.
import { X509Certificate, createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto'
import { Resolver } from 'node:dns/promises'
import { isIP } from 'node:net'
import { join } from 'node:path'
import { readJson, remove, writeJson } from './files.mjs'

export const DIRECTORY = 'https://acme-v02.api.letsencrypt.org/directory'
const DUCK = '.duckdns.org', CLOUDFLARE = 'https://api.cloudflare.com/client/v4'
// By this Cloudflare's records tell which of them the hub made: no other is ever changed or deleted unless it leads into a home network.
const MARK = 'Made by Emberjar'
const MINUTE = 60_000, DAY = 1440 * MINUTE, PATIENCE = 30_000
// What Let's Encrypt asks of programs that failed: soon at first, then once a day.
const PAUSES = [MINUTE, 10 * MINUTE, 100 * MINUTE, DAY]
const hash = text => createHash('sha256').update(text).digest('base64url')
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')

/** One element in DER, the form certificates are written in. */
export function der(tag, ...parts) {
  const body = Buffer.concat(parts.map(p => Buffer.from(p))), size = []
  for (let n = body.length; n > 0; n >>>= 8) size.unshift(n & 255)
  return Buffer.concat([Buffer.from(body.length < 128 ? [tag, body.length] : [tag, 128 | size.length, ...size]), body])
}
export function oid(text) {
  const [a, b, ...rest] = text.split('.').map(Number)
  return der(6, [a * 40 + b, ...rest.flatMap(n => { const all = [n & 127]; while (n > 127) { n = Math.floor(n / 128); all.unshift(128 | n & 127) } return all })])
}
export const ES256 = der(0x30, oid('1.2.840.10045.4.3.2'))
export const altName = name => der(0x30, oid('2.5.29.17'), der(4, der(0x30, der(0x82, Buffer.from(name)))))
/** What is asked for: a certificate for this name and the public half of this key, signed with the key. */
export function request(name, key) {
  const wish = der(0x30, oid('1.2.840.113549.1.9.14'), der(0x31, der(0x30, altName(name))))
  const what = der(0x30, der(2, [0]), der(0x30), createPublicKey(key).export({ type: 'spki', format: 'der' }), der(0xa0, wish))
  return der(0x30, what, ES256, der(3, [0], sign('sha256', what, key)))
}

const cleanName = name => String(name ?? '').trim().toLowerCase()
/** Throws a sentence for the person where these settings cannot work. Returns them cleaned, or null where https is off. */
export function checkHttps({ httpsName, httpsProvider, httpsToken } = {}) {
  if (!httpsProvider) return null
  if (!Object.hasOwn(PROVIDERS, httpsProvider)) throw new Error('Choose DuckDNS or Cloudflare.')
  const name = cleanName(httpsName), token = String(httpsToken ?? '').trim()
  if (name.length > 230 || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?=[a-z])[a-z0-9-]{0,62}[a-z0-9]$/.test(name)) throw new Error('Give a whole name such as my-hub.duckdns.org, without https:// and without a port.')
  if (httpsProvider === 'duckdns' && !name.endsWith(DUCK)) throw new Error('A name at DuckDNS ends in .duckdns.org.')
  // One with a line break in it would come back in the error message of fetch. Theirs have 36 characters and more.
  if (!/^[\x21-\x7e]{16,300}$/.test(token)) throw new Error('Give the whole token as the provider shows it, without spaces.')
  return { name, provider: httpsProvider, token }
}
/** An address other computers can reach this server at. One of IPv4 may come in the clothes of IPv6. */
function plainIp(ip) {
  const s = String(ip ?? '').replace(/^::ffff:(?=\d+\.)/i, '')
  if (!isIP(s) || s.includes('%') || /^(?:0|127|169\.254)\.|^::1?$|^fe80:/i.test(s)) throw new Error(`"${s.slice(0, 60)}" is not an address that other computers can reach this server at.`)
  return s
}
const isPrivate = ip => /^(?:10|192\.168|172\.(?:1[6-9]|2\d|3[01])|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\.|^f[cd][0-9a-f]{2}:/i.test(ip)

class DuckDns {
  constructor(job, ask) { Object.assign(this, job, { ask }) }
  async update(what) {
    // It knows only the part before .duckdns.org, and everything under that has the same records.
    const query = new URLSearchParams({ domains: this.name.slice(0, -DUCK.length).split('.').at(-1), token: this.token, ...what })
    const r = await this.ask('DuckDNS', `https://www.duckdns.org/update?${query}`)
    if (r.ok && r.text.trim().startsWith('OK')) return
    throw new Error(r.ok || r.status < 500 ? 'DuckDNS did not accept it: the name or the token is wrong.' : `DuckDNS has a problem of its own (${r.status}).`)
  }
  point(ip) { return this.update(isIP(ip) === 6 ? { ipv6: ip } : { ip }) }
  put(value) { this.value = value; return this.update({ txt: value }) }
  clear() { return this.update({ txt: this.value, clear: 'true' }) }
}

class Cloudflare {
  constructor(job, ask) { Object.assign(this, job, { ask, record: `_acme-challenge.${job.name}` }) }
  async call(path, method = 'GET', body) {
    const r = await this.ask('Cloudflare', CLOUDFLARE + path, { method, headers: { authorization: `Bearer ${this.token}`, ...(body && { 'content-type': 'application/json' }) }, ...(body && { body: JSON.stringify(body) }) })
    let said = null; try { said = JSON.parse(r.text) } catch { /* a page in place of an answer */ }
    if (r.ok && said?.success) return said.result
    const why = said?.errors?.[0]?.message ?? `error ${r.status}`
    throw new Error([401, 403].includes(r.status) ? `Cloudflare did not accept the token, or it lacks a permission: ${why}` : `Cloudflare could not do it: ${why}`)
  }
  async records(type, name) {
    this.zone ??= await this.find()
    return this.call(`/zones/${this.zone}/dns_records?${new URLSearchParams({ type, name })}`)
  }
  /** The domain the name belongs to: the longest one that this token may see. */
  async find() {
    for (let at = this.name; at.includes('.'); at = at.slice(at.indexOf('.') + 1)) {
      const [zone] = await this.call(`/zones?${new URLSearchParams({ name: at })}`)
      if (zone && zone.status !== 'active') throw new Error(`Cloudflare does not look after ${at} yet: its state there is "${zone.status}".`)
      if (zone) return zone.id
    }
    throw new Error(`Cloudflare shows this token no domain for ${this.name}: it needs the permissions Zone Read and DNS Write for that domain.`)
  }
  async point(ip) {
    const type = isIP(ip) === 6 ? 'AAAA' : 'A', all = await this.records(type, this.name), [had] = all
    const what = { type, name: this.name, content: ip, ttl: 60, proxied: false }
    if (!had) return this.call(`/zones/${this.zone}/dns_records`, 'POST', { ...what, comment: MARK })
    if (all.length === 1 && had.content === ip && !had.proxied) return
    // This may be somebody's web site.
    if (all.length > 1 || had.comment !== MARK && !isPrivate(had.content)) throw new Error(`${this.name} already leads to ${had.content} at Cloudflare: delete that record there or choose another name.`)
    await this.call(`/zones/${this.zone}/dns_records/${had.id}`, 'PATCH', what)
  }
  async put(value) {
    // One may be left from a time when the hub was stopped in the middle.
    await this.clear()
    await this.call(`/zones/${this.zone}/dns_records`, 'POST', { type: 'TXT', name: this.record, content: `"${value}"`, ttl: 60, comment: MARK })
  }
  async clear() {
    for (const r of await this.records('TXT', this.record)) if (r.comment === MARK) await this.call(`/zones/${this.zone}/dns_records/${r.id}`, 'DELETE')
  }
}
const PROVIDERS = { duckdns: DuckDns, cloudflare: Cloudflare }

/** The TXT values that all name servers in charge of this name give out. Those are asked themselves, as Let's Encrypt does: the router at
 *  home remembers for a while that there was nothing. Where it lets nobody else be asked, it has to do. */
export async function txtRecords(name, { servers, port = 53, timeout = 3000 } = {}) {
  const at = who => { const r = new Resolver({ timeout, tries: 2 }); if (who) r.setServers(who); return r }
  const txt = r => r.resolveTxt(name).then(all => all.map(parts => parts.join('')), e => { if (['ENODATA', 'ENOTFOUND'].includes(e.code)) return []; throw e })
  const home = at(servers)
  let hosts = []
  for (let zone = name.slice(name.indexOf('.') + 1); zone.includes('.') && !hosts.length; zone = zone.slice(zone.indexOf('.') + 1)) hosts = await home.resolveNs(zone).catch(() => [])
  const ips = new Set((await Promise.all(hosts.map(h => home.resolve4(h).catch(() => [])))).flat())
  const all = (await Promise.all([...ips].slice(0, 12).map(ip => txt(at([`${ip}:${port}`])).catch(() => null)))).filter(Boolean)
  return all.length ? all[0].filter(v => all.every(a => a.includes(v))) : txt(home)
}

/** How long a server asks to wait, in ms: it says so in seconds or as a date. */
function waitOf(r, now) {
  const said = r.headers.get('retry-after')
  if (!said) return undefined
  const ms = /^\d+$/.test(said) ? said * 1000 : Date.parse(said) - now
  return Number.isFinite(ms) ? Math.min(Math.max(ms, 0), 8 * DAY) : undefined
}
const bodyOf = r => { try { return JSON.parse(r.text) } catch { throw new Error("Let's Encrypt gave an answer that cannot be read.") } }

/** Talks to Let's Encrypt. Each request is signed with the account's key and carries a number the server gave out for one use. */
class Acme {
  constructor({ directory, path, ask, pause, now }) { Object.assign(this, { directory, path, ask: (...a) => ask("Let's Encrypt", ...a), pause, now }) }

  problem(r) {
    let p = null; try { p = JSON.parse(r.text) } catch { /* a page in place of an answer */ }
    const type = String(p?.type ?? '').split(':').at(-1), why = p?.subproblems?.[0]?.detail ?? p?.detail ?? `error ${r.status}`
    return Object.assign(new Error(type === 'rateLimited' ? `Let's Encrypt allows no more attempts for now: ${why}` : `Let's Encrypt refused: ${why}`), { type, wait: waitOf(r, this.now()) })
  }
  async open() {
    const r = await this.ask(this.directory)
    if (!r.ok) throw this.problem(r)
    this.at = bodyOf(r)
    const had = readJson(this.path)
    try { this.key = had.directory === this.directory && createPrivateKey(had.key) } catch { /* none, or damaged */ }
    this.account = this.key ? had.url : ''
    if (!this.key) this.key = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey
    const { crv, kty, x, y } = createPublicKey(this.key).export({ format: 'jwk' })
    this.jwk = { crv, kty, x, y }
    if (!this.account) await this.register()
  }
  /** Only called where the person accepted the terms. With a key it already knows, the server gives the account that is there. */
  async register() {
    const keep = url => writeJson(this.path, { directory: this.directory, key: this.key.export({ type: 'pkcs8', format: 'pem' }), url })
    this.account = ''; keep('')
    this.account = (await this.post(this.at.newAccount, { termsOfServiceAgreed: true })).headers.get('location')
    keep(this.account)
  }
  async number() {
    const r = await this.ask(this.at.newNonce, { method: 'HEAD' })
    if (!r.ok) throw this.problem(r)
    return r.headers.get('replay-nonce')
  }
  async post(url, payload, again = true) {
    const nonce = this.nonce || await this.number()
    const head = encode({ alg: 'ES256', nonce, url, ...(this.account ? { kid: this.account } : { jwk: this.jwk }) }), body = payload === undefined ? '' : encode(payload)
    const signature = sign('sha256', Buffer.from(`${head}.${body}`), { key: this.key, dsaEncoding: 'ieee-p1363' }).toString('base64url')
    const r = await this.ask(url, { method: 'POST', headers: { 'content-type': 'application/jose+json' }, body: JSON.stringify({ protected: head, payload: body, signature }) })
    this.nonce = r.headers.get('replay-nonce')
    if (r.ok) return r
    const p = this.problem(r)
    // The number was too old, which happens after a wait. The refusal brings a new one.
    if (p.type === 'badNonce' && again) return this.post(url, payload, false)
    throw p
  }
  async order(name) {
    const ask = () => this.post(this.at.newOrder, { identifiers: [{ type: 'dns', value: name }] })
    const r = await ask().catch(async e => { if (e.type !== 'accountDoesNotExist') throw e; await this.register(); return ask() })
    return { ...bodyOf(r), url: r.headers.get('location') }
  }
  async till(url, isDone) {
    for (let waited = 0, step = 1000; ; step = Math.min(step * 2, 10_000)) {
      const r = await this.post(url), v = bodyOf(r)
      if (v.status === 'invalid') throw new Error(`Let's Encrypt could not confirm the name: ${(v.challenges?.find(c => c.error) ?? v).error?.detail ?? 'it gave no reason'}`)
      if (isDone(v)) return v
      const ms = Math.min(Math.max(waitOf(r, this.now()) ?? step, 1000), MINUTE)
      if ((waited += ms) > 5 * MINUTE) throw new Error("Let's Encrypt did not finish in time.")
      await this.pause(ms)
    }
  }
  /** The whole way to a certificate. `prove` gets the value for the TXT record, and what to do once it can be seen. */
  async get(name, key, prove) {
    await this.open()
    const order = await this.order(name)
    for (const url of order.authorizations) {
      const a = bodyOf(await this.post(url))
      // It remembers for some weeks that the name was proven.
      if (a.status === 'valid') continue
      const c = a.challenges?.find(x => x.type === 'dns-01')
      if (!c) throw new Error("Let's Encrypt offers no proof by DNS for this name.")
      await prove(hash(`${c.token}.${hash(JSON.stringify(this.jwk))}`), async () => { await this.post(c.url, {}); await this.till(url, v => v.status === 'valid') })
    }
    await this.till(order.url, v => v.status === 'ready')
    await this.post(order.finalize, { csr: request(name, key).toString('base64url') })
    return (await this.post((await this.till(order.url, v => v.status === 'valid')).certificate)).text
  }
}

/** Reads a certificate with its key. Throws where they do not fit together or are for another name. */
function read(name, cert, key) {
  const x = new X509Certificate(cert)
  if (!x.checkHost(name) || !x.checkPrivateKey(createPrivateKey(key))) throw new Error("The certificate from Let's Encrypt does not fit.")
  return { name, cert, key, from: Date.parse(x.validFrom), until: Date.parse(x.validTo) }
}
const idOf = s => hash(JSON.stringify([s.httpsProvider, cleanName(s.httpsName), String(s.httpsToken ?? '').trim()]))
class Dropped extends Error {}
/** One line, without the token: DuckDNS has it in the address, and what goes wrong may repeat that. */
const clean = (token, text) => [token, token && encodeURIComponent(token)].filter(Boolean).reduce((all, t) => all.replaceAll(t, '(token)'), String(text)).replace(/[\s\x00-\x1f]+/g, ' ').trim().slice(0, 500)

export class Certificate {
  constructor({ folder, settings, fetch: f = fetch, now = Date.now, log = () => {}, lookUp = txtRecords, pause = ms => new Promise(r => setTimeout(r, ms).unref()), directory = DIRECTORY, changed = () => {} }) {
    Object.assign(this, { settings, fetch: f, now, log, lookUp, pause, directory, changed })
    this.paths = { cert: join(folder, 'https-cert.json'), account: join(folder, 'https-account.json'), tries: join(folder, 'https-tries.json') }
    const had = readJson(this.paths.cert)
    try { this.kept = read(had.name, had.cert, had.key) } catch { this.kept = null }
    // Kept on disk, so that a hub that is started again and again does not ask each time.
    this.tries = readJson(this.paths.tries)
    this.snag = null; this.isGetting = false; this.busy = null; this.again = false
  }

  get() {
    const s = this.settings(), k = this.kept
    return s.httpsProvider && k && k.name === cleanName(s.httpsName) && this.now() < k.until ? { cert: k.cert, key: k.key } : null
  }

  /** "ready" with an error means: renewing failed, the one there is still works. */
  view() {
    const s = this.settings(), id = idOf(s), isReady = Boolean(this.get())
    const error = [this.snag, this.tries].find(t => t?.id === id && t.error)?.error ?? ''
    const state = !s.httpsProvider ? 'off' : isReady ? 'ready' : this.isGetting ? 'getting' : error ? 'failed' : s.httpsAgreed ? 'getting' : 'off'
    return { state, name: cleanName(s.httpsName), until: isReady ? this.kept.until : null, error: ['off', 'getting'].includes(state) ? '' : error }
  }

  /** To be called about once an hour and after each change of the settings. Never throws; view() tells how it went. */
  look(ip) {
    this.ip = ip; this.again = true
    this.busy ??= (async () => {
      try { while (this.again) { this.again = false; await this.#once() } }
      catch (e) { this.log(`https: ${e.message}`) }
      finally { this.busy = null }
    })()
    return this.busy
  }

  async #once() {
    const s = this.settings(), id = idOf(s)
    let job = null
    const snag = e => {
      const error = clean(job?.token, e.message)
      if (this.snag?.id !== id || this.snag.error !== error) this.log(`https: ${error}`)
      this.snag = { id, error }
    }
    try { job = checkHttps(s) } catch (e) { return snag(e) }
    if (!job || !s.httpsAgreed) return
    const dns = new PROVIDERS[job.provider](job, (...a) => this.#ask(...a))
    try { await dns.point(plainIp(this.ip)) } catch (e) { return snag(e) }
    this.snag = null
    const k = this.kept, now = this.now(), had = this.tries
    if (k?.name === job.name && k.until - now >= (k.until - k.from) / 3) return
    if (had?.id === id && now < had.next) return
    // Noted before it begins: it may never come to the end.
    const count = had?.id === id ? had.count + 1 : 1, wait = PAUSES[Math.min(count, PAUSES.length) - 1]
    const note = (error, ms) => writeJson(this.paths.tries, this.tries = { id, count, next: this.now() + ms, error })
    note(had?.id === id ? had.error : '', wait)
    this.isGetting = true
    try {
      const key = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' })
      const still = () => { const s = this.settings(); if (idOf(s) !== id || !s.httpsAgreed) throw new Dropped('The settings were changed.') }
      const acme = new Acme({ directory: this.directory, path: this.paths.account, ask: async (...a) => { still(); return this.#ask(...a) }, pause: this.pause, now: this.now })
      const cert = await acme.get(job.name, key, (value, go) => this.#prove(job, dns, value, still, go))
      const got = read(job.name, cert, key)
      writeJson(this.paths.cert, got)
      this.kept = got; this.tries = null; remove(this.paths.tries)
      this.log(`https: the certificate for ${job.name} is there, until ${new Date(got.until).toISOString().slice(0, 10)}`)
    } catch (e) {
      if (e instanceof Dropped) { this.tries = null; return remove(this.paths.tries) }
      const error = clean(job.token, e.message)
      note(error, Math.max(wait, e.wait ?? 0))
      return this.log(`https: ${error}`)
    } finally { this.isGetting = false }
    this.changed()
  }

  /** Puts the record there, waits until it can be seen, has it looked at, and takes it away again however that went. */
  async #prove(job, dns, value, still, go) {
    try {
      await dns.put(value)
      for (let waited = 0; ; waited += 5000) {
        still()
        const seen = await (async () => this.lookUp(`_acme-challenge.${job.name}`))().catch(() => [])
        if (seen.includes(value)) break
        // Not asking Let's Encrypt then: each failed look counts against the name.
        if (waited >= 5 * MINUTE) throw new Error(`The proof for ${job.name} did not show up in the DNS within 5 minutes.`)
        await this.pause(5000)
      }
      await go()
    } finally { await dns.clear().catch(e => this.log(`https: the TXT record is still there: ${clean(job.token, e.message)}`)) }
  }

  async #ask(who, url, options) {
    try {
      const r = await this.fetch(url, { redirect: 'error', signal: AbortSignal.timeout(PATIENCE), ...options, headers: { 'user-agent': 'Emberjar (node.js fetch)', ...options?.headers } })
      return { ok: r.ok, status: r.status, headers: r.headers, text: await r.text() }
    } catch (e) { throw new Error(`${who} could not be reached: ${e.name === 'TimeoutError' ? 'no answer within 30 seconds' : e.cause?.code ?? e.cause?.message ?? e.message}`) }
  }
}
