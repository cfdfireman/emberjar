// Puts the parts together.
import { mkdirSync, readFileSync } from 'node:fs'
import { networkInterfaces } from 'node:os'
import { join } from 'node:path'
import { Activity } from './activity.mjs'
import { Alerts } from './alerts.mjs'
import { createApp, DEFAULTS } from './app.mjs'
import { Backup } from './backup.mjs'
import { Certificate } from './cert.mjs'
import { Chat } from './chat.mjs'
import { Contacts } from './contacts.mjs'
import { Costs } from './costs.mjs'
import { Docs } from './docs.mjs'
import { Finder } from './finder.mjs'
import { Engine } from './engine.mjs'
import { readJson, writeJson } from './files.mjs'
import { createFront } from './front.mjs'
import { History } from './history.mjs'
import { Keys } from './keys.mjs'
import { lookUp } from './lookup.mjs'
import { Mcp } from './mcp.mjs'
import { EVERY, Memory } from './memory.mjs'
import { Prices } from './prices.mjs'
import { Skills } from './skills.mjs'
import { System } from './system.mjs'
import { meter } from './meter.mjs'
import { Runs } from './runs.mjs'
import { Status } from './status.mjs'
import { Tasks } from './tasks.mjs'
import { Timeline } from './timeline.mjs'
import { Traffic } from './traffic.mjs'
import { Vault } from './vault.mjs'
import { Programs, Releases, Update } from './update.mjs'

/** The address of this machine in its network, or ''. */
export const ownAddress = (all = networkInterfaces()) => Object.values(all).flat().find(a => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.'))?.address ?? ''

export function createHub({ folder, data, home = '', cert = '', key = '', enginePort = 6280, engineCommand, enginePause, fetch: f = fetch, leave = () => {}, log = () => {}, run, patience, skillsFolder = join(folder, 'skills'), address = ownAddress, acme = {} }) {
  mkdirSync(data, { recursive: true, mode: 0o700 })
  // Before anything opens it.
  Backup.start(data, { log })
  const { version } = readJson(join(folder, 'package.json'))
  const kept = join(data, 'settings.json')
  const settings = { value: { ...DEFAULTS, ...readJson(kept, {}) }, set(v) { this.value = v; writeJson(kept, v) } }
  const keys = new Keys(data), status = new Status()
  const hostOf = url => { try { return new URL(url).hostname } catch { return '' } }
  const traffic = new Traffic(Date.now, { reading: () => docs.reading(), model: () => hostOf(settings.value.embedUrl), models: () => settings.value.modelUrls.map(hostOf), isProxied: Boolean(process.env.HTTPS_PROXY) })
  const engine = new Engine({ folder: data, settings: () => settings.value, port: enginePort, command: engineCommand, log, wire: m => traffic.wire('engine', m), ...(enginePause && { pause: enginePause }) })
  // Words say nothing of what is meant: with search by meaning all are asked.
  const finder = new Finder({ path: join(data, 'index', 'documents.db'), log })
  const docs = new Docs({ folder: data, engine, fetch: f, log, near: async (query, most) => settings.value.embedModel ? null : finder.near(query, most), model: () => settings.value.embedModel, token: () => settings.value.githubToken })
  const history = new History({ path: join(data, 'history.db'), days: () => settings.value.historyDays })
  if (history.broken) log(`The conversation history was damaged and starts anew. The old file is ${history.broken}`)
  const tasks = new Tasks({ path: join(data, 'tasks.db'), key: id => keys.list().find(k => k.id === id) })
  if (tasks.broken) log(`The tasks were damaged and start anew. The old file is ${tasks.broken}`)
  const runs = new Runs({ tasks, keys: () => keys.list(), computers: () => status.view() })
  const releases = new Releases({ fetch: f })
  const programs = new Programs({ folder: join(data, 'programs'), bundled: join(folder, 'dist'), releases })
  const update = new Update({ home, version, releases, leave, log, ...(run && { run }) })
  const activity = new Activity({ path: join(data, 'activity.json'), log }), contacts = new Contacts(), memory = new Memory({ engine: () => engine.pid })
  const vault = new Vault({ path: join(data, 'vault.json') })
  const skills = new Skills({ folder: skillsFolder, data, fetch: f })
  const prices = new Prices({ path: join(data, 'prices.json'), fetch: f, log, isOn: () => settings.value.costs && settings.value.freshPrices }), costs = new Costs({ path: join(data, 'usage.db'), prices })
  const mcp = new Mcp({ skills, vault, tasks, note: e => activity.add(e), docs, engine, status, history, computers: () => keys.list().filter(k => k.role === 'computer'), version, mayAdd: () => settings.value.autoAdd, during: (...a) => traffic.during(...a) })
  const chat = new Chat({
    urls: () => settings.value.modelUrls, key: () => settings.value.modelKey, fetch: f, tools: () => mcp.forModels(), use: async (name, args, who) => (await mcp.call(name, args, who)).said,
    ahead: async (prompt, who) => {
      const at = Date.now(), { text, libraries, talks } = await lookUp(docs, { prompt, session: who.session }, { mayAdd: settings.value.autoAdd, log, past: history })
      const past = talks > 0 ? `${talks} earlier ${talks === 1 ? 'conversation' : 'conversations'}` : ''
      activity.add({ at, who: who.name, tool: 'automatic lookup', about: past || (text ? '' : 'nothing fits this prompt'), library: libraries.join(', '), ms: Date.now() - at, ok: true })
      return { text, what: [libraries.length > 0 && `docs of ${libraries.join(' and ')}`, past].filter(Boolean).join(', ') || 'missing docs, which are being read' }
    },
  })
  const timeline = new Timeline({ path: join(data, 'timeline.db'), log }), backup = new Backup({ data, version, log })
  // A certificate given in files goes before one that the hub gets itself, and with it there is only https, as it always was.
  const secure = Boolean(cert && key), given = secure ? { cert: readFileSync(cert, 'utf8'), key: readFileSync(key, 'utf8') } : null
  const certificate = new Certificate({ folder: data, settings: () => settings.value, fetch: f, log, changed: () => { server.renew(); status.tell() }, ...acme })
  const https = () => { const v = certificate.view(), port = server.address()?.port; return { ...v, at: !secure && v.state === 'ready' && port ? `https://${v.name}:${port}` : '' } }
  const alerts = new Alerts({ settings: () => ({ ...settings.value, publicUrl: settings.value.publicUrl || https().at }), fetch: f, log, costs, path: join(data, 'alerts.json') })
  const app = createApp({ folder, keys, status, history, tasks, runs, docs, engine, mcp, programs, update, settings, version, secure, log, traffic, activity, contacts, memory, vault, skills, costs, prices, chat, system: new System({ folder: data }), patience, alerts, timeline, backup, https, moved: () => certificate.look(address()).then(() => status.tell()), restart: home ? leave : null })
  const server = createFront(app, { secure: () => given ?? certificate.get(), onlySecure: () => secure || settings.value.onlyHttps, name: () => secure ? '' : certificate.view().name })
  const clocks = []
  let deaf = () => {}, still = () => {}
  return {
    skills, costs, prices, chat, vault, keys, status, history, tasks, runs, traffic, activity, contacts, memory, engine, docs, update, settings, version, secure, server, alerts, timeline, backup, certificate,
    async start(port, host, { tick = 3000 } = {}) {
      deaf = meter(m => traffic.wire('hub', m))
      engine.start()
      clocks.push(setInterval(() => docs.tick().catch(e => log(e.message)), tick))
      memory.look(); clocks.push(setInterval(() => memory.look(), EVERY))
      const look = () => { if (settings.value.autoUpdate) update.check().catch(e => log(e.message)) }
      const watch = () => { const now = status.view(); tasks.look(now); runs.look(); alerts.look(now); alerts.lookAtTasks(tasks.calls()); timeline.look(now) }
      still = status.listen(watch); clocks.push(setInterval(watch, 5000), setInterval(() => alerts.lookAtCosts(), 60_000))
      const trim = () => { history.trim(); costs.trim(); timeline.trim(); tasks.trim(); runs.trim() }
      trim(); clocks.push(setInterval(trim, 3_600_000))
      const fresh = () => prices.refresh()
      clocks.push(setTimeout(fresh, 30_000), setInterval(fresh, 24 * 3_600_000))
      clocks.push(setTimeout(look, 60_000), setInterval(look, 6 * 3_600_000))
      await new Promise((yes, no) => server.once('error', no).listen(port, host, yes))
      certificate.look(address()); clocks.push(setInterval(() => certificate.look(address()), 3_600_000))
      return server.address().port
    },
    async stop() {
      deaf(); still()
      for (const c of clocks) clearInterval(c)
      server.closeAllConnections()
      await new Promise(r => server.close(r))
      await finder.close()
      await engine.stop()
      await Promise.all(docs.busy)
      await alerts.close()
      history.close(); costs.close(); timeline.close(); tasks.close()
      activity.save()
    },
  }
}
