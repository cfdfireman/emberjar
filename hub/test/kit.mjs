import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHub } from '../lib/hub.mjs'

export const root = fileURLToPath(new URL('..', import.meta.url))
export function folder(t) { const at = mkdtempSync(join(tmpdir(), 'emberjar-test-')); t.after(() => rmSync(at, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })); return at }
const isFree = port => new Promise(r => { const s = createServer().once('error', () => r(false)).listen(port, '127.0.0.1', () => s.close(() => r(true))) })
/** Below those a system gives out by itself: another test, which runs at the same time, could be given one of them before it is used here. */
export async function freePort() { for (;;) { const port = 20_000 + Math.floor(Math.random() * 12_000); if (await isFree(port)) return port } }
export async function till(is, ms = 8000) { const end = Date.now() + ms; for (;;) { const v = await is(); if (v) return v; if (Date.now() > end) throw new Error('waited in vain'); await new Promise(r => setTimeout(r, 25)) } }
/** In place of the net: what each address answers. */
export const net = (answers, asked = []) => async (at, o) => {
  asked.push(String(at))
  if (String(at).startsWith('http://127.0.0.1')) return fetch(at, o)
  const found = Object.entries(answers).find(([k]) => String(at).startsWith(k))?.[1]
  if (found === undefined) return new Response('', { status: 404 })
  if (found instanceof Error) throw found
  return typeof found === 'function' ? found(at) : Buffer.isBuffer(found) ? new Response(found) : typeof found === 'number' ? new Response('', { status: found }) : Response.json(found)
}
/** A whole hub with a stand-in for the docs engine and its own programs folder. */
export async function hub(t, { answers = {}, programs = {}, tick = 40, ...more } = {}) {
  const at = mkdtempSync(join(tmpdir(), 'emberjar-test-')), own = join(at, 'app')
  for (const f of ['public', 'install', 'package.json']) cpSync(join(root, f), join(own, f), { recursive: true })
  mkdirSync(join(own, 'dist'))
  for (const [n, body] of Object.entries(programs)) writeFileSync(join(own, 'dist', n), body)
  const said = [], enginePort = await freePort()
  const h = createHub({ folder: own, data: join(at, 'data'), enginePort, enginePause: 20, engineCommand: [process.execPath, join(root, 'test/fake-engine.mjs')], fetch: net(answers), log: l => said.push(l), skillsFolder: join(root, 'skills'), ...more })
  const port = await h.start(0, '127.0.0.1', { tick })
  // Its database is open until it stops: only then can the folder go.
  t.after(async () => { await h.stop(); rmSync(at, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) })
  await till(() => h.engine.state === 'ready')
  const url = `http://127.0.0.1:${port}`, admin = h.keys.make('admin', 'me').token
  const ask = async (method, path, body, { token = admin, headers = {} } = {}) => {
    const r = await fetch(url + path, { method, headers: { ...(token && { authorization: `Bearer ${token}` }), ...headers }, ...(body !== undefined && { body: typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body) }) })
    const text = await r.text(); let json = null; try { json = JSON.parse(text) } catch { /* no JSON */ }
    return { status: r.status, text, json, headers: r.headers }
  }
  const engine = async () => (await fetch(`http://127.0.0.1:${enginePort}/asked`)).json()
  return { ...h, h, at, url, admin, ask, said, engine, enginePort, data: join(at, 'data') }
}
export const NEW = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28', 'io.modelcontextprotocol/clientCapabilities': {} }
export const report = (state = 'working') => ({ v: 1, app: 'node 0.1.0', os: 'windows', tools: [{ id: 'claude', name: 'Claude', state, word: state, model: 'Opus 5.6', source: 'Terminal', at: '2026-12-28T12:00:00Z', there: true, lines: [{ mark: 'head', text: 'Shop', about: 'shop', state }, { mark: 'done', text: '2 steps done', key: 'k' }, { mark: 'done', text: 'hidden step', in: 'k', depth: 1 }, { mark: 'now', text: 'Fix it', time: '3s' }] }] })
