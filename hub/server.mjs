// The hub. What can be set, by the environment:
//   EMBERJAR_DATA  its folder        EMBERJAR_PORT  8420        EMBERJAR_HOST  0.0.0.0        EMBERJAR_CERT, EMBERJAR_KEY  for https
//   EMBERJAR_HOME  where the installer put its versions; without it the hub does not update itself
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHub } from './lib/hub.mjs'

const folder = fileURLToPath(new URL('.', import.meta.url)), env = process.env
const log = line => console.log(line)
if (process.argv[2] === '--check') {
  // Whether this version runs here at all: asked before an update, beside the one that runs.
  const data = mkdtempSync(join(tmpdir(), 'emberjar-check-'))
  const hub = createHub({ folder, data, enginePort: 20_000 + Math.floor(Math.random() * 20_000), log })
  let isGood = false
  try {
    const port = await hub.start(0, '127.0.0.1')
    for (let i = 0; i < 90 && !isGood; i++) {
      isGood = (await (await fetch(`http://127.0.0.1:${port}/healthz`)).json()).engine === 'ready'
      if (!isGood) await new Promise(r => setTimeout(r, 1000))
    }
  } finally { await hub.stop(); rmSync(data, { recursive: true, force: true, maxRetries: 5 }) }
  console.log(isGood ? 'ready' : 'the docs engine did not start')
  process.exit(isGood ? 0 : 1)
}
const hub = createHub({
  folder, data: env.EMBERJAR_DATA || join(folder, 'data'), home: env.EMBERJAR_HOME, cert: env.EMBERJAR_CERT, key: env.EMBERJAR_KEY, enginePort: Number(env.EMBERJAR_ENGINE_PORT) || 6280,
  // systemd starts the new version.
  leave: () => end(), log,
})
let isEnding = false
async function end() { if (isEnding) return; isEnding = true; await hub.stop(); process.exit(0) }
process.on('SIGTERM', end).on('SIGINT', end)
if (!hub.keys.list().some(k => k.role === 'admin')) console.log('Nobody can sign in yet. Make a key: node cli.mjs key admin')
const port = await hub.start(Number(env.EMBERJAR_PORT) || 8420, env.EMBERJAR_HOST || '0.0.0.0')
console.log(`Emberjar ${hub.version} listens on ${hub.secure ? 'https' : 'http'}, port ${port}`)
