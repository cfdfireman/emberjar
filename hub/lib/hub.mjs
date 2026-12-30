// Puts the parts together.
import { createServer } from 'node:http'
import { createServer as createSecureServer } from 'node:https'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Activity } from './activity.mjs'
import { createApp, DEFAULTS } from './app.mjs'
import { Contacts } from './contacts.mjs'
import { Docs } from './docs.mjs'
import { Engine } from './engine.mjs'
import { readJson, writeJson } from './files.mjs'
import { History } from './history.mjs'
import { Keys } from './keys.mjs'
import { Mcp } from './mcp.mjs'
import { EVERY, Memory } from './memory.mjs'
import { System } from './system.mjs'
import { meter } from './meter.mjs'
import { Status } from './status.mjs'
import { Traffic } from './traffic.mjs'
import { Vault } from './vault.mjs'
import { Programs, Releases, Update } from './update.mjs'

export function createHub({ folder, data, home = '', cert = '', key = '', enginePort = 6280, engineCommand, enginePause, fetch: f = fetch, leave = () => {}, log = () => {}, run, patience }) {
  mkdirSync(data, { recursive: true, mode: 0o700 })
  const { version } = readJson(join(folder, 'package.json'))
  const kept = join(data, 'settings.json')
  const settings = { value: { ...DEFAULTS, ...readJson(kept, {}) }, set(v) { this.value = v; writeJson(kept, v) } }
  const keys = new Keys(data), status = new Status()
  const hostOf = url => { try { return new URL(url).hostname } catch { return '' } }
  const traffic = new Traffic(Date.now, { reading: () => docs.reading(), model: () => hostOf(settings.value.embedUrl), isProxied: Boolean(process.env.HTTPS_PROXY) })
  const engine = new Engine({ folder: data, settings: () => settings.value, port: enginePort, command: engineCommand, log, wire: m => traffic.wire('engine', m), ...(enginePause && { pause: enginePause }) })
  const docs = new Docs({ folder: data, engine, fetch: f, log, model: () => settings.value.embedModel, token: () => settings.value.githubToken })
  const history = new History({ path: join(data, 'history.db'), days: () => settings.value.historyDays })
  if (history.broken) log(`The conversation history was damaged and starts anew. The old file is ${history.broken}`)
  const releases = new Releases({ fetch: f })
  const programs = new Programs({ folder: join(data, 'programs'), bundled: join(folder, 'dist'), releases })
  const update = new Update({ home, version, releases, leave, log, ...(run && { run }) })
  const activity = new Activity({ path: join(data, 'activity.json'), log }), contacts = new Contacts(), memory = new Memory({ engine: () => engine.pid })
  const vault = new Vault({ path: join(data, 'vault.json') })
  const mcp = new Mcp({ vault, note: e => activity.add(e), docs, engine, status, history, computers: () => keys.list().filter(k => k.role === 'computer'), version, mayAdd: () => settings.value.autoAdd, during: (...a) => traffic.during(...a) })
  const secure = Boolean(cert && key)
  const app = createApp({ folder, keys, status, history, docs, engine, mcp, programs, update, settings, version, secure, log, traffic, activity, contacts, memory, vault, system: new System({ folder: data }), patience })
  const server = secure ? createSecureServer({ cert: readFileSync(cert), key: readFileSync(key) }, app) : createServer(app)
  const clocks = []
  let deaf = () => {}
  return {
    vault, keys, status, history, traffic, activity, contacts, memory, engine, docs, update, settings, version, secure, server,
    async start(port, host, { tick = 3000 } = {}) {
      deaf = meter(m => traffic.wire('hub', m))
      engine.start()
      clocks.push(setInterval(() => docs.tick().catch(e => log(e.message)), tick))
      memory.look(); clocks.push(setInterval(() => memory.look(), EVERY))
      const look = () => { if (settings.value.autoUpdate) update.check().catch(e => log(e.message)) }
      history.trim(); clocks.push(setInterval(() => history.trim(), 3_600_000))
      clocks.push(setTimeout(look, 60_000), setInterval(look, 6 * 3_600_000))
      await new Promise((yes, no) => server.once('error', no).listen(port, host, yes))
      return server.address().port
    },
    async stop() {
      deaf()
      for (const c of clocks) clearInterval(c)
      server.closeAllConnections()
      await new Promise(r => server.close(r))
      await engine.stop()
      await Promise.all(docs.busy)
      history.close()
      activity.save()
    },
  }
}
