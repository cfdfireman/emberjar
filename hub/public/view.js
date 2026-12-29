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
  opencode: { name: 'OpenCode', about: 'Put this into ~/.config/opencode/opencode.json.' }, cline: { name: 'Cline', about: 'In Cline, open MCP Servers, then Configure.' }, roo: { name: 'Roo and Kilo Code', about: 'Open MCP Servers there, then edit the global settings.' },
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
    case 'opencode': return json({ mcp: { emberjar: { type: 'remote', url, headers, enabled: true } } })
    case 'cline': return json({ mcpServers: { emberjar: { type: 'streamableHttp', url, headers } } })
    case 'roo': return json({ mcpServers: { emberjar: { type: 'streamable-http', url, headers } } })
    case 'antigravity': return json({ mcpServers: { emberjar: { serverUrl: url, headers } } })
    case 'studio': return json({ mcpServers: { emberjar: { httpUrl: url, headers } } })
    case 'hermes': return `mcp_servers:\n  emberjar:\n    url: "${url}"\n    headers:\n      Authorization: "Bearer ${key}"`
    default: return json({ mcpServers: { emberjar: { url, headers } } })
  }
}
