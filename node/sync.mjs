// Copies the tray app's provider code into node/providers, so that both read the AI tools in the same way.
//   node node/sync.mjs <folder of Claude-Live-Status>
import { copyFileSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const FILES = ['Advice', 'Bridge', 'Claude', 'Cline', 'Codex', 'Copilot', 'Crew', 'Cursor', 'CursorHooks', 'Demo', 'DocsHook', 'Finder', 'Flow', 'Gemini', 'Hermes', 'History', 'Host', 'Hub', 'Limits', 'Local', 'Logs', 'Lookups', 'Machine', 'Model', 'OpenCode', 'Providers', 'Settings', 'Signs', 'Talks', 'Tasks', 'Tools', 'ToolSetup', 'Updater', 'Usage', 'Watcher', 'Way', 'Worker']
const from = process.argv[2]
if (!from) { console.error('usage: node node/sync.mjs <folder of Claude-Live-Status>'); process.exit(2) }
const to = fileURLToPath(new URL('providers/', import.meta.url))
mkdirSync(to, { recursive: true })
for (const old of readdirSync(to)) if (old.endsWith('.cs')) rmSync(join(to, old))
for (const name of FILES) copyFileSync(join(from, 'tray/src', name + '.cs'), join(to, name + '.cs'))
// What starts AI tools is tested here as well: these tests run on Linux too.
copyFileSync(join(from, 'tray/tests/WorkerTests.cs'), fileURLToPath(new URL('tests/WorkerTests.cs', import.meta.url)))
copyFileSync(join(from, 'LICENSE'), join(to, 'LICENSE'))
const git = (...a) => execFileSync('git', ['-C', from, ...a], { encoding: 'utf8' }).trim()
const isChanged = git('status', '--porcelain', 'tray/src') !== ''
writeFileSync(join(to, 'SOURCE.txt'), `https://github.com/cfdfireman/Claude-Live-Status, tray/src\nbranch ${git('branch', '--show-current')}, commit ${git('rev-parse', '--short', 'HEAD')}${isChanged ? ' with changes not committed yet' : ''}\nDo not edit here: change it there and run node/sync.mjs.\n`)
console.log(`${FILES.length} files copied`)
