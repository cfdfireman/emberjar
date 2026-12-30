// Builds all files of a release into out/, after every test has passed. Publishes nothing.
//   node build.mjs            all of it          node build.mjs --test   only the tests
// Needs Node.js 22.14 or newer and the .NET 11 SDK.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('.', import.meta.url)), hub = join(root, 'hub'), out = join(root, 'out'), isWindows = process.platform === 'win32'
function run(program, args, cwd = root) {
  console.log(`\n> ${program} ${args.join(' ')}`)
  const r = program === 'npm' && isWindows ? spawnSync(`npm ${args.join(' ')}`, { cwd, stdio: 'inherit', shell: true }) : spawnSync(program, args, { cwd, stdio: 'inherit' })
  if (r.status !== 0) { console.error(`\nStopped: ${program} ${args[0]} failed. Nothing was built.`); process.exit(1) }
}
const { version } = JSON.parse(readFileSync(join(hub, 'package.json'), 'utf8')), node = /<Version>(.+?)<\/Version>/.exec(readFileSync(join(root, 'node/EmberjarNode.csproj'), 'utf8'))?.[1]
if (version !== node) { console.error(`hub/package.json says ${version}, node/EmberjarNode.csproj says ${node}. They go out together, so they have to be the same.`); process.exit(1) }
const tag = process.env.GITHUB_REF_TYPE === 'tag' ? process.env.GITHUB_REF_NAME : ''
if (tag && tag !== `v${version}`) { console.error(`The tag is ${tag}, but this is version ${version}.`); process.exit(1) }

if (!existsSync(join(hub, 'node_modules'))) run('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], hub)
run('npm', ['run', 'coverage'], hub)
run('dotnet', ['run', '--project', 'node/tests'])
if (process.argv.includes('--test')) process.exit(0)

rmSync(out, { recursive: true, force: true }); mkdirSync(out)
for (const [rid, file, as] of [['win-x64', 'emberjar-node.exe', 'emberjar-node-win-x64.exe'], ['linux-x64', 'emberjar-node', 'emberjar-node-linux-x64'], ['linux-arm64', 'emberjar-node', 'emberjar-node-linux-arm64']]) {
  const to = join(root, 'node/bin/publish', rid)
  run('dotnet', ['publish', 'node/EmberjarNode.csproj', '-c', 'Release', '-r', rid, '-o', to, '--nologo', '-v', 'q'])
  copyFileSync(join(to, file), join(out, as))
}
for (const f of ['LICENSE', 'THIRD-PARTY.md']) copyFileSync(join(root, f), join(hub, f))
run('tar', ['-czf', '../out/emberjar-hub.tar.gz', 'package.json', 'package-lock.json', 'server.mjs', 'cli.mjs', 'lib', 'public', 'install', 'skills', 'LICENSE', 'THIRD-PARTY.md'], hub)
for (const f of ['LICENSE', 'THIRD-PARTY.md']) rmSync(join(hub, f))

// What was packed is unpacked and started, as an update would do it.
const trial = mkdtempSync(join(tmpdir(), 'emberjar-build-'))
try {
  copyFileSync(join(out, 'emberjar-hub.tar.gz'), join(trial, 'hub.tar.gz'))
  run('tar', ['-xzf', 'hub.tar.gz'], trial)
  run('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], trial)
  run(process.execPath, ['server.mjs', '--check'], trial)
} finally { rmSync(trial, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) }
console.log(`\nEmberjar ${version} is in out/`)
for (const f of ['emberjar-hub.tar.gz', 'emberjar-node-win-x64.exe', 'emberjar-node-linux-x64', 'emberjar-node-linux-arm64']) console.log(`  ${createHash('sha256').update(readFileSync(join(out, f))).digest('hex')}  ${(statSync(join(out, f)).size / 1048576).toFixed(1)} MB  ${f}`)
