import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { command } from './lib/commands.mjs'
import { Keys } from './lib/keys.mjs'

const keys = new Keys(process.env.EMBERJAR_DATA || join(fileURLToPath(new URL('.', import.meta.url)), 'data'))
try { process.exitCode = command(keys, process.argv.slice(2), line => console.log(line)) }
catch (e) { console.error(e.message); process.exitCode = 1 }
