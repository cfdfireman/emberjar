// The page. All that comes from computers, docs or tools is put in as text, never as markup.
import { ago, embers, flows, flowWords, headline, PARTS, presetsBy, snippet, reach, shown, speed, TOOLS, until, visible, WAYS } from './view.js'

const $ = s => document.querySelector(s)
const SVG = 'http://www.w3.org/2000/svg'
function make(node, props, kids) {
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue
    // The page's own rules forbid styles written into it, not those set one by one.
    if (k === 'style') Object.assign(node.style, v)
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v)
    else if (k in node && !(node instanceof SVGElement)) node[k] = v
    else node.setAttribute(k, v === true ? '' : v)
  }
  node.append(...kids.flat(3).filter(x => x !== null && x !== undefined && x !== false))
  return node
}
const h = (name, props, ...kids) => make(document.createElement(name), props, kids)
const s = (name, props, ...kids) => make(document.createElementNS(SVG, name), props, kids)

let state = null, page = '', opened = new Set(), before = ''
const local = { code: null, way: 'tray', tool: 'claude', key: null, hits: null, presets: null, find: '' }

let hush
function toast(words) { const t = $('#toast'); t.textContent = words; t.className = 'on'; clearTimeout(hush); hush = setTimeout(() => { t.className = '' }, 4500) }
async function ask(method, at, body) {
  const isFile = body instanceof Blob
  const answer = await fetch(at, { method, ...(body !== undefined && { body: isFile ? body : JSON.stringify(body), headers: { 'content-type': isFile ? 'application/octet-stream' : 'application/json' } }) })
  if (answer.status === 401 && at !== '/api/login') { signIn(); throw new Error('Sign in first.') }
  const said = await answer.json().catch(() => ({}))
  if (!answer.ok) throw new Error(said.error ?? `The hub answered ${answer.status}.`)
  return said
}
/** For a button: off while it works, and what goes wrong is said. */
const act = work => async e => {
  e.preventDefault?.()
  const b = e.submitter ?? (e.currentTarget instanceof HTMLButtonElement ? e.currentTarget : null)
  if (b) b.disabled = true
  try { await work(e) } catch (x) { toast(x.message) } finally { if (b) b.disabled = false }
}
async function copy(words) {
  // Without https the browser has no clipboard to offer.
  try { await navigator.clipboard.writeText(words) }
  catch { const t = h('textarea', { value: words }); document.body.append(t); t.select(); document.execCommand('copy'); t.remove() }
  toast('Copied')
}
const copied = words => h('div', { className: 'stack' }, h('pre', {}, words), h('div', {}, h('button', { onclick: () => copy(words) }, 'Copy')))
const field = (label, id, props) => h('div', { className: 'field' }, h('label', { htmlFor: id }, label), h('input', { id, ...props }))

// --- live ---
function jar() {
  const all = embers(state.computers)
  const spots = [[150, 372], [250, 380], [200, 300], [112, 292], [288, 296], [156, 226], [246, 222], [200, 158], [104, 214], [296, 216]]
  const colours = { working: ['#ffb27a', '#f2502f'], waiting: ['#fffbe9', '#ffc04d'], maybe: ['#fffbe9', '#ffc04d'], error: ['#ff9b8c', '#a3121b'], idle: ['#b98a86', '#6d454c'], quiet: ['#7c5c62', '#553841'], none: ['#7c5c62', '#553841'] }
  return s('svg', { viewBox: '0 0 400 480', role: 'img', 'aria-label': headline(state.computers) },
    s('defs', {}, Object.entries(colours).map(([k, [a, b]]) => s('radialGradient', { id: 'c-' + k, cx: .42, cy: .36, r: .7 }, s('stop', { 'stop-color': a }), s('stop', { offset: 1, 'stop-color': b }))),
      s('linearGradient', { id: 'glass', x1: 0, y1: 0, x2: 1, y2: 1 }, s('stop', { 'stop-color': '#5b3341' }), s('stop', { offset: 1, 'stop-color': '#2a171f' })),
      s('linearGradient', { id: 'lid', x1: 0, y1: 0, x2: 0, y2: 1 }, s('stop', { 'stop-color': '#dba381' }), s('stop', { offset: 1, 'stop-color': '#a96d50' }))),
    s('ellipse', { cx: 212, cy: 458, rx: 160, ry: 14, fill: '#000', opacity: .18 }),
    s('path', { d: 'M112 62h176c0 38 66 48 66 106v234c0 34-22 54-56 54H102c-34 0-56-20-56-54V168c0-58 66-68 66-106Z', fill: 'url(#glass)' }),
    s('path', { d: 'M46 396h308v6c0 34-22 54-56 54H102c-34 0-56-20-56-54Z', fill: '#1d0f15', opacity: .75 }),
    all.slice(0, spots.length).map((e, i) => { const [x, y] = spots[i], isLit = !['idle', 'quiet', 'none'].includes(e.state), r = isLit ? 27 : 19
      return s('g', { class: 'e-' + e.state }, isLit && s('circle', { class: 'halo', cx: x, cy: y, r: 44, fill: colours[e.state][1], opacity: .28 }), s('circle', { class: 'core', cx: x, cy: y, r, fill: `url(#c-${e.state})` }), s('text', { x, y: y + r + 19 }, e.name)) }),
    s('path', { d: 'M74 190c4-38 36-50 52-78', stroke: '#fff', 'stroke-opacity': .34, 'stroke-width': 12, 'stroke-linecap': 'round', fill: 'none' }),
    s('path', { d: 'M72 236v96', stroke: '#fff', 'stroke-opacity': .16, 'stroke-width': 10, 'stroke-linecap': 'round' }),
    s('rect', { x: 98, y: 22, width: 204, height: 44, rx: 10, fill: 'url(#lid)' }), s('rect', { x: 98, y: 50, width: 204, height: 16, rx: 8, fill: '#7f4c39' }))
}
const SIGN = { done: '✓', now: '●', open: '○' }
function toolOf(pc, t) {
  const key = l => `${pc.id}${t.id}${l}`
  const lines = visible(t.lines, k => opened.has(key(k)))
  return h('div', { className: `tool ${t.state}` },
    h('div', { className: 'row' }, h('span', { className: 'dot' }), h('h3', {}, t.name), h('span', { className: 'state' }, t.word || 'idle'), h('span', { className: 'soft' }, [t.model, t.source].filter(Boolean).join(' · ')), t.at && h('span', { className: 'soft' }, ago(t.at))),
    lines.length > 0 && h('ul', { className: 'lines' }, lines.map(l => h('li', { className: `${l.mark} d${l.depth}` }, h('i', { ariaHidden: 'true' }, SIGN[l.mark] ?? ''),
      l.key ? h('button', { ariaExpanded: String(opened.has(key(l.key))), onclick: () => { const k = key(l.key); if (!opened.delete(k)) opened.add(k); draw(true) } }, l.text) : h('span', {}, l.text, l.about && h('span', { className: 'soft' }, ` ${l.about}`)), l.time && !(l.mark === 'head' && t.lines.filter(x => x.mark === 'head').length === 1) && h('time', {}, l.time)))))
}
/**
 * The internet, Emberjar and each computer, with a cable for each way. In a cable each direction has its own lane, and light runs along it
 * only while data really goes that way: the more, the faster. Where nobody can tell how much it is, no speed is given.
 */
function flowPicture(f) {
  const { net, pcs } = f.ways, direct = pcs.filter(p => p.direct), n = direct.length
  const wide = 500, x1 = 54, x2 = 216, x3 = 376, step = 122, top = 18 + 18 * n, first = top + 48, last = first + (pcs.length - 1) * step, mid = pcs.length > 1 ? (first + last) / 2 : first + 6
  const yOf = i => pcs.length > 1 ? first + i * step : mid
  // The phase goes by the clock, so that a new drawing goes on where the last one was.
  const moves = rate => { const ms = rate > 100_000 ? 900 : rate > 5000 ? 1400 : 2000; return { animationDuration: `${ms}ms`, animationDelay: `-${Math.round(performance.now() % ms)}ms` } }
  const lane = (d, way, { on, rate }) => s('g', { class: `lane ${way}${on ? ' on' : ''}` }, s('path', { d }), on && ['glow', 'run'].map(c => s('path', { class: c, d, pathLength: 100, style: moves(rate) })))
  // A cable is drawn from the internet's side to the computers' side, so `down` runs along it and `up` against it.
  const cable = (path, both) => s('g', {}, s('path', { class: 'tube', d: path(0) }), lane(path(-4), 'down', both.down), lane(path(4), 'up', both.up))
  const bend = (xa, ya, xb, yb) => by => `M${xa} ${ya + by}C${(xa + xb) / 2} ${ya + by} ${(xa + xb) / 2} ${yb + by} ${xb} ${yb + by}`
  // Past Emberjar, around the outside: the way to the lowest computer is the outermost.
  const around = (y, k) => by => { const xs = x1 + 9 * (n - 1) - 18 * k + by, up = 14 + 18 * (n - 1 - k) + by, xr = x3 + 62 + 18 * k - by, end = y - 6 - by, r = 12
    return `M${xs} ${mid - 26}V${up + r}Q${xs} ${up} ${xs + r} ${up}H${xr - r}Q${xr} ${up} ${xr} ${up + r}V${end - r}Q${xr} ${end} ${xr - r} ${end}H${x3 + 42}` }
  const fast = (y, both) => { const words = ['down', 'up'].filter(w => both[w].on && speed(both[w].rate)).map((w, i) => s('tspan', { class: w, dx: i > 0 && 9 }, `${w === 'down' ? '↓' : '↑'} ${speed(both[w].rate)}`))
    return words.length > 0 && s('text', { class: 'rate', y }, words) }
  const short = name => name.length > 17 ? name.slice(0, 16) + '…' : name
  return s('svg', { class: 'flow', viewBox: `0 0 ${wide} ${Math.max(last, mid) + 78}`, role: 'img', 'aria-label': flowWords(f) },
    s('defs', {}, s('filter', { id: 'soft', x: 0, y: 0, width: wide, height: last + 90, filterUnits: 'userSpaceOnUse' }, s('feGaussianBlur', { stdDeviation: 4 })),
      s('radialGradient', { id: 'lit', cx: .5, cy: .68, r: .6 }, s('stop', { 'stop-color': '#ffd9a0' }), s('stop', { offset: .45, 'stop-color': '#f2602f' }), s('stop', { offset: 1, 'stop-color': '#3a1c25' }))),
    direct.map((p, k) => cable(around(yOf(pcs.indexOf(p)), k), p.web)),
    cable(bend(x1 + 32, mid, x2 - 28, mid), net), pcs.map((p, i) => cable(bend(x2 + 28, mid, x3 - 42, yOf(i)), p.pc)),
    s('g', { class: 'node', transform: `translate(${x1} ${mid})` }, s('circle', { r: 32 }), s('path', { d: 'M-32 0H32M0-32C-20-14-20 14 0 32M0-32C20-14 20 14 0 32M-27-17H27M-27 17H27' }), s('text', { y: 53 }, 'Internet')),
    s('g', { transform: `translate(${(x1 + x2) / 2} ${mid})` }, fast(-16, { down: net.down, up: { on: false } }), fast(27, { up: net.up, down: { on: false } })),
    s('g', { class: `node jar${f.isIdle ? '' : ' on'}`, transform: `translate(${x2} ${mid})` }, s('path', { class: 'glass', d: 'M-16-26H16C16-16 28-14 28 0V20C28 30 22 35 13 35H-13C-22 35-28 30-28 20V0C-28-14-16-16-16-26Z' }), s('rect', { class: 'lid', x: -20, y: -36, width: 40, height: 11, rx: 4 }),
      s('circle', { class: 'ember', cx: -9, cy: 20, r: 7 }), s('circle', { class: 'ember', cx: 9, cy: 18, r: 8 }), s('circle', { class: 'ember', cx: 1, cy: 5, r: 6 }), s('text', { y: 55 }, 'Emberjar')),
    pcs.map((p, i) => s('g', { class: `node${p.online ? '' : ' off'}`, transform: `translate(${x3} ${yOf(i)})` }, s('rect', { x: -42, y: -30, width: 84, height: 52, rx: 8 }), s('path', { d: 'M-10 22L-13 32H13L10 22M-22 32H22' }), s('path', { class: 'screen', d: 'M-30-16H-6M-30-5H14M-30 6H2' }), s('text', { y: 51 }, short(p.name)), fast(69, p.pc))))
}
const traffic = () => {
  const f = flows(state.traffic, state.computers), isOpen = opened.has('traffic'), some = f.lines.filter((l, i) => isOpen || i < 4)
  return h('section', { className: 'pc' }, h('div', { className: 'row' }, h('h2', {}, 'Data on its way'), h('span', { className: 'soft' }, f.isIdle ? 'nothing right now' : 'moving now')),
    flowPicture(f),
    h('div', { className: 'row key' }, h('span', { className: 'down' }, 'To your computers'), h('span', { className: 'up' }, 'To the internet')),
    some.length > 0 && h('ul', { className: 'lanes' }, some.map(l => h('li', { className: `${l.way}${l.on ? ' on' : ''}` }, h('i', { ariaHidden: 'true' }, l.way === 'down' ? '↓' : '↑'), h('span', { className: 'grow' }, h('strong', {}, `${l.from} → ${l.to}`), h('span', { className: 'soft' }, ` ${l.what}`)), h('span', { className: 'soft' }, [l.on && speed(l.rate) || l.much, l.on ? 'now' : ago(l.at)].filter(Boolean).join(' · '))))),
    f.lines.length > 4 && h('div', {}, h('button', { className: 'quiet', ariaExpanded: String(isOpen), onclick: () => { if (!opened.delete('traffic')) opened.add('traffic'); draw(true) } }, isOpen ? 'Show less' : `Show all ${f.lines.length}`)),
    h('details', { className: 'soft', open: opened.has('how'), ontoggle: e => { if (e.currentTarget.open) opened.add('how'); else opened.delete('how') } }, h('summary', {}, 'How this is measured'),
      h('ul', { className: 'plain' },
        h('li', {}, b('Internet and Emberjar: '), 'counted on the connections themselves, as sent, so packed data counts as packed.'),
        h('li', {}, b('Emberjar and your computers: '), 'the size of each question, answer and status report. This page itself is not counted.'),
        h('li', {}, b('Internet and your computers: '), 'from what the AI tools write in their own logs. It tells when they asked and got an answer, and for some web pages how much. How much goes to an AI model is not known. Claude, Codex and Gemini CLI tell it, the others do not.'),
        h('li', {}, 'Totals count since the hub started.'))))
}
const live = () => h('div', { className: 'live' }, h('div', { className: 'jar' }, jar()),
  h('div', { className: 'stack' }, h('h1', {}, headline(state.computers)),
    state.computers.length === 0 && h('div', { className: 'empty' }, h('p', {}, 'Add your first computer, and the AI tools on it light up here.'), h('a', { href: '#connect' }, 'Add a computer')),
    state.computers.map(pc => { const tools = shown(pc)
      return h('section', { className: 'pc' }, h('div', { className: 'row' }, h('h2', {}, pc.name), h('span', { className: 'soft' }, pc.online ? pc.app : pc.seen ? `offline, seen ${ago(pc.seen)}` : 'offline')),
        pc.online && tools.length === 0 && h('p', { className: 'soft' }, 'No AI tool was found on it yet.'), pc.online && tools.map(t => toolOf(pc, t))) }),
    (state.computers.length > 0 || state.traffic.length > 0) && traffic()))

// --- docs ---
const EVERY = [[1, 'Refresh daily'], [7, 'Refresh weekly'], [30, 'Refresh monthly'], [0, 'Never refresh']]
const add = async (source, more = {}) => { const d = await ask('POST', '/api/docs', { source, ...more }); toast(`Reading ${d.library}`) }
function presetList() {
  const all = presetsBy(local.presets ?? [], local.find)
  return h('div', { className: 'presets', id: 'presets' }, all.map(p => h('button', { type: 'button', onclick: act(() => add(`devdocs:${p.slug}`)) }, `${p.name}${p.version ? ` ${p.version}` : ''}`)), all.length === 0 && h('p', { className: 'soft' }, 'None by that name.'))
}
const docs = () => [
  h('div', { className: 'stack' }, h('h1', {}, 'Docs for all your AI tools'),
    h('form', { className: 'row', onsubmit: act(async () => { const q = $('#q').value.trim(); if (!q) return; local.hits = { q, all: await ask('GET', `/api/search?q=${encodeURIComponent(q)}&library=${encodeURIComponent($('#in').value)}`) }; draw(true) }) },
      h('input', { id: 'q', className: 'grow', type: 'search', placeholder: 'Search the docs', ariaLabel: 'Search the docs' }),
      h('select', { id: 'in', ariaLabel: 'Library' }, h('option', { value: '' }, 'All libraries'), [...new Set(state.docs.map(d => d.library))].map(l => h('option', { value: l }, l))), h('button', { className: 'main' }, 'Search')),
    state.engine !== 'ready' && h('p', { className: 'soft', role: 'status' }, 'The docs engine is starting. This takes a few seconds.')),
  local.hits && h('section', { className: 'stack' }, h('div', { className: 'row' }, h('h2', { className: 'grow' }, `Results for ${local.hits.q}`), h('button', { className: 'quiet', onclick: () => { local.hits = null; draw(true) } }, 'Clear')),
    local.hits.all.length === 0 && h('p', {}, 'Nothing was found. Try other words.'),
    local.hits.all.map(r => h('article', { className: 'hit' }, h('h3', {}, r.library), /^https?:/.test(r.url) ? h('a', { href: r.url, target: '_blank', rel: 'noreferrer' }, r.url) : h('span', { className: 'soft' }, r.url.split('/').slice(-2).join('/')), h('pre', {}, r.text)))),
  h('div', { className: 'cols' },
    h('section', { className: 'stack' }, h('h2', {}, 'Library'), state.docs.length === 0 && h('p', { className: 'soft' }, 'Nothing here yet. Add docs, or let an AI tool add what it needs.'),
      h('ul', { className: 'list' }, state.docs.map(d => h('li', {}, h('div', { className: 'grow' }, h('strong', {}, `${d.library}${d.version ? ` ${d.version}` : ''}`),
        h('span', { className: d.state === 'failed' ? 'bad' : 'soft' }, d.state === 'reading' ? 'Being read...' : d.state === 'failed' ? d.error : `Read ${ago(d.last)}, from ${{ devdocs: 'DevDocs', github: 'GitHub', npm: 'npm', pypi: 'PyPI', upload: 'a file' }[d.kind] ?? 'the web'}`)),
        h('select', { ariaLabel: `How often to refresh ${d.library}`, onchange: act(e => ask('PATCH', `/api/docs/${d.id}`, { every: +e.target.value })) }, EVERY.map(([n, w]) => h('option', { value: n, selected: n === d.every }, w))),
        h('button', { disabled: d.state === 'reading', onclick: act(() => ask('POST', `/api/docs/${d.id}/refresh`)) }, 'Refresh'),
        h('button', { className: 'quiet', onclick: act(async () => { if (confirm(`Remove ${d.library}${d.version ? ` ${d.version}` : ''} from the library?`)) await ask('DELETE', `/api/docs/${d.id}`) }) }, 'Remove'))))),
    h('section', { className: 'stack' }, h('h2', {}, 'Add docs'),
      h('form', { className: 'stack', onsubmit: act(async e => { await add($('#source').value.trim(), { version: $('#version').value.trim() }); e.target.reset() }) },
        field('Name or address', 'source', { required: true, placeholder: 'react, owner/repo, npm:zod, pypi:httpx, https://...' }), field('Version, if you need a certain one', 'version', { placeholder: 'Newest' }), h('div', {}, h('button', { className: 'main' }, 'Add'))),
      h('div', { className: 'field' }, h('label', { htmlFor: 'file' }, 'Or a file: ZIP of a folder, PDF, Office, EPUB, Markdown'), h('input', { id: 'file', type: 'file', onchange: act(async e => { const f = e.target.files[0]; if (!f) return; toast(`Uploading ${f.name}`); const { source } = await ask('POST', `/api/upload?name=${encodeURIComponent(f.name)}`, f); await add(source, { every: 0 }); e.target.value = '' }) })),
      h('div', { className: 'field' }, h('label', { htmlFor: 'find' }, 'Or a ready-made set from DevDocs'), h('input', { id: 'find', type: 'search', placeholder: 'Python, Docker, CSS...', value: local.find, oninput: e => { local.find = e.target.value; $('#presets').replaceWith(presetList()) } })), presetList()))]

// --- connect ---
const TRAY = 'https://github.com/cfdfireman/Claude-Live-Status/tree/main/tray'
const b = text => h('strong', {}, text)
const steps = (...all) => h('ol', { className: 'steps' }, all.map(s => h('li', {}, s)))
const which = () => h('section', { className: 'stack' }, h('h2', {}, 'Which of these do I need?'),
  h('p', {}, 'This page sets up three things. Each has a job of its own, and they work best together.'),
  h('table', { className: 'parts' }, h('thead', {}, h('tr', {}, h('td', {}), PARTS.heads.map(t => h('th', { scope: 'col' }, t)))),
    h('tbody', {}, PARTS.rows.map(([name, ...cells]) => h('tr', {}, h('th', { scope: 'row' }, name), cells.map((c, n) => h('td', {}, h('span', { className: 'of' }, PARTS.heads[n]), c)))))),
  h('ul', { className: 'plain' },
    h('li', {}, b('You only want to see what your AI tools are doing: '), 'add the computer.'),
    h('li', {}, b('You only want better answers: '), 'connect the AI tool.'),
    h('li', {}, b('You use Claude Code, Codex or Gemini CLI: '), 'set up all three. Docs come along with the prompt, and the AI can search for more.'),
    h('li', {}, b('You use Cursor, Copilot or another tool: '), 'set up the first two.')))
const addComputer = () => { const way = WAYS[local.way]; return h('section', { className: 'stack' }, h('h2', {}, 'Add a computer'),
  h('p', {}, 'Puts a small program on that computer. It reads what the AI tools there are doing and tells this hub, so that you see it on the Live page. A computer needs only one of these programs:'),
  h('div', { className: 'pick' }, Object.entries(WAYS).map(([k, w]) => h('button', { ariaPressed: String(local.way === k), onclick: () => { local.way = k; draw(true) } }, w.name))),
  h('p', {}, b('What it is: '), way.what), h('p', {}, b('Choose it when '), way.when),
  steps('Press the button below. The line it makes is for one computer.', `On that computer, open ${way.where}, paste the line and press Enter.`, 'After a few seconds the computer shows on the Live page.'),
  local.code && local.code.until > Date.now() ? [copied(local.code.lines[local.way]), h('p', { className: 'soft' }, `Works once, for ${until(local.code.until)}. In the tray app's settings you can type the address ${local.code.at} and the code ${local.code.code} instead.`)] : null,
  h('div', {}, h('button', { className: local.code ? '' : 'main', onclick: act(async () => { local.code = await ask('POST', '/api/code', {}); draw(true) }) }, local.code ? 'Make a new line' : 'Make the install line')),
  state.computers.length > 0 && h('ul', { className: 'list' }, state.computers.map(c => h('li', {}, h('div', { className: 'grow' }, h('strong', {}, c.name), h('span', { className: 'soft' }, c.online ? 'Connected' : 'Offline')), h('button', { className: 'quiet', onclick: act(async () => { if (confirm(`Remove ${c.name}? It can no longer report until you pair it again.`)) await ask('DELETE', `/api/keys/${c.id}`) }) }, 'Remove'))))) }
const connectTool = () => { const tool = TOOLS[local.tool]; return h('section', { className: 'stack' }, h('h2', {}, 'Connect an AI tool'),
  h('p', {}, 'Gives an AI tool the address of this hub and a key, by MCP, the common way to give AI tools more abilities. It can then search your docs, have missing ones added and ask what your other tools are doing. Do this in each AI tool you use, on each computer. It then works in all your projects there.'),
  h('div', { className: 'pick' }, Object.entries(TOOLS).map(([k, t]) => h('button', { ariaPressed: String(local.tool === k), onclick: () => { local.tool = k; draw(true) } }, t.name))),
  h('p', { className: 'soft' }, reach(local.tool)),
  steps('Press “Make a key”. The text below then holds it.', `Copy the text. ${tool.about}`, `Start a new chat in ${tool.name} and ask: “Search the docs for how React handles form actions.” The search then shows on the Activity page.`),
  local.key ? h('p', { className: 'soft' }, 'The key shows only now. Copy it before you leave this page.') : h('div', {}, h('button', { className: 'main', onclick: act(async () => { local.key = await ask('POST', '/api/keys', { role: 'tools', name: 'AI tools' }); draw(true) }) }, 'Make a key')),
  copied(snippet(local.tool, `${local.key?.at ?? location.origin}/mcp`, local.key?.token ?? 'YOUR-KEY')),
  h('p', { className: 'soft' }, 'To take a key back, remove it under Settings.')) }
const withoutAsking = () => h('section', { className: 'stack' }, h('h2', {}, 'Docs without asking'),
  h('p', {}, 'A connected AI tool decides for itself when to search, and sometimes it doesn’t. With this on, the computer asks this hub each time you send a prompt. If the prompt names a library, the passages that fit go along with it. If your project uses one that is not here yet, its docs are read in for later prompts.'),
  h('p', {}, b('With the tray app: '), 'nothing to do. From version 0.9.0 on it switches this on once it is connected. “Look up docs for each prompt” in its settings switches it off.'),
  h('p', {}, b('Windows, no tray: '), 'run this in PowerShell on that computer.'), copied('& "$env:LOCALAPPDATA\\Programs\\EmberjarNode\\emberjar-node.exe" docs on | Out-Host'),
  h('p', {}, b('Linux: '), 'run this in a terminal on that computer.'), copied('~/.local/bin/emberjar-node docs on'),
  h('p', { className: 'soft' }, 'The same line with “off” ends it. In Codex, type /hooks once to allow it.'),
  h('p', {}, b('Your privacy: '), 'while it is on, every prompt in those three tools is sent to this hub for the search. It is neither kept nor logged. If you set up search by meaning, the start of the prompt also goes to the embedding server you chose.'))
const aboutTray = () => h('section', { className: 'stack' }, h('h2', {}, 'More about the tray app'),
  h('p', {}, 'Live Status Tray shows by the clock, or on a small floating island, which of your AI tools is at work, which one needs you and which is done. It also works without this hub. Connected, it does two more jobs: it shows that computer on the Live page, and it switches on docs without asking.'),
  h('ul', { className: 'plain' },
    h('li', {}, b('Installed already: '), 'open Settings from its icon, press “Find it on my network” and type the pairing code. You get the code when you press “Make the install line” above.'),
    h('li', {}, b('Instead of “Windows, no tray”: '), 'run the tray app’s line on that computer. It takes the place of the background program.'),
    h('li', {}, b('If this hub’s address changes: '), 'the tray app and the background program find it again by themselves, on the same network. AI tools can’t, so give this hub a fixed address.')),
  h('p', {}, h('a', { href: TRAY, target: '_blank', rel: 'noreferrer' }, 'All it can do')))
const connect = () => [h('h1', {}, 'Connect computers and AI tools'), which(), h('div', { className: 'cols' }, addComputer(), connectTool(), withoutAsking(), aboutTray())]

// --- activity ---
const activity = () => [h('h1', {}, 'What your AI tools looked up'), state.log.length === 0 ? h('div', { className: 'empty' }, h('p', {}, 'Nothing since the hub started. Searches and pages your tools ask for show here.'), h('a', { href: '#connect' }, 'Connect an AI tool'))
  : h('ul', { className: 'list' }, state.log.map(l => h('li', {}, h('div', { className: 'grow' }, h('strong', {}, `${l.tool}${l.library ? `, ${l.library}` : ''}`), h('span', { className: l.ok ? 'soft' : 'bad' }, `${l.about}${l.ok ? '' : ' (failed)'}`)), h('span', { className: 'soft' }, `${l.who}, ${ago(l.at)}, ${l.ms} ms`))))]

// --- settings ---
const save = values => act(async () => { state = await ask('PUT', '/api/settings', values()); toast('Saved'); draw(true) })
const check = (label, id, on) => h('label', { className: 'check' }, h('input', { type: 'checkbox', id, checked: on }), label)
function settings() {
  const c = state.settings, secret = (id, isSet) => ({ id, type: 'password', autocomplete: 'off', placeholder: isSet ? 'Set. Type to replace it' : 'None' })
  const typed = id => $('#' + id).value.trim() ? { [id]: $('#' + id).value.trim() } : {}
  return [h('h1', {}, 'Settings'), h('div', { className: 'cols' },
    h('section', { className: 'stack' }, h('h2', {}, 'Updates'), h('p', {}, `Version ${state.version}. ${state.update.word || 'Not looked yet'}${state.update.at ? `, ${ago(state.update.at)}` : ''}.`), !state.update.isPossible && h('p', { className: 'soft' }, 'This hub was not set up by the installer, so it does not update itself.'),
      h('label', { className: 'check' }, h('input', { type: 'checkbox', checked: c.autoUpdate, onchange: e => save(() => ({ autoUpdate: e.target.checked }))(e) }), 'Update automatically'), h('div', {}, h('button', { disabled: state.update.busy, onclick: act(async () => { await ask('POST', '/api/update', {}); toast('Looking for a newer version') }) }, state.update.busy ? 'Working...' : 'Check now'))),
    h('form', { className: 'stack', onsubmit: save(() => ({ publicUrl: $('#publicUrl').value.trim() })) }, h('h2', {}, 'Address'), field('Address of this hub, for install lines and AI tools', 'publicUrl', { value: c.publicUrl, placeholder: location.origin }), h('div', {}, h('button', {}, 'Save'))),
    h('form', { className: 'stack', onsubmit: save(() => ({ embedUrl: $('#embedUrl').value.trim(), embedModel: $('#embedModel').value.trim(), ...typed('embedKey') })) }, h('h2', {}, 'Search by meaning'), h('p', { className: 'soft' }, 'Finds passages that use other words than you do. Needs Ollama or another server that speaks the OpenAI way. Docs you already have are read again for it, one after the other.'),
      field('Address', 'embedUrl', { value: c.embedUrl, placeholder: 'http://192.168.1.20:11434/v1' }), field('Model', 'embedModel', { value: c.embedModel, placeholder: 'nomic-embed-text:latest' }), field('Key, if it needs one', 'embedKey', secret('embedKey', c.embedKey)), h('div', {}, h('button', {}, 'Save'))),
    h('form', { className: 'stack', onsubmit: save(() => ({ allowedHosts: $('#allowedHosts').value.split(/[\s,]+/).filter(Boolean), onlyAllowed: $('#onlyAllowed').checked, autoAdd: $('#autoAdd').checked, ...typed('githubToken') })) }, h('h2', {}, 'What may be read'), h('p', { className: 'soft' }, 'Addresses in your own network are off limits unless you name them here.'),
      field('Hosts to allow', 'allowedHosts', { value: c.allowedHosts.join(', '), placeholder: 'wiki.lan, *.example.com' }), check('Read only from these hosts', 'onlyAllowed', c.onlyAllowed), check('Add missing docs by itself, when an agent looks for a library or a prompt names one its project uses', 'autoAdd', c.autoAdd), field('GitHub token, for private repositories', 'githubToken', secret('githubToken', c.githubToken)), h('div', {}, h('button', {}, 'Save'))),
    h('section', { className: 'stack' }, h('h2', {}, 'Keys'), h('ul', { className: 'list' }, state.keys.map(k => h('li', {}, h('div', { className: 'grow' }, h('strong', {}, k.name), h('span', { className: 'soft' }, `${k.role === 'admin' ? 'For signing in' : 'For AI tools'}, ${k.seen ? `used ${ago(k.seen)}` : 'not used since the hub started'}`)), h('button', { className: 'quiet', onclick: act(async () => { if (confirm(`Take away the key ${k.name}? What uses it stops working.`)) await ask('DELETE', `/api/keys/${k.id}`) }) }, 'Remove')))),
      h('div', {}, h('button', { onclick: act(async () => { await ask('POST', '/api/logout', {}); signIn() }) }, 'Sign out'))))]
}

// --- all of it ---
const PAGES = { live, docs, connect, activity, settings }
/** Drawn anew when something changed. What is typed, and where the cursor stands, stays; an open list or a chosen file is waited for. */
function draw(isAsked = false) {
  const main = $('#main'), at = PAGES[location.hash.slice(1)] ? location.hash.slice(1) : 'live', isOther = at !== page
  const waiting = state.computers.filter(c => c.online).flatMap(c => c.tools).filter(t => t.state === 'waiting').length
  document.title = `${waiting ? `(${waiting}) ` : ''}Emberjar`
  if (!isAsked && !isOther && (main.contains(document.activeElement) && document.activeElement.matches('select') || [...main.querySelectorAll('input[type=file]')].some(i => i.files.length))) return
  const now = JSON.stringify([at, state, Math.floor(Date.now() / 60_000)])
  if (!isAsked && now === before) return
  before = now; page = at
  const kept = isOther ? [] : [...main.querySelectorAll('input[id]:not([type=checkbox]):not([type=file])')].filter(i => i.type === 'search' || !isAsked && i.value !== i.defaultValue).map(i => [i.id, i.value])
  const typing = !isOther && main.contains(document.activeElement) && document.activeElement.matches('input[id]') ? document.activeElement : null, spot = typing?.selectionStart, spotEnd = typing?.selectionEnd
  const focus = document.activeElement?.textContent, had = main.contains(document.activeElement)
  main.replaceChildren(...[PAGES[at]()].flat().filter(Boolean))
  for (const [id, v] of kept) if ($('#' + id)) $('#' + id).value = v
  if (typing && $('#' + typing.id)) { const i = $('#' + typing.id); i.focus({ preventScroll: true }); if (spot != null) i.setSelectionRange(spot, spotEnd) }
  if (had && !isOther) [...main.querySelectorAll('button')].find(b => b.textContent === focus)?.focus({ preventScroll: true })
  for (const a of document.querySelectorAll('nav a')) a.toggleAttribute('aria-current', a.hash === '#' + at)
  if (isOther) { scrollTo(0, 0); if (at === 'docs' && !local.presets) ask('GET', '/api/presets').then(p => { local.presets = p; $('#presets')?.replaceWith(presetList()) }, () => {}) }
}
let events = null
function signIn() { events?.close(); events = null; state = null; $('#hub').hidden = true; $('#login').hidden = false; $('#key').focus() }
async function open() {
  state = await ask('GET', '/api/state')
  $('#login').hidden = true; $('#hub').hidden = false; page = ''; draw()
  events?.close()
  events = new EventSource('/api/events')
  events.onmessage = e => { state = JSON.parse(e.data); $('#lost').hidden = true; draw() }
  events.onerror = () => { $('#lost').hidden = false; if (events?.readyState === EventSource.CLOSED) setTimeout(() => { if (state) open().catch(() => {}) }, 4000) }
}
addEventListener('hashchange', () => { if (state) { local.key = null; draw(true); $('#main').focus({ preventScroll: true }) } })
$('#login').addEventListener('submit', async e => {
  e.preventDefault()
  const word = $('#login .word')
  try { await ask('POST', '/api/login', { key: $('#key').value.trim() }); $('#key').value = ''; word.textContent = ''; await open() } catch (x) { word.textContent = x.message }
})
open().catch(() => {})
