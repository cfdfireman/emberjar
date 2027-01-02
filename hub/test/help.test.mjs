// Holds the About and How-to pages against the program: what they name has to be there, by that very name.
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { command } from '../lib/commands.mjs'
import { FILES, sourceOf } from '../lib/docs.mjs'
import { TOOLS as CALLS } from '../lib/mcp.mjs'
import { GONE } from '../lib/status.mjs'
import { CLAIM, KEPT, LONGEST, TRIES } from '../lib/tasks.mjs'
import { ABOUT, findTasks, HOWTO, MOVED, pieces, TIPS } from '../public/help.js'
import { GROUPS, MENU } from '../public/view.js'

const root = join(import.meta.dirname, '../..'), read = f => readFileSync(join(root, f), 'utf8')
const tasks = HOWTO.flatMap(g => g.items), page = read('hub/public/app.js') + read('hub/public/view.js') + read('hub/public/index.html')
const texts = [...tasks.flatMap(i => [i.about, ...i.steps, ...(i.more ?? []), ...(i.table ?? []).flat()]), ...ABOUT.parts.flatMap(p => p.points), ...ABOUT.privacy.points, ...ABOUT.limits.points].filter(x => typeof x === 'string')
const all = texts.flatMap(pieces), codes = tasks.flatMap(i => [...i.steps, ...(i.more ?? [])]).filter(x => typeof x === 'object')
const slug = t => t.toLowerCase().replace(/[^a-z]+/g, '-')

test('a text falls into its pieces', () => {
  assert.deepEqual(pieces('Press **Add**, or [[Quit]]. `x` [here](#docs)'), [{ text: 'Press ' }, { label: 'Add' }, { text: ', or ' }, { label: 'Quit', isTray: true }, { text: '. ' }, { code: 'x' }, { text: ' ' }, { text: 'here', link: '#docs' }])
})
test('every label the steps name stands on the page', () => {
  const labels = [...new Set(all.filter(p => p.label && !p.isTray).map(p => p.label))]
  assert.ok(labels.length > 40)
  // The Start menu's own entry is the tray app's.
  assert.deepEqual(labels.filter(l => l !== 'Live Status Tray' && !page.includes(l)), [])
})
test('every label of the tray app stands in it', t => {
  const at = join(root, '../Claude-Live-Status/tray/src')
  if (!existsSync(at)) return t.skip('its source is in another repository')
  const source = readdirSync(at).filter(f => f.endsWith('.cs')).map(f => readFileSync(join(at, f), 'utf8')).join('')
  assert.deepEqual([...new Set(all.filter(p => p.isTray).map(p => p.label))].filter(l => !source.includes(`"${l}"`)), [])
})
test('every way within the page leads somewhere', () => {
  const ids = tasks.map(i => i.id); assert.equal(new Set(ids).size, ids.length)
  const known = new Set([...MENU.flatMap(e => Object.keys(e.pages)).map(p => '#' + p), ...ids.map(i => `#howto/${i}`), ...Object.keys(GROUPS).map(g => `#settings/${g}`)])
  const used = [...all.filter(p => p.link?.startsWith('#')).map(p => p.link), ...ABOUT.parts.map(p => `#howto/${p.how}`), ...ABOUT.parts.filter(p => p.page[0] === '#').map(p => p.page), ...[...page.matchAll(/top\(.+?, '([a-z-]+)'\)/g)].map(m => `#howto/${m[1]}`)]
  assert.deepEqual(used.filter(l => !known.has(l)), []); assert.ok(used.length > 40)
  for (const g of HOWTO) assert.ok(!ids.includes(slug(g.title)), g.title)
  for (const p of all.filter(p => p.link && p.link[0] !== '#')) assert.match(p.link, /^https:\/\//)
})
test('a step that opens a page behind a tab says under which entry of the menu it stands', () => {
  const links = tasks.flatMap(i => i.steps).filter(x => typeof x === 'string').flatMap(pieces).filter(p => p.link?.startsWith('#') && !p.link.includes('/')), under = MENU.filter(e => Object.keys(e.pages).length > 1)
  let looked = 0
  for (const e of under) for (const [id, name] of Object.entries(e.pages)) for (const l of links.filter(l => l.link === `#${id}`)) { looked++; assert.equal(l.text, `${e.name}, ${name}`) }
  assert.ok(looked > 8)
})
test('on a narrow screen a button opens the whole menu', () => {
  const html = read('hub/public/index.html'), narrow = read('hub/public/style.css').match(/@media\(max-width:820px\)\{(.+)/)[1]
  // The button stands right before the menu: the style that opens it, and the way of the keyboard, need that.
  assert.match(html, /<button id="more" type="button" aria-expanded="false" aria-controls="menu">.+<\/button>\s+<nav id="menu" aria-label="Menu"><\/nav>/)
  assert.match(narrow, /#more\{display:flex\}#menu\{display:none/); assert.match(narrow, /#more\[aria-expanded=true\]\+#menu\{display:grid\}/)
})
test('nothing on a page has the name of a page', () => {
  // The browser would jump to it, and into it, when its entry of the menu is pressed.
  const ids = [...read('hub/public/app.js').matchAll(/\bid: '([\w-]+)'|field\((?:'[^']*'|[^,]+), '([\w-]+)'/g)].map(m => m[1] ?? m[2]), names = new Set(MENU.flatMap(e => Object.keys(e.pages)))
  assert.ok(ids.length > 40); assert.deepEqual(ids.filter(i => names.has(i)), [])
})
test('the page draws every page the menu has, and no other', () => {
  const drawn = read('hub/public/app.js').match(/const PAGES = \{(.+?)\}/)[1].split(',').map(p => p.split(':')[0].trim())
  assert.deepEqual(drawn.sort(), MENU.flatMap(e => Object.keys(e.pages)).sort())
})
test("the container's commands are taken as they stand", () => {
  const keys = { make: () => ({ token: 't' }), makeCode: () => ({ code: 'c' }), list: () => [], revoke: () => true }
  const lines = [...codes.map(c => c.code), ...all.map(p => p.code ?? '')].flatMap(c => [...c.matchAll(/\/bin\/emberjar ([^;&]+)/g)].map(m => m[1].trim()))
  assert.ok(lines.length >= 4); for (const l of lines) assert.equal(command(keys, l.split(' '), () => {}), 0, l)
  assert.match(read('install/container.sh'), /cat > \/usr\/local\/bin\/emberjar /)
})
test('the installers know every setting that is named, and have the values that are told', () => {
  const host = read('install/proxmox.sh'), box = read('install/container.sh'), more = JSON.stringify(tasks.find(i => i.id === 'install').more)
  for (const v of ['CTID', 'STORAGE', 'TEMPLATES', 'BRIDGE', 'IP', 'GATEWAY', 'DISK', 'MEMORY', 'CORES', 'NAME']) { assert.ok(host.includes(`\${${v}:-`), v); assert.ok(more.includes(`\`${v}\``), v) }
  for (const part of ['CORES:-2}', 'MEMORY:-2048}', 'DISK:-12}', 'BRIDGE:-vmbr0}', 'IP:-dhcp}', 'debian-13', '--unprivileged 1']) assert.ok(host.includes(part), part)
  for (const part of ['EMBERJAR_PORT:-8420}', 'DATA=/var/lib/emberjar', 'APP=/opt/emberjar', '/etc/emberjar.env', 'EMBERJAR_CERT and EMBERJAR_KEY']) assert.ok(box.includes(part), part)
})
test("the programs' commands and places are the real ones", () => {
  const node = read('node/src/Node.cs'), windows = read('hub/install/install.ps1'), linux = read('hub/install/install.sh')
  for (const what of ['tools on', 'docs off', 'history on', 'first off']) assert.ok(codes.some(c => c.code.includes(`emberjar-node ${what}`)) && node.includes(what), what)
  assert.ok(windows.includes('$programs\\EmberjarNode') && windows.includes("-Name 'EmberjarNode'") && windows.includes('Live Status Tray.lnk') && windows.includes('$programs\\LiveStatusTray'))
  assert.ok(linux.includes('$HOME/.local/bin') && linux.includes('emberjar-node.service'))
})
test('what can be typed for docs is what is known, and the numbers are right', () => {
  const kinds = { react: 'name', 'owner/repo': 'github', 'npm:zod': 'npm', 'pypi:httpx': 'pypi', 'https://docs.example.com/': 'web', 'devdocs:python~3.14': 'devdocs' }
  const table = JSON.stringify(tasks.find(i => i.id === 'add-docs').table)
  for (const [typed, kind] of Object.entries(kinds)) { assert.equal(sourceOf(typed).kind, kind); assert.ok(table.includes(`\`${typed}\``), typed) }
  const app = read('hub/lib/app.mjs'), docs = read('hub/lib/docs.mjs')
  assert.match(app, /'\/api\/search'.+limit: 8/); assert.match(docs, /LARGEST = 160 \* 1024/); assert.match(docs, /maxPages = 1000/); assert.match(docs, /every = 7/); assert.equal(GONE, 45_000)
  assert.match(read('hub/lib/activity.mjs'), /MOST = 1000/); assert.match(read('hub/lib/mcp.mjs'), /AT_ONCE = 3/); assert.match(read('hub/lib/lookup.mjs'), /LIBRARIES = 2, EACH = 2/); assert.match(read('hub/lib/hub.mjs'), /6 \* 3_600_000/); assert.match(app, /Max-Age=31536000/)
  for (const f of ['a.zip', 'a.pdf', 'a.docx', 'a.epub', 'a.md']) assert.match(f, FILES)
})
test('what is told of messages, backups, the timeline and https is so', () => {
  const alerts = read('hub/lib/alerts.mjs'), told = id => JSON.stringify(tasks.find(i => i.id === id))
  assert.match(alerts, /MOST_AN_HOUR = 30/); assert.match(told('alerts'), /at most 30 in an hour/); assert.match(alerts, /waiting: 20_000, rest: 20_000, stuck: 60_000/); assert.match(TIPS.on_waiting + TIPS.on_done, /20 seconds.+20 seconds/); assert.match(read('hub/public/app.js'), /ntfy\.sh\/emberjar-/)
  assert.match(read('hub/lib/timeline.mjs'), /KEPT = 60 \* DAY/); assert.match(told('day'), /last 60 days/); assert.match(read('hub/lib/backup.mjs'), /before-restore-/); assert.match(told('backup'), /before-restore-/)
  assert.match(read('hub/lib/cert.mjs'), /Zone Read and DNS Write/); assert.match(told('https') + TIPS.httpsToken, /Zone Read and DNS Write.+Zone Read and DNS Write/)
})
test('what is told of tasks is so', () => {
  const told = JSON.stringify(tasks.find(i => i.id === 'tasks')); assert.deepEqual([CLAIM, LONGEST, TRIES, KEPT].map(n => n / 3_600_000), [1, 4, 3 / 3_600_000, 90 * 24]); assert.match(told, /for an hour after its last word, and for up to 4 hours.+The third time.+90 days/)
})
test('the functions for AI tools are told, all of them', () => assert.deepEqual(ABOUT.tools.rows.map(r => r[0]).sort(), CALLS.map(t => t.name).sort()))
test('every picture is there, light and dark, in the size that is told', () => {
  for (const p of ABOUT.parts) for (const name of p.isTray ? [p.shot] : [p.shot, `${p.shot}-dark`]) {
    const b = readFileSync(join(root, 'hub/public/shots', `${name}.webp`))
    assert.equal(b.toString('latin1', 8, 16), 'WEBPVP8X', name); assert.deepEqual([b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1], p.size, name); assert.ok(p.alt.length > 30)
  }
})
test('every tooltip that is asked for is there, and none is left over', () => {
  const app = read('hub/public/app.js'), direct = [...app.matchAll(/TIPS\.(\w+)/g)].map(m => m[1])
  assert.deepEqual([...direct, ...MENU.flatMap(e => [e.tip, ...Object.keys(e.pages)])].filter(k => !TIPS[k]), [])
  const byName = [...MENU.map(e => e.tip), ...MENU.flatMap(e => Object.keys(e.pages)), 'live', 'docs', 'tasks', 'approveTask', 'backTask', 'openTask', 'dropTask', 'ask', 'skills', 'modelKey', 'vault', 'connect', 'activity', 'settings', 'howto', 'about', 'working', 'waiting', 'maybe', 'error', 'idle', 'embedKey', 'githubToken', 'onlyAllowed', 'autoAdd', 'did_working', 'did_waiting', 'did_stuck', 'alertToken', 'telegramToken', 'discordHook', 'gotifyToken', 'inActivityOnly', 'on_waiting', 'on_done', 'on_stuck', 'on_spend', 'on_tasks', 'alertWords', 'httpsToken', 'onlyHttps', 'moveUp', 'moveDown', 'moveLeft', 'moveRight']
  assert.deepEqual(Object.keys(TIPS).filter(k => !direct.includes(k) && !byName.includes(k)), [])
  for (const [k, words] of Object.entries(TIPS)) assert.ok(words.length <= 140, k)
})
test('what happens when the address changes is told the same way everywhere', () => {
  const told = JSON.stringify(tasks.find(i => i.id === 'address').more), hub = read('node/providers/Hub.cs')
  assert.match(hub, /Setup\?\.Follow\(from, to\)/); assert.match(told, /set it right in the AI tools they connected/); assert.match(told, /by hand can’t follow/);
})
test('what is told of the vault is so', () => {
  const vault = read('hub/lib/vault.mjs'), told = JSON.stringify(tasks.filter(i => i.id.startsWith('vault')))
  assert.match(vault, /TRIES = 5, REST = 10 \* 60_000/); assert.match(told, /After 5 wrong tries this server waits 10 minutes/); assert.match(vault, /HOUR = 3_600_000/)
  const at = join(root, '../Claude-Live-Status/tray')
  if (existsSync(join(at, 'src/Vault.cs'))) { const s = ['src/Vault.cs', 'src/AskWindow.cs', 'src/Runner.cs', 'cli/emberjar.cs'].map(f => readFileSync(join(at, f), 'utf8')).join(''); for (const part of ['ShortestMaster = 16', 'FromMinutes(5)', 'Refused = 125', 'args[0] == "list"', '"--why"']) assert.ok(s.includes(part), part) }
})
test('a task is found by words from anywhere in it', () => {
  assert.equal(findTasks(HOWTO, ' ').flatMap(g => g.items).length, tasks.length); assert.deepEqual(findTasks(HOWTO, 'ollama').flatMap(g => g.items).map(i => i.id), ['which', 'meaning', 'costs', 'local', 'local-tools', 'tray-cpus'])
  assert.ok(findTasks(HOWTO, 'PRIVATE repositories').flatMap(g => g.items).some(i => i.id === 'private-repo')); assert.deepEqual(findTasks(HOWTO, 'no-such-word'), [])
})
test('in the costs chart each AI tool has one color, in its bars and in the legend', () => {
  const css = read('hub/public/style.css'), series = [...read('hub/public/view.js').match(/const SERIES = (.+)/)[1].matchAll(/\['(\w+)'/g)].map(m => m[1])
  const colors = series.map(k => css.match(new RegExp(`\\.ser-${k},\\.seg-${k}\\{--c:var\\((--[\\w-]+)\\)\\}`))?.[1])
  assert.equal(new Set(colors).size, 4); assert.ok(colors.every(Boolean)); assert.match(css, /\.seg\{fill:var\(--c\)\}/)
  // As strong as the rule for every legend, and after it: else each of them would be blue.
  assert.ok(css.indexOf('.chart>.bar-key span::before{background:var(--c)}') > css.indexOf('.chart>.key span::before{')); assert.match(css, /\.chart>\.bar-key \.ser-limit::before\{background:none/)
})
test('the headline of the Live page stands in the middle', () => {
  const css = read('hub/public/style.css'), columns = css.match(/\.top\{display:grid;grid-template-columns:(\S+) (\S+) (\S+?);/)
  assert.equal(columns[1], columns[3], 'as much room to its left as to its right'); assert.match(css, /\.top>\.head-lead\{grid-column:2;display:grid;justify-items:center/, 'stronger than .row, which makes a line of it'); assert.doesNotMatch(css, /\.top h1\{[^}]*text-align:left/)
  assert.match(css, /@media\(max-width:1100px\)\{\.top\{grid-template-columns:minmax\(0,1fr\)\}\.top>\.head-lead\{grid-column:auto\}/)
})
test('a box to copy from has a style of its own, so that its button stays inside', () => {
  const app = read('hub/public/app.js'), css = read('hub/public/style.css')
  const own = /const copied = .*?className: 'stack (\w+)'/.exec(app)[1]; assert.match(css, new RegExp(`\\.${own} \\.soft\\{`))
  assert.doesNotMatch(css, new RegExp(`\\.${own}\\{[^}]*display:flex`))
})
test('no tooltip stands twice, as the later one would take the place of the other', () => {
  const text = readFileSync(new URL('../public/help.js', import.meta.url), 'utf8'), names = [...text.slice(text.indexOf('export const TIPS = {')).matchAll(/(?:^|[{,]\s*)(\w+): (?=['"`])/gm)].map(m => m[1])
  assert.ok(names.length >= Object.keys(TIPS).length); assert.deepEqual(names.filter((n, i) => names.indexOf(n) !== i), [])
})
test('the tray app is named as it is: its short menu, the four pages of its settings, and no name it no longer has', () => {
  const text = readFileSync(new URL('../public/help.js', import.meta.url), 'utf8'), labels = new Set([...text.matchAll(/\[\[(.+?)\]\]/g)].map(m => m[1].replace(/\\'/g, "'")))
  for (const name of ['Connect to Emberjar...', 'Vault...', 'Settings...', 'Island', 'Emberjar', 'General', 'AI tools', 'Pin it to the taskbar', 'Notify me when done or needed', 'Keep conversations on my server', "Let my server's page set this PC up"]) assert.ok(labels.has(name), name)
  for (const name of ['Credentials...', 'Emberjar hub', 'Pin island to taskbar', 'Notify me when a tool is done or needs me', 'Conversation history', "Let the hub's page set this PC up"]) assert.ok(!labels.has(name), name)
  for (const file of ['../public/app.js', '../lib/vault.mjs']) assert.doesNotMatch(readFileSync(new URL(file, import.meta.url), 'utf8'), /under Credentials|'Credentials\.\.\.'/)
})
test('one name for each thing: Emberjar, this server, and each page as the menu calls it', () => {
  const read = f => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), app = read('public/app.js'), names = MENU.flatMap(m => m.pages ? Object.values(m.pages) : [m.name])
  const titles = [...app.matchAll(/\btop\('([^']+)'/g)].map(m => m[1]); assert.ok(titles.length >= 11); assert.deepEqual(titles.filter(t => !names.includes(t)), [])
  // What the tray app and the code call so may stay: names in [[ ]], and comments.
  const told = [app, read('public/view.js'), read('public/help.js').replace(/\[\[.*?\]\]/g, ''), read('public/index.html')].join('\n').split('\n').filter(l => !/^\s*(\/\/|\/\*|\*)/.test(l)).join('\n')
  assert.deepEqual([...told.matchAll(/.{0,30}\b(?:this|the|your|a) hub\b.{0,30}/gi)].map(m => m[0]).filter(x => !/“The hub does not take|“Let the hub’s page/.test(x)), [])
})
test('old links to a task lead to the one it became part of, and links to a page say where they go', () => {
  const ids = tasks.map(i => i.id); for (const [from, to] of Object.entries(MOVED)) assert.ok(!ids.includes(from) && ids.includes(to), from)
  const links = texts.flatMap(x => pieces(x)).map(p => p.link).filter(l => l?.startsWith('#') && !l.startsWith('#howto/')); assert.ok(links.length > 20)
  assert.deepEqual([...new Set(links)].filter(l => !TIPS[l.slice(1).split('/')[0]]), [])
})
