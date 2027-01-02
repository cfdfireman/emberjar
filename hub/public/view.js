import { hasOf, languageOf } from './languages.js'
// What the page shows, worked out without the page, so that it can be tested.
const URGENCY = ['none', 'quiet', 'idle', 'working', 'error', 'maybe', 'waiting']
const rank = t => URGENCY.indexOf(t.state)

export function ago(at, now = Date.now()) {
  if (at === null || at === undefined) return 'never'
  const min = Math.floor((now - new Date(at)) / 60_000)
  return min < 1 ? 'just now' : min < 60 ? `${min} min ago` : min < 1440 ? `${Math.floor(min / 60)} h ago` : `${Math.floor(min / 1440)} d ago`
}
export function until(at, now = Date.now()) { const min = Math.ceil((at - now) / 60_000); return `${min} more minute${min === 1 ? '' : 's'}` }

/** The tools worth a place: those that are set up there, the most urgent first. */
export const shown = pc => pc.tools.filter(t => t.there && t.state !== 'none').sort((a, b) => rank(b) - rank(a) || a.name.localeCompare(b.name))
/** One ember for each tool, however many computers have it: the most urgent counts. */
export function embers(computers) {
  const all = new Map()
  for (const t of computers.filter(c => c.online).flatMap(shown)) if (!all.has(t.id) || rank(t) > rank(all.get(t.id))) all.set(t.id, { id: t.id, name: t.name, state: t.state })
  return [...all.values()].sort((a, b) => rank(b) - rank(a) || a.name.localeCompare(b.name))
}
/** Where each ember is in the jar: what rests lies in rows in the coals, and what is at work or needs you floats above them. Never more than `most`; `more` is how many did not fit. */
export function jarPlan(all, most = 12) {
  const kept = all.length > most ? all.slice(0, most - 1) : all, isAsleep = e => ['idle', 'quiet', 'none'].includes(e.state)
  // At most three in a row, the fuller rows beneath.
  const rows = list => { const n = Math.ceil(list.length / 3), few = Math.floor(list.length / (n || 1)), full = list.length - few * n; let at = 0; return Array.from({ length: n }, (_, i) => list.slice(at, at += few + (i >= n - full ? 1 : 0))) }
  const top = 124, floor = 398, rest = rows(kept.filter(isAsleep)), up = rows(kept.filter(e => !isAsleep(e))), each = Math.min(66, (floor - top) / (rest.length + up.length || 1))
  const bed = floor - Math.max(rest.length * each, 30), high = Math.min(100, (bed - top) / (up.length || 1)), first = top + (bed - top - high * up.length) / 2
  const place = (list, y, slot, most, isUp) => { const r = Math.min(most, (slot - 24) / 2); return list.map((e, i) => ({ ...e, x: 200 + (i - (list.length - 1) / 2) * (list.length === 3 ? 102 : 124), y: y + r + 1, r, isUp })) }
  return { bed, more: all.length - kept.length, up: up.flatMap((l, i) => place(l, first + i * high, high, 30, true)), rest: rest.map((l, i) => place(l, bed + i * each, each, 20, false)) }
}
/** A bed of coals from there down to the floor of the jar, as three paths for three shades. It only looks as if by chance: the same bed always looks the same. */
export function coals(bed, left = 32, right = 368, floor = 432) {
  const paths = ['', '', '']; let seed = 7; const some = () => (seed = seed * 16807 % 2147483647) / 2147483647
  for (let y = bed, row = 0; y < floor; y += 14, row++) for (let x = left + row % 2 * 11; x <= right; x += 22) {
    const cx = x + some() * 8 - 4, cy = y + some() * 7 - 3.5, r = 9.5 + some() * 4.5, turn = some() * 6.28
    paths[Math.floor(some() * 3)] += Array.from({ length: 7 }, (_, i) => { const a = turn + i * .8976, far = r * (.8 + some() * .3); return `${i ? 'L' : 'M'}${(cx + Math.cos(a) * far).toFixed(1)} ${(cy + Math.sin(a) * far * .82).toFixed(1)}` }).join('') + 'Z'
  }
  return paths
}
export function headline(computers) {
  const all = computers.filter(c => c.online).flatMap(c => c.tools), n = (...s) => all.filter(t => s.includes(t.state)).length
  const [need, may, error, work] = [n('waiting'), n('maybe'), n('error'), n('working')]
  const warns = warningsOf(computers).length
  const parts = [need && `${need} need${need === 1 ? 's' : ''} you`, may && `${may} may need you`, error && `${error} stopped with an error`, work && `${work} at work`, warns && `${warns} warning${warns === 1 ? '' : 's'}`].filter(Boolean)
  return parts.length ? parts.join(', ') : computers.length === 0 ? 'The jar is still empty' : computers.some(c => c.online) ? 'All is calm' : 'No computer is online'
}
/** The library as the page lists it: a language with all its sources is one entry, each other library its own. */
export function shelfOf(docs) {
  const shelf = new Map()
  for (const d of docs) {
    const language = languageOf(d.library.split('/')[0]), isPart = language && (d.library === language.library || language.sources.some(s => s.library === d.library)), id = isPart ? language.library : `${d.library} ${d.version}`
    if (!shelf.has(id)) shelf.set(id, { id, name: isPart ? language.name : d.library, isLanguage: Boolean(isPart), docs: [] })
    shelf.get(id).docs.push(d)
  }
  return [...shelf.values()].sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }))
}
/** What of the library is shown: by a part of the name or of where it is from, and by how it is doing. What failed stands first. */
export function shelfBy(shelf, find = '', state = 'all') {
  const f = find.trim().toLowerCase(), isBad = e => e.docs.some(d => d.state === 'failed'), is = { all: () => true, failed: isBad, reading: e => e.docs.some(d => ['reading', 'waiting'].includes(d.state)) }[state]
  const some = shelf.filter(e => is(e) && (!f || [e.name, ...e.docs.flatMap(d => [d.library, d.url ?? ''])].some(n => n.toLowerCase().includes(f))))
  return [...some.filter(isBad), ...some.filter(e => !isBad(e))]
}
const FROM = { devdocs: 'DevDocs', github: 'GitHub', npm: 'npm', pypi: 'PyPI', upload: 'a file' }
/** One set of docs in a few words: how it is doing, or how old it is and where it is from. */
export const docWords = d => d.state === 'reading' ? 'Being read...' : d.state === 'waiting' ? 'Waits for its turn' : d.state === 'failed' ? d.error : `Read ${ago(d.last)}, from ${FROM[d.kind] ?? 'the web'}`
/** An entry of the library in one line. */
export function entryWords(e) {
  if (e.docs.length === 1) return docWords(e.docs[0])
  const how = readingOf(e.docs), last = Math.max(0, ...e.docs.map(d => d.last ?? 0))
  return [`${e.docs.length} sources`, how || `read ${ago(last || null)}`].join(', ')
}
/** The rhythm all of them have, or null where they differ. Files are read once only. */
export function sameEvery(docs) { const all = new Set(docs.filter(d => d.kind !== 'upload').map(d => d.every)); return all.size === 1 ? [...all][0] : null }
/** How the reading goes, in a line, or '' where nothing is left to read. */
export function readingOf(docs) {
  const n = s => docs.filter(d => d.state === s).length, [now, then, bad] = [n('reading'), n('waiting'), n('failed')]
  return [now && `${now} being read`, then && `${then} waiting for ${then === 1 ? 'its' : 'their'} turn`, bad && `${bad} failed`].filter(Boolean).join(', ')
}
/** Languages by name, by another name of theirs, or by one of their sources. */
export const languagesBy = (all, find) => { const f = find.trim().toLowerCase(); return f ? all.filter(l => [l.name, l.library, ...l.also].some(n => n.toLowerCase().includes(f))) : all }
/** 97654 as 97.7k. */
export const short = n => n < 1000 ? String(n) : n < 999_950 ? `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k` : `${(n / 1e6).toFixed(1)}M`
/** Ready-made docs by name. Before one looks for something, each name once, the newest. */
export function presetsBy(all, find) {
  const f = find.trim().toLowerCase()
  if (f) return all.filter(p => `${p.name} ${p.version}`.toLowerCase().includes(f)).slice(0, 60)
  return [...all.reduce((m, p) => m.has(p.name) ? m : m.set(p.name, p), new Map()).values()].map(p => ({ ...p, version: '' })).slice(0, 400)
}
/** Whether it says by itself where the docs are, so that nothing has to be looked for: a web address, a repository, or a package with its registry. */
export const isAddress = text => /^(https?:\/\/\S|(npm|pypi|devdocs):\S)|^(github\.com\/)?[\w.-]+\/[\w.-]+$/i.test(text.trim())
/** DevDocs has some languages too. Those are left to the language, which has more sources, unless a certain version is meant. */
function covered(languages) {
  const all = new Set(languages.flatMap(l => [l.name, l.library, ...l.also, ...l.sources.filter(s => s.source.startsWith('devdocs:')).map(s => s.source.slice(8))]).map(n => n.toLowerCase().split('~')[0]))
  return p => all.has(p.name.toLowerCase()) || all.has(p.slug.split('~')[0])
}
/** All there is to add at one press, each name once: the languages, and what else DevDocs has. */
export function browse(languages, presets) { const isCovered = covered(languages); return { languages, others: presetsBy(presets, '').filter(p => !isCovered(p)) } }
/** What fits while one is typing: languages first, then DevDocs, then what else is in the library. The best fit stands first. */
export function offers(find, { languages, presets, docs }, most = 8) {
  const f = find.trim().toLowerCase()
  if (!f || isAddress(f)) return []
  const isCovered = covered(languages), slugs = new Set(docs.map(d => d.slug).filter(Boolean)), rank = (...names) => Math.min(...names.map(n => n.toLowerCase()).map(n => n === f ? 0 : n.startsWith(f) ? 1 : n.includes(f) ? 2 : 3))
  const known = languagesBy(languages, f).map(l => { const has = hasOf(l, docs); return { kind: 'language', key: l.library, name: l.name, about: l.sources.map(s => s.title).join(', '), here: has.here, of: has.of, rank: rank(l.name, l.library, ...l.also) } })
  // Each name once, the newest. All its versions come to who types the whole name, or a version.
  const once = new Set(), sets = presets.filter(p => { const name = p.name.toLowerCase(), isWhole = f === name || !name.includes(f); if (!`${name} ${p.version}`.toLowerCase().includes(f) || !isWhole && (once.has(name) || isCovered(p))) return false; once.add(name); return true })
    .map(p => ({ kind: 'devdocs', key: p.slug, name: `${p.name}${p.version && !(f !== p.name.toLowerCase() && p.name.toLowerCase().includes(f)) ? ` ${p.version}` : ''}`, about: 'from DevDocs', here: slugs.has(p.slug) ? 1 : 0, of: 1, rank: rank(p.name, `${p.name} ${p.version}`) + .5 }))
  const rest = shelfOf(docs).filter(e => !e.isLanguage && e.name.toLowerCase().includes(f) && !e.docs.some(d => d.kind === 'devdocs')).map(e => ({ kind: 'library', key: e.id, name: `${e.name}${e.docs[0].version ? ` ${e.docs[0].version}` : ''}`, about: '', here: 1, of: 1, rank: rank(e.name) + .7 }))
  return [...known, ...sets, ...rest].sort((a, b) => a.rank - b.rank).slice(0, most).map(({ rank: _, ...o }) => o)
}
/** Without the lines behind one that is closed. */
export const visible = (lines, isOpen) => lines.filter(l => !l.in || isOpen(l.in))

const json = o => JSON.stringify(o, null, 2)
export const TOOLS = {
  claude: { name: 'Claude Code', about: 'Run this in a terminal.' }, codex: { name: 'Codex', about: 'Add this to ~/.codex/config.toml.' }, gemini: { name: 'Gemini CLI', about: 'Run this in a terminal.' },
  antigravity: { name: 'Antigravity', about: 'Put this into .gemini/config/mcp_config.json in your user folder. The Antigravity app, its command line and its VS Code extension all read it. If other servers are in the file already, add only the emberjar part.' },
  copilot: { name: 'VS Code, Copilot', about: 'Put this into .copilot/mcp-config.json in your user folder. Copilot in VS Code and the Copilot CLI both read it. If the file is there already, add only the emberjar part.' }, cursor: { name: 'Cursor', about: 'Put this into ~/.cursor/mcp.json.' },
  opencode: { name: 'OpenCode', about: 'Put this into ~/.config/opencode/opencode.json.' }, cline: { name: 'Cline', about: 'In Cline, open MCP Servers, then Configure.' }, roo: { name: 'Roo Code', about: 'Open MCP Servers there, then edit the global settings.' },
  kilo: { name: 'Kilo Code', about: 'Put this into ~/.config/kilo/kilo.jsonc. If the file is there already, add only the emberjar part.' },
  studio: { name: 'Android Studio', about: 'Open Settings, Tools, AI, MCP Servers, then Add via JSON. After that, type /mcp in the agent\'s chat to see the tools.' },
  hermes: { name: 'Hermes', about: 'Add this to ~/.hermes/config.yaml.' },
  jetbrains: { name: 'JetBrains AI Assistant', about: 'For IntelliJ IDEA, PyCharm, WebStorm and the others: open Settings, Tools, AI Assistant, Model Context Protocol (MCP), press Add and paste this as JSON. In the column Level, choose Global, so that it counts in all projects.' },
  junie: { name: 'Junie CLI', about: 'Put this into .junie/mcp/mcp.json in your user folder.' },
  zed: { name: 'Zed', about: 'Open its settings file with the command “zed: open settings file” and add this part to it.' },
  goose: { name: 'Goose', about: 'Add this to its config.yaml, below “extensions:” if that is there already. The file is in %APPDATA%\\Block\\goose\\config on Windows and in ~/.config/goose on Linux.' },
  lmstudio: { name: 'LM Studio', about: 'Open the Program tab on the right, press Install, then Edit mcp.json, and put this into it. LM Studio asks before each search, unless you allow the tool for good.' },
  continue: { name: 'Continue', about: 'Add this to .continue/config.yaml in your user folder. Continue uses such tools only in its Agent mode.' },
  qwen: { name: 'Qwen Code', about: 'Add this to .qwen/settings.json in your user folder.' }, droid: { name: 'Factory Droid', about: 'Put this into .factory/mcp.json in your user folder.' },
  devin: { name: 'Devin Desktop (Windsurf)', about: 'Put this into mcp_config.json. The file is in %APPDATA%\\devin on Windows and in ~/.config/devin on Linux.' },
  amp: { name: 'Amp', about: 'Add this to .config/amp/settings.json in your user folder.' }, warp: { name: 'Warp', about: 'Put this into .warp/.mcp.json in your user folder.' },
  desktop: { name: 'Claude Desktop, Kiro', about: 'These can only start a program on their own computer, so the tray app or the background program has to be there and carries their questions here. Put this into claude_desktop_config.json (in Claude Desktop: Settings, Developer, Edit Config) or into .kiro/settings/mcp.json. Write the path of the program as it is on that computer.' },
  jan: { name: 'Jan', about: 'Open Settings, MCP Servers, press the plus sign, and enter the address and the header by hand, or put this into mcp_config.json in the data folder that Jan’s settings show. Allow the tools in a chat.' },
  anythingllm: { name: 'AnythingLLM', about: 'Put this into plugins/anythingllm_mcp_servers.json in its storage folder, then open Agent Skills and press Refresh. In a chat, begin with @agent to have it use tools.' },
  openwebui: { name: 'Open WebUI', about: 'As its administrator, open Admin Panel, Settings, External Tools, press the plus sign and choose the type “MCP (Streamable HTTP)”. Enter the address, choose Bearer and paste the key. Then switch the tool on in a chat.' },
  openai: { name: 'Programs for an OpenAI address', about: 'For a program that can’t use MCP but lets you set an address for OpenAI or a compatible server. Enter this address and key there, then choose one of your own models. Emberjar passes the chat on to it and lets it look things up. The models’ address has to be under Settings first.' },
  other: { name: 'Any other tool', about: 'Look in its settings for “MCP”. Choose a remote server, also called HTTP or Streamable HTTP, and give it this address and this header. If it takes JSON, this form suits most tools. The tool has to run on a computer in your own network: web sites and phone apps can’t reach this server.' },
}
/** Found on a computer, but not to be set up from here: which steps fit, or why there are none. */
export const OTHERS = {
  ollama: { name: 'Ollama’s own app', why: 'It can’t use other servers by itself. Ask its models on the page Ask instead, or start an AI tool with a model of Ollama, such as with “ollama launch”: that tool then has Emberjar by its own settings.' },
  'android-studio': { name: 'Android Studio', tool: 'studio' }, jetbrains: { name: 'JetBrains AI Assistant', tool: 'jetbrains' }, lmstudio: { name: 'LM Studio', tool: 'lmstudio' }, continue: { name: 'Continue', tool: 'continue' },
  chatgpt: { name: 'ChatGPT desktop app', why: 'It uses the settings of Codex. Where Codex is connected, it is connected too. Its ordinary chats run on OpenAI’s servers, which can’t reach this one.' },
}
export function snippet(tool, url, key) {
  const headers = { Authorization: `Bearer ${key}` }
  switch (tool) {
    case 'claude': return `claude mcp add --scope user --transport http emberjar ${url} --header "Authorization: Bearer ${key}"`
    case 'gemini': return `gemini mcp add --scope user --transport http emberjar ${url} --header "Authorization: Bearer ${key}"`
    case 'codex': return `[mcp_servers.emberjar]\nurl = "${url}"\nhttp_headers = { Authorization = "Bearer ${key}" }`
    case 'copilot': return json({ mcpServers: { emberjar: { type: 'http', url, headers, tools: ['*'] } } })
    case 'opencode': case 'kilo': return json({ mcp: { emberjar: { type: 'remote', url, headers, enabled: true } } })
    case 'cline': return json({ mcpServers: { emberjar: { type: 'streamableHttp', url, headers } } })
    case 'roo': return json({ mcpServers: { emberjar: { type: 'streamable-http', url, headers } } })
    case 'antigravity': return json({ mcpServers: { emberjar: { serverUrl: url, headers } } })
    case 'jan': return json({ mcpServers: { emberjar: { type: 'http', url, headers, command: '', args: [], env: {}, active: true } } })
    case 'anythingllm': return json({ mcpServers: { emberjar: { type: 'streamable', url, headers } } })
    case 'openwebui': return `Address: ${url}\nType:    MCP (Streamable HTTP)\nBearer:  ${key}`
    case 'openai': return `Address: ${url.replace(/\/mcp$/, '/v1')}\nKey:     ${key}`
    case 'droid': return json({ mcpServers: { emberjar: { type: 'http', url, headers } } })
    case 'devin': return json({ mcpServers: { emberjar: { url, transport: 'http', headers } } })
    case 'zed': return json({ context_servers: { emberjar: { url, headers } } })
    case 'amp': return json({ 'amp.mcpServers': { emberjar: { url, headers } } })
    case 'desktop': return json({ mcpServers: { emberjar: { command: 'C:\\Users\\YOU\\AppData\\Local\\Programs\\LiveStatusTray\\LiveStatusTray.exe', args: ['--emberjar-mcp'], env: { EMBERJAR_URL: url, EMBERJAR_KEY: key } } } })
    case 'goose': return `extensions:\n  emberjar:\n    name: emberjar\n    type: streamable_http\n    timeout: 300\n    uri: "${url}"\n    headers:\n      Authorization: "Bearer ${key}"\n    enabled: true`
    case 'continue': return `mcpServers:\n  - name: emberjar\n    type: streamable-http\n    url: "${url}"\n    requestOptions:\n      headers:\n        Authorization: "Bearer ${key}"`
    case 'other': return `Address: ${url}\nHeader:  Authorization: Bearer ${key}\n\n${json({ mcpServers: { emberjar: { type: 'http', url, headers } } })}`
    case 'qwen': case 'studio': return json({ mcpServers: { emberjar: { httpUrl: url, headers } } })
    case 'hermes': return `mcp_servers:\n  emberjar:\n    url: "${url}"\n    headers:\n      Authorization: "Bearer ${key}"`
    default: return json({ mcpServers: { emberjar: { url, headers } } })
  }
}

/** The programs that tell this hub about a computer: what each is, and when to choose it. */
export const WAYS = {
  tray: { name: 'Windows, tray app', where: 'PowerShell', what: 'Live Status Tray, an app by the clock. It shows the status on that computer too, with notifications if you like, and sends it here.', when: 'you sit at this computer. It is the best choice for most Windows computers.' },
  node: { name: 'Windows, no tray', where: 'PowerShell', what: 'A small program in the background, with no icon and no window. It only sends the status here.', when: 'nobody watches that screen, or you want nothing by the clock and the Live page is enough.' },
  linux: { name: 'Linux', where: 'a terminal', what: 'The same background program, as a service of your user. There is no tray app for Linux.', when: 'the AI tools run on Linux.' },
}
/** What the page can set up on a computer: its AI tools, which of them are ticked, and what the button says; or why it can't. */
export function setupOf(c) {
  const no = why => ({ why, tools: [], switches: [], others: [], isAll: false })
  if (!c.online) return no('Offline. It can be set up once it is on again.')
  if (!c.setup) return no('Its program is older than this server. It updates by itself within a few hours.')
  if (!c.setup.may) return no('Its own settings do not let this page set it up.')
  const { tools } = c.setup, switches = [...(c.setup.docs === null ? [] : [{ id: 'docs', name: 'Docs without asking', on: c.setup.docs }]), ...(typeof c.setup.first === 'boolean' ? [{ id: 'first', name: 'Look in Emberjar first', on: c.setup.first }] : [])]
  const others = (c.setup.others ?? []).filter(o => OTHERS[o]).map(o => OTHERS[o])
  if (tools.length === 0 && !switches.some(t => t.on)) return { ...no(others.length ? 'No AI tool was found there that can be connected from here.' : 'No AI tool was found there.'), others }
  return { why: '', tools, switches, others, isAll: tools.every(t => t.on) }
}
/** What to ask a computer for, so that one tool or one switch there is on or off. */
export const switchOf = (id, on) => id === 'first' ? { tools: [], first: on } : id === 'docs' ? { tools: [], docs: true, off: !on } : { tools: [id], off: !on }
/** The same for all of them at once. The switches go on only with the first tools: later, one that is off was switched off by the person. */
export function allOf({ tools, switches }, on) {
  const isWith = id => switches.some(t => t.id === id) && (!on || !tools.some(t => t.on))
  return { tools: tools.map(t => t.id), docs: isWith('docs'), off: !on, ...(isWith('first') && { first: on }) }
}

/** How a computer's conversations go to the history: what it can be set to, and what it is now, or why it can't be. */
export const KEEPS = { off: 'Off', new: 'From now on', all: 'Earlier ones too' }
export function keepOf(c) {
  const why = !c.online ? 'Offline. It can be switched once it is on again.' : !c.setup || c.setup.history === null ? 'Its program is older than this. It updates by itself within a few hours.'
    : !c.setup.may && c.setup.history === 'off' ? 'Its own settings do not let this page set it up.' : ''
  return { why, now: c.setup?.history ?? 'off', ways: Object.keys(KEEPS).filter(k => k === c.setup?.history || k === 'off' || c.setup?.may) }
}
/** How long it is kept. */
export const DAYS = [[0, 'For ever'], [365, 'For a year'], [90, 'For 90 days'], [30, 'For 30 days'], [7, 'For 7 days']]
export const daysOf = now => DAYS.some(d => d[0] === now) ? DAYS : [[now, `For ${now} days`], ...DAYS]

const LATER = ['jetbrains', 'junie', 'zed', 'goose', 'continue', 'qwen', 'droid', 'devin', 'amp', 'warp', 'desktop']
/** What else this hub can do for an AI tool, besides letting it search. */
export function reach(tool) {
  if (tool === 'lmstudio') return 'It is shown on the Live page, and its chats and tokens count too. Load a model that is good with tools, with room for 8,000 tokens or more.'
  if (tool === 'jan') return 'It is shown on the Live page, and its chats can go to the history. Choose a model that is good with tools.'
  if (tool === 'anythingllm') return 'Its chats and tokens count too, but it is not on the Live page. Choose a model that is good with tools.'
  if (tool === 'openwebui') return 'It can’t be shown on the Live page. Choose a model that is good with tools, or it won’t look anything up.'
  if (tool === 'openai') return 'It can’t be shown on the Live page. Emberjar looks up what fits each question and adds it, and a model that is good with tools can look further.'
  if (tool === 'studio') return 'Its built-in Gemini can’t be shown on the Live page. Claude Code and Codex in its terminal can.'
  if (tool === 'other' || LATER.includes(tool)) return 'It can’t be shown on the Live page yet, and docs can’t go along with its prompts. Searching works all the same.'
  if (tool === 'antigravity') return 'It can’t be shown on the Live page yet, and docs can’t go along with its prompts.'
  return ['claude', 'codex', 'gemini'].includes(tool) ? 'Docs without asking works here as well. With both, docs that fit are there from the start, and the AI can search for more while it works.'
    : 'Docs without asking doesn’t work here, so this connection is how it gets your docs.'
}

/** An amount of data in words. */
export const amount = n => n < 1000 ? `${n} B` : n < 999_500 ? `${Math.round(n / 1000)} KB` : n < 999.5e6 ? `${+(n / 1e6).toFixed(1)} MB` : `${+(n / 1e9).toFixed(1)} GB`
export const STATUS = 'live status'
/** The ways data goes, each in both directions, and a line for each that was used. `down` is towards the computers, and towards Emberjar on one's own network. */
export function flows(lanes, computers) {
  const nameOf = id => computers.find(c => c.id === id)?.name ?? 'another AI tool'
  const all = lanes.map(l => {
    const [kind, pc] = l.link === 'net' || l.link === 'lan' ? [l.link] : /^(web|ai) /.test(l.link) ? ['web', l.link.slice(l.link.indexOf(' ') + 1)] : ['pc', l.link]
    const [far, near] = { net: ['Internet', 'Emberjar'], lan: ['Your network', 'Emberjar'], pc: ['Emberjar', nameOf(pc)], web: ['Internet', nameOf(pc)] }[kind]
    return { ...l, kind, pc, from: l.way === 'down' ? far : near, to: l.way === 'down' ? near : far, much: l.bytes ? `${amount(l.bytes)}${l.isPart ? ' or more' : ''}` : '' }
  })
  // That a computer tells how it is goes on all the time: it stands last.
  const lines = all.sort((a, b) => (a.what === STATUS) - (b.what === STATUS) || b.on - a.on || b.at - a.at)
  return { lines, isIdle: !lines.some(l => l.on), isRoutine: lines.some(l => l.on) && lines.every(l => !l.on || l.what === STATUS), ways: ways(all, computers) }
}
/** What to draw: Emberjar's way to the internet, and each computer with its two ways. Beyond four they share the last place. */
function ways(all, computers) {
  const way = (kind, is = () => true) => Object.fromEntries(['down', 'up'].map(w => {
    const on = all.filter(l => l.on && l.kind === kind && l.way === w && is(l.pc))
    return [w, { on: on.length > 0, isRoutine: on.length > 0 && on.every(l => l.what === STATUS), rate: on.reduce((sum, l) => sum + (l.rate ?? 0), 0) }]
  }))
  const known = new Set(computers.map(c => c.id)), others = all.some(l => l.kind === 'pc' && !known.has(l.pc))
  const each = computers.map(c => ({ name: c.name, online: c.online, ids: [c.id] })).concat(others ? { name: 'Another AI tool', online: true, ids: null } : [])
  const shown = each.length > 4 ? [...each.slice(0, 3), { name: `${each.length - 3} more`, online: each.slice(3).some(e => e.online), ids: each.slice(3).flatMap(e => e.ids ?? [null]) }] : each
  const has = e => pc => e.ids ? e.ids.includes(known.has(pc) ? pc : null) : !known.has(pc)
  return { net: way('net'), pcs: shown.map(e => ({ name: e.name, online: e.online, pc: way('pc', has(e)), web: way('web', has(e)) })) }
}
/** A line along the points, each level with or straight above the one before, with round corners. `by` moves it to the right of its way, so that two of them stay equally far apart, also in the corners. */
export function route(points, by = 0, r = 14) {
  const p = points.filter((q, i) => i === 0 || q[0] !== points[i - 1][0] || q[1] !== points[i - 1][1])
  const to = p.slice(1).map((q, i) => [Math.sign(q[0] - p[i][0]), Math.sign(q[1] - p[i][1])])
  const at = p.map((q, i) => { const sides = [to[i - 1], to[i]].filter(Boolean); return [q[0] - sides.reduce((n, d) => n + d[1], 0) * by, q[1] + sides.reduce((n, d) => n + d[0], 0) * by] })
  return at.map(([x, y], i) => {
    if (i === 0) return `M${x} ${y}`
    if (i === at.length - 1) return `L${x} ${y}`
    const [a, b] = [to[i - 1], to[i]], isRight = a[0] * b[1] - a[1] * b[0] > 0, c = isRight ? r - by : r + by
    return `L${x - a[0] * c} ${y - a[1] * c}A${c} ${c} 0 0 ${isRight ? 1 : 0} ${x + b[0] * c} ${y + b[1] * c}`
  }).join('')
}
/**
 * Where all stands in the picture of n computers. Each has the same two ways, one to Emberjar and one past it to the internet, and an outlet of
 * its own at both. No two ways touch or cross: the further from the middle a computer is, the sooner its way turns; the lower, the further out it goes around.
 */
export function flowPlan(n) {
  const gap = 18, step = 124, net = 46, jar = 222, pc = 406, rows = Math.max(n, 1), first = gap * rows + (rows > 1 ? 48 : 66), last = first + (rows - 1) * step, mid = (first + last) / 2
  const outlet = i => (i - (n - 1) / 2) * gap
  return { net, jar, pc, mid, wide: pc + 92 + gap * (rows - 1), high: last + 84, main: [[net, mid], [jar, mid]], pcs: Array.from({ length: n }, (_, i) => {
    const y = first + i * step, turn = jar + 58 + gap * Math.min(i, n - 1 - i), out = pc + 80 + gap * i, up = 12 + gap * (n - 1 - i), from = net - outlet(i)
    return { y, own: y === mid ? [[jar, y], [pc - 42, y]] : [[jar, mid + outlet(i)], [turn, mid + outlet(i)], [turn, y], [pc - 42, y]], web: [[from, mid], [from, up], [out, up], [out, y], [pc + 42, y]] }
  }) }
}
/** How fast, in words: nothing where it is not known. */
export const speed = rate => rate > 0 ? `${amount(rate)}/s` : ''
/** What the picture shows, for who can't see it. */
export const flowWords = f => f.isIdle ? 'No data is flowing right now' : `Data is flowing: ${f.lines.filter(l => l.on).map(l => `${l.from} to ${l.to}, ${l.what}`).join('; ')}`

// --- the Live page's widgets ---
/** Every part of the Live page: what it shows, and where it stands as long as nobody has moved it. Each computer has one of its own. */
export const WIDGETS = {
  jar: { name: 'Ember jar', about: 'An ember for each AI tool', at: 'left' },
  lookups: { name: 'Recent lookups', about: 'What your AI tools looked up last, where and why', at: 'left' },
  system: { name: 'System resources', about: 'Processor, memory and disk of your computers', at: 'left' },
  waiting: { name: 'Needs a look', about: 'Tools that wait for you, go around in circles, hang or have a full memory. Shows only while there is one', at: 'middle' },
  pc: { name: 'Computer', about: 'What the AI tools on a computer are doing', at: 'middle' },
  flow: { name: 'Data on its way', about: 'What flows where, as a picture and as a list', at: 'right' },
  day: { name: 'Your day', about: 'When which AI tool worked today', at: 'middle' },
  handoffs: { name: 'Handoffs', about: 'Work one AI tool left for another', at: 'right' },
  costs: { name: 'Costs', about: 'What today’s tokens cost at the makers’ API prices', at: 'right' },
  limits: { name: 'Usage limits', about: 'How much of your plans is used, on all computers', at: 'off' },
  docs: { name: 'Docs library', about: 'What is here, being read or failed', at: 'off' },
  history: { name: 'Conversation history', about: 'The newest conversations', at: 'off' },
}
export const COLUMNS = ['left', 'middle', 'right']
/** Where everything stands: as it was put, and what is new in its usual place. What is no longer there is left out. */
export function arrange(saved, computers) {
  const usual = Object.entries(WIDGETS).flatMap(([id, w]) => id === 'pc' ? computers.map(c => ({ id: `pc:${c.id}`, at: w.at })) : [{ id, at: w.at }])
  const known = new Set(usual.map(u => u.id)), seen = new Set(), out = {}
  // Kept when there were only two columns: what now usually stands in the middle goes there from the right one, and all else stays.
  if (saved?.right && !saved.middle) { const isMiddle = id => usual.find(u => u.id === id)?.at === 'middle'; saved = { ...saved, middle: saved.right.filter(isMiddle), right: saved.right.filter(id => !isMiddle(id)) } }
  // The list of the traffic was a widget of its own. Who had only that one now has it with its picture, in the same place.
  if (saved?.off?.includes('flow') && COLUMNS.some(at => saved[at]?.includes('lanes'))) saved = Object.fromEntries(Object.entries(saved).map(([at, all]) => [at, all.filter(id => id !== 'flow').map(id => id === 'lanes' ? 'flow' : id)]))
  for (const at of [...COLUMNS, 'off']) out[at] = (saved?.[at] ?? []).filter(id => known.has(id) && !seen.has(id) && seen.add(id))
  usual.forEach(({ id, at }, i) => {
    if (seen.has(id)) return
    // Behind the one that usually stands before it, where that is still in this column.
    const before = usual.slice(0, i).reverse().find(u => out[at].includes(u.id))
    out[at].splice(before ? out[at].indexOf(before.id) + 1 : 0, 0, id); seen.add(id)
  })
  return out
}
/** The layout without the widgets that are switched off elsewhere. Where they stand is kept, for the day they are back. */
export const without = (layout, ...ids) => Object.fromEntries(Object.entries(layout).map(([at, all]) => [at, all.filter(id => !ids.includes(id))]))
/** Whether the person gave the widgets an order of their own. To hide some, or to add some, is none. */
export function isOwnOrder(saved, computers) {
  const usual = arrange(undefined, computers), now = arrange(saved, computers), added = new Set([...usual.off, 'waiting'])
  return COLUMNS.some(at => { const all = now[at].filter(id => !added.has(id)); return all.join() !== usual[at].filter(id => all.includes(id)).join() })
}
/** All in one column, for a phone: what needs the person, then the computers, then the rest. */
export function inOne(layout) {
  const all = COLUMNS.flatMap(at => layout[at]), rank = id => id === 'waiting' ? 0 : id.startsWith('pc:') ? 1 : 2
  return [0, 1, 2].flatMap(n => all.filter(id => rank(id) === n))
}
/** The widget is put to that place of a column, or `off`. The place counts without the widget itself. */
export function moved(layout, id, to, place = Infinity) {
  const next = Object.fromEntries(Object.entries(layout).map(([at, all]) => [at, all.filter(x => x !== id)]))
  next[to].splice(Math.max(0, Math.min(place, next[to].length)), 0, id)
  return next
}
/** One step with the keyboard or a button. On a narrow screen the columns stand beneath each other, so up and down go on in the next one. */
export function stepped(layout, id, way) {
  const at = COLUMNS.find(c => layout[c].includes(id))
  if (!at) return layout
  const place = layout[at].indexOf(id), before = COLUMNS[COLUMNS.indexOf(at) - 1], after = COLUMNS[COLUMNS.indexOf(at) + 1]
  if (way === 'left' || way === 'right') { const to = way === 'left' ? before : after; return to ? moved(layout, id, to, place) : layout }
  if (way === 'up') return place > 0 ? moved(layout, id, at, place - 1) : before ? moved(layout, id, before) : layout
  return place < layout[at].length - 1 ? moved(layout, id, at, place + 1) : after ? moved(layout, id, after, 0) : layout
}
export const widgetName = (id, computers) => id.startsWith('pc:') ? computers.find(c => id === `pc:${c.id}`)?.name ?? WIDGETS.pc.name : WIDGETS[id].name

/** A time that runs on, in the tray app's words. */
export const span = s => s < 60 ? `${Math.max(0, Math.floor(s))}s` : s < 3600 ? `${Math.floor(s / 60)}m ${Math.floor(s % 60)}s` : `${Math.floor(s / 3600)}h ${Math.floor(s % 3600 / 60)}m`
/** The time beside a line. Where it runs, it goes on here between two reports. */
export const timeOf = (l, seen, now = Date.now()) => l.runs > 0 ? [span(l.runs + Math.max(0, now - seen) / 1000), ...l.time.split(' · ').slice(1)].join(' · ') : l.time

/** Which tools go around in circles, hang, or have nearly filled their memory, and in which session. */
export const warningsOf = computers => computers.filter(c => c.online).flatMap(c => shown(c).flatMap(t => { let task = ''; return (t.lines ?? []).flatMap(l => { if (l.mark === 'head') task = l.text; return l.mark === 'warn' ? [{ computer: c.name, name: t.name, task, text: l.text }] : [] }) }))
const atWork = (computers, is) => computers.filter(c => c.online).flatMap(c => shown(c).filter(is).map(t => ({ computer: c.name, tool: t })))
export const waitingOf = computers => atWork(computers, t => ['waiting', 'maybe', 'error'].includes(t.state)).map(({ computer, tool: t }) => ({ computer, name: t.name, state: t.state, word: t.word, at: t.at }))
/** The limits of the plans, as the tray app tells them: one line for each window. */
export const limitsOf = computers => computers.filter(c => c.online).flatMap(c => shown(c).map(t => ({ computer: c.name, name: t.name, all: t.lines.flatMap(l => { const m = l.mark === 'note' && /^(.{1,60}): (\d{1,4}) %$/.exec(l.text); return m ? [{ name: m[1], used: +m[2], note: l.time }] : [] }) }))).filter(t => t.all.length > 0)

// --- what a computer has to do with this hub ---
const WHY = {
  changed: ['Status report: something changed', 'A tool started, stopped, took a step or needs you. Looked at once a second, sent only when it is so.'],
  clock: ['Status report: only a running time went on', 'Programs from before tray app 0.13 send these every second while a tool works.'],
  regular: ['Status report: nothing new', 'Sent every 15 seconds, so that this server knows the computer is still on.'],
  picture: ['Asked for the data-flow picture', 'Only while its list or island is open there.'],
  docs: ['Lookup for a prompt', 'You sent a prompt, and what fits it was looked up.'],
  history: ['Conversation history', 'New messages, where you switched that on.'],
  setup: ['Setting up AI tools', 'It fetched a key for one of its tools.'],
  usage: ['Token counts', 'How many tokens the AI tools used, for the costs, and the answer with today’s sum. Asked every 45 seconds.'],
  vault: ['Credentials', 'Someone looked at them there or used one. They come and go locked.'],
  runs: ['Tasks it does for you', 'It asked which task to start, or told how one goes on.'],
}
export function contactOf(contact) {
  const all = (contact?.kinds ?? []).map(k => ({ ...k, title: WHY[k.kind][0], about: WHY[k.kind][1] })), routine = all.filter(k => ['changed', 'clock', 'regular'].includes(k.kind))
  const sum = (of, k) => of.reduce((n, x) => n + x[k], 0), n = sum(routine, 'minute')
  return { all, words: contact ? `${n === 0 ? 'No status report' : `${n} status report${n === 1 ? '' : 's'}, ${amount(sum(routine, 'minuteBytes'))},`} in the last minute` : 'Nothing since this server started', real: sum(all, 'count') - sum(routine, 'count') - sum(all.filter(k => k.kind === 'picture'), 'count') }
}
/** A report in plain words: a heading and points for each part of it. */
export function reportOf(raw) {
  const r = JSON.parse(raw), at = ms => ms > 0 ? new Date(ms).toLocaleTimeString() : 'never', out = []
  out.push({ title: 'The program', points: [`${r.app} on ${r.os === 'linux' ? 'Linux' : 'Windows'}`] })
  if (r.pc) out.push({ title: 'How busy it is', points: [[typeof r.pc.cpu === 'number' && `processor ${r.pc.cpu} %`, r.pc.memory && `memory ${gb(r.pc.used)} of ${gb(r.pc.memory)} GB`, r.pc.disk && `disk ${gb(r.pc.filled)} of ${gb(r.pc.disk)} GB`].filter(Boolean).join(', ')] })
  if (r.webs?.length) out.push({ title: 'Looked up straight on the internet', points: r.webs.map(w => `${w.by}: ${w.what}, at ${w.to}${w.why ? `, because: ${w.why}` : ''}`) })
  for (const t of (r.tools ?? []).filter(t => t.there)) out.push({ title: t.name, points: [
    [t.word || t.state, t.model && `model ${t.model}`, t.source && `in ${t.source}`, t.at && `last active ${new Date(t.at).toLocaleTimeString()}`].filter(Boolean).join(', '),
    t.web && `Last used the web at ${at(t.web.asked)}${t.web.bytes ? `, ${amount(t.web.bytes)} so far` : ''}`, t.ai && `Last asked its AI model at ${at(t.ai.asked)}, last answer at ${at(t.ai.got)}`,
    ...(t.lines ?? []).map(l => `${'– '.repeat(l.depth)}${l.text}${l.about ? ` (${l.about})` : ''}${l.time ? `, ${l.time}` : ''}`)].filter(Boolean) })
  const none = (r.tools ?? []).filter(t => !t.there).map(t => t.name)
  if (none.length) out.push({ title: 'Not found there', points: [none.join(', ')] })
  if (r.setup) out.push({ title: 'How it is set up', points: [`Connected here: ${(r.setup.tools ?? []).filter(t => t.on).map(t => t.name).join(', ') || 'none'}`, `Not connected: ${(r.setup.tools ?? []).filter(t => !t.on).map(t => t.name).join(', ') || 'none'}`, `Conversation history: ${r.setup.history === 'off' || !r.setup.history ? 'off' : 'on'}`, ...(typeof r.setup.first === 'boolean' ? [`Told to look in Emberjar first: ${r.setup.first ? (r.setup.tools ?? []).filter(t => t.first).map(t => t.name).join(', ') || 'none' : 'switched off'}`] : [])] })
  return out
}
/** The memory over the last day as two lines, from nothing up to a round number, and where the pointer finds what. */
export function memoryOf(all, wide = 460, high = 110) {
  if (all.length < 2) return null
  const most = Math.max(...all.flatMap(m => [m.hub, m.engine ?? 0])), top = [100, 200, 300, 400, 500, 750, 1000, 1500, 2000, 3000, 4000].find(n => n >= most * 1.05) ?? Math.ceil(most / 1000) * 1000 + 1000
  const from = all[0].at, to = all.at(-1).at, x = m => Math.round((m.at - from) / Math.max(1, to - from) * wide * 10) / 10, y = n => Math.round((high - n / top * high) * 10) / 10
  const line = k => all.filter(m => m[k] !== null).map((m, i) => `${i ? 'L' : 'M'}${x(m)} ${y(m[k])}`).join('')
  return { top, wide, high, hub: line('hub'), engine: line('engine'), ends: { hub: y(all.at(-1).hub), engine: all.at(-1).engine === null ? null : y(all.at(-1).engine) }, most: { hub: Math.max(...all.map(m => m.hub)), engine: Math.max(...all.map(m => m.engine ?? 0)) }, hours: (to - from) / 3_600_000,
    at: share => { const wanted = from + share * (to - from), m = all.reduce((a, b) => Math.abs(b.at - wanted) < Math.abs(a.at - wanted) ? b : a); return { ...m, x: x(m) } } }
}
export const lasted = (from, now = Date.now()) => { const min = Math.floor((now - from) / 60_000); return min < 60 ? `${min} min` : min < 1440 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${Math.floor(min / 1440)} d ${Math.floor(min / 60) % 24} h` }
/** What the Activity page lists, by who asked. */
export const WEB = 'straight to the internet'
export const KINDS = { all: 'All', tools: 'By an AI tool', prompts: 'For a prompt', vault: 'Credentials', web: 'Straight to the internet' }
const GIVEN = { once: 'Used a credential: you allowed it once', hour: 'Used a credential: you allowed it for an hour', again: 'Used a credential again within the hour you allowed', no: 'Asked for a credential: you said no', late: 'Asked for a credential: nobody answered', refused: 'Asked for a credential: refused by its rules' }
const DEEDS = { leave_handoff: 'Left work for another AI tool', list_handoffs: 'Asked which work waits', take_handoff: 'Took over work', find_skill: 'Looked for a skill', read_skill: 'Read a skill', list_credentials: 'Asked which credentials there are', search_docs: 'Searched the docs', read_page: 'Read a docs page', add_docs: 'Added docs', fetch_page: 'Fetched a web page', search_history: 'Searched earlier conversations', read_conversation: 'Read an earlier conversation', save_note: 'Left a note', plan_tasks: 'Planned work as tasks', list_tasks: 'Asked how the tasks stand', take_task: 'Took a task', update_task: 'Told how a task goes on', review_task: 'Reviewed a task', list_docs: 'Asked which docs are here', agent_status: 'Asked what the AI tools are doing', 'automatic lookup': 'Looked up a prompt by itself', [WEB]: 'Looked up on the internet' }
const REASONS = { leave_handoff: 'So that another tool can go on with it', list_handoffs: 'To see what there is to go on with', take_handoff: 'To go on with it, or because it is finished', find_skill: 'To find out how such work is done well', read_skill: 'To work by it', list_credentials: 'To see what it may use, by name', read_page: 'To read a page it had found in full', add_docs: 'So that the docs are here from now on', list_docs: 'To see what can be searched', agent_status: 'To see what goes on elsewhere', read_conversation: 'To read more of a conversation it had found', save_note: 'So that your other AI tools find it', plan_tasks: 'So that several AI tools can share the work', list_tasks: 'To see what there is to do', take_task: 'So that no other tool does the same', update_task: 'So that you and the other tools know how it stands', review_task: 'Because the task was to be approved first', 'automatic lookup': 'So that fitting docs and conversations go along with the prompt' }
/** A lookup in words: what was done and for what, where it went, and why. */
export function lookupOf(l) {
  if (l.tool === 'credential') return { deed: GIVEN[l.how] ?? 'Asked for a credential', what: l.about, where: `${l.to}, ${l.ok ? 'used on that computer. The AI tool did not get to see it' : 'not used'}`, why: l.why || 'The AI tool gave no reason', isTold: Boolean(l.why), found: '' }
  const past = l.tool === 'search_history' || l.tool === 'read_conversation' || l.tool === 'save_note' || /_handoffs?$/.test(l.tool), library = l.library ? ` (${l.library})` : ''
  const where = l.tool === WEB ? `From the computer straight to ${l.to || 'the internet'}, past Emberjar`
    : l.tool === 'fetch_page' ? `Through Emberjar to ${l.to || 'the internet'}`
    : l.to ? `Emberjar did not have it and gets it from ${l.to}`
    : l.tool === 'list_credentials' ? 'Emberjar’s vault, names only'
    : /_skill$/.test(l.tool) ? `Emberjar’s skills${library}, nothing went to the internet`
    : /_tasks?$/.test(l.tool) ? 'Emberjar’s task board, nothing went to the internet'
    : l.tool === 'agent_status' ? 'Emberjar’s live status, nothing went to the internet'
    : past ? 'Emberjar’s conversation history, nothing went to the internet' : `Emberjar’s own library${library}, nothing went to the internet`
  return { deed: DEEDS[l.tool] ?? l.tool, what: l.about, where: l.ok ? where : `${where}. It failed`, why: l.why || REASONS[l.tool] || 'The AI tool gave no reason', isTold: Boolean(l.why || REASONS[l.tool]),
    found: l.found === undefined || !l.ok ? '' : l.found === 0 ? 'nothing found' : `${l.found} ${l.found === 1 ? 'passage' : 'passages'} found` }
}
/** The same lookup in one line: what for, and which tool. */
export const lineOf = l => { const w = lookupOf(l); return { title: w.what || w.deed, by: whoOf(l).tool } }
/** Who asked, as a key names it: the AI tool, and the computer where it is known. */
export function whoOf(l) {
  const who = l.who ?? '', at = who.indexOf(': '), end = who.lastIndexOf(', ')
  return at > 0 ? { tool: who.slice(at + 2), computer: who.slice(0, at) } : l.tool === WEB && end > 0 ? { tool: who.slice(0, end), computer: who.slice(end + 2) } : { tool: who, computer: '' }
}
/** Whether a lookup went to the internet. Null for a credential, where nobody here can know. */
export const wentOut = l => l.tool === 'credential' ? null : l.tool === WEB || l.tool === 'fetch_page' || Boolean(l.to)
/** What one tool asked in a row, together: at most ten, none long after the one before. From the oldest on, so that a new one moves nothing. */
export function togetherOf(log) {
  const groups = []
  for (const l of log.toReversed()) {
    const g = groups.at(-1), last = g?.[0]
    if (last && g.length < 10 && last.who === l.who && kindOf(last) === kindOf(l) && l.at - last.at < 600_000) g.unshift(l); else groups.push([l])
  }
  return groups.reverse()
}
/** The lookups with all these words in them, of one AI tool where one is chosen. */
export function lookBy(log, words = '', tool = '') {
  const all = words.toLowerCase().split(/\s+/).filter(Boolean)
  return log.filter(l => { if (tool && whoOf(l).tool !== tool) return false; const w = lookupOf(l), text = [w.deed, w.what, w.where, w.why, l.who, l.library].join(' ').toLowerCase(); return all.every(x => text.includes(x)) })
}
/** A share of something in words, such as 5.2 of 16 GB. */
const GB = 1024 ** 3, gb = n => n >= 100 * GB ? String(Math.round(n / GB)) : (n / GB).toFixed(1).replace(/\.0$/, '')
export function loadOf(pc) {
  if (!pc) return []
  const part = (name, p) => p && { name, used: Math.round(100 * p.used / p.all), words: `${gb(p.used)} of ${gb(p.all)} GB` }
  return [pc.cpu !== null && { name: 'Processor', used: pc.cpu, words: '' }, part('Memory', pc.memory), part('Disk', pc.disk)].filter(Boolean)
}
/** Small enough for one line: of the server, or of the computer that is named. */
export const smallLoads = (pc, of = 'this server') => loadOf(pc).map(l => ({ name: l.name === 'Processor' ? 'CPU' : l.name, used: l.used, tip: `${l.name} of ${of}: ${l.used} % in use${l.words && `, ${l.words}`}` }))
const kindOf = l => l.tool === 'automatic lookup' ? 'prompts' : l.tool === 'credential' ? 'vault' : l.tool === WEB ? 'web' : 'tools'
export const logOf = (log, kind) => log.filter(l => kind === 'all' || kindOf(l) === kind)

// --- costs, skills, chats ---
const NAMES = { claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini CLI', antigravity: 'Antigravity', qwen: 'Qwen Code', opencode: 'OpenCode', kilo: 'Kilo Code', hermes: 'Hermes', lmstudio: 'LM Studio', anythingllm: 'AnythingLLM', ask: 'The page Ask', chat: 'Programs by way of Emberjar' }
export const toolName = id => NAMES[id] ?? id
/** Dollars, exact enough to compare and short enough to read. */
export const money = n => n > 0 && n < 0.01 ? 'under $0.01' : `$${n.toLocaleString('en-US', n < 100 ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 0 })}`
/** What to say of a sum: money, free, or that nobody knows. */
export const costOf = x => !x.isKnown && x.cost === 0 ? 'price not known' : x.local === x.tokens && x.tokens > 0 ? 'free' : `${money(x.cost)}${x.isKnown === false ? ' or more' : ''}`
/** A bar for each day. The top is a round number above the highest. */
export function barsOf(days, wide = 720, high = 160) {
  const most = Math.max(...days.map(d => d.cost), 0), step = most > 0 ? 10 ** Math.floor(Math.log10(most)) : 1, top = [1, 2, 5, 10].map(n => n * step).find(n => n >= most)
  const slot = wide / days.length, w = Math.min(24, Math.max(2, slot - 2))
  return { wide, high, top, bars: days.map((d, i) => { const tall = d.cost > 0 ? Math.max(2, high * d.cost / top) : 0, r = Math.min(4, w / 2, tall), x = i * slot + (slot - w) / 2, y = high - tall
    return { ...d, x: i * slot, slot, path: tall ? `M${x} ${high}V${y + r}Q${x} ${y} ${x + r} ${y}H${x + w - r}Q${x + w} ${y} ${x + w} ${y + r}V${high}Z` : '' } }) }
}
/** The days a tool cost something, the dearest tool first. */
export const dayWords = d => Object.entries(d.by).filter(([, c]) => c > 0).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([t, c]) => `${toolName(t)} ${money(c)}`).join(', ')
export const dayName = day => new Date(`${day}T12:00:00`).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })

export const SHOWS = { all: 'All', read: 'Reviewed', own: 'Your own' }
/** The skills by what they are for: your own first, then groups with something reviewed. Without a search only the groups that are open have their skills with them. */
export function skillGroups(all, show = 'all') {
  const some = all.filter(s => show === 'read' ? s.isRead && !s.isOwn : show === 'own' ? s.isOwn : true), groups = new Map()
  for (const s of some) groups.set(s.group, [...groups.get(s.group) ?? [], s])
  return [...groups].map(([name, all]) => ({ name, all, on: all.filter(s => s.isOn).length })).sort((a, b) => (b.name === 'Your own') - (a.name === 'Your own') || b.all.some(s => s.isRead) - a.all.some(s => s.isRead) || a.name.localeCompare(b.name))
}
/** Text with its blocks of code apart, also while the last one is still being written. */
export const blocks = text => text.split(/^```/m).map((part, i) => i % 2 ? { code: part.replace(/^[^\n]*\n?/, '').replace(/\n$/, '') } : { text: part.trim() }).filter(b => b.code !== undefined || b.text)
export const STATES = { open: 'waits', taken: 'taken', done: 'finished', replaced: 'replaced' }

// --- tasks ---
const TASK = { open: 'free', taken: 'at work', review: 'waits for your approval', done: 'done', stuck: 'stuck, needs you', dropped: 'dropped' }, CAN = { open: ['drop'], taken: ['open', 'drop'], review: ['approve', 'back', 'drop'], done: ['open'], stuck: ['open', 'drop'], dropped: ['open'] }
/** A task in a line: how it stands, whose it is and what it waits for, and what the person can do with it. */
export function taskOf(t, now = Date.now()) {
  const lacks = t.needs.filter(n => n.state !== 'done').map(n => n.n), numbers = lacks.length > 1 ? `${lacks.slice(0, -1).join(', ')} and ${lacks.at(-1)}` : String(lacks[0] ?? ''), has = ['taken', 'review', 'done', 'stuck'].includes(t.state) && t.by
  return {
    state: t.isWaiting ? `waits for ${numbers}` : TASK[t.state], look: ['review', 'stuck'].includes(t.state) ? 'noted' : t.state === 'done' ? 'good' : t.state === 'taken' ? '' : 'soft',
    about: [has && `${t.state === 'taken' ? 'taken by' : 'last with'} ${t.by}`, t.wants && `for ${t.wants}`, t.branch && `branch ${t.branch}`, t.tries > 0 && `its claim ran out ${t.tries === 1 ? 'once' : `${t.tries} times`}`, ago(t.at, now)].filter(Boolean).join(', '),
    // It was begun when all was done, and something of that was opened again.
    warning: t.isAhead ? `Goes on, although ${numbers} ${lacks.length > 1 ? 'are' : 'is'} not done any more` : '', can: CAN[t.state],
  }
}
/** How far a plan is. What was dropped does not count. */
export function planOf(p) {
  const n = (...s) => p.tasks.filter(t => s.includes(t.state)).length, all = p.tasks.length - n('dropped'), done = n('done'), work = n('taken'), need = n('review', 'stuck')
  return { isOver: done === all, share: all ? Math.round(done / all * 100) : 100, words: [`${done} of ${all} done`, work && `${work} at work`, need && `${need} need${need === 1 ? 's' : ''} you`].filter(Boolean).join(', ') }
}
const RUN = { asked: 'waits for the computer to agree', going: 'at work', done: 'ended', failed: 'failed', refused: 'not allowed there', stopped: 'stopped', lapsed: 'not answered in time', lost: 'nothing is heard of it' }
/** One run of a task: how it went, and what is known of it. `can`: it can be stopped. */
export function runOf(r, now = Date.now(), hasCosts = true) {
  return {
    title: `${r.name} on ${r.pc}`, state: r.stop && r.state === 'going' ? 'is being stopped' : RUN[r.state], look: ['failed', 'refused', 'lapsed', 'lost'].includes(r.state) ? 'bad' : r.state === 'done' ? 'good' : 'soft', isLive: ['asked', 'going'].includes(r.state) && !r.stop,
    about: [r.word, r.commits > 0 && `${r.commits} ${r.commits === 1 ? 'commit' : 'commits'}`, hasCosts && r.cost > 0 && `$${r.cost.toFixed(2)}`, r.approved && `agreed to: ${r.approved}`, r.ran, r.base && `from ${r.base.slice(0, 8)}`, ago(r.ended || r.started || r.asked, now)].filter(Boolean).join(', '),
  }
}
/** Who could be started on a task. Where nobody can, `why` says what to do in place of that. */
export function runnersOf(t, can, live) {
  if (t.state !== 'open' || t.isWaiting || live.some(r => r.task === t.id)) return { all: [], why: '' }
  const near = can.filter(c => c.projects.some(p => p.toLowerCase() === t.project.toLowerCase())), all = near.filter(c => !c.why).flatMap(c => c.tools.map(x => ({ computer: c.id, tool: x.id, words: `Run with ${x.name} on ${c.name}` })))
  const busy = near.find(c => c.why)
  return { all, why: all.length ? '' : busy ? `${busy.name} can not start it now. ${busy.why}` : `No computer starts tools for this project (How to: Tasks). Say it to one yourself, in the project: “Take the Emberjar task ${t.id}.”` }
}
const HAPPENED = { run: 'asked for a run', refused: 'did not allow it', planned: 'planned it', taken: 'took it', working: 'goes on', finished: 'finished it', stuck: 'is stuck', release: 'gave it back', expired: 'was not heard of for too long, and lost it', approved: 'approved it', back: 'sent it back', dropped: 'dropped it', opened: 'opened it again', 'taken back': 'took it back' }
export const eventOf = e => `${e.by} ${HAPPENED[e.what] ?? e.what}`

// --- the day's timeline ---
export const DID = { working: 'Working', waiting: 'Waiting for you', stuck: 'Stuck or stopped' }
const HOUR = 3_600_000, MOST_LANES = 5
/** From one midnight to the next where the person is. A day may have 23 or 25 hours. */
export function dayRange(day) { const [y, m, d] = day.split('-').map(Number); return { from: new Date(y, m - 1, d).getTime(), to: new Date(y, m - 1, d + 1).getTime() } }
/** How many hours of work, in words. */
export const workedFor = ms => { const min = Math.round(ms / 60_000); return min < 1 ? 'under 1 min' : min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}` }
/** The timeline as it is drawn: only the hours that have something, places in percent, and sessions at the same time beneath each other. */
export function timelineOf(day) {
  const every = day.computers.flatMap(c => c.tools.flatMap(t => t.stretches))
  if (every.length === 0) return null
  const first = every.reduce((n, s) => Math.min(n, s.from), Infinity), last = every.reduce((n, s) => Math.max(n, s.to), 0), hourOf = (at, way) => day.from + Math[way]((at - day.from) / HOUR) * HOUR
  // A few minutes alone would fill the whole width and look like a day of work.
  let from = hourOf(first, 'floor'), to = Math.min(day.to, Math.max(hourOf(last, 'ceil'), from + 4 * HOUR))
  from = Math.max(day.from, Math.min(from, to - 4 * HOUR))
  const wide = to - from, at = x => (x - from) / wide * 100, hours = wide / HOUR, step = hours <= 6 ? 1 : hours <= 12 ? 2 : hours <= 18 ? 3 : 4
  const ticks = []; for (let x = from; x < to; x += step * HOUR) ticks.push({ at: x, x: at(x) })
  const rows = day.computers.flatMap(c => c.tools.map(t => {
    const ends = []
    const marks = [...t.stretches].sort((a, b) => a.from - b.from).map(s => {
      let lane = ends.findIndex(e => e <= s.from)
      if (lane < 0) lane = ends.length < MOST_LANES ? ends.length : ends.indexOf(Math.min(...ends))
      ends[lane] = Math.max(ends[lane] ?? 0, s.to)
      return { ...s, lane, x: at(s.from), wide: Math.max(.35, at(s.to) - at(s.from)) }
    })
    return { computer: c.name, name: t.name, worked: t.worked, waited: t.waited, lanes: ends.length, marks }
  })).sort((a, b) => b.worked - a.worked)
  return { from, to, ticks, rows }
}
/** One stretch in words. */
export function stretchWords(s, clock = at => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })) {
  const what = [s.title, s.project !== s.title && s.project].filter(Boolean).join(', ')
  return `${clock(s.from)} to ${clock(s.to)}, ${workedFor(s.to - s.from)}: ${DID[s.state].toLowerCase()}${what ? `. ${what}` : ''}`
}

// --- https, messages and backups in the settings ---
/** How https stands, and whether that is good, bad or on its way. */
export function httpsWords(v, date = at => new Date(at).toLocaleDateString()) {
  if (v.state === 'ready') return { look: v.error ? 'bad' : 'good', text: `On. The certificate for ${v.name} is good until ${date(v.until)} and is renewed by itself.${v.error ? ` The last try to renew it failed: ${v.error}` : ''}` }
  if (v.state === 'getting') return { look: 'soft', text: `Getting the certificate for ${v.name}. This takes a few minutes.` }
  if (v.state === 'failed') return { look: 'bad', text: `It did not work: ${v.error} It is tried again by itself, and at once when you save.` }
  return { look: 'soft', text: 'Off. What goes between your computers and this server can be read by others in your network.' }
}
/** The menu: each entry with the pages it holds. An entry with more than one page shows them as tabs. */
export const MENU = [
  { name: 'Live', tip: 'live', pages: { live: 'Live' } },
  { name: 'Tasks', tip: 'tasks', pages: { tasks: 'Tasks' } },
  { name: 'Library', tip: 'inLibrary', pages: { docs: 'Docs', skills: 'Skills' } },
  { name: 'History', tip: 'history', pages: { history: 'History' } },
  { name: 'Activity', tip: 'inActivity', pages: { day: 'Your day', activity: 'Lookups', costs: 'Costs' }, tipWithout: 'inActivityOnly' },
  { name: 'Ask', tip: 'ask', pages: { ask: 'Ask' }, needsModels: true },
  { name: 'Vault', tip: 'vault', pages: { vault: 'Vault' } },
  { name: 'Connect', tip: 'connect', pages: { connect: 'Connect' } },
  { name: 'Settings', tip: 'settings', pages: { settings: 'Settings' } },
  { name: 'Help', tip: 'inHelp', pages: { howto: 'How-to', about: 'About' } },
]
/** The groups on the page Settings, each at an address of its own such as `#settings/docs`. */
export const GROUPS = { general: 'General', docs: 'Docs', models: 'Models', messages: 'Messages', safety: 'Safety' }
const baseOf = at => at.replace(/\/+$/, '').replace(/\/v1$/, '')
/** What can be chosen to search by meaning with: a model on one's own servers, or another server with fields of its own. `now` is what is set. */
export function meaningOf(c, embeds = []) {
  const at = baseOf(c.embedUrl), isOwn = c.embedModel !== '' && !c.embedKey && c.embedUrl === `${at}/v1` && c.modelUrls.includes(at)
  const all = isOwn && !embeds.some(m => m.at === at && m.id === c.embedModel) ? [{ at, id: c.embedModel }, ...embeds] : embeds
  return { now: !c.embedModel ? '' : isOwn ? `${at} ${c.embedModel}` : 'other', ways: [['', 'Off'], ...all.map(m => [`${m.at} ${m.id}`, c.modelUrls.length > 1 ? `${m.id}, at ${m.at.replace(/^https?:\/\//, '')}` : m.id]), ['other', 'Another server or model…']] }
}
/** The settings such a choice stands for. */
export const meaningFrom = way => way === '' ? { embedUrl: '', embedModel: '', embedKey: '' } : { embedUrl: `${way.slice(0, way.indexOf(' '))}/v1`, embedModel: way.slice(way.indexOf(' ') + 1), embedKey: '' }
/** The keys: those for signing in, and those of AI tools by the computer they were made for. */
export function keyGroups(keys, computers) {
  const of = k => computers.find(c => c.id === k.of), groups = computers.map(c => ({ id: c.id, name: c.name, keys: keys.filter(k => k.role === 'tools' && of(k) === c).map(k => ({ ...k, name: k.name.replace(`${c.name}: `, '') })) }))
  return { own: keys.filter(k => k.role === 'admin'), groups: [...groups, { id: 'hand', name: 'Made by hand', keys: keys.filter(k => k.role === 'tools' && !of(k)) }].filter(g => g.keys.length > 0) }
}
/** What an address such as `#howto/add-docs` leads to: the page, the menu with the entry it stands under, and that entry's tabs. */
export function placeOf(hash, hasModels, hasCosts = true) {
  const asked = hash.replace(/^#/, '').split('/')[0], page = MENU.some(e => Object.hasOwn(e.pages, asked)) ? asked : 'live'
  const without = ({ costs, ...pages }) => pages
  const shown = MENU.filter(e => hasModels || !e.needsModels).map(e => hasCosts || !e.pages.costs ? e : { ...e, tip: e.tipWithout, pages: without(e.pages) })
  // Without models of one's own, Ask is reached from the settings and stands under them. So do the costs while they are switched off.
  const on = shown.find(e => Object.hasOwn(e.pages, page)) ?? shown.find(e => e.name === 'Settings')
  const tabs = Object.entries(on.pages).map(([id, name]) => ({ id, name, isOn: id === page }))
  return { page, menu: shown.map(e => ({ name: e.name, tip: e.tip, to: Object.keys(e.pages)[0], isOn: e === on })), tabs: tabs.length > 1 ? tabs : [] }
}

export function alertWords(v, now = Date.now()) {
  if (v.state === 'off') return { look: 'soft', text: 'Off. Fill in what is below to switch it on.' }
  const last = v.last ? ` The last message went out ${ago(v.last, now)}.` : ' None was sent yet.'
  return v.state === 'failing' ? { look: 'bad', text: `The last message did not go out: ${v.error}` } : { look: 'good', text: `On.${last}` }
}

/** Summary badge for the Live page header: urgent, working or calm. */
export function liveMood(computers) {
  const online = computers.filter(c => c.online), tools = online.flatMap(c => c.tools)
  const urgent = tools.filter(t => ['waiting', 'maybe', 'error'].includes(t.state)).length + warningsOf(computers).length
  if (urgent > 0) return { kind: 'need', label: 'Action needed' }
  if (tools.some(t => t.state === 'working')) return { kind: 'hot', label: 'Working' }
  return online.length > 0 ? { kind: 'good', label: 'Calm' } : null
}

/** Live counts shown as compact pills on top-level navigation entries. */
export function navBadges(state) {
  const tools = state.computers.filter(c => c.online).flatMap(c => c.tools)
  const urgent = tools.filter(t => ['waiting', 'maybe', 'error'].includes(t.state)).length + warningsOf(state.computers).length
  const working = tools.filter(t => t.state === 'working').length
  const live = urgent > 0 ? { count: urgent, kind: 'need' } : working > 0 ? { count: working, kind: 'hot' } : null
  const needTasks = (state.tasks?.review ?? 0) + (state.tasks?.stuck ?? 0) + (state.history?.waiting ?? 0)
  return { live, tasks: needTasks > 0 ? { count: needTasks, kind: 'need' } : null }
}

const SERIES = [['claude', 'Claude'], ['codex', 'Codex'], ['gemini', 'Gemini'], ['other', 'Other']]
const seriesOf = tool => SERIES.some(([id]) => id === tool) ? tool : 'other'
/** A stacked bar per day colored by AI tool, with an optional daily limit line. */
export function stackedBarsOf(days, limit = 0, wide = 720, high = 160) {
  const most = Math.max(...days.map(d => d.cost), limit, 0), step = most > 0 ? 10 ** Math.floor(Math.log10(most)) : 1, top = [1, 2, 5, 10].map(n => n * step).find(n => n >= most)
  const slot = wide / days.length, w = Math.min(24, Math.max(2, slot - 2)), seen = new Set()
  const bars = days.map((d, i) => {
    const sums = {}
    for (const [t, c] of Object.entries(d.by ?? {})) if (c > 0) { const k = seriesOf(t); sums[k] = (sums[k] ?? 0) + c; seen.add(k) }
    const x = i * slot + (slot - w) / 2, segs = []
    let y = high
    for (const [k] of SERIES) {
      const c = sums[k]
      if (!c) continue
      const h = Math.max(2, high * c / top), nextY = Math.max(0, y - h)
      segs.push({ key: k, x, y: nextY, w, h: Math.max(1, y - nextY) })
      y = nextY
    }
    return { ...d, x: i * slot, slot, segs }
  })
  return { wide, high, top, limitY: limit > 0 ? Math.max(0, high - high * limit / top) : null, tools: SERIES.filter(([k]) => seen.has(k)), bars }
}

/** Splits text into plain and matched parts for highlighting search words safely. */
export function highlight(text, query) {
  const words = [...new Set((query ?? '').trim().toLowerCase().split(/\s+/).filter(w => w.length >= 2))].sort((a, b) => b.length - a.length)
  if (!words.length || !text) return [{ text: text ?? '', hit: false }]
  const re = new RegExp(`(${words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi')
  return text.split(re).filter(Boolean).map(p => ({ text: p, hit: words.includes(p.toLowerCase()) }))
}
