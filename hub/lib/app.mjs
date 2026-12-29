// The web server: the page, what it asks for, the computers' reports, the MCP endpoint and the installers.
import { createReadStream, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { listFiles } from './files.mjs'
import { cleanName } from './keys.mjs'
import { lookUp } from './lookup.mjs'
import { Setups } from './setup.mjs'
import { asked } from './traffic.mjs'

const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', svg: 'image/svg+xml', webp: 'image/webp', json: 'application/json', ps1: 'text/plain; charset=utf-8', sh: 'text/plain; charset=utf-8' }
const PAGE = { '/': 'index.html', '/app.js': 'app.js', '/view.js': 'view.js', '/help.js': 'help.js', '/style.css': 'style.css', '/icon.svg': 'icon.svg', '/manifest.json': 'manifest.json' }
const SAFE = {
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cross-origin-opener-policy': 'same-origin',
}
const HOST = /^(?:[a-z0-9](?:[a-z0-9.-]{0,250}[a-z0-9])?|\[[0-9a-f:.]+\])(?::\d{1,5})?$/i
const CODE = /^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/
class Refused extends Error { constructor(status, message) { super(message); this.status = status } }

export const DEFAULTS = { publicUrl: '', autoUpdate: true, autoAdd: true, historyDays: 0, githubToken: '', embedUrl: '', embedModel: '', embedKey: '', allowedHosts: [], onlyAllowed: false }
const SECRETS = ['githubToken', 'embedKey']
/** What was typed in the settings, or an error that says what is wrong with it. */
export function settingsFrom(before, given) {
  const next = { ...before }
  for (const [k, v] of Object.entries(given ?? {})) {
    if (!Object.hasOwn(DEFAULTS, k)) throw new Refused(400, `There is no setting ${k.slice(0, 40)}.`)
    if (k === 'allowedHosts') {
      if (!Array.isArray(v) || v.length > 200 || !v.every(h => typeof h === 'string' && /^[\w*.-]{1,200}$/.test(h))) throw new Refused(400, 'A host is a name such as docs.example.com or *.example.com.')
    } else if (typeof v !== typeof DEFAULTS[k] || String(v).length > 500) throw new Refused(400, `${k} can not be that.`)
    if (k === 'historyDays' && (!Number.isInteger(v) || v < 0 || v > 3650)) throw new Refused(400, 'The history is kept for ever, or for 1 to 3650 days.')
    if ((k === 'publicUrl' || k === 'embedUrl') && v !== '' && !/^https?:\/\/[^\s/]+[^\s]*$/.test(v)) throw new Refused(400, 'An address begins with http:// or https://')
    next[k] = k === 'publicUrl' ? v.replace(/\/+$/, '') : v
  }
  if (next.embedModel && !next.embedUrl) throw new Refused(400, 'Search by meaning needs the address of the server too.')
  return next
}

export function createApp({ folder, keys, status, history, docs, engine, mcp, programs, update, settings, version, secure = false, log = () => {}, traffic }) {
  const shots = join(folder, 'public', 'shots')
  const files = new Map(Object.entries(PAGE).map(([at, name]) => [at, { type: TYPES[name.split('.').at(-1)], body: readFileSync(join(folder, 'public', name)) }]))
  for (const name of listFiles(shots)) if (name.endsWith('.webp')) files.set(`/shots/${name}`, { type: TYPES.webp, body: readFileSync(join(shots, name)), keep: 'max-age=86400' })
  const scripts = { ps1: readFileSync(join(folder, 'install', 'install.ps1'), 'utf8'), sh: readFileSync(join(folder, 'install', 'install.sh'), 'utf8') }
  const setups = new Setups()
  const computers = () => keys.list().filter(k => k.role === 'computer')

  function addressOf(q) {
    if (settings.value.publicUrl) return settings.value.publicUrl
    if (!HOST.test(q.headers.host ?? '')) throw new Refused(400, 'That is not a host name.')
    return `${secure ? 'https' : 'http'}://${q.headers.host}`
  }
  const cookie = q => /(?:^|;\s*)emberjar=([\w-]+)/.exec(q.headers.cookie ?? '')?.[1]
  const bearer = q => /^Bearer ([\w-]+)$/i.exec(q.headers.authorization ?? '')?.[1]
  function who(q, ...roles) {
    const key = keys.check(bearer(q) ?? (roles.includes('admin') ? cookie(q) : null))
    if (!key) throw new Refused(401, 'Sign in first.')
    if (!roles.includes(key.role)) throw new Refused(403, 'This key is for something else.')
    return key
  }
  // A page elsewhere must not use this one's cookie.
  function near(q) {
    const from = q.headers.origin
    if (!from) return
    let host = null; try { host = new URL(from).host } catch { /* "null" */ }
    if (host !== q.headers.host && from !== settings.value.publicUrl) throw new Refused(403, 'Not from that page.')
  }
  async function json(q, most = 1 << 20) {
    const parts = []; let size = 0
    // What is too much is let go by, so that the answer still arrives; what never ends is cut off.
    for await (const p of q) { if ((size += p.length) <= most) parts.push(p); else if (size > most * 20) q.destroy() }
    if (size > most) throw new Refused(413, 'That is too much at once.')
    try { return JSON.parse(Buffer.concat(parts).toString('utf8') || '{}') } catch { throw new Refused(400, 'That is not JSON.') }
  }
  const send = (r, code, body, more = {}) => {
    const isText = typeof body === 'string' || Buffer.isBuffer(body)
    r.writeHead(code, { ...SAFE, 'cache-control': 'no-store', ...(body !== undefined && { 'content-type': isText ? TYPES.html : TYPES.json }), ...more })
    r.end(body === undefined ? undefined : isText ? body : JSON.stringify(body))
  }

  const state = () => ({
    version, computers: status.view(computers()).map(c => ({ ...c, isAsked: setups.isWaiting(c.id) })), traffic: traffic.view(), docs: docs.list(), engine: engine.state, log: mcp.log.slice(0, 100), history: history.view(),
    keys: keys.list().filter(k => k.role !== 'computer'), update: { ...update.state, isPossible: update.isPossible },
    settings: Object.fromEntries(Object.entries(settings.value).map(([k, v]) => SECRETS.includes(k) ? [k, v !== ''] : [k, v])),
  })

  const lines = (at, code) => ({
    tray: `irm '${at}/install.ps1?code=${code}' | iex`, node: `irm '${at}/install.ps1?code=${code}&app=node' | iex`, linux: `curl -fsSL '${at}/install.sh?code=${code}' | sh`,
  })

  async function installer(q, r, url, kind) {
    const code = url.searchParams.get('code') ?? '', app = url.searchParams.get('app') === 'node' ? 'node' : 'tray'
    if (!CODE.test(code)) throw new Refused(400, 'echo "Get this line from the hub: Add a computer."')
    const wanted = kind === 'sh' ? { X64: 'emberjar-node-linux-x64', ARM64: 'emberjar-node-linux-arm64' } : { X64: app === 'node' ? 'emberjar-node-win-x64.exe' : 'LiveStatusTray.exe' }
    let text = scripts[kind].replaceAll('__HUB__', addressOf(q).replace(/[^\w:/.[\]-]/g, '')).replaceAll('__CODE__', code).replaceAll('__APP__', app)
    for (const [k, name] of Object.entries(wanted)) text = text.replaceAll(`__${k}__`, (await programs.get(name).catch(e => (log(`${name}: ${e.message}`), null)))?.sha256 ?? '')
    send(r, 200, text, { 'content-type': TYPES[kind] })
  }

  async function route(q, r) {
    const url = new URL(q.url, 'http://x'), at = url.pathname, is = (method, path) => q.method === method && at === path
    if (q.method === 'GET' && files.has(at)) { const f = files.get(at); return send(r, 200, f.body, { 'content-type': f.type, 'cache-control': f.keep ?? 'no-cache' }) }
    if (is('GET', '/healthz')) return send(r, 200, { ok: true, version, engine: engine.state })
    if (is('GET', '/install.ps1')) return installer(q, r, url, 'ps1')
    if (is('GET', '/install.sh')) return installer(q, r, url, 'sh')
    if (q.method === 'GET' && at.startsWith('/dl/')) {
      const file = await programs.get(at.slice(4))
      if (!file) throw new Refused(404, 'There is no such program.')
      r.writeHead(200, { ...SAFE, 'content-type': 'application/octet-stream', 'content-length': file.size, 'cache-control': 'no-store' })
      const to = traffic.whose(q), name = at.slice(4)
      return createReadStream(file.path).on('error', () => r.destroy()).on('data', d => traffic.add(to, 'down', d.length, name)).pipe(r)
    }
    near(q)
    if (at === '/mcp') {
      const key = who(q, 'tools', 'admin')
      if (q.method !== 'POST') return send(r, 405, undefined, { allow: 'POST' })
      let message
      try { message = await json(q) } catch (e) { return send(r, e.status ?? 400, { jsonrpc: '2.0', error: { code: -32700, message: e.message } }) }
      const from = key.of ?? traffic.whose(q), what = asked(message)
      traffic.trade(from, message, undefined, what)
      const { status: code, body } = await mcp.handle(q.headers, message, key)
      if (body) traffic.add(from, 'down', Buffer.byteLength(JSON.stringify(body)), what)
      return send(r, code, body)
    }
    if (is('POST', '/api/pair')) {
      const { code, name, os } = await json(q, 10_000)
      const made = keys.pair(code, name, os)
      if (!made) throw new Refused(403, 'This code is used up or too old.')
      for (const m of status.view()) if (!keys.has(m.id)) { status.forget(m.id); traffic.forget(m.id) }
      // The line that does it all: the program connects the AI tools as soon as it reports.
      if (made.all) setups.ask(made.id, { docs: true }, 15 * 60_000)
      status.tell()
      return send(r, 200, { token: made.token, name: made.name })
    }
    if (is('POST', '/api/prove')) {
      const { id, nonce } = await json(q, 10_000)
      const proof = keys.prove(id, nonce, `${q.socket.localAddress.replace(/^::ffff:/, '')}:${q.socket.localPort}`)
      if (!proof) throw new Refused(404, 'This hub does not know that computer.')
      return send(r, 200, { proof })
    }
    if (is('POST', '/api/report')) {
      const key = who(q, 'computer')
      const said = await json(q), before = status.all.get(key.id)
      if (!status.report(key, said)) throw new Refused(400, 'That is not a report.')
      traffic.lives(key.id, q)
      traffic.trade(key.id, said, undefined, 'live status')
      traffic.direct(key.id, before, status.all.get(key.id))
      const next = setups.next(key.id, status.all.get(key.id))
      return next ? send(r, 200, { setup: next }) : send(r, 204)
    }
    if (is('POST', '/api/history')) {
      const key = who(q, 'computer'), sent = await json(q, 4 << 20)
      traffic.trade(key.id, sent, undefined, 'conversation history')
      const kept = history.put(key.name, sent)
      if (kept === null) throw new Refused(400, 'That is no history.')
      return send(r, 200, { kept })
    }
    if (is('POST', '/api/connect')) {
      const token = keys.connect(who(q, 'computer'), await json(q, 10_000))
      if (token === null) throw new Refused(400, 'That is not an AI tool.')
      status.tell()
      return send(r, 200, { key: token })
    }
    // Asked for often while somebody looks at it, so it is not itself counted.
    if (is('GET', '/api/traffic')) return send(r, 200, { lanes: traffic.near(who(q, 'computer').id) })
    if (is('POST', '/api/lookup')) {
      const key = who(q, 'computer'), began = Date.now()
      const wanted = await json(q, 100_000)
      traffic.trade(key.id, wanted, undefined, 'docs for a prompt')
      const { text, libraries, coming } = await lookUp(docs, wanted, { mayAdd: settings.value.autoAdd, log })
      // Which libraries, but nothing of what the person wrote.
      if (text) mcp.note({ at: began, who: key.name, tool: 'automatic lookup', about: coming.length ? `reading ${coming.join(', ')}` : '', library: libraries.join(', '), ms: Date.now() - began, ok: true })
      traffic.add(key.id, 'down', Buffer.byteLength(text), libraries.length ? `${libraries.join(', ')} docs` : 'no docs fit')
      return send(r, 200, { text })
    }
    if (is('POST', '/api/login')) {
      const { key } = await json(q, 10_000)
      if (keys.check(key)?.role !== 'admin') throw new Refused(401, 'That is not a sign-in key.')
      return send(r, 200, { ok: true }, { 'set-cookie': `emberjar=${key}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000${secure || settings.value.publicUrl.startsWith('https:') ? '; Secure' : ''}` })
    }
    if (is('POST', '/api/logout')) return send(r, 200, { ok: true }, { 'set-cookie': 'emberjar=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' })

    const admin = who(q, 'admin')
    if (is('GET', '/api/state')) return send(r, 200, state())
    if (is('GET', '/api/events')) return events(q, r, admin)
    if (is('GET', '/api/presets')) return send(r, 200, await docs.presets())
    if (is('GET', '/api/search')) return send(r, 200, await docs.search({ query: (url.searchParams.get('q') ?? '').slice(0, 500), library: url.searchParams.get('library') ?? '', limit: 8, maxChars: 20_000 }))
    if (at === '/api/history' && q.method === 'GET') {
      const get = k => (url.searchParams.get(k) ?? '').slice(0, 500), query = get('q')
      return send(r, 200, query.trim() ? history.search({ query, tool: get('tool'), computer: get('computer'), limit: 30, most: 500 }) : history.list({ tool: get('tool'), computer: get('computer'), before: Number(get('before')) || 0 }))
    }
    if (is('DELETE', '/api/history')) return send(r, 200, { removed: history.clear(url.searchParams.get('computer') ?? '') })
    const talk = /^\/api\/history\/([0-9a-f]{16})$/.exec(at)?.[1]
    if (talk && q.method === 'GET') { const t = history.read(talk, { from: Number(url.searchParams.get('from')) || 0, most: 60_000 }); if (t) return send(r, 200, t) }
    if (talk && q.method === 'DELETE' && history.remove(talk)) return send(r, 200, { removed: 1 })
    if (is('POST', '/api/code')) { const { code, until } = keys.makeCode({ all: (await json(q)).all === true }); return send(r, 200, { code, until, at: addressOf(q), lines: lines(addressOf(q), code) }) }
    if (is('POST', '/api/keys')) {
      const { role, name } = await json(q)
      if (!['admin', 'tools'].includes(role)) throw new Refused(400, 'A key is for signing in or for AI tools.')
      return send(r, 200, { ...keys.make(role, cleanName(name) || 'AI tools'), at: addressOf(q) })
    }
    if (is('POST', '/api/setup')) {
      const { id, tools, docs: withDocs, off, history: keep } = await json(q)
      const c = status.view().find(c => c.id === id)
      if (!c?.online) throw new Refused(409, 'That computer is offline.')
      if (!c.setup) throw new Refused(409, 'The program on that computer is too old for this. It updates by itself within a few hours.')
      if (keep !== undefined && c.setup.history === null) throw new Refused(409, 'The program on that computer is too old to send its conversations. It updates by itself within a few hours.')
      setups.ask(id, { tools, docs: withDocs, off, history: keep }); status.tell()
      return send(r, 202, { ok: true })
    }
    if (is('POST', '/api/docs')) { const { source, library, version: v, every, maxPages } = await json(q); return send(r, 200, await docs.add({ source, library, version: v, every, maxPages })) }
    if (is('POST', '/api/upload')) return send(r, 200, { source: await docs.upload(url.searchParams.get('name') ?? '', q) })
    if (is('PUT', '/api/settings')) {
      const next = settingsFrom(settings.value, await json(q)), isEngines = ['githubToken', 'embedUrl', 'embedModel', 'embedKey', 'allowedHosts', 'onlyAllowed'].some(k => JSON.stringify(next[k]) !== JSON.stringify(settings.value[k]))
      settings.set(next)
      history.trim()
      if (isEngines) engine.restart().catch(e => log(e.message))
      return send(r, 200, state())
    }
    if (is('POST', '/api/update')) { update.check().catch(e => log(e.message)); return send(r, 202, { ok: true }) }
    const [, kind, id, what] = /^\/api\/(keys|docs)\/([0-9a-f]+)(?:\/(refresh))?$/.exec(at) ?? []
    let isDone = null
    if (kind === 'keys' && q.method === 'DELETE') { isDone = keys.revoke(id); if (isDone) { status.forget(id); traffic.forget(id); setups.forget(id); status.tell() } }
    if (kind === 'docs' && q.method === 'DELETE' && !what) isDone = await docs.remove(id)
    if (kind === 'docs' && q.method === 'POST' && what) isDone = docs.refresh(id)
    if (kind === 'docs' && q.method === 'PATCH') isDone = docs.setEvery(id, (await json(q)).every)
    if (!isDone) throw new Refused(404, 'There is no such thing here.')
    send(r, 200, state())
  }

  /** The state, whenever it has changed, and looked at every other second for what does not tell by itself. */
  function events(q, r, admin) {
    r.writeHead(200, { ...SAFE, 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' })
    let before = '', quiet = 0
    const tell = () => {
      if (!keys.has(admin.id)) return r.end()
      const now = JSON.stringify(state())
      if (now !== before) { before = now; quiet = 0; r.write(`data: ${now}\n\n`) } else if (++quiet > 10) { quiet = 0; r.write(': still here\n\n') }
    }
    const deaf = [status.listen(tell), traffic.listen(tell), history.listen(tell)], clock = setInterval(tell, 2000)
    r.on('close', () => { for (const d of deaf) d(); clearInterval(clock) })
    tell()
  }

  return async (q, r) => {
    try { await route(q, r) }
    catch (e) {
      if (r.headersSent) return r.destroy()
      // What went wrong in here is said plainly: only the person and their own tools ever see it.
      const code = e instanceof Refused ? e.status : 400
      if (!(e instanceof Refused)) log(`${q.method} ${q.url.split('?')[0]}: ${e.message}`)
      send(r, code, /^\/install/.test(q.url) ? e.message : { error: e.message }, { ...(/^\/install/.test(q.url) && { 'content-type': TYPES.sh }), ...(code === 401 && { 'www-authenticate': 'Bearer' }) })
    }
  }
}
