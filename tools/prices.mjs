// Makes hub/lib/prices.json, the prices that come with the hub: node tools/prices.mjs [a file with LiteLLM's list]
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
const at = fileURLToPath(new URL('../hub/lib/prices.json', import.meta.url))
// The module reads the file it is about to make.
try { readFileSync(at) } catch { writeFileSync(at, '{"at":0,"models":{}}') }
const { pick, SOURCE } = await import('../hub/lib/prices.mjs')
const all = process.argv[2] ? JSON.parse(readFileSync(process.argv[2], 'utf8')) : await (await fetch(SOURCE)).json()
const models = pick(all)
writeFileSync(at, `{"at":${Date.now()},"models":{\n${Object.keys(models).sort().map(k => `${JSON.stringify(k)}:${JSON.stringify(models[k])}`).join(',\n')}\n}}\n`)
console.log(`${Object.keys(models).length} models`)
