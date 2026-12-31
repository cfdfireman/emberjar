// Grounded Docs (@arabold/docs-mcp-server, MIT) does the reading, indexing and searching. It runs beside the hub, answers on this
// machine only, and is asked by MCP, the one way in that its author keeps stable.
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

// So many MB may it hold on to at most. Beyond that it tidies up harder, and at worst it ends and is started again, where it goes on.
export const LARGEST = 1024
const wait = ms => new Promise(r => setTimeout(r, ms))

export function envOf(settings, folder, base = process.env) {
  // Only what it needs: the hub's own environment is not its business.
  const env = {}
  for (const k of ['PATH', 'Path', 'HOME', 'USERPROFILE', 'SystemRoot', 'TEMP', 'TMP', 'TMPDIR', 'LANG', 'NODE_EXTRA_CA_CERTS', 'HTTPS_PROXY', 'NO_PROXY']) if (base[k]) env[k] = base[k]
  if (settings.githubToken) env.GITHUB_TOKEN = settings.githubToken
  Object.assign(env, {
    DOCS_MCP_TELEMETRY: 'false', EMBERJAR_METER: '1', DOCS_MCP_STORE_PATH: join(folder, 'index'), DOCS_MCP_CONFIG: join(folder, 'engine.yaml'),
    DOCS_MCP_SCRAPER_SECURITY_FILE_ACCESS_ALLOWED_ROOTS: JSON.stringify([join(folder, 'files')]),
  })
  const allowed = settings.allowedHosts ?? []
  if (allowed.length) env.DOCS_MCP_SCRAPER_SECURITY_NETWORK_ALLOWED_HOSTS = JSON.stringify(allowed)
  if (settings.onlyAllowed) env.DOCS_MCP_SCRAPER_SECURITY_NETWORK_MODE = 'allowlist'
  if (settings.embedModel) Object.assign(env, { DOCS_MCP_EMBEDDING_MODEL: settings.embedModel, OPENAI_API_BASE: settings.embedUrl, OPENAI_API_KEY: embedKeyOf(settings) || 'none', DOCS_MCP_ACCEPT_MODEL_CHANGE: 'true' })
  return env
}

/** The key for search by meaning: one of its own, or that of the person's models, where it runs on the same server. */
export const embedKeyOf = s => s.embedKey || (s.embedModel && s.modelUrls?.includes((s.embedUrl ?? '').replace(/\/+$/, '').replace(/\/v1$/, '')) ? s.modelKey : '') || ''

export class Engine {
  constructor({ folder, settings, port = 6280, command, log = () => {}, fetch: f = fetch, pause = 1000, wire = () => {} }) {
    Object.assign(this, { folder, settings, port, log, fetch: f, pause, command, wire })
    this.url = `http://127.0.0.1:${port}/mcp`
    this.state = 'stopped'; this.next = 1; this.child = null; this.isWanted = false
  }

  start() {
    this.isWanted = true
    this.state = 'starting'
    const [program, ...args] = this.command ?? [process.execPath, join(createRequire(import.meta.url).resolve('@arabold/docs-mcp-server/package.json'), '../dist/index.js')]
    const counts = pathToFileURL(join(import.meta.dirname, 'meter.mjs')).href
    const child = this.child = spawn(program, [`--max-old-space-size=${LARGEST}`, '--import', counts, ...args, 'server', '--protocol', 'http', '--host', '127.0.0.1', '--port', String(this.port), '--resume', '--no-logo'],
      { env: envOf(this.settings(), this.folder), stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true })
    let last = ''
    for (const s of [child.stdout, child.stderr]) s.on('data', d => { last = (last + d).slice(-2000) })
    child.on('error', e => { last = e.message })
    child.on('message', m => { if (m?.meter) this.wire(m.meter) })
    this.ended = new Promise(done => child.on('close', async code => {
      if (this.child === child) this.child = null
      done()
      if (!this.isWanted || this.child) return
      this.state = 'restarting'
      this.log(`docs engine ended (${code}): ${last.trim().split('\n').at(-1) ?? ''}`)
      await wait(this.pause * 5)
      if (this.isWanted && !this.child) this.start()
    }))
    this.watch(child)
  }
  async watch(child) {
    while (this.child === child && this.state !== 'ready') {
      try { await this.ask('tools/list', {}, 3000); if (this.child === child) this.state = 'ready' }
      catch { await wait(this.pause) }
    }
  }
  /** The process that runs it, or null. */
  get pid() { return this.child?.pid ?? null }
  async stop() {
    this.isWanted = false
    const { child } = this
    if (child) { child.kill(); const hard = setTimeout(() => child.kill('SIGKILL'), 8000); await this.ended; clearTimeout(hard) }
    this.state = 'stopped'
  }
  async restart() { await this.stop(); this.start() }

  async ask(method, params, ms = 60_000) {
    const answer = await this.fetch(this.url, {
      method: 'POST', signal: AbortSignal.timeout(ms),
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': '2025-06-18' },
      body: JSON.stringify({ jsonrpc: '2.0', id: this.next++, method, params }),
    })
    const raw = await answer.text()
    const data = answer.headers.get('content-type')?.includes('event-stream') ? raw.split('\n').filter(l => l.startsWith('data:')).at(-1)?.slice(5) : raw
    const body = JSON.parse(data ?? 'null')
    if (body?.error) throw new Error(body.error.message)
    if (!body?.result) throw new Error(`the docs engine answered ${answer.status}`)
    return body.result
  }

  /** The words a tool answers with. Its errors are thrown. */
  async call(name, args = {}, ms) {
    if (this.state !== 'ready') throw new Error('The docs engine is still starting. Try again in a moment.')
    const result = await this.ask('tools/call', { name, arguments: args }, ms)
    const words = (result.content ?? []).filter(c => c.type === 'text').map(c => c.text).join('\n')
    if (result.isError) throw new Error(words || 'The docs engine could not do that.')
    return words
  }
}
