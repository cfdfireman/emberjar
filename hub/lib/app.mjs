// The web server: the page, what it asks for, the computers' reports, the MCP endpoint and the installers.
import { createReadStream, readFileSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { gunzipSync } from 'node:zlib'
import { ALERTS, checkAlerts } from './alerts.mjs'
import { PHONE_SECRETS } from './phone.mjs'
import { checkHttps } from './cert.mjs'
import { listFiles } from './files.mjs'
import { modelUrl } from './chat.mjs'
import { isDay } from './costs.mjs'
import { cleanName, hasFew } from './keys.mjs'
import { lookUp } from './lookup.mjs'
import { looksOf } from './status.mjs'
import { embedKeyOf } from './engine.mjs'
import { Setups } from './setup.mjs'
import { asked, STATUS } from './traffic.mjs'
import { NotSo } from './vault.mjs'

const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', svg: 'image/svg+xml', webp: 'image/webp', json: 'application/json', ps1: 'text/plain; charset=utf-8', sh: 'text/plain; charset=utf-8' }
const PAGE = { '/': 'index.html', '/app.js': 'app.js', '/view.js': 'view.js', '/help.js': 'help.js', '/languages.js': 'languages.js', '/style.css': 'style.css', '/icon.svg': 'icon.svg', '/manifest.json': 'manifest.json' }
const SAFE = {
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; manifest-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cross-origin-opener-policy': 'same-origin',
}
const hashOf = s => createHash('sha256').update(s).digest('hex').slice(0, 16)
const HOST = /^(?:[a-z0-9](?:[a-z0-9.-]{0,250}[a-z0-9])?|\[[0-9a-f:.]+\])(?::\d{1,5})?$/i
const CODE = /^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/
class Refused extends Error { constructor(status, message) { super(message); this.status = status } }

export const DEFAULTS = { publicUrl: '', autoUpdate: true, autoAdd: true, webLog: false, historyDays: 0, live: { left: [], middle: [], right: [], off: [] }, githubToken: '', modelUrls: [], modelKey: '', costs: true, freshPrices: true, embedUrl: '', embedModel: '', embedKey: '', allowedHosts: [], onlyAllowed: false, ...ALERTS, httpsProvider: '', httpsName: '', httpsToken: '', httpsAgreed: false, onlyHttps: false }
const SECRETS = ['githubToken', 'embedKey', 'modelKey', 'httpsToken', ...PHONE_SECRETS]
/** What was typed in the settings, or an error that says what is wrong with it. */
export function settingsFrom(before, given) {
  const next = { ...before }
  for (const [k, v] of Object.entries(given ?? {})) {
    if (!Object.hasOwn(DEFAULTS, k)) throw new Refused(400, `There is no setting ${k.slice(0, 40)}.`)
    if (k === 'live') {
      // Where each part of the Live page stands, or that it is off. What is in none of the lists is in its usual place.
      if (!v || typeof v !== 'object' || !['left,middle,off,right', 'left,off,right'].includes(Object.keys(v).sort().join()) || !Object.values(v).every(l => Array.isArray(l) && l.length <= 200 && l.every(id => typeof id === 'string' && /^[a-z]{1,20}(?::[0-9a-f]{12})?$/.test(id)))) throw new Refused(400, 'That is no layout.')
    } else if (k === 'modelUrls') {
      if (!Array.isArray(v) || v.length > 8) throw new Refused(400, 'There can be up to 8 addresses of models.')
      try { next[k] = [...new Set(v.map(modelUrl))] } catch (e) { throw new Refused(400, e.message) }
      continue
    } else if (k === 'allowedHosts') {
      if (!Array.isArray(v) || v.length > 200 || !v.every(h => typeof h === 'string' && /^[\w*.-]{1,200}$/.test(h))) throw new Refused(400, 'A host is a name such as docs.example.com or *.example.com.')
    } else if (k !== 'alertOn' && (typeof v !== typeof DEFAULTS[k] || String(v).length > 500)) throw new Refused(400, `${k} can not be that.`)
    if (k === 'historyDays' && (!Number.isInteger(v) || v < 0 || v > 3650)) throw new Refused(400, 'The history is kept for ever, or for 1 to 3650 days.')
    if ((k === 'publicUrl' || k === 'embedUrl') && v !== '' && !/^https?:\/\/[^\s/]+[^\s]*$/.test(v)) throw new Refused(400, 'An address begins with http:// or https://')
    next[k] = k === 'publicUrl' ? v.replace(/\/+$/, '') : v
  }
  // Only where they were touched: something else must be savable even if these no longer hold.
  const isAbout = about => Object.keys(given ?? {}).some(k => about.test(k))
  try { if (isAbout(/^(alert|spend|telegram|discord|gotify)/)) checkAlerts(next); if (isAbout(/^https/)) checkHttps(next) } catch (e) { throw new Refused(400, e.message) }
  // Another provider's terms and token are not these.
  if (next.httpsProvider !== before.httpsProvider && given.httpsAgreed === undefined) next.httpsAgreed = false
  if (next.embedModel && !next.embedUrl) throw new Refused(400, 'Search by meaning needs the address of the server too.')
  return next
}

export function createApp({ folder, keys, status, history, tasks, runs, docs, engine, mcp, programs, update, settings, version, secure = false, log = () => {}, traffic, activity, contacts, memory, vault, skills, costs, prices, chat, system, alerts, timeline, backup, https = () => ({ state: 'off', name: '', until: null, error: '', at: '' }), moved = () => {}, restart = null, patience = 60_000 }) {
  const shots = join(folder, 'public', 'shots')
  const files = new Map(Object.entries(PAGE).map(([at, name]) => [at, { type: TYPES[name.split('.').at(-1)], body: readFileSync(join(folder, 'public', name)) }]))
  for (const name of listFiles(shots)) if (name.endsWith('.webp')) files.set(`/shots/${name}`, { type: TYPES.webp, body: readFileSync(join(shots, name)), keep: 'max-age=86400' })
  const scripts = { ps1: readFileSync(join(folder, 'install', 'install.ps1'), 'utf8'), sh: readFileSync(join(folder, 'install', 'install.sh'), 'utf8') }
  const setups = new Setups(), ready = new Map(), began = Date.now(), met = new Set()
  /** Whether this conversation was here before. Only the newest are known, so that this can't grow. */
  const isFirst = session => { if (typeof session !== 'string' || !session || met.has(session)) return false; met.add(session.slice(0, 300)); if (met.size > 2000) met.delete(met.values().next().value); return true }
  const computers = () => keys.list().filter(k => k.role === 'computer')

  function addressOf(q) {
    if (settings.value.publicUrl) return settings.value.publicUrl
    if (!HOST.test(q.headers.host ?? '')) throw new Refused(400, 'That is not a host name.')
    return `${secure || q.socket.encrypted ? 'https' : 'http'}://${q.headers.host}`
  }
  const cookie = q => /(?:^|;\s*)emberjar=([\w-]+)/.exec(q.headers.cookie ?? '')?.[1]
  const bearer = q => /^Bearer ([\w-]+)$/i.exec(q.headers.authorization ?? '')?.[1]
  // Encrypted up to here, or up to a program before this one that the person set up.
  const isSafe = q => Boolean(q.socket.encrypted) || settings.value.publicUrl.startsWith('https:') && q.headers['x-forwarded-proto'] === 'https'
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
    let body = Buffer.concat(parts)
    // As it came over the net, for the traffic; and as text, for who wants to see it.
    q.bytes = size
    if (q.headers['content-encoding'] === 'gzip') try { body = gunzipSync(body, { maxOutputLength: most }) } catch { throw new Refused(400, 'That can not be unpacked, or is too much.') }
    q.text = body.toString('utf8')
    try { return JSON.parse(q.text || '{}') } catch { throw new Refused(400, 'That is not JSON.') }
  }
  const send = (r, code, body, more = {}) => {
    const isText = typeof body === 'string' || Buffer.isBuffer(body)
    r.writeHead(code, { ...SAFE, 'cache-control': 'no-store', ...(body !== undefined && { 'content-type': isText ? TYPES.html : TYPES.json }), ...more })
    r.end(body === undefined ? undefined : isText ? body : JSON.stringify(body))
  }

  const state = () => ({
    version, computers: status.view(computers()).map(c => ({ ...c, isAsked: setups.isWaiting(c.id), contact: contacts.view(c.id) })), traffic: traffic.view(), docs: docs.list(), isFull: docs.isFull(), system: system?.view() ?? null, vault: vault.view(), engine: engine.state, log: activity.all.slice(0, 100), logged: activity.all.length, began, memory: memory.view(), history: history.view(), tasks: tasks.view(), runs: runs.view(), skills: skills.view(), costs: settings.value.costs ? costs.brief() : null,
    keys: keys.list().filter(k => k.role !== 'computer').map(k => ({ ...k, few: hasFew(k) })), update: { ...update.state, isPossible: update.isPossible }, alerts: alerts.view(), https: https(), backup: backup.view(), canRestart: Boolean(restart), isSecure: secure,
    settings: Object.fromEntries(Object.entries(settings.value).map(([k, v]) => SECRETS.includes(k) ? [k, v !== ''] : [k, v])),
  })

  /** A computer that is no longer paired leaves nothing behind. */
  const gone = id => { for (const x of [status, traffic, setups, contacts]) x.forget(id) }

  const lines = (at, code) => ({
    tray: `irm '${at}/install.ps1?code=${code}' | iex`, node: `irm '${at}/install.ps1?code=${code}&app=node' | iex`, linux: `curl -fsSL '${at}/install.sh?code=${code}' | sh`,
  })

  async function installer(q, r, url, kind) {
    const code = url.searchParams.get('code') ?? '', app = url.searchParams.get('app') === 'node' ? 'node' : 'tray'
    if (!CODE.test(code)) throw new Refused(400, 'echo "Get this line from the page Connect of Emberjar, under Add a computer."')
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
    // For programs that speak to a model as they would to OpenAI's: by a key only, never by the page's cookie, so that no other page can.
    if (at.startsWith('/v1/')) {
      const key = keys.check(bearer(q))
      if (!key || !['tools', 'admin'].includes(key.role)) return send(r, 401, { error: { message: 'A key of Emberjar for AI tools is needed.', type: 'invalid_request_error' } })
      try {
        if (is('GET', '/v1/models')) return send(r, 200, { object: 'list', data: (await chat.models()).all.map(m => ({ id: m.id, object: 'model', created: 0, owned_by: 'your computers' })) })
        if (is('POST', '/v1/chat/completions')) return await completion(q, r, key, await json(q, 20 << 20))
      } catch (e) { if (r.headersSent) throw e; return send(r, e.status ?? 400, { error: { message: e.message, type: 'invalid_request_error' } }) }
      return send(r, 404, { error: { message: 'Emberjar has only /v1/models and /v1/chat/completions.', type: 'invalid_request_error' } })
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
      for (const m of status.view()) if (!keys.has(m.id)) gone(m.id)
      // The line that does it all: the program connects the AI tools as soon as it reports.
      if (made.all) setups.ask(made.id, { docs: true }, 15 * 60_000)
      status.tell()
      return send(r, 200, { token: made.token, name: made.name })
    }
    if (is('POST', '/api/prove')) {
      const { id, nonce } = await json(q, 10_000)
      const here = `${q.socket.localAddress.replace(/^::ffff:/, '')}:${q.socket.localPort}`, proof = keys.prove(id, nonce, here), { at: safe } = https()
      if (!proof) throw new Refused(404, 'This server does not know that computer.')
      // The name of the https address, and that http is good enough, count only with a proof too: anybody on the way could say either.
      return send(r, 200, { proof, ...(safe && { https: keys.prove(id, nonce, safe) }), ...(!(safe && settings.value.onlyHttps) && { plain: keys.prove(id, nonce, `${here} plain`) }) })
    }
    if (is('POST', '/api/report')) {
      const key = who(q, 'computer')
      const said = await json(q), before = status.all.get(key.id)
      if (!status.report(key, said, isSafe(q))) throw new Refused(400, 'That is not a report.')
      traffic.lives(key.id, q)
      const after = status.all.get(key.id)
      traffic.add(key.id, 'up', q.bytes, STATUS)
      traffic.direct(key.id, before, after)
      contacts.report(key.id, q.text, q.bytes, before, after)
      const next = setups.next(key.id, after), wants = [settings.value.webLog && 'webs', after.runner && after.isSafe && runs.has(key.id) && 'runs'].filter(Boolean).join(', '), how = { 'accept-encoding': 'gzip', ...(wants && { 'emberjar-wants': wants }), ...(!q.socket.encrypted && https().at && { 'emberjar-https': https().at }) }
      if (settings.value.webLog && activity.told(key.name, looksOf(said))) status.tell()
      // Reports may come packed from now on.
      return next ? send(r, 200, { setup: next }, how) : send(r, 204, undefined, how)
    }
    if (is('POST', '/api/history')) {
      const key = who(q, 'computer'), sent = await json(q, 4 << 20)
      traffic.add(key.id, 'up', q.bytes, 'conversation history'); contacts.add(key.id, 'history', q.bytes)
      const kept = history.put(key.name, sent)
      if (kept === null) throw new Refused(400, 'That is no history.')
      return send(r, 200, { kept })
    }
    if (is('POST', '/api/usage')) {
      const key = who(q, 'computer'), sent = await json(q, 4 << 20)
      traffic.add(key.id, 'up', q.bytes, 'token counts'); contacts.add(key.id, 'usage', q.bytes)
      // The computers keep their counts, and try again now and then.
      if (!settings.value.costs) throw new Refused(403, 'Costs are switched off on this server.')
      const sum = costs.put(key.name, sent)
      if (!sum) throw new Refused(400, 'That is no count of tokens.')
      return send(r, 200, sum)
    }
    if (at === '/api/vault' && bearer(q) && keys.check(bearer(q))?.role === 'computer') {
      const key = who(q, 'computer')
      if (q.method === 'GET') { contacts.add(key.id, 'vault'); return send(r, 200, vault.give(url.searchParams.get('device') ?? '')) }
      if (q.method !== 'POST') throw new Refused(405, 'That is not how to ask.')
      const m = await json(q, 200_000)
      contacts.add(key.id, 'vault', q.bytes)
      if (m.do === 'used') {
        const line = vault.used({ ...m, by: `${key.name}: ${m.by}` })
        if (!line) throw new Refused(400, 'That is no use of a credential.')
        activity.add(line)
      } else try { vault.act(key.name, m) } catch (e) { throw e instanceof NotSo ? new Refused(409, e.message) : e }
      return send(r, 200, vault.give(typeof m.device === 'string' ? m.device : ''))
    }
    // What a computer is to start, and what came of it.
    if (at === '/api/runs') {
      const key = who(q, 'computer')
      if (!['GET', 'POST'].includes(q.method)) throw new Refused(405, 'That is not how to ask.')
      if (!isSafe(q)) throw new Refused(403, 'Tasks to start are given out only over an encrypted connection.')
      const said = q.method === 'POST' ? runs.tell(key.id, await json(q, 100_000)) : {}
      contacts.add(key.id, 'runs', q.bytes)
      if (q.method === 'POST') traffic.add(key.id, 'up', q.bytes, 'a task it does')
      return send(r, 200, { ...said, runs: runs.give(key.id) })
    }
    if (is('POST', '/api/connect')) {
      const key = who(q, 'computer'), token = keys.connect(key, await json(q, 10_000))
      contacts.add(key.id, 'setup', q.bytes)
      if (token === null) throw new Refused(400, 'That is not an AI tool.')
      status.tell()
      return send(r, 200, { key: token })
    }
    // Asked for often while somebody looks at it, so it is no traffic of its own; how often is told with what the computer does here.
    if (is('GET', '/api/traffic')) {
      const { id } = who(q, 'computer')
      contacts.add(id, 'picture')
      return send(r, 200, { lanes: traffic.near(id), contact: contacts.view(id) })
    }
    if (is('POST', '/api/lookup')) {
      const key = who(q, 'computer'), began = Date.now()
      const wanted = await json(q, 100_000)
      traffic.add(key.id, 'up', q.bytes, 'lookup for a prompt'); contacts.add(key.id, 'docs', q.bytes)
      // Earlier conversations go along only on a computer that itself keeps them here.
      const past = wanted.past === true && ['new', 'all'].includes(status.all.get(key.id)?.setup?.history) ? history : null
      // Work that waits in this project is told of once, when a conversation begins.
      const places = [wanted.project].flat().filter(p => typeof p === 'string' && p).slice(0, 5).map(p => p.toLowerCase())
      const isNew = isFirst(wanted.session), handoffs = isNew ? history.view().handoffs.filter(h => h.state === 'open' && places.includes(h.project.toLowerCase())) : []
      const free = isNew && places.length > 0 ? tasks.ready().filter(t => places.includes(t.place)) : []
      const { text, libraries, coming, talks } = await lookUp(docs, wanted, { mayAdd: settings.value.autoAdd, log, past, handoffs, tasks: free })
      // Which libraries and how much, but nothing of what the person wrote.
      const about = [handoffs.length > 0 && 'a handoff for this project', free.length > 0 && 'tasks for this project', talks > 0 && `${talks} earlier ${talks === 1 ? 'conversation' : 'conversations'}`, coming.length > 0 && `reading ${coming.join(', ')}`, !text && 'nothing fits this prompt'].filter(Boolean).join(', ')
      activity.add({ at: began, who: key.name, tool: 'automatic lookup', about, library: libraries.join(', '), ms: Date.now() - began, ok: true })
      traffic.add(key.id, 'down', Buffer.byteLength(text), libraries.length ? `${libraries.join(', ')} docs` : talks > 0 ? 'earlier conversations' : 'nothing fits')
      return send(r, 200, { text })
    }
    if (is('POST', '/api/login')) {
      const { key } = await json(q, 10_000)
      if (keys.check(key)?.role !== 'admin') throw new Refused(401, 'That is not a sign-in key.')
      return send(r, 200, { ok: true }, { 'set-cookie': `emberjar=${key}; HttpOnly; SameSite=Strict; Path=/; Max-Age=31536000${secure || q.socket.encrypted || settings.value.publicUrl.startsWith('https:') ? '; Secure' : ''}` })
    }
    if (is('POST', '/api/logout')) return send(r, 200, { ok: true }, { 'set-cookie': 'emberjar=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0' })

    const admin = who(q, 'admin')
    if (is('GET', '/api/state')) return send(r, 200, state())
    if (is('GET', '/api/events')) return events(q, r, admin)
    if (is('DELETE', '/api/costs')) return send(r, 200, { removed: costs.clear() })
    if (is('GET', '/api/costs')) return send(r, 200, costs.view(Math.min(365, Math.max(1, Math.trunc(Number(url.searchParams.get('days'))) || 30)), isDay(url.searchParams.get('day')) ? url.searchParams.get('day') : undefined))
    if (is('GET', '/api/timeline')) return send(r, 200, { ...timeline.day(Number(url.searchParams.get('from')), Number(url.searchParams.get('to'))), days: timeline.days(Number(url.searchParams.get('ahead')) || 0) })
    if (is('DELETE', '/api/timeline')) return send(r, 200, { removed: timeline.clear() })
    if (is('POST', '/api/alerts/chats')) return send(r, 200, { chats: await alerts.chats() })
    if (is('POST', '/api/alerts/test')) { await alerts.test(); return send(r, 200, state()) }
    // In two steps: the password must not stand in an address, and only a link can be saved by the browser as it comes in, however large it is.
    if (is('POST', '/api/backup')) {
      const { password, withDocs } = await json(q, 10_000)
      if (password !== undefined && (typeof password !== 'string' || password.length > 1000)) throw new Refused(400, 'That can not be a password.')
      const { name, stream } = await backup.make({ password, withDocs: withDocs === true }), ticket = randomUUID()
      const clock = setTimeout(() => { ready.delete(ticket); stream.destroy() }, patience); clock.unref()
      ready.set(ticket, { name, stream, clock })
      return send(r, 200, { at: `/api/backup/${ticket}`, name })
    }
    const ticket = /^\/api\/backup\/([0-9a-f-]{36})$/.exec(at)?.[1]
    if (ticket && q.method === 'GET' && ready.has(ticket)) {
      const { name, stream, clock } = ready.get(ticket)
      ready.delete(ticket); clearTimeout(clock)
      r.writeHead(200, { ...SAFE, 'content-type': 'application/octet-stream', 'content-disposition': `attachment; filename="${name}"`, 'cache-control': 'no-store' })
      return pipeline(stream, r).catch(e => log(`The backup was not fetched whole: ${e.message}`))
    }
    if (is('POST', '/api/restore')) {
      let password = ''; try { password = decodeURIComponent(q.headers['emberjar-password'] ?? '') } catch { /* then it is not the right one */ }
      try { await backup.take(q, { password }) }
      // What is left of the file is let go by, so that the answer still arrives.
      catch (e) { q.resume(); throw new Refused(400, e.message) }
      return send(r, 200, state())
    }
    if (is('DELETE', '/api/restore')) { backup.cancel(); return send(r, 200, state()) }
    if (is('POST', '/api/restore/start')) {
      if (!backup.view().staged) throw new Refused(409, 'There is no backup to restore.')
      backup.confirm()
      if (restart) r.on('finish', restart)
      return send(r, 202, { byHand: !restart })
    }
    if (is('POST', '/api/prices')) { if (!await prices.refresh()) throw new Refused(502, 'The prices could not be fetched just now. The ones that are here stay.'); return send(r, 200, { at: prices.at }) }
    if (is('GET', '/api/skills')) return send(r, 200, { from: skills.from, commit: skills.commit, all: url.searchParams.get('q')?.trim() ? skills.find(url.searchParams.get('q').slice(0, 300), 40) : skills.list() })
    if (is('PUT', '/api/skills')) { const { names, on } = await json(q); skills.switch(names, on); return send(r, 200, skills.view()) }
    if (is('POST', '/api/skills')) { skills.save(await json(q)); return send(r, 200, skills.view()) }
    if (is('POST', '/api/skills/fetch')) return send(r, 200, await skills.fetchFrom((await json(q)).url))
    const skill = /^\/api\/skills\/([a-z0-9-]{1,64})$/.exec(at)?.[1]
    if (skill && q.method === 'GET') { const text = skills.text(skill, url.searchParams.get('file') || 'SKILL.md'); if (text !== null) return send(r, 200, { text }) }
    if (skill && q.method === 'DELETE' && skills.remove(skill)) return send(r, 200, skills.view())
    if (is('GET', '/api/models')) { const { all, embeds, problems } = await chat.models(); return send(r, 200, { all, embeds, problems }) }
    if (is('POST', '/api/ask')) return ask(q, r, admin, await json(q, 4 << 20))
    if (is('GET', '/api/memory')) return send(r, 200, memory.all)
    if (is('GET', '/api/activity')) return send(r, 200, activity.all)
    if (is('DELETE', '/api/activity')) { activity.clear(); return send(r, 200, state()) }
    // The last report of a computer, letter by letter.
    const said = /^\/api\/reports\/([0-9a-f]{12})$/.exec(at)?.[1]
    if (said && q.method === 'GET' && contacts.raw(said)) return send(r, 200, { text: contacts.raw(said) })
    if (is('GET', '/api/presets')) return send(r, 200, await docs.presets())
    if (is('GET', '/api/github')) return send(r, 200, await docs.github(url.searchParams.get('q')))
    if (is('GET', '/api/search')) return send(r, 200, await docs.search({ query: (url.searchParams.get('q') ?? '').slice(0, 500), library: url.searchParams.get('library') ?? '', limit: 8, maxChars: 20_000 }))
    if (at === '/api/history' && q.method === 'GET') {
      const get = k => (url.searchParams.get(k) ?? '').slice(0, 500), query = get('q')
      return send(r, 200, query.trim() ? history.search({ query, tool: get('tool'), computer: get('computer'), project: get('project'), isExact: true, limit: 30, most: 500 }) : history.list({ tool: get('tool'), computer: get('computer'), project: get('project'), before: Number(get('before')) || 0 }))
    }
    if (is('GET', '/api/history/projects')) return send(r, 200, history.projects())
    if (is('DELETE', '/api/history')) return send(r, 200, { removed: history.clear(url.searchParams.get('computer') ?? '') })
    const talk = /^\/api\/history\/([0-9a-f]{16})$/.exec(at)?.[1]
    if (talk && q.method === 'GET') { const t = history.read(talk, { from: Number(url.searchParams.get('from')) || 0, most: 60_000 }); if (t) return send(r, 200, t) }
    if (talk && q.method === 'DELETE' && history.remove(talk)) return send(r, 200, { removed: 1 })
    if (is('GET', '/api/notes')) return send(r, 200, url.searchParams.get('kind') ? history.notes({ kind: url.searchParams.get('kind') }) : history.board())
    const note = /^\/api\/notes\/([0-9a-f]{16})$/.exec(at)?.[1]
    if (note && q.method === 'PUT') {
      const { state: to } = await json(q)
      if (!['open', 'done'].includes(to)) throw new Refused(400, 'A handoff is open or done.')
      if (history.turn(note, to, 'you')) return send(r, 200, { state: to })
    }
    const inFull = t => ({ ...t, runs: runs.of(t.id) })
    if (is('GET', '/api/tasks')) return send(r, 200, tasks.list())
    const task = /^\/api\/tasks\/([0-9a-f]{16})$/.exec(at)?.[1], plan = /^\/api\/plans\/([0-9a-f]{16})$/.exec(at)?.[1]
    if (task && q.method === 'GET') { const t = tasks.read(task); if (t) return send(r, 200, inFull(t)) }
    if (task && q.method === 'PUT') {
      const { do: what, text } = await json(q)
      if (!['approve', 'back', 'open', 'drop'].includes(what)) throw new Refused(400, 'With a task one can do: approve, back, open or drop.')
      const t = tasks.decide(task, what, text)
      if (t) return send(r, 200, inFull(t))
    }
    // Only the person can have something started, never an AI tool.
    const toRun = /^\/api\/tasks\/([0-9a-f]{16})\/run$/.exec(at)?.[1], run = /^\/api\/runs\/([0-9a-f]{16})$/.exec(at)?.[1]
    if (toRun && q.method === 'POST') { runs.ask(toRun, await json(q) ?? {}); return send(r, 200, inFull(tasks.read(toRun))) }
    if (run && q.method === 'DELETE' && runs.stop(run)) return send(r, 200, { stopped: 1 })
    if (plan && q.method === 'DELETE' && tasks.remove(plan)) return send(r, 200, { removed: 1 })
    if (is('POST', '/api/code')) { const { code, until } = keys.makeCode({ all: (await json(q)).all === true }); return send(r, 200, { code, until, at: addressOf(q), lines: lines(addressOf(q), code) }) }
    if (is('POST', '/api/keys')) {
      const { role, name, few } = await json(q)
      if (!['admin', 'tools'].includes(role)) throw new Refused(400, 'A key is for signing in or for AI tools.')
      return send(r, 200, { ...keys.make(role, cleanName(name) || 'AI tools', role === 'tools' && typeof few === 'boolean' ? { few } : {}), at: addressOf(q) })
    }
    if (is('POST', '/api/setup')) {
      const { id, tools, docs: withDocs, off, history: keep, first } = await json(q)
      const c = status.view().find(c => c.id === id)
      if (!c?.online) throw new Refused(409, 'That computer is offline.')
      if (!c.setup) throw new Refused(409, 'The program on that computer is too old for this. It updates by itself within a few hours.')
      if (keep !== undefined && c.setup.history === null) throw new Refused(409, 'The program on that computer is too old to send its conversations. It updates by itself within a few hours.')
      if (first !== undefined && c.setup.first === null) throw new Refused(409, 'The program on that computer is too old for this. It updates by itself within a few hours.')
      setups.ask(id, { tools, docs: withDocs, off, history: keep, first }); status.tell()
      return send(r, 202, { ok: true })
    }
    if (is('PATCH', '/api/docs')) { if (!docs.setAll((await json(q)).every)) throw new Refused(400, 'Docs are read again every 1, 7 or 30 days, or never.'); return send(r, 200, state()) }
    if (is('POST', '/api/docs')) { const { source, library, version: v, every, maxPages } = await json(q); return send(r, 200, await docs.add({ source, library, version: v, every, maxPages })) }
    if (is('POST', '/api/languages')) {
      const { names } = await json(q)
      if (names !== undefined && !(Array.isArray(names) && names.length <= 500 && names.every(n => typeof n === 'string'))) throw new Refused(400, 'Names of languages are a list.')
      return send(r, 200, { added: docs.addLanguages(names).length })
    }
    if (is('POST', '/api/upload')) return send(r, 200, { source: await docs.upload(url.searchParams.get('name') ?? '', q) })
    if (is('PUT', '/api/settings')) {
      const next = settingsFrom(settings.value, await json(q)), isEngines = ['githubToken', 'embedUrl', 'embedModel', 'embedKey', 'allowedHosts', 'onlyAllowed'].some(k => JSON.stringify(next[k]) !== JSON.stringify(settings.value[k])) || embedKeyOf(next) !== embedKeyOf(settings.value)
      // Only what is looked up from now on.
      if (next.webLog && !settings.value.webLog) activity.from = Date.now()
      settings.set(next)
      history.trim()
      moved()
      if (isEngines) engine.restart().catch(e => log(e.message))
      return send(r, 200, state())
    }
    if (is('POST', '/api/update')) { update.check().catch(e => log(e.message)); return send(r, 202, { ok: true }) }
    if (is('DELETE', '/api/vault')) { vault.clear(); return send(r, 200, state()) }
    const [, part, one] = /^\/api\/vault\/(items|devices)\/([0-9a-f]{16})$/.exec(at) ?? []
    if (part && q.method === 'DELETE' && vault.remove(part, one)) return send(r, 200, state())
    const [, kind, id, what] = /^\/api\/(keys|docs)\/([0-9a-f]+)(?:\/(refresh))?$/.exec(at) ?? []
    let isDone = null
    if (kind === 'keys' && q.method === 'DELETE') { isDone = keys.revoke(id); if (isDone) { gone(id); status.tell() } }
    if (kind === 'keys' && q.method === 'PATCH') isDone = keys.setFew(id, (await json(q)).few)
    if (kind === 'docs' && q.method === 'DELETE' && !what) isDone = await docs.remove(id)
    if (kind === 'docs' && q.method === 'POST' && what) isDone = docs.refresh(id)
    if (kind === 'docs' && q.method === 'PATCH') isDone = docs.setEvery(id, (await json(q)).every)
    if (!isDone) throw new Refused(404, 'There is no such thing here.')
    send(r, 200, state())
  }

  /** What is asked of a model has to look like it. */
  function messagesOf(m) {
    const all = m?.messages
    if (typeof m?.model !== 'string' || !Array.isArray(all) || all.length === 0 || all.length > 2000 || !all.every(x => x && typeof x === 'object' && ['system', 'developer', 'user', 'assistant', 'tool'].includes(x.role))) throw new Refused(400, 'A chat needs a model and messages.')
    return all
  }
  /** Whoever goes away does not let the model work on. */
  const ends = r => { const stop = new AbortController(); r.on('close', () => stop.abort()); return stop.signal }

  /** For a program that thinks it speaks to OpenAI. */
  async function completion(q, r, key, asked) {
    const messages = messagesOf(asked), from = key.of ?? traffic.whose(q), base = { id: `chatcmpl-${randomUUID()}`, created: Math.floor(Date.now() / 1000), model: asked.model }
    const { model, messages: _, stream, stream_options: wants, ...more } = asked
    traffic.add(from, 'up', q.bytes, 'chat with your own model')
    let text = '', calls = null, used = { sent: 0, got: 0 }
    const tell = (delta, end = null, extra = {}) => { const line = `data: ${JSON.stringify({ ...base, object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason: end }], ...extra })}\n\n`; traffic.add(from, 'down', Buffer.byteLength(line), 'chat with your own model'); r.write(line) }
    for await (const p of chat.talk({ model, messages, more, signal: ends(r) }, { ...key, few: true })) {
      if (stream && !r.headersSent && !p.done) { r.writeHead(200, { ...SAFE, 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' }); tell({ role: 'assistant', content: '' }) }
      if (p.text) { text += p.text; if (stream) tell({ content: p.text }) }
      if (p.think && stream) tell({ reasoning_content: p.think })
      if (p.calls) { calls = p.calls; if (stream) tell({ tool_calls: calls.map((c, index) => ({ index, ...c })) }) }
      if (p.done) used = p.done
    }
    if (settings.value.costs) costs.count({ tool: 'chat', session: hashOf(key.id), model, project: '', n: [used.sent, 0, 0, 0, used.got] })
    const end = calls ? 'tool_calls' : 'stop', usage = { prompt_tokens: used.sent, completion_tokens: used.got, total_tokens: used.sent + used.got }
    if (!stream) { const body = { ...base, object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: text, ...(calls && { tool_calls: calls }) }, finish_reason: end }], usage }; traffic.add(from, 'down', Buffer.byteLength(JSON.stringify(body)), 'chat with your own model'); return send(r, 200, body) }
    if (!r.headersSent) r.writeHead(200, { ...SAFE, 'content-type': 'text/event-stream', 'cache-control': 'no-store' })
    tell({}, end)
    if (wants?.include_usage) r.write(`data: ${JSON.stringify({ ...base, object: 'chat.completion.chunk', choices: [], usage })}\n\n`)
    r.end('data: [DONE]\n\n')
  }

  /** For the page Ask: a line of JSON for each piece. What was said is kept in the history. */
  async function ask(q, r, admin, asked) {
    const messages = messagesOf(asked).filter(m => ['user', 'assistant'].includes(m.role) && typeof m.content === 'string').map(({ role, content }) => ({ role, content })), session = asked.session
    if (messages.at(-1)?.role !== 'user' || typeof session !== 'string' || !/^[\w-]{8,60}$/.test(session)) throw new Refused(400, 'A chat ends with a question.')
    let text = '', used = null
    const tell = p => r.write(`${JSON.stringify(p)}\n`)
    r.writeHead(200, { ...SAFE, 'content-type': 'application/x-ndjson', 'cache-control': 'no-store', 'x-accel-buffering': 'no' })
    try {
      for await (const p of chat.talk({ model: asked.model, messages, signal: ends(r) }, { ...admin, name: 'You, on the page Ask', few: true, session })) { if (p.text) text += p.text; if (p.done) used = p.done; tell(p) }
    } catch (e) { if (r.destroyed) return; log(`Ask: ${e.message}`); tell({ error: e.message }) }
    if (used && settings.value.costs) costs.count({ tool: 'ask', session: hashOf(session), model: asked.model, project: '', n: [used.sent, 0, 0, 0, used.got] })
    if (text.trim()) {
      const at = Date.now(), all = [...messages, { role: 'assistant', content: text }]
      history.put('Emberjar', { v: 1, talks: [{ tool: 'ask', name: 'Ask', session, title: messages[0].content, project: '', messages: all.map((m, n) => ({ n, role: m.role, at: at - (all.length - n), text: m.content })) }] })
    }
    r.end()
  }

  /** The state, whenever it has changed, and looked at every other second for what does not tell by itself. */
  function events(q, r, admin) {
    r.writeHead(200, { ...SAFE, 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-accel-buffering': 'no' })
    let before = '', quiet = 0, heard = Date.now()
    const tell = () => {
      if (!keys.has(admin.id)) return r.end()
      // A page that sleeps does not read. What it would get must not pile up here: it hears how things are when it reads again, and one that
      // does not for a minute is let go. It comes back by itself.
      if (r.writableNeedDrain) { if (Date.now() - heard > patience) r.destroy(); return }
      heard = Date.now()
      const now = JSON.stringify(state())
      if (now !== before) { before = now; quiet = 0; r.write(`data: ${now}\n\n`) } else if (++quiet > 10) { quiet = 0; r.write(': still here\n\n') }
    }
    const deaf = [status.listen(tell), traffic.listen(tell), history.listen(tell), tasks.listen(tell), vault.listen(tell), costs.listen(tell)], clock = setInterval(tell, 2000)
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
