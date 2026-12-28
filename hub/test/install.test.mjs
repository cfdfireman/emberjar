// The installers, run for real against a hub, but with all they would change turned to a temporary folder.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { hub, root } from './kit.mjs'

const run = (p, a, env = {}) => new Promise(r => execFile(p, a, { env: { ...process.env, ...env }, windowsHide: true, timeout: 60_000 }, (e, out, err) => r({ code: e?.code ?? 0, out: out + err })))
const sh = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : 'sh'
// In place of the program: pairs as the real one does, by curl.
const PROGRAM = `#!/bin/sh\n[ "$1" = --pair ] || exit 2\ncurl -fs "$2/api/pair" -d "{\\"code\\":\\"$3\\",\\"name\\":\\"Tux\\",\\"os\\":\\"linux\\"}" >/dev/null || { echo refused; exit 1; }\necho "Paired with $2"\n`

test('Linux: downloaded, checked, put in place and paired', { skip: !existsSync(sh) && sh !== 'sh' }, async t => {
  const h = await hub(t, { programs: { 'emberjar-node-linux-x64': PROGRAM, 'emberjar-node-linux-arm64': PROGRAM } }), home = join(h.at, 'home').replaceAll('\\', '/'), { code } = (await h.ask('POST', '/api/code', {})).json
  const go = async edit => { const at = join(h.at, 'i.sh'); writeFileSync(at, edit((await h.ask('GET', `/install.sh?code=${code}`)).text)); return run(sh, [at.replaceAll('\\', '/')], { HOME: home, XDG_CONFIG_HOME: home + '/.config', DBUS_SESSION_BUS_ADDRESS: 'none', XDG_RUNTIME_DIR: '/none' }) }
  const wrong = await go(s => s.replace(/SHA='[0-9a-f]{64}'/g, `SHA='${'0'.repeat(64)}'`)); assert.equal(wrong.code, 1); assert.match(wrong.out, /not the one expected/); assert.ok(!existsSync(join(home, '.local/bin/emberjar-node')))
  const r = await go(s => s); assert.equal(r.code, 0, r.out); assert.match(r.out, /Paired with/); assert.equal(readFileSync(join(home, '.local/bin/emberjar-node'), 'utf8'), PROGRAM)
  assert.deepEqual(h.keys.list().filter(k => k.role === 'computer').map(k => [k.name, k.os]), [['Tux', 'linux']])
  assert.notEqual((await go(s => s)).code, 0, 'the code is used up')
})
const node = join(root, 'dist/emberjar-node-win-x64.exe')
test('Windows, no tray: downloaded, checked, put in place and paired', { skip: process.platform !== 'win32' || !existsSync(node) }, async t => {
  const h = await hub(t, { programs: { 'emberjar-node-win-x64.exe': readFileSync(node) } }), { code } = (await h.ask('POST', '/api/code', {})).json, key = `HKCU:\\Software\\EmberjarTest-${process.pid}`, settings = join(h.at, 'settings.json')
  const text = (await h.ask('GET', `/install.ps1?code=${code}&app=node`)).text
  const edited = text.replace('HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', key).replace('Start-Process explorer.exe', '$null =').replace("Get-Process $name -ErrorAction", "Get-Process 'emberjar-none' -ErrorAction")
  assert.ok(edited.includes(key) && !edited.includes('explorer.exe'))
  const at = join(h.at, 'i.ps1'), go = s => { writeFileSync(at, s); return run('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', `New-Item '${key}' -Force | Out-Null; try { & '${at}'; 'RUN=' + (Get-ItemProperty '${key}').EmberjarNode } catch { "$_"; exit 1 } finally { Remove-Item '${key}' -Recurse -Force }`], { LOCALAPPDATA: join(h.at, 'local'), LIVE_STATUS_SETTINGS: settings }) }
  const wrong = await go(edited.replace(/\$Sha256 = '[0-9a-f]{64}'/, "$Sha256 = '00'")); assert.equal(wrong.code, 1); assert.match(wrong.out, /not the one expected/)
  const r = await go(edited); assert.equal(r.code, 0, r.out); assert.match(r.out, /Done\./); assert.match(r.out, /RUN=".*EmberjarNode\\emberjar-node\.exe"/)
  assert.equal(h.keys.check(JSON.parse(readFileSync(settings, 'utf8')).HubToken).role, 'computer')
})
