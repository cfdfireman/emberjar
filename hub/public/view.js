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
export function headline(computers) {
  const all = computers.filter(c => c.online).flatMap(c => c.tools), n = (...s) => all.filter(t => s.includes(t.state)).length
  const [need, may, error, work] = [n('waiting'), n('maybe'), n('error'), n('working')]
  const parts = [need && `${need} need${need === 1 ? 's' : ''} you`, may && `${may} may need you`, error && `${error} stopped with an error`, work && `${work} at work`].filter(Boolean)
  return parts.length ? parts.join(', ') : computers.length === 0 ? 'The jar is still empty' : computers.some(c => c.online) ? 'All is calm' : 'No computer is online'
}
/** Ready-made docs by name. Before one looks for something, each name once, the newest. */
export function presetsBy(all, find) {
  const f = find.trim().toLowerCase()
  if (f) return all.filter(p => `${p.name} ${p.version}`.toLowerCase().includes(f)).slice(0, 60)
  return [...all.reduce((m, p) => m.has(p.name) ? m : m.set(p.name, p), new Map()).values()].map(p => ({ ...p, version: '' })).slice(0, 400)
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
    case 'studio': return json({ mcpServers: { emberjar: { httpUrl: url, headers } } })
    case 'hermes': return `mcp_servers:\n  emberjar:\n    url: "${url}"\n    headers:\n      Authorization: "Bearer ${key}"`
    default: return json({ mcpServers: { emberjar: { url, headers } } })
  }
}

/** The three things the Connect page sets up, side by side. */
export const PARTS = {
  heads: ['Add a computer', 'Connect an AI tool', 'Docs without asking'],
  rows: [
    ['What it does', 'Shows on the Live page what the AI tools on that computer are doing', 'Lets an AI tool search your docs and earlier conversations, add missing docs and ask what your other tools are doing', 'Sends docs that fit along with your prompt, before the AI tool starts'],
    ['Use it to', 'See which tool is working, which is done and which waits for you', 'Get answers from current docs instead of the AI’s memory', 'Get docs even when the AI would not think of looking'],
    ['When it acts', 'All the time, in the background', 'When the AI decides to look something up, or when you ask it to', 'When your prompt names a library that your project uses or that is on this hub'],
    ['Works with', 'Claude, Codex, Gemini CLI, Copilot, Cursor, OpenCode, Cline, Roo, Kilo Code and Hermes', 'All of those, and also Antigravity and Android Studio', 'Claude Code, Codex and Gemini CLI'],
    ['Set it up', 'Once on each computer, with one line', 'With the button above, or by hand for each AI tool', 'With the button above. With the tray app it is on by itself'],
    ['Needs', 'Nothing else', 'Nothing else', 'The computer added first'],
  ],
}
/** The programs that tell this hub about a computer: what each is, and when to choose it. */
export const WAYS = {
  tray: { name: 'Windows, tray app', where: 'PowerShell', what: 'Live Status Tray, an app by the clock. It shows the status on that computer too, with notifications if you like, and sends it here.', when: 'you sit at this computer. It is the best choice for most Windows computers.' },
  node: { name: 'Windows, no tray', where: 'PowerShell', what: 'A small program in the background, with no icon and no window. It only sends the status here.', when: 'nobody watches that screen, or you want nothing by the clock and the Live page is enough.' },
  linux: { name: 'Linux', where: 'a terminal', what: 'The same background program, as a service of your user. There is no tray app for Linux.', when: 'the AI tools run on Linux.' },
}
/** What the page can set up on a computer: its AI tools, which of them are ticked, and what the button says; or why it can't. */
export function setupOf(c, skipped = new Set()) {
  const no = why => ({ why, items: [], button: '' })
  if (!c.online) return no('Offline. It can be set up once it is on again.')
  if (!c.setup) return no('Its program is older than this hub. It updates by itself within a few hours.')
  if (!c.setup.may) return no('Its own settings do not let this page set it up.')
  const items = [...c.setup.tools, ...(c.setup.docs === null ? [] : [{ id: 'docs', name: 'Docs without asking', on: c.setup.docs }])].map(t => ({ ...t, isTicked: !skipped.has(t.id) }))
  if (items.length === 0) return no('No AI tool was found there.')
  const ticked = items.filter(t => t.isTicked)
  return { why: '', items, isAll: items.every(t => t.on), button: c.isAsked ? 'Setting up…' : ticked.length === items.length ? 'Connect everything' : `Connect ${ticked.length} of ${items.length}` }
}
/** What to ask for, from what is ticked. */
export const wantedOf = (items, off = false) => ({ tools: items.filter(t => t.isTicked && t.id !== 'docs').map(t => t.id), docs: items.some(t => t.isTicked && t.id === 'docs'), off })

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

/** What else this hub can do for an AI tool, besides letting it search. */
export function reach(tool) {
  if (tool === 'studio') return 'Its built-in Gemini can’t be shown on the Live page. Claude Code and Codex in its terminal can.'
  if (tool === 'antigravity') return 'It can’t be shown on the Live page yet, and docs can’t go along with its prompts.'
  return ['claude', 'codex', 'gemini'].includes(tool) ? 'Docs without asking works here as well. With both, docs that fit are there from the start, and the AI can search for more while it works.'
    : 'Docs without asking doesn’t work here, so this connection is how it gets your docs.'
}

/** An amount of data in words. */
export const amount = n => n < 1000 ? `${n} B` : n < 999_500 ? `${Math.round(n / 1000)} KB` : n < 999.5e6 ? `${+(n / 1e6).toFixed(1)} MB` : `${+(n / 1e9).toFixed(1)} GB`
const STATUS = 'live status'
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
  return { lines, isIdle: !lines.some(l => l.on), ways: ways(all, computers) }
}
/** What to draw: Emberjar's way to the internet, and each computer with its two ways. Beyond four they share the last place. */
function ways(all, computers) {
  const way = (kind, is = () => true) => Object.fromEntries(['down', 'up'].map(w => {
    const on = all.filter(l => l.on && l.kind === kind && l.way === w && is(l.pc))
    return [w, { on: on.length > 0, rate: on.reduce((sum, l) => sum + (l.rate ?? 0), 0) }]
  }))
  const known = new Set(computers.map(c => c.id)), others = all.some(l => l.kind === 'pc' && !known.has(l.pc))
  const each = computers.map(c => ({ name: c.name, online: c.online, ids: [c.id] })).concat(others ? { name: 'Another AI tool', online: true, ids: null } : [])
  const shown = each.length > 4 ? [...each.slice(0, 3), { name: `${each.length - 3} more`, online: each.slice(3).some(e => e.online), ids: each.slice(3).flatMap(e => e.ids ?? [null]) }] : each
  const has = e => pc => e.ids ? e.ids.includes(known.has(pc) ? pc : null) : !known.has(pc)
  // A way of its own to the internet only where one was seen.
  return { net: way('net'), pcs: shown.map(e => ({ name: e.name, online: e.online, direct: all.some(l => l.kind === 'web' && has(e)(l.pc)), pc: way('pc', has(e)), web: way('web', has(e)) })) }
}
/** How fast, in words: nothing where it is not known. */
export const speed = rate => rate > 0 ? `${amount(rate)}/s` : ''
/** What the picture shows, for who can't see it. */
export const flowWords = f => f.isIdle ? 'No data is flowing right now' : `Data is flowing: ${f.lines.filter(l => l.on).map(l => `${l.from} to ${l.to}, ${l.what}`).join('; ')}`
