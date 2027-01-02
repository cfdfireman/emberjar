// The page. All that comes from computers, docs or tools is put in as text, never as markup.
import { ABOUT, findTasks, HOWTO, MOVED, pieces, TIPS } from './help.js'
import { ago, alertWords, amount, arrange, barsOf, blocks, browse, coals, COLUMNS, contactOf, costOf, dayName, dayRange, daysOf, dayWords, docWords, entryWords, DID, embers, eventOf, flowPlan, flows, flowWords, headline, highlight, httpsWords, jarPlan, keepOf, KEEPS, KINDS, inOne, isAddress, isOwnOrder, lasted, limitsOf, lineOf, liveMood, logOf, lookBy, togetherOf, wentOut, whoOf, lookupOf, memoryOf, money, moved, navBadges, offers, placeOf, planOf, runnersOf, runOf, sameEvery, reach, readingOf, reportOf, route, allOf, setupOf, switchOf, GROUPS, keyGroups, meaningFrom, meaningOf, shelfBy, shelfOf, short, shown, SHOWS, skillGroups, smallLoads, snippet, speed, stackedBarsOf, STATES, STATUS, stepped, stretchWords, taskOf, timelineOf, timeOf, toolName, TOOLS, until, visible, waitingOf, without, warningsOf, WAYS, widgetName, WIDGETS, workedFor } from './view.js'
import { hasOf, LANGUAGES } from './languages.js'

const $ = s => document.querySelector(s)
const SVG = 'http://www.w3.org/2000/svg'
function make(node, props, kids) {
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue
    // The page's own rules forbid styles written into it, not those set one by one.
    if (k === 'style') for (const [name, x] of Object.entries(v)) name.startsWith('--') ? node.style.setProperty(name, x) : node.style[name] = x
    else if (k === 'tip') continue
    // As it was drawn, so that what a person changed can be told from it.
    else if (node instanceof HTMLInputElement && (k === 'value' || k === 'checked')) node[k === 'value' ? 'defaultValue' : 'defaultChecked'] = v
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v)
    else if (k in node && k !== 'list' && !(node instanceof SVGElement)) node[k] = v
    else node.setAttribute(k, v === true ? '' : v)
  }
  node.append(...kids.flat(3).filter(x => x !== null && x !== undefined && x !== false))
  return props?.tip ? told(node, props.tip) : node
}
/** Gives a thing its tooltip, and says it to a screen reader too. */
function told(node, words) {
  node.dataset.tip = words
  ;(node.matches('input,select,button,a,summary') ? node : node.querySelector('input,select') ?? node).setAttribute('aria-description', words)
  return node
}
// --- tooltips: one bubble for the whole page, for the pointer and for the keyboard ---
const bubble = $('#tip'), pointer = { x: 0, y: 0 }
let tipped = null, tipClock
function hideTip() { clearTimeout(tipClock); tipped = null; bubble.className = '' }
function showTip(node, wait = 0) {
  if (node === tipped) return
  hideTip()
  if (!node) return
  tipped = node
  tipClock = setTimeout(() => {
    if (!node.isConnected) return hideTip()
    bubble.textContent = node.dataset.tip
    // Under the thing, or above it where there is no room.
    const at = node.getBoundingClientRect(), own = bubble.getBoundingClientRect(), wide = document.documentElement.clientWidth
    const x = Math.max(8, Math.min(wide - own.width - 8, (at.width > 420 && pointer.x ? pointer.x : at.left + at.width / 2) - own.width / 2)), under = at.bottom + 8
    Object.assign(bubble.style, { left: `${x}px`, top: `${under + own.height > innerHeight - 8 ? Math.max(8, at.top - own.height - 8) : under}px` })
    bubble.className = 'on'
  }, wait)
}
const tipAt = node => node?.closest?.('[data-tip]') ?? null
addEventListener('pointerover', e => { if (e.pointerType !== 'touch') { Object.assign(pointer, { x: e.clientX, y: e.clientY }); showTip(tipAt(e.target), 350) } })
addEventListener('pointerdown', hideTip)
addEventListener('scroll', hideTip, { passive: true, capture: true })
addEventListener('keydown', e => { if (e.key === 'Escape') hideTip() })
addEventListener('focusin', e => { if (e.target.matches?.(':focus-visible')) { pointer.x = 0; showTip(tipAt(e.target)) } })
addEventListener('focusout', hideTip)
addEventListener('input', hideTip)
/** After a new drawing the pointer may stand on the same thing, made anew. */
function keepTip() { if (!tipped || tipped.isConnected) return; const isOn = bubble.className === 'on', words = tipped.dataset.tip, next = pointer.x ? tipAt(document.elementFromPoint(pointer.x, pointer.y)) : tipAt(document.activeElement); if (isOn && next?.dataset.tip === words) tipped = next; else hideTip() }
const h = (name, props, ...kids) => make(document.createElement(name), props, kids)
const s = (name, props, ...kids) => make(document.createElementNS(SVG, name), props, kids)

let state = null, page = '', opened = new Set(), before = ''
const local = { code: null, way: 'tray', tool: 'claude', key: null, hits: null, presets: null, add: '', seek: '', doing: 'all', isWhole: false, projects: null, unfolded: new Set(), all: true, task: '', talks: null, past: null, only: {}, back: null, looked: '', by: '', part: 'projects', whose: '', provider: undefined, meaning: undefined, talk: null, layout: null, isArranging: false, report: null, isRaw: false, memory: null, log: null, kind: 'all', costs: null, days: 30, skills: null, show: 'all', sought: null, skill: null, draft: null, models: null, chat: null, notes: null, board: null, job: null }

let hush
function toast(words) { const t = $('#toast'); t.textContent = words; t.className = 'on'; clearTimeout(hush); hush = setTimeout(() => { t.className = '' }, 4500) }
async function ask(method, at, body, more) {
  const isFile = body instanceof Blob
  const answer = await fetch(at, { method, ...(body !== undefined && { body: isFile ? body : JSON.stringify(body), headers: { 'content-type': isFile ? 'application/octet-stream' : 'application/json', ...more } }) })
  if (answer.status === 401 && at !== '/api/login') { signIn(); throw new Error('Sign in first.') }
  const said = await answer.json().catch(() => ({}))
  if (!answer.ok) throw new Error(said.error ?? `This server answered ${answer.status}.`)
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
const copied = (words, where) => h('div', { className: 'stack snip' }, where && h('p', { className: 'soft' }, where), h('pre', {}, words), h('div', {}, h('button', { onclick: () => copy(words), tip: TIPS.copy }, 'Copy')))
/** The top of a page: what it is, and the way to its steps. */
const top = (words, id) => h('div', { className: 'row' }, h('h1', { className: 'grow' }, words), h('a', { href: `#howto/${id}`, tip: TIPS.help }, 'How to'))
const field = (label, id, { tip, ...props }) => h('div', { className: 'field', tip }, h('label', { htmlFor: id }, label), h('input', { id, ...props }))

// --- live ---
const EMBERS = { working: ['#fff0c9', '#ff9a4d', '#d23a1c', '#ff7a3c'], waiting: ['#fffef2', '#ffdc7d', '#e59a2a', '#ffc04d'], error: ['#ffb9a6', '#dd352c', '#7a0d16', '#e0362f'], idle: ['#c39a90', '#8a5a58', '#8f3a26', '#ff8a4a'] }
const COALS = ['#3b2731', '#30202a', '#271922']
function jar() {
  const all = embers(state.computers), at = jarPlan(all), isHot = at.up.length > 0, look = e => e.state === 'maybe' ? 'waiting' : EMBERS[e.state] ? e.state : 'idle'
  const glass = 'M116 64h168c0 32 76 40 76 100v216c0 30-16 44-46 44H86c-30 0-46-14-46-44V164c0-60 76-68 76-100Z'
  const ember = e => { const kind = look(e), sign = { waiting: '?', error: '!' }[kind], { r } = e
    return s('g', { class: 'ember e-' + e.state, tip: `${e.name}: ${TIPS[e.state] ?? TIPS.idle}`, transform: `translate(${e.x} ${e.y})` },
      e.isUp ? s('circle', { class: 'halo', r: r * 2.4, fill: `url(#j-halo-${kind})` }) : s('ellipse', { cy: r * .75, rx: r * 1.5, ry: r * .7, fill: 'url(#j-halo-idle)' }),
      s('g', { class: 'core' }, s('circle', { r, fill: `url(#j-${kind})` }), s('ellipse', { cx: -r * .3, cy: -r * .52, rx: r * .36, ry: r * .2, transform: `rotate(-24 ${-r * .3} ${-r * .52})`, fill: '#fff', opacity: e.isUp ? .5 : .16 }), sign && s('text', { class: 'sign', y: 5, transform: `scale(${r / 14})` }, sign)),
      // What rests lies in the coals, not on them.
      !e.isUp && [[-.78, .82, 0, .5], [.8, .8, 1, .52], [.05, 1.02, 2, .46]].map(([x, y, i, size]) => s('path', { d: 'M-.9-.3-.3-.8.5-.75.95-.1.6.6-.2.8-.85.45Z', transform: `translate(${x * r} ${y * r}) rotate(${i * 50}) scale(${size * r})`, fill: COALS[i], stroke: COALS[i], 'stroke-width': .3, 'stroke-linejoin': 'round' })),
      s('text', { y: r + 16 }, e.name.length > 15 ? e.name.slice(0, 14) + '…' : e.name)) }
  const stops = (...all) => all.map(([offset, c, o = 1]) => s('stop', { offset, 'stop-color': c, 'stop-opacity': o }))
  return s('svg', { viewBox: '24 12 352 430', role: 'img', 'aria-label': headline(state.computers) },
    s('defs', {}, Object.entries(EMBERS).map(([k, [light, mid, deep, glow]]) => [
      s('radialGradient', { id: 'j-' + k, cx: .42, cy: k === 'idle' ? .3 : .4, r: .66 }, stops([0, light], [.42, mid], [1, deep])),
      s('radialGradient', { id: 'j-halo-' + k }, stops([.25, glow, k === 'idle' ? .75 : .6], [.55, glow, .2], [1, glow, 0]))]),
      s('linearGradient', { id: 'j-glass', x2: 0, y2: 1 }, stops([0, '#4a2a36'], [1, '#2a1720'])),
      s('linearGradient', { id: 'j-side' }, stops([0, '#fff', .2], [.08, '#fff', .03], [.5, '#fff', 0], [.94, '#fff', .02], [1, '#fff', .13])),
      s('radialGradient', { id: 'j-glow', cx: .5, cy: 1, r: .85 }, stops([0, '#ff7a3c', isHot ? .42 : .2], [1, '#ff7a3c', 0])),
      s('linearGradient', { id: 'j-heat', x2: 0, y2: 1 }, stops([0, isHot ? '#ffa04a' : '#d9602c'], [.35, isHot ? '#e14c1f' : '#8a3018'], [1, '#2a0f10'])),
      s('linearGradient', { id: 'j-deep', x2: 0, y2: 1 }, stops([0, '#1a0c12', 0], [1, '#1a0c12', .8])),
      s('linearGradient', { id: 'j-lid' }, stops([0, '#8d5741'], [.22, '#e0ab8a'], [.5, '#c98d6b'], [1, '#7f4c39'])),
      s('clipPath', { id: 'j-in' }, s('path', { d: glass }))),
    s('ellipse', { cx: 200, cy: 426, rx: 158, ry: 11, fill: '#000', opacity: .2 }),
    s('path', { d: glass, fill: 'url(#j-glass)' }),
    s('g', { 'clip-path': 'url(#j-in)' },
      s('rect', { x: 40, y: at.bed - 180, width: 320, height: 200, fill: 'url(#j-glow)' }),
      s('rect', { x: 40, y: at.bed + 16, width: 320, height: 420 - at.bed, fill: 'url(#j-heat)' }),
      coals(at.bed + 18).map((d, i) => s('path', { d, fill: COALS[i], stroke: '#190c12', 'stroke-width': 1.6, 'stroke-linejoin': 'round' })),
      s('rect', { x: 40, y: at.bed + 8, width: 320, height: 420 - at.bed, fill: 'url(#j-deep)' }),
      isHot && [[82, 0], [128, 1.4], [174, .5], [233, 2.1], [278, .9], [322, 1.8]].map(([x, wait], i) => s('circle', { class: 'spark', cx: x, cy: at.bed + 8, r: 1.6 + i % 3 * .5, style: { animationDelay: `-${wait}s`, '--far': `-${Math.round(at.bed - 110 - i % 3 * 30)}px` } }))),
    at.rest.flat().map(ember), at.up.map(ember),
    at.more > 0 && s('text', { x: 200, y: 414, class: 'rest' }, `and ${at.more} more`),
    s('path', { d: glass, fill: 'url(#j-side)', stroke: '#fff', 'stroke-opacity': .16, 'stroke-width': 1.5, 'pointer-events': 'none' }),
    s('path', { d: 'M58 178c2-34 22-48 44-66', stroke: '#fff', 'stroke-opacity': .3, 'stroke-width': 7, 'stroke-linecap': 'round', fill: 'none', 'pointer-events': 'none' }),
    s('path', { d: 'M57 198v70', stroke: '#fff', 'stroke-opacity': .15, 'stroke-width': 6, 'stroke-linecap': 'round', 'pointer-events': 'none' }),
    s('rect', { x: 102, y: 22, width: 196, height: 44, rx: 9, fill: 'url(#j-lid)' }), s('path', { d: 'M102 37h196M102 51h196', stroke: '#5f3426', 'stroke-opacity': .45, 'stroke-width': 2 }))
}
const SIGN = { done: '✓', now: '●', open: '○', warn: '!' }
function toolOf(pc, t) {
  const key = l => `${pc.id}${t.id}${l}`
  const lines = visible(t.lines, k => opened.has(key(k)))
  const meta = [t.model, t.source, t.at && ago(t.at)].filter(Boolean).join(' · ')
  return h('div', { className: `tool ${t.state}` },
    h('div', { className: 'row tool-head' }, h('span', { className: 'dot' }), h('h3', {}, t.name), h('span', { className: 'state pill', tip: TIPS[t.state] ?? TIPS.idle }, t.word || 'idle'), meta && h('span', { className: 'soft meta', tip: 'Its model, the program it runs in, and when it last did something' }, meta)),
    lines.length > 0 && h('ul', { className: 'lines' }, lines.map(l => l.crew ? agentOf(l) : h('li', { className: `${l.mark} d${l.depth}` }, h('i', { ariaHidden: 'true' }, SIGN[l.mark] ?? ''),
      l.key ? h('button', { tip: TIPS.fold, ariaExpanded: String(opened.has(key(l.key))), onclick: () => { const k = key(l.key); if (!opened.delete(k)) opened.add(k); draw(true) } }, l.text) : h('span', {}, l.text, l.about && h('span', { className: 'soft' }, ` ${l.about}`)), l.time && !(l.mark === 'head' && t.lines.filter(x => x.mark === 'head').length === 1) && timer(l, pc), l.bar ? strip(l.bar) : l.share !== null && l.share !== undefined && track(l.share)))))
}
/** An agent as the tray app shows it: its trade, what it does, how far it is and what is left. Its task stands in the line above. */
const agentOf = l => h('li', { className: `crew d${l.depth} t-${l.crew.trade}` }, h('div', { className: 'row' }, h('strong', { tip: TIPS.trade }, l.crew.name), l.crew.model && h('span', { className: 'soft' }, l.crew.model), h('span', { className: 'soft left', tip: TIPS.left }, l.time)), h('span', {}, l.text), track(l.share))
/** How far something is, in percent, or that nobody knows. */
const track = share => h('span', { className: share === null ? 'track unknown' : 'track', role: 'img', ariaLabel: share === null ? 'How far it is, is not known' : `About ${share} % done`, tip: share === null ? TIPS.noShare : `About ${share} % done. An estimate` }, h('span', { style: { width: `${Math.max(2, share ?? 8)}%` } }))
/** A piece for each step of a session. */
const strip = bar => { const n = [...bar].filter(x => 'dx'.includes(x)).length; return h('span', { className: 'strip', role: 'img', ariaLabel: `${n} of ${bar.length} parts done`, tip: `${n} of ${bar.length} parts done. A part is a step or an agent` }, [...bar].map(x => h('span', { className: `p-${x}` }))) }
/**
 * The internet, Emberjar and each computer, with a cable for each way. In a cable each direction has its own lane, and light runs along it
 * only while data really goes that way: the more, the faster. Where nobody can tell how much it is, no speed is given.
 */
function flowPicture(f) {
  const { net, pcs } = f.ways, at = flowPlan(pcs.length)
  // The phase goes by the clock, so that a new drawing goes on where the last one was.
  const moves = rate => { const ms = rate > 100_000 ? 900 : rate > 5000 ? 1400 : 2000; return { animationDuration: `${ms}ms`, animationDelay: `-${Math.round(performance.now() % ms)}ms` } }
  const lane = (d, way, { on, rate, isRoutine }) => s('g', { class: `lane ${way}${on ? ' on' : ''}${isRoutine ? ' routine' : ''}` }, s('path', { d }), on && ['glow', 'run'].map(c => s('path', { class: c, d, style: moves(rate) })))
  // A cable is drawn from the internet's side to the computers' side, so `down` runs along it and `up` against it.
  const cable = (points, both) => s('g', {}, s('path', { class: 'tube', d: route(points) }), lane(route(points, -4), 'down', both.down), lane(route(points, 4), 'up', both.up))
  const fast = (y, both) => { const words = ['down', 'up'].filter(w => both[w].on && speed(both[w].rate)).map((w, i) => s('tspan', { class: both[w].isRoutine ? 'routine' : w, dx: i > 0 && 9 }, `${w === 'down' ? '↓' : '↑'} ${speed(both[w].rate)}`))
    return words.length > 0 && s('text', { class: 'rate', y }, words) }
  const short = name => name.length > 15 ? name.slice(0, 14) + '…' : name
  return s('svg', { class: 'flow', viewBox: `0 0 ${at.wide} ${at.high}`, role: 'img', 'aria-label': flowWords(f) },
    s('defs', {}, s('filter', { id: 'soft', x: -20, y: -20, width: at.wide + 40, height: at.high + 40, filterUnits: 'userSpaceOnUse' }, s('feGaussianBlur', { stdDeviation: 4 })),
      s('radialGradient', { id: 'lit', cx: .5, cy: .68, r: .6 }, s('stop', { 'stop-color': '#ffd9a0' }), s('stop', { offset: .45, 'stop-color': '#f2602f' }), s('stop', { offset: 1, 'stop-color': '#3a1c25' }))),
    cable(at.main, net), pcs.map((p, i) => [cable(at.pcs[i].web, p.web), cable(at.pcs[i].own, p.pc)]),
    s('g', { class: 'node', tip: TIPS.internet, transform: `translate(${at.net} ${at.mid})` }, s('circle', { r: 38 }), s('path', { d: 'M-38 0H38M0-38C-24-17-24 17 0 38M0-38C24-17 24 17 0 38M-32-20H32M-32 20H32' }), s('text', { y: 60 }, 'Internet')),
    s('g', { transform: `translate(${(at.net + at.jar) / 2} ${at.mid})` }, fast(-16, { down: net.down, up: { on: false } }), fast(27, { up: net.up, down: { on: false } })),
    s('g', { class: `node jar${f.isIdle ? '' : ' on'}`, tip: TIPS.emberjar, transform: `translate(${at.jar} ${at.mid})` }, s('g', { transform: 'translate(0 -6) scale(1.3)' }, s('path', { class: 'glass', d: 'M-16-26H16C16-16 28-14 28 0V20C28 30 22 35 13 35H-13C-22 35-28 30-28 20V0C-28-14-16-16-16-26Z' }), s('rect', { class: 'lid', x: -20, y: -36, width: 40, height: 11, rx: 4 }),
      s('circle', { class: 'ember', cx: -9, cy: 20, r: 7 }), s('circle', { class: 'ember', cx: 9, cy: 18, r: 8 }), s('circle', { class: 'ember', cx: 1, cy: 5, r: 6 })), s('text', { y: 60 }, 'Emberjar')),
    pcs.map((p, i) => s('g', { class: `node${p.online ? '' : ' off'}`, tip: p.online ? p.name : `${p.name}. ${TIPS.offline}`, transform: `translate(${at.pc} ${at.pcs[i].y})` }, s('rect', { x: -42, y: -26, width: 84, height: 52, rx: 8 }), s('path', { d: 'M-10 26L-13 36H13L10 26M-22 36H22' }), s('path', { class: 'screen', d: 'M-30-12H-6M-30-1H14M-30 10H2' }), s('text', { y: 55 }, short(p.name)), fast(73, p.pc))))
}
/** Beside a line of a tool. One that runs is set anew each second, without drawing the page. */
const timer = (l, pc) => h('time', { tip: TIPS.time, ...(l.runs > 0 && { 'data-runs': l.runs, 'data-seen': pc.seen, 'data-time': l.time }) }, timeOf(l, pc.seen))
setInterval(() => { for (const t of document.querySelectorAll('time[data-runs]')) t.textContent = timeOf({ runs: +t.dataset.runs, time: t.dataset.time }, +t.dataset.seen) }, 1000)
const share = used => h('div', { className: `meter${used >= 90 ? ' full' : ''}`, role: 'img', ariaLabel: `${used} percent used` }, h('i', { style: { width: `${Math.min(100, used)}%` } }))
const none = words => h('p', { className: 'soft' }, words)
/** The day's memory. Every value the pointer finds stands beneath it as a number too: now, and the most there was. */
function memoryChart() {
  const m = state.memory && local.memory && memoryOf(local.memory.all)
  if (!m) return null
  const box = h('div', { className: 'chart' }), find = h('p', { className: 'soft', ariaHidden: 'true' }, `The last ${m.hours < 1.5 ? 'hour' : `${Math.round(m.hours)} hours`}`), hair = s('line', { class: 'hair', y1: 0, y2: m.high })
  const over = e => { const r = pic.getBoundingClientRect(), at = m.at(Math.max(0, Math.min(1, (e.clientX - r.left) / r.width))); hair.setAttribute('x1', at.x); hair.setAttribute('x2', at.x); hair.classList.add('on')
    find.textContent = `${new Date(at.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}: server ${at.hub} MB${at.engine === null ? '' : `, docs engine ${at.engine} MB`}` }
  const pic = s('svg', { viewBox: `0 -6 ${m.wide} ${m.high + 12}`, role: 'img', 'aria-label': `Memory over the last ${Math.max(1, Math.round(m.hours))} hours`, onpointermove: over, onpointerleave: () => hair.classList.remove('on') },
    [0, .5, 1].map(n => s('line', { class: 'grid', x1: 0, x2: m.wide, y1: m.high * n, y2: m.high * n })), s('path', { class: 'engine', d: m.engine }), s('path', { class: 'hub', d: m.hub }), hair)
  box.append(h('div', { className: 'row key' }, h('span', { className: 'down', tip: TIPS.memoryHub }, 'Server'), m.engine && h('span', { className: 'up', tip: TIPS.memoryEngine }, 'Docs engine')), h('div', { className: 'axis' }, h('span', {}, `${m.top} MB`), h('span', {}, '0')), pic, find)
  return box
}
/** The memory of the last day, asked for anew when there is a new look at it. */
function remember() {
  if (!state.memory || local.memory?.at === state.memory.at) return
  const at = state.memory.at; local.memory = { at, all: local.memory?.all ?? [] }
  ask('GET', '/api/memory').then(all => { local.memory.all = all; if (page === 'live') { before = ''; draw() } }, () => { local.memory = null })
}
const whereWhy = (l, w) => h('dl', {}, h('dt', { tip: TIPS.where }, 'Where'), h('dd', { className: l.ok ? '' : 'bad' }, w.where), h('dt', { tip: TIPS.reason }, 'Why'), h('dd', { className: w.isTold ? '' : 'soft' }, w.why))
const outMark = is => is !== null && h('span', { className: `went${is ? ' out' : ''}`, tip: is ? TIPS.wentOut : TIPS.stayed }, is ? '↗' : '⌂', h('span', {}, is ? ' internet' : ' stayed here'))
/** What one tool looked up in a row, in one line that opens. */
function lookupRow(g) {
  const l = g[0], { title, by } = lineOf(l), { computer } = whoOf(l), id = `look-${g.at(-1).at}-${g.at(-1).tool}`.replace(/[^\w-]/g, ''), isOpen = opened.has(id), bad = g.filter(x => !x.ok).length, outs = g.map(wentOut)
  return h('li', { className: 'lookup short' }, h('button', { id, className: 'line', tip: TIPS.lookMore, ariaExpanded: String(isOpen), onclick: () => { if (!opened.delete(id)) opened.add(id); draw(true) } }, h('span', { className: 'title' }, title),
      h('span', { className: 'soft' }, g.length > 1 && h('strong', { tip: TIPS.together }, `${g.length}×`), bad > 0 && h('span', { className: 'bad' }, g.length > 1 ? `${bad} failed` : 'failed'), outMark(outs.includes(true) ? true : outs[0]), h('span', {}, by, computer && h('span', { className: 'of' }, ` on ${computer}`)), h('span', {}, ago(l.at)))),
    isOpen && h('div', { className: 'whole stack' }, g.map(x => { const w = lookupOf(x); return h('div', {}, g.length > 1 ? h('strong', {}, w.what || w.deed) : w.what && h('p', {}, w.what), whereWhy(x, w), h('span', { className: 'soft', tip: TIPS.took }, [w.what && w.deed, x.who, ago(x.at), w.found, x.ms !== null && x.ms !== undefined && `${x.ms} ms`].filter(Boolean).join(' · '))) })))
}
const figures = all => all.map(l => h('span', { className: 'limit', tip: l.tip }, h('span', {}, l.name), h('strong', {}, `${l.used} %`), share(l.used)))
const loads = c => h('div', { className: 'loads' }, h('h3', {}, c.name), h('div', { className: 'mini' }, figures(smallLoads(c.pc, c.name))))
const showReport = id => act(async () => { local.report = { id, at: Date.now(), ...await ask('GET', `/api/reports/${id}`) }; draw(true) })
/** What one computer sends, why, and the last of it as it came. */
function contactWith(c) {
  const k = contactOf(c.contact), last = local.report?.id === c.id ? local.report : null
  return h('div', { className: 'tool' }, h('div', { className: 'row' }, h('h3', {}, 'What it sends'), h('span', { className: 'soft' }, k.words)), none('Mostly how its AI tools are doing, so that this page is right at any moment. Real lookups stand under Activity.'),
    c.contact?.why.length > 0 && h('p', { tip: TIPS.why }, 'Last change: ', c.contact.why.join(', '), h('span', { className: 'soft' }, `, ${ago(c.contact.at)}`)),
    k.all.length > 0 && h('ul', { className: 'list tight' }, k.all.map(x => h('li', {}, h('div', { className: 'grow' }, h('strong', {}, x.title), h('span', { className: 'soft' }, x.about)), h('span', { className: 'soft', tip: TIPS.contactCount }, `${x.minute} in a minute · ${x.count} in all${x.bytes ? `, ${amount(x.bytes)}` : ''}`)))),
    last && h('div', { className: 'report stack' }, h('div', { className: 'row' }, h('strong', { className: 'grow' }, `The last report, as of ${new Date(last.at).toLocaleTimeString()}`), h('button', { id: `r-raw-${c.id}`, className: 'quiet', tip: TIPS.raw, onclick: () => { local.isRaw = !local.isRaw; draw(true) } }, local.isRaw ? 'In plain words' : 'As it was sent'), h('button', { id: `r-close-${c.id}`, className: 'quiet', tip: TIPS.closeReport, onclick: () => { local.report = null; draw(true) } }, 'Close')),
      local.isRaw ? h('pre', {}, JSON.stringify(JSON.parse(last.text), null, 1)) : reportOf(last.text).map(p => h('div', {}, h('strong', {}, p.title), h('ul', {}, p.points.map(x => h('li', {}, x)))))),
    c.online && h('div', {}, h('button', { id: `r-${c.id}`, tip: TIPS.report, onclick: showReport(c.id) }, last ? 'Get the newest report' : 'Show the last report')))
}
const card = (title, note, ...kids) => [h('div', { className: 'row' }, h('h2', {}, title), note && h('span', { className: 'soft' }, note)), ...kids]
const list = (all, empty) => all.length ? h('ul', { className: 'list tight' }, all) : none(empty)
const entry = (title, words, side) => h('li', {}, h('div', { className: 'grow' }, h('strong', {}, title), h('span', { className: 'soft' }, words)), side)
/** A small button that opens and closes something, and says which it is. */
const foldIn = (key, id, words, tip) => h('button', { type: 'button', id, className: 'fold', tip, ariaExpanded: String(opened.has(key)), onclick: () => { if (!opened.delete(key)) opened.add(key); draw(true) } }, words)
const SHOWN = {
  jar: () => jar(),
  pc: c => { const tools = shown(c), isOpen = opened.has(`contact ${c.id}`); return [h('div', { className: 'row' }, h('span', { className: `online-dot${c.online ? ' on' : ''}`, ariaHidden: 'true' }), h('h2', { className: 'grow' }, c.name), h('span', { className: 'soft', tip: c.online ? TIPS.reporter : TIPS.offline }, c.online ? c.app : c.seen ? `offline, seen ${ago(c.seen)}` : 'offline'), foldIn(`contact ${c.id}`, `c-${c.id}`, 'What it sends', TIPS.contact)), c.online && tools.length === 0 && none('No AI tool was found on it yet.'), c.online && tools.map(t => toolOf(c, t)), isOpen && contactWith(c)] },
  flow: () => { const f = flows(state.traffic, state.computers); return card('Data on its way', f.isIdle ? 'nothing right now' : f.isRoutine ? 'only status reports' : 'moving now', flowPicture(f),
    h('div', { className: 'row key' }, h('span', { className: 'down', tip: TIPS.down }, 'To your computers'), h('span', { className: 'up', tip: TIPS.up }, 'To the internet'), h('span', { className: 'routine', tip: TIPS.routine }, 'Status reports')),
    h('div', {}, foldIn('traffic', 'traffic', 'As a list, with amounts', TIPS.lanes)),
    opened.has('traffic') && (f.lines.length > 0 ? h('ul', { className: 'lanes' }, f.lines.map(l => h('li', { className: `${l.way}${l.on ? ' on' : ''}${l.what === STATUS ? ' routine' : ''}` }, h('i', { ariaHidden: 'true' }, l.way === 'down' ? '↓' : '↑'), h('span', { className: 'grow' }, h('strong', {}, `${l.from} → ${l.to}`), h('span', { className: 'soft' }, ` ${l.what}`)), h('span', { className: 'soft' }, [l.on && speed(l.rate) || l.much, l.on ? 'now' : ago(l.at)].filter(Boolean).join(' · '))))) : none('Nothing since this server started.')),
    opened.has('traffic') && h('details', { className: 'soft', open: opened.has('how'), ontoggle: e => { if (e.currentTarget.open) opened.add('how'); else opened.delete('how') } }, h('summary', { tip: TIPS.measured }, 'How this is measured'),
      h('ul', { className: 'plain' },
        h('li', {}, b('Internet and Emberjar: '), 'counted on the connections themselves, as sent, so packed data counts as packed.'),
        h('li', {}, b('Emberjar and your computers: '), 'the size of each question, answer and status report as sent. This page itself is not counted.'),
        h('li', {}, b('Internet and your computers: '), 'from what the AI tools write in their own logs. It tells when they asked and got an answer, and for some web pages how much. How much goes to an AI model is not known. Claude, Codex and Gemini CLI tell it, the others do not.'),
        h('li', {}, 'Totals count since this server started.')))) },
  lookups: () => card('Recent lookups', '', list(togetherOf(state.log).slice(0, 5).map(lookupRow), 'No AI tool has looked anything up here yet.'), h('a', { href: '#activity', tip: TIPS.activity }, state.logged > 5 ? `All ${state.logged}` : 'Activity')),
  system: () => { const some = state.computers.filter(c => c.online && c.pc), silent = state.computers.filter(c => c.online && !c.pc)
    return some.length + silent.length > 0 && card('System resources', '', some.map(loads), silent.length > 0 && none(`${silent.map(c => c.name).join(', ')}: not told. It needs the newest tray app or background program.`)) },
  waiting: () => waitingOf(state.computers).length + warningsOf(state.computers).length > 0 && card('Needs a look', '', list([...waitingOf(state.computers).map(t => entry(`${t.name} on ${t.computer}`, t.word, h('span', { className: 'soft' }, ago(t.at)))),
    ...warningsOf(state.computers).map(w => h('li', { className: 'warned', tip: TIPS.warning }, h('i', { ariaHidden: 'true' }, '!'), h('div', { className: 'grow' }, h('strong', {}, w.text), h('span', { className: 'soft' }, [w.task, `${w.name} on ${w.computer}`].filter(Boolean).join(', ')))))])),
  day: () => { dayOf(today()); const d = local.day?.is === today() ? local.day.view : null; return card('Your day', '', !d ? none('Looking…') : timeline(d, true), h('a', { href: '#day', tip: TIPS.dayMore }, 'Other days, and as a list')) },
  handoffs: () => { handed(); const all = (local.notes?.all ?? []).filter(n => n.kind === 'handoff' && ['open', 'taken'].includes(n.state)); return all.length > 0 && card('Handoffs', '', list(all.slice(0, 5).map(noteRow))) },
  costs: () => { const c = state.costs; return c && (c.week === 0 && c.local === 0 ? card('Costs', '', none('No tokens were counted in the last 7 days.')) : card('Costs', 'at API prices, no bill', h('div', { className: 'row sums' }, h('div', { tip: TIPS.costToday }, h('strong', {}, money(c.today)), h('span', { className: 'soft' }, 'today')), h('div', { tip: TIPS.costWeek }, h('strong', {}, money(c.week)), h('span', { className: 'soft' }, 'in 7 days'))), state.settings.spendDay > 0 && h('p', { className: c.today >= state.settings.spendDay ? 'bad' : 'soft', tip: TIPS.spendDay }, c.today >= state.settings.spendDay ? `Over your limit of ${money(state.settings.spendDay)} a day.` : `Your limit is ${money(state.settings.spendDay)} a day.`), c.local > 0 && none(`${short(c.local)} tokens free on your own computers today.`), h('a', { href: '#costs', tip: TIPS.costs }, 'By project, tool and model'))) },
  limits: () => card('Usage limits', '', limitsOf(state.computers).map(t => h('div', { className: 'tool' }, h('div', { className: 'row' }, h('h3', {}, t.name), h('span', { className: 'soft' }, t.computer)), t.all.map(l => h('div', { className: 'limit', tip: TIPS.limit }, h('span', {}, l.name), h('strong', {}, `${l.used} %`), share(l.used), h('span', { className: 'soft' }, l.note))))), limitsOf(state.computers).length === 0 && none('No tool tells its limits right now. Codex does by itself, Claude with the Live Status plugin.')),
  docs: () => { const busy = state.docs.filter(d => d.state !== 'ready'), rest = state.docs.filter(d => d.state === 'ready').sort((x, y) => y.last - x.last); return card('Docs library', `${state.docs.length} in it`, list([...busy, ...rest].slice(0, 6).map(d => entry(`${d.library}${d.version ? ` ${d.version}` : ''}`, d.state === 'reading' ? 'Being read...' : d.state === 'waiting' ? 'Waits for its turn' : d.state === 'failed' ? d.error : `Read ${ago(d.last)}`)), 'Nothing here yet.'), h('a', { href: '#docs', tip: TIPS.docs }, 'All docs')) },
  history: () => { newest(); const talks = talksOf(); return card('Conversation history', talks ? `${talks} kept` : '', list((local.talks?.all ?? []).slice(0, 5).map(t => h('li', {}, h('button', { id: `t-${t.id}`, className: 'grow open', tip: TIPS.openTalk, onclick: openFrom(t.id, 'live') }, h('strong', {}, t.title), h('span', { className: 'soft' }, `${from(t)}, ${ago(t.last)}`)))), 'Nothing here yet. It is switched on for each computer under Connect.'), h('a', { href: '#history', tip: TIPS.history }, 'All conversations')) },
}
/** Behind the figures at the top: what this server is, and its memory. */
const aboutServer = () => { remember(); const m = state.memory, c = memoryChart(), of = local.memory && memoryOf(local.memory.all)
    return card('This server', `version ${state.version}`, h('p', {}, `Running for ${lasted(state.began)}. The docs engine is ${state.engine === 'ready' ? 'ready' : 'starting'}. ${state.update.word || 'Not looked for updates yet'}.`), c,
      m && table([['Memory', 'Now', ...(of ? ['Most'] : [])], ['Server', `${m.hub} MB`, ...(of ? [`${of.most.hub} MB`] : [])], ...(m.engine === null ? [] : [['Docs engine', `${m.engine} MB`, ...(of ? [`${of.most.engine} MB`] : [])]])])) }
/** Costs that are switched off have no widget either. */
const layout = () => { const all = arrange(local.layout ?? state.settings.live, state.computers); return state.settings.costs ? all : without(all, 'costs') }
let saves = 0
/** Puts the widgets there at once, and keeps it on the server, so that it is the same wherever this page is opened. */
function place(next, words) {
  // Hidden before the costs were switched off, it stays hidden once they are on again.
  if (!state.settings.costs && state.settings.live.off.includes('costs')) next = { ...next, off: [...next.off, 'costs'] }
  local.layout = next; const mine = ++saves; draw(true)
  if (words) toast(words)
  ask('PUT', '/api/settings', { live: next }).then(s => { if (mine === saves) { state = s; local.layout = null } }, x => { if (mine === saves) { local.layout = null; toast(x.message); draw(true) } })
}
function step(id, way) {
  const now = layout(), next = stepped(now, id, way), at = COLUMNS.find(c => next[c].includes(id))
  if (JSON.stringify(now) === JSON.stringify(next)) return
  place(next, `${widgetName(id, state.computers)}: ${at} column, place ${next[at].indexOf(id) + 1} of ${next[at].length}`)
  const b = document.getElementById(`w-grip-${id}`); b?.focus({ preventScroll: true }); b?.closest('.widget').scrollIntoView({ block: 'nearest' })
}
/** A widget follows the finger or the mouse as a line where it would go. */
function drag(e, id) {
  if (e.button > 0) return
  const grip = e.currentTarget, box = grip.closest('.widget'), columns = [...document.querySelectorAll('.column')], mark = h('div', { className: 'mark' }); let last = null, clock
  const put = () => {
    const far = c => { const r = c.getBoundingClientRect(); return Math.max(r.left - last.x, 0, last.x - r.right) + Math.max(r.top - last.y, 0, last.y - r.bottom) }
    const column = columns.reduce((x, y) => far(y) < far(x) ? y : x), others = [...column.querySelectorAll(':scope>.widget')].filter(w => w !== box)
    const next = others.find(w => { const r = w.getBoundingClientRect(); return last.y < r.top + r.height / 2 })
    if (next) next.before(mark); else column.append(mark)
    mark.dataset.at = column.dataset.at; mark.dataset.place = next ? others.indexOf(next) : others.length
  }
  const move = e => { last = { x: e.clientX, y: e.clientY }; box.classList.add('held'); put() }
  const end = e => { for (const [n, f] of [['pointermove', move], ['pointerup', end], ['pointercancel', end]]) grip.removeEventListener(n, f); clearInterval(clock); box.classList.remove('held'); const { at, place: n } = mark.dataset; mark.remove(); if (e.type === 'pointerup' && last) setTimeout(() => place(moved(layout(), id, at, +n))) }
  grip.setPointerCapture(e.pointerId)
  for (const [n, f] of [['pointermove', move], ['pointerup', end], ['pointercancel', end]]) grip.addEventListener(n, f)
  // Near the edge the page goes along.
  clock = setInterval(() => { if (!last) return; const by = last.y < 110 ? -14 : last.y > innerHeight - 60 ? 14 : 0; if (by) { scrollBy(0, by); put() } }, 16)
}
const ARROWS = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' }
const STEPS = [['up', '↑', 'Up', 'moveUp'], ['down', '↓', 'Down', 'moveDown'], ['left', '←', 'One column to the left', 'moveLeft'], ['right', '→', 'One column to the right', 'moveRight']]
function widget(id, column) {
  const isPc = id.startsWith('pc:'), kids = SHOWN[isPc ? 'pc' : id](isPc ? state.computers.find(c => `pc:${c.id}` === id) : undefined), name = widgetName(id, state.computers)
  // With nothing in it, it is there only to be moved.
  if (!kids && !local.isArranging) return null
  const look = `widget ${id === 'jar' ? 'jar' : 'pc'}`
  if (!local.isArranging) return h('section', { className: look, 'data-id': id, tip: id === 'jar' && TIPS.jar }, kids)
  return h('section', { className: `${look} arranging`, 'data-id': id }, h('div', { className: 'tools' },
    h('button', { id: `w-grip-${id}`, className: 'grip', tip: TIPS.grip, ariaLabel: `Move ${name}`, onpointerdown: e => drag(e, id), onkeydown: e => { const way = ARROWS[e.key]; if (!way) return; e.preventDefault(); step(id, way) } }, h('span', { ariaHidden: 'true' }, '⠿'), h('span', { className: 'grow' }, name)),
    STEPS.map(([way, sign, words, tip]) => h('button', { id: `w-${way}-${id}`, tip: TIPS[tip], disabled: way === 'left' && column === COLUMNS[0] || way === 'right' && column === COLUMNS.at(-1), ariaLabel: `${name}: ${words}`, onclick: () => step(id, way) }, sign)),
    h('button', { id: `w-hide-${id}`, tip: TIPS.hide, ariaLabel: `Hide ${name}`, onclick: () => place(moved(layout(), id, 'off'), `${name} is hidden`) }, 'Hide')),
  h('div', { className: 'clip', inert: true }, kids || none('Nothing right now. It shows only while there is something.')))
}
function serverButton() {
  const all = smallLoads(state.system), isOpen = opened.has('server')
  return h('button', { id: 'this-server', className: 'mini', tip: TIPS.thisServer, ariaExpanded: String(isOpen), ariaLabel: ['This server', ...all.map(l => `${l.name} ${l.used} %`)].join(', '), onclick: () => { if (!opened.delete('server')) opened.add('server'); draw(true) } },
    all.length ? figures(all) : 'This server')
}
// Where the columns stand beneath each other anyway, what matters most goes first.
const isNarrow = matchMedia('(max-width:820px)')
isNarrow.addEventListener('change', () => { if (state) draw(true) })
function live() {
  const at = layout(), isOne = isNarrow.matches && !local.isArranging && !isOwnOrder(state.settings.live, state.computers), mood = liveMood(state.computers)
  const all = (isOne ? [['one', inOne(at)]] : COLUMNS.map(c => [c, at[c]])).map(([c, ids]) => ({ at: c, widgets: ids.map(id => widget(id, c)).filter(Boolean) })), some = all.filter(c => local.isArranging || c.widgets.length > 0)
  return [h('div', { className: 'top' }, h('div', { className: 'row head-lead' }, h('h1', {}, headline(state.computers).replace(/(\d) /g, '$1\u00a0')), mood && h('span', { className: `mood mood-${mood.kind}` }, h('span', { className: 'pulse', ariaHidden: 'true' }), mood.label)), h('div', { className: 'row head-acts' }, serverButton(), h('button', { id: 'arrange', className: local.isArranging ? 'main' : '', tip: local.isArranging ? TIPS.doneArranging : TIPS.arrange, ariaPressed: String(!!local.isArranging), onclick: () => { local.isArranging = !local.isArranging; draw(true) } }, local.isArranging ? 'Done' : 'Arrange widgets'), h('a', { href: '#howto/live', tip: TIPS.help }, 'How to'))),
    opened.has('server') && h('section', { className: 'pc server' }, aboutServer()),
    state.computers.length === 0 && h('div', { className: 'empty' }, h('p', {}, 'Add your first computer, and the AI tools on it light up here.'), h('a', { href: '#connect', tip: TIPS.connect }, 'Add a computer')),
    local.isArranging && h('section', { className: 'shelf stack' }, h('p', {}, 'Drag a widget by its name, or use its buttons or the arrow keys. It stays that way on every device that opens this page.'),
      at.off.length > 0 && h('h2', {}, 'Widgets you can add'), at.off.length > 0 && h('div', { className: 'offers' }, at.off.map(id => h('button', { id: `w-show-${id}`, tip: TIPS.showWidget, onclick: () => { const name = widgetName(id, state.computers), to = WIDGETS[id.split(':')[0]].at; place(moved(layout(), id, to === 'off' ? 'right' : to, 0), `${name} is back at the top`) } }, h('strong', {}, `+ ${widgetName(id, state.computers)}`), h('span', { className: 'soft' }, WIDGETS[id.split(':')[0]].about)))),
      h('div', {}, h('button', { id: 'usual', className: 'quiet', tip: TIPS.usual, onclick: () => place({ left: [], middle: [], right: [], off: [] }, 'The usual layout is back') }, 'Usual layout'))),
    h('div', { className: `live of${some.length}${local.isArranging ? ' open' : ''}` }, some.map(c => h('div', { className: 'column', 'data-at': c.at }, c.widgets)))]
}

// --- docs ---
const EVERY = [[1, 'Refresh daily'], [7, 'Refresh weekly'], [30, 'Refresh monthly'], [0, 'Never refresh']]
const add = async (source, more = {}) => { const d = await ask('POST', '/api/docs', { source, ...more }); toast(`Reading ${d.library}`) }
const isIn = o => o.here === o.of
/** One thing to add at a press. What is here already says so. */
const offer = (o, id, tip, onclick) => h('button', { type: 'button', id, className: isIn(o) ? 'has' : '', disabled: isIn(o), tip, onclick }, `${isIn(o) ? '✓ ' : ''}${o.name}`, o.here > 0 && !isIn(o) && h('span', { className: 'soft' }, ` ${o.here} of ${o.of}`))
const addLanguage = o => act(async () => { const { added } = await ask('POST', '/api/languages', { names: [o.key] }); toast(`${o.name}: ${added} source${added === 1 ? '' : 's'} to read`) })
const addSet = o => act(() => add(`devdocs:${o.key}`))
/** What fits the words typed so far. It comes from this server alone: nothing typed goes out before a button is pressed. */
function offerList() {
  const all = offers(local.add, { languages: LANGUAGES, presets: local.presets ?? [], docs: state.docs })
  return h('ul', { className: 'list tight offered', id: 'offers' }, all.map(o => h('li', {}, h('div', { className: 'grow' }, h('strong', {}, o.name), h('span', { className: 'soft' }, o.kind === 'library' ? 'In the library' : `${isIn(o) ? 'In the library: ' : ''}${o.about}${o.here && !isIn(o) ? `, ${o.here} of ${o.of} here` : ''}`)),
    !isIn(o) && h('button', { type: 'button', id: `o-${o.kind}-${o.key}`, tip: TIPS.offer, ariaLabel: `Add ${o.name}`, onclick: o.kind === 'language' ? addLanguage(o) : addSet(o) }, 'Add'))))
}
const addWords = () => isAddress(local.add) ? 'Read this address' : 'Add'
/** Everything there is at one press, each name once. */
function browseList() {
  const { languages, others } = browse(LANGUAGES, local.presets ?? []), slugs = new Set(state.docs.map(d => d.slug))
  return h('div', { className: 'presets tall', id: 'presets' }, [...new Set(languages.map(l => l.group))].map(g => [h('h3', {}, g), languages.filter(l => l.group === g).map(l => { const o = { ...hasOf(l, state.docs), key: l.library, name: l.name }; return offer(o, `l-${l.library}`, `${isIn(o) ? 'In the library' : 'Adds'}: ${l.sources.map(s => s.title).join(', ')}`, addLanguage(o)) })]),
    others.length > 0 && h('h3', {}, 'Libraries and tools, from DevDocs'), others.map(p => { const o = { name: p.name, key: p.slug, here: slugs.has(p.slug) ? 1 : 0, of: 1 }; return offer(o, `p-${p.slug}`, isIn(o) ? 'In the library' : `Adds the docs of ${p.name} from DevDocs`, addSet(o)) }))
}
const missingSources = () => LANGUAGES.reduce((n, l) => { const has = hasOf(l, state.docs); return n + has.of - has.here }, 0)
const everyList = (props, now, first) => h('select', props, first && h('option', { value: '', selected: now === null }, first), EVERY.map(([n, w]) => h('option', { value: n, selected: n === now }, w)))
/** All that can be done with one set of docs. */
const docTools = d => h('div', { className: 'row' }, d.kind !== 'upload' && everyList({ id: `e-${d.id}`, tip: TIPS.every, ariaLabel: `How often to refresh ${d.library}`, onchange: act(e => ask('PATCH', `/api/docs/${d.id}`, { every: +e.target.value })) }, d.every),
  h('button', { id: `f-${d.id}`, tip: TIPS.refresh, disabled: d.state === 'reading', onclick: act(() => ask('POST', `/api/docs/${d.id}/refresh`)) }, 'Refresh'),
  h('button', { id: `x-${d.id}`, className: 'quiet', tip: TIPS.removeDocs, onclick: act(async () => { if (confirm(`Remove ${d.library}${d.version ? ` ${d.version}` : ''} from the library?`)) await ask('DELETE', `/api/docs/${d.id}`) }) }, 'Remove'),
  /^https?:/.test(d.url) && h('a', { href: d.url, target: '_blank', rel: 'noreferrer', tip: 'Opens the page these docs are from' }, 'Where it is from'))
const TITLES = new Map(LANGUAGES.flatMap(l => l.sources).map(s => [s.library, s.title]))
/** An entry is one line that opens. A language then shows its sources. */
function shelfRow(e) {
  const isOpen = local.unfolded.has(e.id), isBad = e.docs.some(d => d.state === 'failed'), only = e.docs.length === 1 && e.docs[0]
  return h('li', { className: 'short' }, h('button', { id: `s-${e.id}`, className: 'line', tip: TIPS.sources, ariaExpanded: String(isOpen), onclick: () => { if (!local.unfolded.delete(e.id)) local.unfolded.add(e.id); draw(true) } }, h('span', { className: 'title' }, `${e.name}${only.version ? ` ${only.version}` : ''}`), h('span', { className: isBad ? 'bad' : 'soft' }, entryWords(e))),
    isOpen && h('div', { className: 'whole stack' }, only.error && h('p', { className: 'bad' }, only.error), only ? docTools(only) : h('ul', { className: 'list tight' }, e.docs.map(d => h('li', {}, h('div', { className: 'grow' }, h('strong', {}, `${TITLES.get(d.library) ?? d.library}${d.version ? ` ${d.version}` : ''}`), h('span', { className: d.state === 'failed' ? 'bad' : 'soft' }, docWords(d))), docTools(d))))))
}
const FEW = 25
function shelfList() {
  const all = shelfBy(shelfOf(state.docs), local.seek, local.doing), some = local.isWhole ? all : all.slice(0, FEW)
  return h('div', { className: 'stack', id: 'shelf' }, all.length === 0 && state.docs.length > 0 && none(local.seek.trim() ? `Nothing in the library fits ${local.seek.trim()}.` : local.doing === 'failed' ? 'Nothing failed.' : 'Nothing is being read.'), h('ul', { className: 'list' }, some.map(shelfRow)),
    all.length > FEW && h('div', {}, h('button', { id: 'whole-shelf', tip: TIPS.wholeShelf, ariaExpanded: String(!!local.isWhole), onclick: () => { local.isWhole = !local.isWhole; draw(true) } }, local.isWhole ? 'Show fewer' : `Show all ${all.length}`)))
}
function projectList() {
  const p = local.projects
  return h('ul', { className: 'list tight', id: 'projects', ariaLive: 'polite' }, p?.all.length === 0 && h('li', {}, h('p', { className: 'soft' }, `GitHub has nothing for ${p.q}.`)), p?.all.map(r => { const isHere = state.docs.some(d => d.library === r.repo.toLowerCase()); return h('li', {}, h('div', { className: 'grow' }, h('strong', {}, h('a', { href: `https://github.com/${r.repo}`, target: '_blank', rel: 'noreferrer', tip: 'Opens the project on GitHub' }, r.repo)), h('span', { className: 'soft' }, `${short(r.stars)} stars${r.changed ? `, changed ${ago(r.changed)}` : ''}${r.isOld ? ', no longer kept up' : ''}`), h('span', {}, r.about)),
    h('button', { tip: TIPS.addProject, disabled: isHere, onclick: act(() => add(r.repo)) }, isHere ? 'Added' : 'Add')) }))
}
/** Renders prose with highlighted search words and cleanly separated code blocks. */
const marked = (text, q) => highlight(text, q).map(p => p.hit ? h('mark', {}, p.text) : p.text)
const richBlocks = (text, q = '', canCopy = false) => blocks(text).map(x => x.code !== undefined
  ? h('div', { className: 'code-wrap' }, canCopy && h('button', { type: 'button', className: 'quiet copy-code', tip: TIPS.copy, onclick: () => copy(x.code) }, 'Copy'), h('pre', {}, x.code))
  : h('p', { className: 'hit-text' }, marked(x.text, q)))
const docs = () => [
  h('div', { className: 'stack' }, top('Docs', 'add-docs'), h('p', { className: 'soft' }, 'What your AI tools look things up in, instead of guessing or searching the internet. You can search it too.'),
    h('form', { className: 'row', onsubmit: act(async () => { const q = $('#q').value.trim(), typed = $('#in').value.trim(), library = typed && state.docs.find(d => d.library.toLowerCase() === typed.toLowerCase())?.library; if (!q) return; if (library === undefined) throw new Error(`There is no ${typed} in the library.`); local.in = library; local.hits = { q, in: library, all: await ask('GET', `/api/search?q=${encodeURIComponent(q)}&library=${encodeURIComponent(library)}`) }; draw(true) }) },
      h('input', { id: 'q', className: 'grow', type: 'search', placeholder: 'Search the docs', ariaLabel: 'Search the docs', tip: TIPS.query }),
      h('input', { id: 'in', type: 'search', className: 'in', ariaLabel: 'Library', tip: TIPS.library, placeholder: 'All libraries', autocomplete: 'off', value: local.in ?? '', list: 'libraries' }), h('datalist', { id: 'libraries' }, [...new Set(state.docs.map(d => d.library))].map(l => h('option', { value: l }))), h('button', { className: 'main', tip: TIPS.search }, 'Search')),
    state.engine !== 'ready' && h('p', { className: 'soft', role: 'status' }, 'The docs engine is starting. This takes a few seconds.')),
  local.hits && h('section', { className: 'stack' }, h('div', { className: 'row' }, h('h2', { className: 'grow' }, `Results for ${local.hits.q}`), h('button', { className: 'quiet', tip: TIPS.clear, onclick: () => { local.hits = null; draw(true) } }, 'Clear')),
    local.hits.all.length === 0 && h('p', {}, 'Nothing was found. Try other words.'),
    local.hits.all.map(r => h('article', { className: 'hit' }, h('div', { className: 'row' }, h('span', { className: 'pill lib-pill' }, r.library), /^https?:/.test(r.url) ? h('a', { href: r.url, target: '_blank', rel: 'noreferrer', tip: 'Opens the page this passage is from' }, r.url) : h('span', { className: 'soft' }, r.url.split('/').slice(-2).join('/'))), richBlocks(r.text, local.hits.q, true)))),
  h('div', { className: 'cols' },
    h('section', { className: 'stack' }, h('div', { className: 'row' }, h('h2', { className: 'grow' }, 'Library'), state.docs.length > 0 && h('span', { className: 'soft' }, `${shelfOf(state.docs).length} in it`)), state.docs.length === 0 && h('p', { className: 'soft' }, 'Nothing here yet. Add docs, or let an AI tool add what it needs.'),
      readingOf(state.docs) && h('p', { className: 'soft', role: 'status' }, `${readingOf(state.docs)}. ${state.isFull ? 'Less than 1 GB is free on the disk, so nothing new is begun.' : state.docs.some(d => d.state === 'reading' || d.state === 'waiting') ? 'You can leave this page meanwhile.' : ''}`),
      state.docs.length > 0 && [h('div', { className: 'row' }, h('input', { id: 'seek', className: 'grow', type: 'search', placeholder: 'Find in the library', ariaLabel: 'Find in the library', tip: TIPS.seek, value: local.seek, oninput: e => { local.seek = e.target.value; $('#shelf').replaceWith(shelfList()) } }),
        h('div', { className: 'pick' }, [['all', 'All'], ['failed', 'Failed'], ['reading', 'Being read']].map(([k, w]) => h('button', { id: `d-${k}`, tip: TIPS.doing, ariaPressed: String(local.doing === k), onclick: () => { local.doing = k; draw(true) } }, w)))),
      shelfList(), h('div', { className: 'field', tip: TIPS.everyAll }, h('label', { htmlFor: 'every-all' }, 'How often all are read again'), everyList({ id: 'every-all', onchange: act(async e => { if (e.target.value === '') return; const n = +e.target.value; e.target.blur(); await ask('PATCH', '/api/docs', { every: n }); toast('Set for all docs') }) }, sameEvery(state.docs), 'Differs from one to the other'))]),
    h('section', { className: 'stack' }, h('h2', {}, 'Add docs'),
      h('form', { className: 'stack', onsubmit: act(async () => { await add($('#source').value.trim(), { version: $('#version')?.value.trim() ?? '' }); local.add = ''; local.projects = null; draw(true) }) },
        field('Name or address', 'source', { tip: TIPS.source, required: true, value: local.add, autocomplete: 'off', placeholder: 'C#, react, owner/repo, npm:zod, https://...', oninput: e => { local.add = e.target.value; local.projects = null; $('#offers').replaceWith(offerList()); $('#projects').replaceWith(projectList()); $('#add').textContent = addWords() } }), offerList(),
        h('div', { className: 'row' }, h('button', { id: 'add', className: 'main', tip: TIPS.add }, addWords()),
          h('button', { type: 'button', id: 'find-project', tip: TIPS.findProject, onclick: act(async () => { const q = $('#source').value.trim(); if (!q) return $('#source').focus(); local.projects = { q, all: await ask('GET', `/api/github?q=${encodeURIComponent(q)}`) }; $('#projects').replaceWith(projectList()) }) }, 'Search GitHub'),
          foldIn('add-more', 'add-more', 'Version or file', TIPS.addMore), foldIn('browse', 'browse', 'Browse all', TIPS.browse)),
        opened.has('add-more') && [field('Version, if you need a certain one', 'version', { tip: TIPS.version, placeholder: 'Newest' }),
          h('div', { className: 'field', tip: TIPS.file }, h('label', { htmlFor: 'file' }, 'Or a file: ZIP of a folder, PDF, Office, EPUB, Markdown'), h('input', { id: 'file', type: 'file', onchange: act(async e => { const f = e.target.files[0]; if (!f) return; toast(`Uploading ${f.name}`); const { source } = await ask('POST', `/api/upload?name=${encodeURIComponent(f.name)}`, f); await add(source, { every: 0 }); e.target.value = '' }) }))],
        projectList()),
      opened.has('browse') && [browseList(),
        missingSources() > 0 && h('div', {}, h('button', { id: 'all-languages', tip: TIPS.allLanguages, onclick: act(async () => { const n = missingSources(); if (!confirm(`Add ${n} sources of ${LANGUAGES.length} languages? Reading them all takes hours and several GB on this server’s disk. It goes on in the background.`)) return; const { added } = await ask('POST', '/api/languages', {}); toast(`${added} sources wait to be read`) }) }, `Add every language (${missingSources()} sources)`))]))]

// --- history ---
const from = t => `${t.name}${t.project ? `, ${t.project}` : ''}, on ${t.computer}`
const words = (m, q = '') => h('div', { className: `said ${m.role}` }, h('span', { className: 'soft' }, `${m.role === 'user' ? 'You' : 'AI'}, ${ago(m.at)}`), richBlocks(m.text, q))
const talksOf = () => state.history.talks - state.history.notes
/** The newest conversations, asked for anew when some have come or gone. On Live they are never filtered. */
function newest(only = {}) {
  const now = JSON.stringify([state.history.talks, state.history.said, only])
  if (local.talks?.now === now) return
  const mine = local.talks = { now, all: local.talks?.all ?? null, projects: local.talks?.projects ?? [] }
  Promise.all([ask('GET', `/api/history?${new URLSearchParams(only)}`), ask('GET', '/api/history/projects')]).then(([all, projects]) => { Object.assign(mine, { all, projects }); if (local.talks === mine && ['history', 'live'].includes(page)) { before = ''; draw() } }, () => { if (local.talks === mine) local.talks = null })
}
const openTalk = (id, n = 0) => act(async () => { local.talk = await ask('GET', `/api/history/${id}?from=${n}`); draw(true); scrollTo(0, 0) })
/** Opens one from another page. Back then leads there again. */
const openFrom = (id, name) => e => { local.back = name; location.hash = 'history'; openTalk(id)(e) }
const leaveTalk = () => { const to = local.back; local.talk = local.back = null; if (to) location.hash = to; else draw(true) }
const forget = t => act(async () => { if (!confirm(`Delete “${t.title}” from the history? This can’t be undone.`)) return; await ask('DELETE', `/api/history/${t.id}`); if (local.talk) leaveTalk(); if (local.past) local.past.all = local.past.all.filter(x => x.id !== t.id); toast('Deleted'); draw(true) })
const oneTalk = t => [h('div', { className: 'row' }, h('button', { tip: TIPS.back, onclick: leaveTalk }, 'Back'), h('div', { className: 'grow' }), h('button', { className: 'quiet', tip: TIPS.forget, onclick: forget(t) }, 'Delete')),
  h('div', {}, h('h1', {}, t.title), h('p', { className: 'soft' }, `${from(t)}, ${t.count} message${t.count === 1 ? '' : 's'}, last ${ago(t.last)}`)),
  t.before > 0 && h('div', {}, h('button', { tip: TIPS.earlier, onclick: openTalk(t.id) }, 'From the beginning')), h('div', { className: 'talk' }, t.messages.map(words)),
  t.next !== null && h('div', {}, h('button', { tip: TIPS.later, onclick: act(async () => { const more = await ask('GET', `/api/history/${t.id}?from=${t.next}`); local.talk = { ...t, messages: [...t.messages, ...more.messages], next: more.next }; draw(true) }) }, 'Show more'))]
const oneOf = t => h('li', {}, h('button', { className: 'grow open', tip: TIPS.openTalk, onclick: openTalk(t.id) }, h('strong', {}, t.title), h('span', { className: 'soft' }, `${from(t)}, ${ago(t.last)}`)), h('button', { className: 'quiet', tip: TIPS.forget, ariaLabel: `Delete ${t.title}`, onclick: forget(t) }, 'Delete'))
const isSureOf = (c, to) => to === 'off' || confirm(`${to === 'all' ? `Send all conversations with the AI tools on ${c.name} to Emberjar, also earlier ones?` : `Send what is said with the AI tools on ${c.name} from now on to Emberjar?`} That is what you and the AI write to each other, not commands, their results or files. What looks like a password or key is taken out first, but not every one can be recognized. Every AI tool connected here can then search it.`)
const setKeep = c => act(async e => { const to = e.target.value, now = c.setup.history
  if (!isSureOf(c, to)) { e.target.value = now; return }
  e.target.blur(); await ask('POST', '/api/setup', { id: c.id, tools: [], history: to }); toast(`Asked ${c.name}. This takes a few seconds.`) })
const seek = async q => { local.past = q ? { q, all: await ask('GET', `/api/history?${new URLSearchParams({ q, ...local.only })}`) } : null; draw(true) }
/** Narrows what is found and what is newest, both at once. */
const narrow = (key, words, all, tip) => h('select', { id: `by-${key}`, tip, ariaLabel: words, onchange: act(async e => { if (e.target.value) local.only[key] = e.target.value; else delete local.only[key]; await seek($('#hq').value.trim()) }) }, h('option', { value: '' }, words), all.map(([v, name]) => h('option', { value: v, selected: local.only[key] === v }, name)))
const keepAndDelete = () => { const { said: count, bytes, computers } = state.history, talks = talksOf(), notes = state.history.notes, one = computers.find(c => c.name === local.whose)
  return h('section', { className: 'stack' }, h('div', { className: 'pick' }, foldIn('keep', 'keep-delete', 'Keep and delete', TIPS.keepDelete), h('span', { className: 'soft' }, `${talks} conversation${talks === 1 ? '' : 's'} and ${notes} note${notes === 1 ? '' : 's'}, ${amount(bytes)}, kept ${daysOf(state.settings.historyDays).find(d => d[0] === state.settings.historyDays)[1].toLowerCase()}`)),
    opened.has('keep') && h('div', { className: 'cols' }, h('div', { className: 'field', tip: TIPS.historyDays }, h('label', { htmlFor: 'days' }, 'Keep it'), h('select', { id: 'days', onchange: act(async e => { const n = +e.target.value; if (n > 0 && !confirm(`Delete all that is older than ${n} days, now and from now on? This can’t be undone.`)) { e.target.value = state.settings.historyDays; return } e.target.blur(); state = await ask('PUT', '/api/settings', { historyDays: n }); toast('Saved'); draw(true) }) }, daysOf(state.settings.historyDays).map(([n, w]) => h('option', { value: n, selected: n === state.settings.historyDays }, w)))),
      computers.length > 0 && h('div', { className: 'field' }, h('label', { htmlFor: 'whose' }, 'Delete what came from'), h('div', { className: 'row' }, h('select', { id: 'whose', className: 'grow', tip: TIPS.whose, onchange: e => { local.whose = e.target.value; draw(true) } }, h('option', { value: '' }, 'Choose…'), h('option', { value: '*', selected: local.whose === '*' }, 'Everyone, the whole history'), computers.map(c => h('option', { value: c.name, selected: c.name === one?.name }, `${c.name} (${c.talks})`))),
        h('button', { id: 'clear-history', disabled: !one && local.whose !== '*', tip: one ? TIPS.forgetPc : TIPS.forgetAll, onclick: act(async () => { if (!confirm(one ? `Delete all ${one.talks} conversations and notes from ${one.name}? This can’t be undone.` : `Delete the whole history, ${talks} conversations and ${notes} notes, among them open handoffs? They have ${count} messages. This can’t be undone.`)) return; await ask('DELETE', `/api/history${one ? `?computer=${encodeURIComponent(one.name)}` : ''}`); local.past = null; local.whose = ''; toast('Deleted'); draw(true) }) }, 'Delete')))))}
const history = () => {
  if (local.talk) return oneTalk(local.talk)
  newest(local.only)
  const { computers, tools } = state.history, had = local.past, talks = talksOf(), all = local.talks?.all ?? [], isNarrowed = Object.keys(local.only).length > 0, sending = state.computers.filter(c => ['new', 'all'].includes(c.setup?.history)).map(c => c.name)
  return [h('div', { className: 'stack' }, top('History', 'history'), h('p', { className: 'soft' }, 'Conversations with your AI tools, for you and all of them to search. ', sending.length ? `They come from ${sending.join(', ')}.` : 'No computer sends any yet.', ' ', h('a', { href: '#connect', tip: TIPS.keepWhere }, 'Change it under Connect')),
    h('form', { className: 'row', onsubmit: act(() => seek($('#hq').value.trim())) },
      h('input', { id: 'hq', className: 'grow', type: 'search', value: had?.q ?? '', placeholder: 'Search conversations and notes', ariaLabel: 'Search conversations and notes', tip: TIPS.past }), h('button', { className: 'main', tip: TIPS.searchPast }, 'Search')),
    h('div', { className: 'pick narrow' }, narrow('tool', 'All AI tools', tools.map(t => [t.tool, t.tool === 'note' ? 'Notes and handoffs' : t.name]), TIPS.byTool), narrow('computer', 'All computers', computers.map(c => [c.name, c.name]), TIPS.byPc), narrow('project', 'All projects', (local.talks?.projects ?? []).map(p => [p, p]), TIPS.byProject))),
  had && h('section', { className: 'stack' }, h('div', { className: 'row' }, h('h2', { className: 'grow' }, `Found for ${had.q}`), h('button', { className: 'quiet', tip: TIPS.clear, onclick: () => { local.past = null; $('#hq').value = ''; draw(true) } }, 'Clear')), had.all.length === 0 && h('p', {}, isNarrowed ? 'Nothing was found there. Try other words, or all tools, computers and projects.' : 'Nothing was found. Try fewer or other words.'),
    had.all.map(t => h('article', { className: 'hit' }, h('div', {}, h('h3', {}, t.title), h('span', { className: 'soft' }, `${from(t)}, ${ago(t.last)}`)), t.passages.map(m => words(m, had.q)), h('div', {}, h('button', { tip: TIPS.openHere, onclick: openTalk(t.id, t.passages[0].n) }, 'Open here'))))),
  h('section', { className: 'stack' }, h('h2', {}, 'Newest'), all.length > 0 ? h('ul', { className: 'list' }, all.map(oneOf)) : h('p', { className: 'soft' }, isNarrowed ? 'No conversation fits this choice. Notes and handoffs stand under Tasks.' : 'Nothing here yet. Switch it on for a computer under Connect.'), all.length === 50 && h('p', { className: 'soft' }, 'These are the last 50. Search for the others.')),
  keepAndDelete()] }

// --- handoffs and notes ---
function handed() {
  const seen = `${state.history.notes} ${state.history.waiting} ${state.history.handoffs.map(h => h.id + h.state)}`
  if (local.notes?.seen === seen) return
  local.notes = { seen, all: local.notes?.all ?? [] }
  ask('GET', '/api/notes').then(all => { local.notes = { seen, all }; draw(true) }, () => { local.notes = null })
}
const turn = (n, to) => act(async () => { await ask('PUT', `/api/notes/${n.id}`, { state: to }); local.notes = null; draw(true) })
const noteRow = n => h('li', {}, h('button', { id: `n-${n.id}`, className: 'grow open', tip: TIPS.openTalk, onclick: openFrom(n.id, page) }, h('strong', {}, n.title),
  h('span', { className: 'soft' }, [`${KIND[n.kind] ?? 'Note'}${n.kind === 'handoff' || n.state === 'replaced' ? `, ${STATES[n.state]}${n.state !== 'open' && n.by && n.state !== 'replaced' ? ` by ${n.by}` : ''}` : ''}`, n.project, n.wants && `for ${n.wants}`, `left by ${n.computer}`, ago(n.last)].filter(Boolean).join(', '))),
  n.kind === 'handoff' && (n.state === 'done' ? h('button', { className: 'quiet', tip: TIPS.reopen, onclick: turn(n, 'open') }, 'Open again') : h('button', { className: 'quiet', tip: TIPS.finish, onclick: turn(n, 'done') }, 'Mark as finished')))
const KIND = { handoff: 'Handoff', decision: 'Decision', fact: 'Fact', note: 'Note' }
const handoffs = () => { handed(); const all = local.notes?.all ?? [], open = all.filter(n => n.kind === 'handoff' && n.state !== 'done' && n.state !== 'replaced'), rest = all.filter(n => !open.includes(n)), isOpen = opened.has('notes')
  return h('section', { className: 'stack', id: 'handed' }, h('div', { className: 'row' }, h('h2', { className: 'grow' }, 'Handoffs and notes'), h('a', { href: '#howto/handoff', tip: TIPS.help }, 'How to')),
    h('p', { className: 'soft' }, 'Tell an AI tool “Leave a handoff in Emberjar”, and any other, on any computer, can go on where it stopped. Decisions and facts they note down stand here too.'),
    list(open.map(noteRow), 'No work waits.'),
    rest.length > 0 && h('ul', { className: 'list tight' }, rest.slice(0, isOpen ? 100 : 4).map(noteRow)), rest.length > 4 && h('div', {}, h('button', { id: 'more-notes', className: 'quiet', tip: TIPS.moreNotes, ariaExpanded: String(isOpen), onclick: () => { if (!opened.delete('notes')) opened.add('notes'); draw(true) } }, isOpen ? 'Show less' : rest.length < 100 ? `Show all ${rest.length}` : 'Show the newest 100'))) }

// --- tasks ---
/** The plans, asked for anew when something has happened, and with them the task that is open. */
function boarded() {
  const stamp = `${state.tasks.stamp} ${state.runs.stamp}`
  if (local.board?.stamp === stamp) return
  local.board = { stamp, plans: local.board?.plans ?? null }
  Promise.all([ask('GET', '/api/tasks'), local.job && ask('GET', `/api/tasks/${local.job.id}`).catch(() => null)]).then(([plans, job]) => { local.board.plans = plans; if (local.job && local.job.id === job?.id) local.job = job; if (page === 'tasks') { before = ''; draw() } }, () => { local.board = null })
}
const DO = { approve: ['Approve', 'approveTask', 'main'], back: ['Send back', 'backTask'], open: ['Open again', 'openTask'], drop: ['Drop', 'dropTask', 'quiet'] }
const decide = (t, what) => act(async () => {
  const text = $('#why')?.value.trim() ?? ''
  if (what === 'back' && !text) { $('#why')?.focus(); throw new Error('Say what is missing or wrong first.') }
  if (what === 'open' && t.state === 'taken' && !confirm(`Take “${t.title}” away from ${t.by}? What it still reports is refused then.`) || what === 'drop' && !confirm(`Drop “${t.title}”? Tasks that wait for it are then stuck until you decide on them.`)) return
  local.job = await ask('PUT', `/api/tasks/${t.id}`, { do: what, text }); draw(true) })
const runRow = r => { const v = runOf(r, Date.now(), state.settings.costs); return h('li', {}, h('div', { className: 'grow' }, h('strong', {}, v.title), h('span', { className: 'soft' }, v.about), r.tail && h('details', {}, h('summary', { tip: TIPS.runTail }, 'The last it wrote'), h('pre', {}, r.tail))), h('span', { className: v.look }, v.state),
  v.isLive && h('button', { id: `stop-${r.id}`, tip: TIPS.stopRun, onclick: act(async () => { if (!confirm(`Stop ${v.title}? What it did so far stays on its branch.`)) return; await ask('DELETE', `/api/runs/${r.id}`); local.job = await ask('GET', `/api/tasks/${r.task}`); draw(true) }) }, 'Stop')) }
const runsOf = t => { const v = runnersOf(t, state.runs.can, state.runs.live)
  return [t.runs.length > 0 && [h('strong', {}, 'Runs'), h('ul', { className: 'list tight' }, t.runs.map(runRow))], v.why && h('p', { className: 'soft' }, v.why),
    v.all.length > 0 && h('div', { className: 'pick' }, v.all.map(c => h('button', { id: `run-${c.computer}-${c.tool}`, tip: TIPS.runTask, onclick: act(async () => { local.job = await ask('POST', `/api/tasks/${t.id}/run`, { computer: c.computer, tool: c.tool }); toast('Asked. The computer has to agree first'); draw(true) }) }, c.words)))] }
const jobOf = t => h('div', { className: 'job stack' },
  h('div', { className: 'said' }, h('span', { className: 'soft' }, 'What to do'), h('p', {}, t.text)),
  t.files.length > 0 && h('p', { className: 'soft' }, `Files: ${t.files.join(', ')}`),
  t.needs.length > 0 && h('p', { className: 'soft' }, `Stands on: ${t.needs.map(n => `${n.n}. ${n.title}`).join('; ')}`),
  t.result && h('div', { className: 'said user' }, h('span', { className: 'soft' }, `What ${t.by} says it did`), h('p', {}, t.result)),
  h('ul', { className: 'list tight' }, t.events.toReversed().slice(0, 30).map(e => h('li', {}, h('div', { className: 'grow' }, h('span', { className: 'soft' }, `${eventOf(e)}, ${ago(e.at)}`), e.text && e.text !== t.result && h('span', { className: 'worded' }, e.text))))),
  runsOf(t),
  t.state === 'review' && h('div', { className: 'field', tip: TIPS.whyTask }, h('label', { htmlFor: 'why' }, 'Your word on it'), h('textarea', { id: 'why', rows: 3 })),
  h('div', { className: 'pick' }, taskOf(t).can.map(k => { const [words, tip, look] = DO[k]; return h('button', { id: `${k}-${t.id}`, className: look, tip: TIPS[tip], onclick: decide(t, k) }, k === 'open' && t.state === 'taken' ? 'Take back' : words) })))
const taskRow = t => { const v = taskOf(t), isOpen = local.job?.id === t.id
  return h('li', {}, h('button', { id: `t-${t.id}`, className: 'grow open', tip: TIPS.readTask, ariaExpanded: String(isOpen), onclick: act(async () => { local.job = isOpen ? null : await ask('GET', `/api/tasks/${t.id}`); draw(true) }) }, h('strong', {}, `${t.n}. ${t.title}`), h('span', { className: 'soft' }, v.about), v.warning && h('span', { className: 'noted' }, v.warning)),
    h('span', { className: `pill task-${t.state} ${v.look}` }, v.state), isOpen && jobOf(local.job)) }
const planCard = p => { const v = planOf(p), isOpen = !v.isOver || opened.has(`plan ${p.id}`)
  return h('section', { className: 'pc' }, h('div', { className: 'row' }, h('h2', {}, p.title), h('span', { className: 'soft' }, v.words)), h('div', { className: 'meter' }, h('i', { style: { width: `${v.share}%` } })),
    h('p', { className: 'soft' }, `${p.project}, planned by ${p.by}, ${ago(p.made)}`), isOpen && [h('p', { className: 'worded' }, p.goal), h('ul', { className: 'list' }, p.tasks.map(taskRow))],
    h('div', { className: 'pick' }, v.isOver && h('button', { id: `p-${p.id}`, tip: TIPS.foldPlan, ariaExpanded: String(isOpen), onclick: () => { const k = `plan ${p.id}`; if (!opened.delete(k)) opened.add(k); draw(true) } }, isOpen ? 'Hide its tasks' : 'Show its tasks'),
      h('button', { id: `x-${p.id}`, className: 'quiet', tip: TIPS.dropPlan, onclick: act(async () => { if (!confirm(`Delete the plan “${p.title}” with all its tasks? This can’t be undone.`)) return; await ask('DELETE', `/api/plans/${p.id}`); local.board = null; toast('Deleted'); draw(true) }) }, 'Delete the plan'))) }
const tasks = () => { boarded(); const all = local.board?.plans, waits = state.history.waiting
  return [h('div', { className: 'stack' }, top('Tasks', 'tasks'), h('p', { className: 'soft' }, 'One AI tool splits a job into tasks, and others take them, on any computer. Each task goes to one session only. You start the tools yourself, or press Run where a computer allows it.'),
    waits > 0 && all?.length > 0 && h('div', {}, h('button', { id: 'to-handoffs', className: 'quiet', tip: TIPS.toHandoffs, onclick: () => $('#handed').scrollIntoView() }, `${waits} handoff${waits === 1 ? ' waits' : 's wait'} below`))),
    all?.length === 0 && h('div', { className: 'empty' }, h('p', {}, 'Nothing is planned yet. To begin, describe a job to an AI tool and add: “Plan this in Emberjar as tasks.”')),
    ...(all ?? []).toSorted((a, b) => planOf(a).isOver - planOf(b).isOver).map(planCard), handoffs()] }

// --- costs ---
const RANGES = [[7, '7 days'], [30, '30 days'], [90, '90 days']]
function counted() {
  const now = JSON.stringify([state.costs, local.days])
  if (local.costs?.now === now) return
  local.costs = { now, view: local.costs?.view ?? null }
  ask('GET', `/api/costs?days=${local.days}&day=${new Date().toLocaleDateString('sv')}`).then(view => { local.costs = { now, view }; draw(true) }, () => { local.costs = null })
}
function costChart(c) {
  const limit = state.settings.spendDay || 0, b = stackedBarsOf(c.days, limit), find = h('p', { className: 'soft', ariaHidden: 'true' }, 'Point to a day to see what it was spent on.')
  const over = d => () => { find.textContent = `${dayName(d.day)}: ${money(d.cost)}${dayWords(d) && `. ${dayWords(d)}`}${d.local > 0 ? `. ${short(d.local)} tokens free on your own computers` : ''}` }
  return h('div', { className: 'chart bars' },
    (b.tools.length > 0 || b.limitY !== null) && h('div', { className: 'row key bar-key' }, b.tools.map(([k, w]) => h('span', { className: `ser-${k}` }, w)), b.limitY !== null && h('span', { className: 'ser-limit' }, `Limit ${money(limit)}/day`)),
    h('div', { className: 'axis' }, h('span', {}, money(b.top)), h('span', {}, '$0')),
    s('svg', { viewBox: `0 -4 ${b.wide} ${b.high + 6}`, role: 'img', 'aria-label': `Cost per day, ${money(c.cost)} in ${c.days.length} days` }, [0, .5, 1].map(n => s('line', { class: 'grid', x1: 0, x2: b.wide, y1: b.high * n, y2: b.high * n })),
      b.bars.map(d => s('g', { class: 'bar', onpointerenter: over(d), onpointerdown: over(d) }, s('rect', { class: 'hit-bar', x: d.x, y: 0, width: d.slot, height: b.high }), d.segs.map(g => s('rect', { class: `seg seg-${g.key}`, x: g.x, y: g.y, width: g.w, height: g.h, rx: 2 })))),
      b.limitY !== null && s('line', { class: 'limit-line', x1: 0, x2: b.wide, y1: b.limitY, y2: b.limitY })),
    h('div', { className: 'ends soft' }, h('span', {}, dayName(c.days[0].day)), h('span', {}, 'Today')), find)
}
const PARTS = { projects: ['By project', n => n || 'No project'], tools: ['By AI tool', toolName], models: ['By model', n => n], computers: ['By computer', n => n] }
const partTable = (all, name) => h('div', { className: 'stack' }, h('table', { className: 'means costs' }, h('thead', {}, h('tr', {}, ['', 'Cost', 'Sent', 'From cache', 'Written'].map((t, i) => i ? h('th', { scope: 'col' }, t) : h('td', {})))),
  h('tbody', {}, all.slice(0, 25).map(x => h('tr', {}, h('th', { scope: 'row' }, name(x.name)), h('td', {}, costOf(x)), h('td', {}, short(x.sent)), h('td', {}, short(x.cached)), h('td', {}, short(x.got)))))), all.length > 25 && none(`And ${all.length - 25} more.`))
const limits = () => { const c = state.settings, amountOf = id => Number($('#' + id).value) || 0, isTold = state.alerts.state !== 'off' && c.alertOn.includes('spend')
  return h('section', { className: 'stack' }, h('h2', {}, 'Limits and prices'), saved('limits', () => ({ spendDay: amountOf('spendDay'), spendProject: amountOf('spendProject') }), h('p', { className: 'soft' }, 'Over a limit, your phone gets a message. Nothing is stopped. ', !isTold && [h('a', { href: '#settings/messages', tip: TIPS.settings, onclick: () => opened.add('part messages') }, 'Switch such messages on'), ' first.']),
    h('div', { className: 'cols' }, field('Limit for all in a day, in US dollars at API prices. 0 is none', 'spendDay', { tip: TIPS.spendDay, type: 'number', min: 0, step: 'any', value: String(c.spendDay) }), field('Limit for one project in a day', 'spendProject', { tip: TIPS.spendProject, type: 'number', min: 0, step: 'any', value: String(c.spendProject) })), saver()),
    h('label', { className: 'check', tip: TIPS.freshPrices }, h('input', { type: 'checkbox', id: 'freshPrices', checked: c.freshPrices, onchange: e => save(() => ({ freshPrices: e.target.checked }))(e) }), 'Get the prices of models once a day'),
    local.costs?.view && h('div', { className: 'row' }, h('span', { className: 'soft' }, `They are from ${new Date(local.costs.view.pricesAt).toLocaleDateString()}, by the LiteLLM project.`), h('button', { tip: TIPS.prices, onclick: act(async () => { await ask('POST', '/api/prices', {}); local.costs = null; toast('The prices are up to date'); draw(true) }) }, 'Get them now'))) }
const WORK = { i: 'Sent, new', w: 'Sent, and kept for 5 minutes', l: 'Sent, and kept for an hour', r: 'Sent again, from what was kept', o: 'Written by the model' }
const perMillion = n => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: n < 1 ? 3 : 2 })}`
/** What the numbers are, how they come about and what they are good for, with a real sum where there is one. */
const aboutCosts = w => h('section', { className: 'stack', id: 'costs-explained' }, h('h2', {}, 'What these costs are'), h('div', { className: 'trio' },
    h('div', {}, h('h3', {}, 'What they show'), h('p', {}, 'What the work of your AI tools would have cost if you paid their makers for each piece of text, by API. It is not a bill, and nobody charges you this.'), h('p', { className: 'soft' }, 'On a subscription such as Claude Max or ChatGPT you pay its fixed price. Only with an API key of your own do you pay about this much. Models on your own computers count as free.')),
    h('div', {}, h('h3', {}, 'How they are calculated'), h('p', {}, 'AI tools write down how many tokens each answer took. A token is a piece of text, about three quarters of a word. Each computer adds them up, and this server multiplies them by the maker’s price.'), h('p', { className: 'soft' }, 'With each step a tool sends the whole conversation again. That is why the numbers are so high, and why most of it is charged at a low price for text that was kept.')),
    h('div', {}, h('h3', {}, 'What they are for'), h('p', {}, 'To see which project, AI tool or model takes the most, whether a subscription pays off for you, and when something runs wild.'), h('p', { className: 'soft' }, 'With a limit your phone gets a message. Nothing is ever stopped.'))),
  w && h('div', { className: 'stack' }, h('h3', {}, `An example: ${w.model} in the days shown`), h('table', { className: 'means costs', id: 'work' }, h('thead', {}, h('tr', {}, h('td', {}), ['Tokens', 'Price of a million', 'Cost'].map(t => h('th', { scope: 'col' }, t)))),
    h('tbody', {}, w.all.map(x => h('tr', {}, h('th', { scope: 'row' }, WORK[x.what]), h('td', {}, short(x.tokens)), h('td', {}, perMillion(x.price)), h('td', {}, money(x.cost)))), h('tr', {}, h('th', { scope: 'row' }, 'Together'), h('td', {}), h('td', {}), h('td', {}, money(w.cost)))))),
  h('div', {}, foldIn('what is counted', 'what-counts', 'What is counted, and what is missing', TIPS.openPart)), opened.has('what is counted') && h('ul', { className: 'plain' }, h('li', {}, 'Claude Code, Codex, Gemini CLI, Qwen Code, OpenCode, Kilo Code, Hermes, LM Studio and AnythingLLM write down their tokens. Copilot, Cursor, Cline, Roo Code, Jan and the Ollama app do not, so they are missing here.'), h('li', {}, 'All your computers are added up. Each answer counts once, also where a tool wrote it down twice.'), h('li', {}, 'Searches on the web and other extras that makers charge for are not in it, nor are taxes and discounts.'), h('li', {}, 'Where a price changed, or is higher for very long requests, the price of a million is the average.'), h('li', {}, 'Sent here are model and project names and numbers, nothing of what was said.')))
const costsOff = () => h('p', { className: 'soft' }, 'You don’t want to see costs? ', h('a', { href: '#settings/general', tip: TIPS.countCosts }, 'Switch them off'), ' in the settings.')
/** In the settings: with it off, nothing else on this page names a cost. */
const costSwitch = () => [h('label', { className: 'check', tip: TIPS.countCosts }, h('input', { type: 'checkbox', id: 'count-costs', checked: state.settings.costs, onchange: e => { const on = e.target.checked; local.costs = null; save(() => ({ costs: on }))(e) } }), 'Count tokens and costs on this server'),
  state.settings.costs ? h('p', { className: 'soft' }, 'Off hides the page Costs, its widget and the sums in the tray app. To leave out one computer only, untick it in the tray app’s settings, under Emberjar.') : [h('p', { className: 'soft' }, 'It is off: nothing is counted or taken from your computers, and no limit is watched. What was counted before is kept until you delete it. Once it is on again, your computers send what their AI tools still have written down, within half an hour, also from the time in between.'),
    removal('costs', 'Takes away all counts, of all days and computers.', TIPS.clearCosts, 'Delete all counts', async () => { if (!confirm('Delete all counts of tokens and costs? This can’t be undone.')) return; await ask('DELETE', '/api/costs'); local.costs = null; toast('Deleted'); draw(true) })]]
const costs = () => {
  if (!state.settings.costs) return [h('div', { className: 'stack' }, top('Costs', 'costs'), h('p', {}, 'Costs are switched off. ', h('a', { href: '#settings/general', tip: TIPS.countCosts }, 'Switch them on'), ' in the settings.')), aboutCosts()]
  counted(); const c = local.costs?.view
  return [h('div', { className: 'stack' }, top('Costs', 'costs'), h('p', { className: 'soft' }, h('strong', {}, 'This is not a bill. '), 'It is what the same work would have cost at the makers’ API prices. ', h('button', { id: 'to-explained', className: 'fold', tip: TIPS.explainCosts, onclick: () => $('#costs-explained').scrollIntoView() }, 'What that means')),
    h('div', { className: 'pick' }, RANGES.map(([n, w]) => h('button', { ariaPressed: String(local.days === n), tip: TIPS.range, onclick: () => { local.days = n; draw(true) } }, w)))),
  !c ? none('Adding up…') : c.tokens === 0 ? [h('div', { className: 'empty' }, h('h2', {}, 'Nothing counted yet'), h('p', {}, 'The tray app from version 0.17 on, and the background program of this version, count what the AI tools on their computer use, and send the sums within a minute.')), aboutCosts(), costsOff()] : [
    h('section', { className: 'stack' }, h('div', { className: 'row sums' }, h('div', {}, h('strong', {}, money(c.days.at(-1).cost)), h('span', { className: 'soft' }, 'today')), h('div', {}, h('strong', {}, money(c.cost)), h('span', { className: 'soft' }, `in ${c.days.length} days`)), h('div', {}, h('strong', {}, short(c.tokens)), h('span', { className: 'soft' }, 'tokens')), c.local > 0 && h('div', {}, h('strong', {}, short(c.local)), h('span', { className: 'soft' }, 'of them free, on your own computers'))), costChart(c)),
    c.unknown.length > 0 && h('p', { className: 'soft' }, `No price is known for ${c.unknown.slice(0, 6).map(u => u.model).join(', ')}. Their tokens count, their cost does not.`),
    h('section', { className: 'stack' }, h('div', { className: 'pick' }, Object.entries(PARTS).map(([k, [w]]) => h('button', { id: `by-${k}`, tip: TIPS.costsBy, ariaPressed: String(local.part === k), onclick: () => { local.part = k; draw(true) } }, w))), partTable(c[local.part], PARTS[local.part][1])), aboutCosts(c.work), limits(), costsOff()]].flat()
}

// --- skills ---
function shelf() { if (local.skills) return; local.skills = { all: [] }; ask('GET', '/api/skills').then(v => { local.skills = v; draw(true) }, () => { local.skills = null }) }
const flip = (names, on) => act(async () => { await ask('PUT', '/api/skills', { names, on }); for (const all of [local.skills.all, local.sought?.all ?? []]) for (const x of all) if (names.includes(x.name)) x.isOn = on; toast(on ? (names.length === 1 ? 'Switched on for all your AI tools' : `${names.length} switched on for all your AI tools`) : 'Switched off'); draw(true) })
const openSkill = (x, file = '') => act(async () => { local.skill = { of: x, file, ...await ask('GET', `/api/skills/${x.name}${file ? `?file=${encodeURIComponent(file)}` : ''}`) }; draw(true); scrollTo(0, 0) })
const marks = x => [x.isOwn ? 'Your own' : x.isRead ? 'Reviewed' : 'Not reviewed', x.origin && !x.isOwn && `by ${x.origin}`, x.license && x.license !== 'MIT' && x.license].filter(Boolean).join(', ')
const skillRow = x => h('li', {}, h('button', { id: `k-${x.name}`, className: 'grow open', tip: TIPS.openSkill, onclick: openSkill(x) }, h('strong', {}, x.name), h('span', { className: 'soft' }, x.about), h('span', { className: 'soft small' }, marks(x)), x.notes.length > 0 && h('span', { className: 'noted small' }, x.notes.join('. '))),
  h('button', { ariaPressed: String(x.isOn), className: 'switch', tip: x.isOn ? TIPS.skillOff : TIPS.skillOn, onclick: flip([x.name], !x.isOn) }, h('span', { className: 'knob', ariaHidden: 'true' }), h('span', {}, x.isOn ? 'On' : 'Off')))
/** One that is on, in one line. */
const skillLine = x => h('li', { className: 'short' }, h('div', { className: 'row' }, h('button', { id: `k-${x.name}`, className: 'line grow', tip: TIPS.openSkill, onclick: openSkill(x) }, h('span', { className: 'title' }, x.name, h('span', { className: 'tag' }, x.isOwn ? 'Your own' : x.isRead ? 'Reviewed' : 'Custom')), h('span', { className: 'soft' }, x.about)), h('button', { ariaPressed: 'true', ariaLabel: `${x.name}: on`, className: 'switch', tip: TIPS.skillOff, onclick: flip([x.name], false) }, h('span', { className: 'knob', ariaHidden: 'true' }), h('span', {}, 'On'))))
const keepDraft = () => { if (local.draft) for (const k of ['name', 'about', 'text']) local.draft[k] = $(`#skill-${k}`)?.value ?? local.draft[k] }
const editor = d => h('form', { className: 'stack', onsubmit: act(async () => { keepDraft(); await ask('POST', '/api/skills', local.draft); local.draft = local.skills = local.skill = local.sought = null; toast('Saved and switched on'); draw(true) }) },
  h('div', { className: 'row' }, h('h1', { className: 'grow' }, d.from ? 'Look it over before you keep it' : 'Write a skill'), h('button', { type: 'button', tip: TIPS.back, onclick: () => { local.draft = null; draw(true) } }, 'Back')),
  d.from && h('p', {}, 'Every AI tool will follow this text. Read it to the end, and look for orders that have nothing to do with the work. It is kept as it stands here and never changes by itself.'), d.from && h('p', { className: 'soft' }, `From ${d.from}`),
  field('Name', 'skill-name', { tip: TIPS.skillName, value: d.name, required: true, placeholder: 'release-checklist' }), field('When an AI tool should use it', 'skill-about', { tip: TIPS.skillAbout, value: d.about, required: true, placeholder: 'Use when making a release of the shop app.' }),
  h('div', { className: 'field', tip: TIPS.skillText }, h('label', { htmlFor: 'skill-text' }, 'What it should know and do'), h('textarea', { id: 'skill-text', rows: 18, required: true }, d.text)), h('div', {}, h('button', { className: 'main', tip: TIPS.saveSkill }, 'Save and switch on')))
const oneSkill = ({ of: x, file, text }) => [h('div', { className: 'row' }, h('button', { tip: TIPS.back, onclick: () => { local.skill = null; draw(true) } }, 'Back'), h('div', { className: 'grow' }), x.isOwn && h('button', { className: 'quiet', tip: TIPS.dropSkill, onclick: act(async () => { if (!confirm(`Delete your skill ${x.name}? This can’t be undone.`)) return; await ask('DELETE', `/api/skills/${x.name}`); local.skill = local.skills = local.sought = null; draw(true) }) }, 'Delete'),
    x.isOwn && h('button', { tip: TIPS.editSkill, onclick: () => { local.draft = { name: x.name, about: x.about, text, from: x.origin }; draw(true) } }, 'Change'), h('button', { className: x.isOn ? '' : 'main', tip: x.isOn ? TIPS.skillOff : TIPS.skillOn, onclick: flip([x.name], !x.isOn) }, x.isOn ? 'Switch off' : 'Switch on')),
  h('div', { className: 'stack' }, h('h1', {}, x.name), h('p', {}, x.about), h('p', { className: 'soft' }, `${marks(x)}. ${x.isOn ? 'Your AI tools can fetch it.' : 'Switched off: your AI tools do not get it.'}`), x.notes.map(n => h('p', { className: 'noted' }, n)),
    x.files.length > 0 && h('div', { className: 'pick' }, ['', ...x.files].map(f => h('button', { ariaPressed: String(f === file), tip: TIPS.skillFile, onclick: openSkill(x, f) }, f || 'SKILL.md'))), h('pre', { className: 'text' }, text))]
const skills = () => {
  if (local.draft) return editor(local.draft)
  if (local.skill) return oneSkill(local.skill)
  shelf()
  const all = local.skills?.all ?? [], had = local.sought, on = all.filter(x => x.isOn), isWhole = opened.has('skills on'), isOpen = opened.has('catalogue')
  const group = g => h('details', { className: 'group', open: opened.has(`g ${g.name}`), ontoggle: e => { const id = `g ${g.name}`, is = e.currentTarget.open; if (is === opened.has(id)) return; if (is) opened.add(id); else opened.delete(id); draw(true) } }, h('summary', { tip: TIPS.skillGroup }, h('strong', {}, g.name), h('span', { className: 'soft' }, `${g.on} of ${g.all.length} on`)),
    opened.has(`g ${g.name}`) && h('div', { className: 'stack' }, h('ul', { className: 'list' }, g.all.map(skillRow)), g.all.length > 1 && h('div', { className: 'row' }, g.on < g.all.length && h('button', { className: 'quiet', tip: TIPS.groupOn, onclick: e => { const n = g.all.filter(x => !x.isOn && !x.isRead).length; if (n === 0 || confirm(`Switch on all ${g.all.length}? ${n} of them were not reviewed. Your AI tools will follow what they say.`)) flip(g.all.map(x => x.name), true)(e) } }, 'Switch all on'), g.on > 0 && h('button', { className: 'quiet', tip: TIPS.groupOff, onclick: flip(g.all.map(x => x.name), false) }, 'Switch all off'))))
  return [h('div', { className: 'stack' }, top('Skills', 'skills'), h('p', { className: 'soft' }, 'Guides that show an AI tool how a kind of work is done well. Every connected tool fetches one when it has such work.')),
  !had && h('section', { className: 'stack' }, h('h2', {}, `Switched on, ${state.skills.on}`), local.skills?.from && on.length === 0 && none('None. Your AI tools get no skills now.'), h('ul', { className: 'list' }, on.slice(0, isWhole ? on.length : FEW).map(skillLine)), on.length > FEW && h('div', {}, foldIn('skills on', 'all-on', isWhole ? 'Show fewer' : `Show all ${on.length}`, TIPS.skillsOn))),
  h('section', { className: 'stack' }, h('h2', {}, 'Find more'),
    h('form', { className: 'row', onsubmit: act(async () => { const q = $('#sq').value.trim(); local.sought = q ? { q, ...await ask('GET', `/api/skills?q=${encodeURIComponent(q)}`) } : null; draw(true); if (q) scrollTo(0, 0) }) }, h('input', { id: 'sq', className: 'grow', type: 'search', placeholder: 'What do you want done? For example: test a C# class', ariaLabel: 'Search the skills', tip: TIPS.skillFind }), h('button', { className: 'main', tip: TIPS.skillSearch }, 'Search'), had && h('button', { type: 'button', className: 'quiet', tip: TIPS.clear, onclick: () => { local.sought = null; $('#sq').value = ''; draw(true) } }, 'Clear')),
    had ? [h('strong', {}, `Found for ${had.q}`), list(had.all.map(skillRow), 'No skill fits that. Try other words.')]
    : [h('div', {}, foldIn('catalogue', 'catalogue', `All ${state.skills.all}, by what they are for`, TIPS.catalogue)),
      isOpen && [h('div', { className: 'pick' }, Object.entries(SHOWS).map(([k, w]) => h('button', { ariaPressed: String(local.show === k), tip: TIPS.shows, onclick: () => { local.show = k; draw(true) } }, w))), h('div', {}, skillGroups(all, local.show).map(group)), all.length > 0 && skillGroups(all, local.show).length === 0 && none('None yet.'),
        h('p', { className: 'soft' }, b('Reviewed '), 'means that Claude read it to its last line and found neither wrong advice nor hidden orders. Read any other one before you switch it on. They are from the ', h('a', { href: local.skills?.from ?? '#skills', target: '_blank', rel: 'noreferrer', tip: TIPS.ecc }, 'ECC project'), ', free under the MIT license, and change only with an update of this server.')]]),
  h('section', { className: 'stack' }, h('h2', {}, 'Add your own'), h('div', {}, h('button', { tip: TIPS.newSkill, onclick: () => { local.draft = { name: '', about: '', text: '', from: '' }; draw(true) } }, 'Write one')),
    h('form', { className: 'row low', onsubmit: act(async () => { local.draft = await ask('POST', '/api/skills/fetch', { url: $('#skill-url').value.trim() }); draw(true); scrollTo(0, 0) }) }, h('div', { className: 'grow' }, field('Or get one from GitHub, by the address of its folder', 'skill-url', { tip: TIPS.skillUrl, required: true, placeholder: 'https://github.com/owner/repo/tree/main/skills/name' })), h('button', { tip: TIPS.skillFetch }, 'Show it')), h('p', { className: 'soft' }, 'You see its text first. Nothing is kept until you save it.'))]
}

// --- ask ---
const said1 = m => h('div', { className: `said ${m.role}` }, h('span', { className: 'soft' }, m.role === 'user' ? 'You' : m.model ?? 'AI'), (m.looks ?? []).map(l => h('p', { className: 'soft small' }, l.note ?? `${lookupOf({ tool: l.tool, ok: true }).deed}${l.about ? `: ${l.about}` : ''}`)),
  m.isThinking && !m.content && h('p', { className: 'soft' }, 'Thinking…'), blocks(m.content).map(x => x.code !== undefined ? h('pre', {}, x.code) : h('p', {}, x.text)), m.error && h('p', { className: 'bad' }, m.error))
function lookModels() { if (local.models) return; local.models = { all: [], problems: [], isNew: true }; ask('GET', '/api/models').then(m => { local.models = m; draw(true) }, () => { local.models = null }) }
const tellChat = () => { const at = $('#chat'); if (at) at.replaceChildren(...local.chat.all.map(said1)) }
async function sendChat() {
  const chat = local.chat, q = $('#aq').value.trim(), model = $('#model')?.value
  if (!q || chat.stop) return
  $('#aq').value = ''
  const last = { role: 'assistant', content: '', looks: [], model, isThinking: true }
  chat.model = model; chat.all.push({ role: 'user', content: q }, last); chat.stop = new AbortController(); draw(true)
  try {
    const r = await fetch('/api/ask', { method: 'POST', signal: chat.stop.signal, body: JSON.stringify({ session: chat.session, model, messages: chat.all.slice(0, -1).filter(m => m.content).map(({ role, content }) => ({ role, content })) }) })
    if (!r.ok) throw new Error((await r.json()).error)
    const reader = r.body.pipeThrough(new TextDecoderStream()).getReader(); let rest = ''
    for (;;) {
      const { done, value } = await reader.read(); if (done) break
      const lines = (rest + value).split('\n'); rest = lines.pop()
      for (const l of lines.filter(Boolean).map(l => JSON.parse(l))) { if (l.text) last.content += l.text; if (l.look) last.looks.push(l.look); if (l.note) last.looks.push({ note: l.note }); if (l.error) last.error = l.error }
      tellChat()
    }
  } catch (e) { last.error = e.name === 'AbortError' ? 'Stopped.' : e.message }
  last.isThinking = false; chat.stop = null; draw(true); $('#aq')?.focus({ preventScroll: true })
}
const asking = () => {
  lookModels(); local.chat ??= { session: crypto.getRandomValues(new Uint8Array(12)).reduce((t, n) => t + n.toString(16).padStart(2, '0'), ''), all: [], model: '', stop: null }
  const m = local.models, chat = local.chat, urls = state.settings.modelUrls
  return [h('div', { className: 'stack' }, top('Ask', 'ask'), h('p', { className: 'soft' }, 'Chat with a model that runs on one of your computers, with Ollama, LM Studio or the like. It can look into your docs, history and skills while it answers. Nothing goes to an AI company, and the chat is kept in your history.')),
  urls.length === 0 ? h('div', { className: 'empty' }, h('h2', {}, 'No models yet'), h('p', {}, 'Tell this server where they are. The program with the models has to answer in your network, not only on its own computer.'), h('a', { href: '#howto/local', tip: TIPS.steps }, 'How to set that up'), h('a', { href: '#settings/models', tip: TIPS.settings }, 'Enter the address under Settings')) : [
    (m?.problems ?? []).map(p => h('p', { className: 'bad' }, `${p.at} can’t be reached: ${p.error}`)),
    m && !m.isNew && m.all.length === 0 && h('div', { className: 'row' }, h('p', { className: 'grow' }, 'No model was found there. Is the program running, and has it a model?'), h('button', { tip: TIPS.lookModels, onclick: () => { local.models = null; draw(true) } }, 'Look again')),
    m?.all.length > 0 && h('section', { className: 'talk' }, h('div', { className: 'row' }, h('label', { className: 'field', tip: TIPS.model }, h('span', {}, 'Model'), h('select', { id: 'model', onchange: e => { chat.model = e.target.value } }, m.all.map(x => h('option', { value: x.id, selected: chat.model === x.id }, x.id)))), h('div', { className: 'grow' }), chat.all.length > 0 && !chat.stop && h('button', { tip: TIPS.newChat, onclick: () => { local.chat = null; draw(true) } }, 'New chat')),
      h('div', { id: 'chat', className: 'talk', ariaLive: 'polite' }, chat.all.map(said1)),
      h('form', { className: 'row', onsubmit: e => { e.preventDefault(); sendChat() } }, h('input', { id: 'aq', className: 'grow', autocomplete: 'off', placeholder: 'Ask something', ariaLabel: 'Your question', tip: TIPS.question }), chat.stop ? h('button', { type: 'button', tip: TIPS.stopChat, onclick: () => chat.stop.abort() }, 'Stop') : h('button', { className: 'main', tip: TIPS.sendChat }, 'Ask')))]].flat()
}

// --- vault ---
const drop = (kind, x, words) => act(async () => { if (!confirm(words)) return; state = await ask('DELETE', `/api/vault/${kind}/${x.id}`); toast('Removed'); draw(true) })
const vault = () => {
  const v = state.vault, inIt = v?.devices.filter(d => d.state === 'in') ?? []
  return [h('div', { className: 'stack' }, top('Vault', 'vault-use'), h('p', { className: 'soft' }, 'Credentials: tokens and keys your AI tools and scripts may use, each time with your permission in the tray app, without ever seeing them. This server only keeps them locked and can’t open them, so you add and change them in the tray app.')),
    !v ? h('section', { className: 'stack' }, h('h2', {}, 'There is no vault yet'), steps(['On a Windows PC with the tray app, connected to this server, right-click its icon by the clock.'], ['Choose ', b('Vault...'), ' and pick a passphrase.'], ['Write down the recovery code it shows.'], ['Add a token, and ask your AI tool to use it.']), h('div', {}, h('a', { href: '#howto/vault-start', tip: TIPS.steps }, 'All steps')))
    : h('div', { className: 'cols' },
      h('section', { className: 'stack' }, h('h2', {}, 'What is in it'), v.items.length === 0 ? h('p', { className: 'soft' }, 'Nothing yet. Add a credential in the tray app, under Vault.')
        : h('ul', { className: 'list' }, v.items.map(i => h('li', {}, h('div', { className: 'grow vault-item' }, h('div', { className: 'row' }, h('strong', {}, i.name), h('code', { className: 'chip' }, i.env)), h('span', {}, i.about || 'No description'),
          h('div', { className: 'row chips' }, i.only.length ? i.only.map(cmd => h('code', { className: 'chip soft' }, cmd)) : h('span', { className: 'soft small' }, 'Any command you allow'), h('span', { className: 'soft small' }, `Changed ${ago(i.changed)} on ${i.by}, ${i.used ? `last used ${ago(i.used)}` : 'not used yet'}.`))),
          h('button', { className: 'quiet danger', tip: TIPS.dropItem, ariaLabel: `Remove ${i.name}`, onclick: drop('items', i, `Delete ${i.name} for all your computers? This can’t be undone.`) }, 'Remove')))),
        h('p', {}, h('a', { href: '#activity', tip: TIPS.activity }, 'What they were used for'))),
      h('div', { className: 'stack wide' },
        h('section', { className: 'stack' }, h('h2', {}, 'Computers'), h('ul', { className: 'list' }, v.devices.map(d => h('li', {}, h('div', { className: 'grow' }, h('div', { className: 'row' }, h('strong', {}, d.name), d.state !== 'in' && h('span', { className: 'pill task-review' }, 'Pending')), h('span', { className: 'soft' }, d.state === 'in' ? `Let in ${ago(d.made)}` : 'Asks to be let in. Type its code on a computer that is in the vault')),
          h('button', { className: 'quiet danger', tip: TIPS.dropPc, ariaLabel: `Remove ${d.name}`, onclick: drop('devices', d, `${d.name} gets nothing from the vault any more. ${inIt.length === 1 && d.state === 'in' ? 'It is the only computer in it: without the recovery code or master password nobody can open the vault again. ' : ''}If it was lost or stolen, also replace the credentials themselves where you got them. Remove it?`) }, 'Remove')))) ),
        h('section', { className: 'stack' }, h('div', { className: 'pick' }, foldIn('vault back', 'locked-out', 'If you get locked out', TIPS.openPart), foldIn('vault over', 'start-over', 'Start over', TIPS.openPart)),
          opened.has('vault back') && [h('p', {}, `The recovery code opens the vault on any computer. ${v.hasMaster ? 'So does your master password.' : 'You can also set a master password: there is none yet.'} Both are looked after in the tray app, under Vault, Ways back in. This server knows neither.`),
          h('p', {}, h('a', { href: '#howto/vault-back', tip: TIPS.steps }, 'Get back in'))],
          opened.has('vault over') && [h('p', { className: 'soft' }, 'Deletes the vault with all that is in it, for all computers.'), h('div', {}, h('button', { className: 'quiet', tip: TIPS.dropVault, onclick: act(async () => { if (prompt('This deletes all credentials for all computers and can’t be undone. Type delete to go on.')?.trim().toLowerCase() !== 'delete') return; state = await ask('DELETE', '/api/vault'); toast('Deleted'); draw(true) }) }, 'Delete the vault'))])))]
}

// --- connect ---
const TRAY = 'https://github.com/cfdfireman/Claude-Live-Status/tree/main/tray'
const b = text => h('strong', {}, text)
const steps = (...all) => h('ol', { className: 'steps' }, all.map(s => h('li', {}, s)))
/** What was found on a computer but has to be connected there. */
const byHand = others => others.length > 0 && h('div', { className: 'stack' }, h('p', { className: 'soft' }, 'Also found there, to be connected by hand:'), h('ul', { className: 'plain' }, others.map(o => h('li', {}, b(o.name), o.why ? `: ${o.why}` : [' ', h('button', { className: 'quiet', tip: TIPS.handSteps, onclick: () => { local.tool = o.tool; opened.add('by-hand'); draw(true); $('#tool').scrollIntoView({ block: 'center' }); $('#tool').focus() } }, 'Show the steps')]))))
const asked = c => toast(`Asked ${c.name}. This takes a few seconds.`)
/** A tick stands for what is so on that computer. To change it, the program there is asked, and tells how it went. */
const setThere = (c, t, isTool) => act(async e => { const on = e.target.checked; if (!on && isTool && !confirm(`Take Emberjar out of ${t.name} on ${c.name}?`)) { e.target.checked = true; return } await ask('POST', '/api/setup', { id: c.id, ...switchOf(t.id, on) }); asked(c) })
const flips = (c, all, isTool) => h('div', { className: 'ticks' }, all.map(t => h('label', { className: 'check', tip: isTool ? TIPS.tick : t.id === 'docs' ? TIPS.noAsking : TIPS.first }, h('input', { type: 'checkbox', id: `t-${c.id}-${t.id}`, checked: t.on, disabled: c.isAsked, onchange: setThere(c, t, isTool) }), h('span', {}, t.name))))
/** Everything about one computer: its AI tools, what they get from here, and whether what is said there is kept. */
function machine(c) {
  const v = setupOf(c), k = keepOf(c), done = (c.setup?.done ?? []).filter(d => d.name !== 'Conversation history'), press = on => act(async () => { if (!on && !confirm(`Take Emberjar out of all AI tools on ${c.name}?`)) return; await ask('POST', '/api/setup', { id: c.id, ...allOf(v, on) }); asked(c) })
  return h('section', { className: 'pc machine', id: `m-${c.id}` }, h('div', { className: 'row' }, h('span', { className: `online-dot${c.online ? ' on' : ''}`, ariaHidden: 'true' }), h('h2', { className: 'grow' }, c.name), h('span', { className: 'soft', tip: c.online ? TIPS.reporter : TIPS.offline }, c.online ? `on, ${c.app}` : c.seen ? `offline, seen ${ago(c.seen)}` : 'offline')),
    v.why && h('p', { className: 'soft' }, v.why),
    v.tools.length > 0 && h('div', {}, h('h3', {}, 'AI tools connected here'), flips(c, v.tools, true)), byHand(v.others),
    v.switches.length > 0 && h('div', {}, h('h3', {}, 'What they do by themselves'), flips(c, v.switches, false)),
    !k.why && h('div', { className: 'row' }, h('label', { className: 'grow', htmlFor: `k-${c.id}` }, 'Keep conversations'), h('select', { id: `k-${c.id}`, tip: TIPS.keep, disabled: c.isAsked, onchange: setKeep(c) }, k.ways.map(w => h('option', { value: w, selected: w === k.now }, KEEPS[w])))),
    k.why && !v.why && h('p', { className: 'soft' }, `Conversations can’t be switched yet. ${k.why}`),
    done.some(d => !d.ok) && h('ul', { className: 'plain' }, done.filter(d => !d.ok).map(d => h('li', { className: 'bad' }, b(`${d.name}: `), d.word))),
    c.isAsked ? h('p', { className: 'soft', role: 'status' }, 'Being switched…') : done.length > 0 && done.every(d => d.ok) && h('p', { className: 'soft' }, 'Done. Start a new chat in these tools. In Codex, type /hooks once to allow docs without asking.'),
    h('div', { className: 'pick' }, !v.why && v.tools.length > 0 && (v.isAll ? h('span', { className: 'grow soft' }, '✓ Everything there is connected') : h('button', { id: `all-${c.id}`, className: 'main', tip: TIPS.setUp, disabled: c.isAsked, onclick: press(true) }, 'Connect everything')),
      v.tools.some(t => t.on) && h('button', { id: `none-${c.id}`, className: 'quiet', tip: TIPS.takeOut, disabled: c.isAsked, onclick: press(false) }, 'Disconnect all'),
      h('button', { id: `gone-${c.id}`, className: 'quiet danger', tip: TIPS.removePc, onclick: act(async () => { if (confirm(`Remove ${c.name}? It can no longer report until you pair it again.`)) await ask('DELETE', `/api/keys/${c.id}`) }) }, 'Remove')))
}
const addComputer = () => { const way = WAYS[local.way]; return h('section', { className: 'stack' }, h('h2', {}, 'Add a computer'),
  h('p', {}, 'Puts a small program on that computer. It shows on the Live page what the AI tools there are doing, and connects them with Emberjar. Choose one:'),
  h('div', { className: 'pick' }, Object.entries(WAYS).map(([k, w]) => h('button', { tip: w.what, ariaPressed: String(local.way === k), onclick: () => { local.way = k; draw(true) } }, w.name))),
  h('p', {}, way.what, ' ', b('Choose it when '), way.when),
  h('label', { className: 'check', tip: TIPS.all }, h('input', { type: 'checkbox', checked: local.all, onchange: () => { local.all = !local.all; local.code = null; draw(true) } }), h('span', {}, 'Also connect every AI tool found there, and switch on docs without asking')),
  steps('Press the button below. The line it makes is for one computer.', `On that computer, open ${way.where}, paste the line and press Enter.`, 'After a few seconds the computer shows on the Live page.'),
  local.code && local.code.until > Date.now() ? [copied(local.code.lines[local.way]), h('p', { className: 'soft' }, `Works once, for ${until(local.code.until)}. In the tray app's settings you can type the address ${local.code.at} and the code ${local.code.code} instead.`)] : null,
  h('div', {}, h('button', { tip: TIPS.makeLine, className: local.code ? '' : 'main', onclick: act(async () => { local.code = await ask('POST', '/api/code', { all: local.all }); draw(true) }) }, local.code ? 'Make a new line' : 'Make the install line'))) }
// Models on one's own computer have little room: they are offered the tools used most.
const LOCALS = ['lmstudio', 'jan', 'anythingllm', 'openwebui', 'openai']
const connectTool = () => { const tool = TOOLS[local.tool]; return h('section', { className: 'stack' },
  h('p', {}, 'For a tool that can’t be ticked above, or a computer without Emberjar’s program. It gives the tool this server’s address and a key, for all your projects on that computer.'),
  h('label', { className: 'field', tip: TIPS.whichTool }, h('span', {}, 'AI tool'), h('select', { id: 'tool', onchange: e => { local.tool = e.target.value; draw(true) } }, Object.entries(TOOLS).map(([k, t]) => h('option', { value: k, selected: local.tool === k }, t.name)))),
  h('p', { className: 'soft' }, reach(local.tool)),
  steps('Press “Make a key”. The text below then holds it.', `Copy the text. ${tool.about}`, `Start a new chat in ${local.tool === 'other' ? 'the tool' : tool.name} and ask: “Search the docs for how React handles form actions.” The search then shows on the Activity page.`),
  local.key ? h('p', { className: 'soft' }, 'The key shows only now. Copy it before you leave this page.') : h('div', {}, h('button', { className: 'main', tip: TIPS.makeKey, onclick: act(async () => { local.key = await ask('POST', '/api/keys', { role: 'tools', name: LOCALS.includes(local.tool) ? TOOLS[local.tool].name : 'AI tools', few: LOCALS.includes(local.tool) }); draw(true) }) }, 'Make a key')),
  copied(snippet(local.tool, `${local.key?.at ?? location.origin}/mcp`, local.key?.token ?? 'YOUR-KEY')),
  h('p', { className: 'soft' }, 'To take a key back, remove it under Settings.')) }
const connect = () => { const add = addComputer(), isNew = state.computers.length === 0
  return [h('div', { className: 'stack' }, top('Connect', 'which'), !isNew && h('p', { className: 'soft' }, 'Your computers, the AI tools on them, and what each may do with Emberjar.'), isNew && h('p', {}, 'Begin with a computer. The line below also connects every AI tool on it.')),
    isNew ? add : h('div', { className: 'cols' }, state.computers.map(machine)), h('div', { className: isNew ? 'stack' : 'cols' }, !isNew && add,
    h('section', { className: 'stack' }, h('div', { className: 'pick' }, foldIn('by-hand', 'by-hand', 'Connect one AI tool by hand', TIPS.byHand)), opened.has('by-hand') && connectTool())),
    h('p', { className: 'soft' }, 'More about it: ', h('a', { href: '#howto/which', tip: TIPS.help }, 'which part does what'), ', ', h('a', { href: '#howto/no-asking', tip: TIPS.help }, 'docs without asking'), ', ', h('a', { href: '#howto/tray-install', tip: TIPS.help }, 'the tray app'), '.')] }

// --- activity ---
/** All that is kept, once somebody asked for it, with what came since. */
const logNow = () => local.log ? [...state.log.filter(l => l.at > (local.log[0]?.at ?? 0)), ...local.log] : state.log
function wholeLog() {
  if (local.log || local.isAsking || state.logged <= state.log.length) return
  local.isAsking = true; ask('GET', '/api/activity').then(all => { local.log = all }, e => toast(e.message)).then(() => { local.isAsking = false; draw(true) })
}
/** Deleting stands behind a button of its own, away from what is used each day. */
const removal = (key, words, tip, label, work) => h('div', { className: 'stack' }, h('div', {}, foldIn(`delete ${key}`, `delete-${key}`, 'Delete…', TIPS.toDelete)), opened.has(`delete ${key}`) && h('div', { className: 'row' }, h('p', { className: 'soft' }, words), h('button', { className: 'quiet', tip, onclick: act(work) }, label)))
function lookList() {
  if (local.looked.trim() || local.by || local.isAllLooks) wholeLog()
  const all = togetherOf(lookBy(logOf(logNow(), local.kind), local.looked, local.by)), some = local.isAllLooks ? all : all.slice(0, FEW), isMore = all.length > FEW || !local.log && state.logged > state.log.length
  return h('div', { className: 'stack', id: 'looks' }, all.length === 0 && none(local.isAsking ? 'Looking…' : local.kind === 'web' && !state.settings.webLog ? 'These are not listed yet. Tick the box below.' : local.looked.trim() || local.by ? 'No lookup fits that.' : 'None of these yet.'),
    h('ul', { className: 'list' }, some.map(lookupRow)), isMore && h('div', {}, h('button', { id: 'all-looks', tip: TIPS.allLog, ariaExpanded: String(!!local.isAllLooks), onclick: () => { local.isAllLooks = !local.isAllLooks; draw(true) } }, local.isAllLooks ? 'Show fewer' : 'Show all')))
}
const activity = () => {
  const tools = [...new Set(logNow().map(l => whoOf(l).tool))].filter(Boolean).sort((a, b) => a.localeCompare(b)); if (local.by && !tools.includes(local.by)) tools.push(local.by)
  return [h('div', { className: 'stack' }, top('Lookups', 'activity'), h('p', { className: 'soft' }, 'What your AI tools asked Emberjar for, the newest first. Press one to see where it went and why.')),
  h('section', { className: 'stack' }, state.logged === 0 ? h('div', { className: 'empty' }, h('p', {}, 'No AI tool has looked anything up yet. To try it, ask a connected one: “Search the docs for how React handles form actions.”'), h('a', { href: '#connect', tip: TIPS.connect }, 'Connect an AI tool'))
    : [h('div', { className: 'row' }, h('input', { id: 'looked', className: 'grow', type: 'search', placeholder: 'Find a lookup', ariaLabel: 'Find a lookup', tip: TIPS.looked, value: local.looked, oninput: e => { local.looked = e.target.value; $('#looks').replaceWith(lookList()) } }),
        h('select', { id: 'by-tool', className: 'in', ariaLabel: 'Which AI tool', tip: TIPS.lookTool, onchange: e => { local.by = e.target.value; e.target.blur(); draw(true) } }, h('option', { value: '' }, 'All AI tools'), tools.map(t => h('option', { value: t, selected: t === local.by }, t)))),
      h('div', { className: 'pick' }, Object.entries(KINDS).map(([k, w]) => h('button', { id: `k-${k}`, tip: TIPS.kinds, ariaPressed: String(local.kind === k), onclick: () => { local.kind = k; draw(true) } }, w))), lookList()],
    h('label', { className: 'check', tip: TIPS.webLog }, h('input', { type: 'checkbox', id: 'webLog', checked: state.settings.webLog, onchange: act(async e => { const on = e.target.checked; if (on && !confirm('Your computers will then also send what their AI tools look up straight on the internet: the search words or address, and the reason the tool gave. Passwords and keys are taken out where they are recognized. Go on?')) { e.target.checked = false; return } state = await ask('PUT', '/api/settings', { webLog: on }); draw(true) }) }), 'Also list what they look up straight on the internet, past Emberjar'),
    state.logged > 0 && removal('looks', 'Takes all lookups off this list. Docs and conversations stay.', TIPS.clearLog, 'Delete the list', async () => { if (!confirm('Delete the whole list? This can’t be undone.')) return; state = await ask('DELETE', '/api/activity'); local.log = null; toast('Deleted'); draw(true) }))]
}

// --- the day's timeline ---
const today = () => new Date().toLocaleDateString('sv')
/** Asked for anew at most each quarter of a minute, as long as it is looked at. */
function dayOf(day) {
  const had = local.day
  if (had?.is === day && (had.busy || Date.now() - had.at < 15_000)) return
  local.day = { is: day, at: Date.now(), busy: true, view: had?.is === day ? had.view : null, days: had?.days ?? [] }
  const { from, to } = dayRange(day), mine = local.day
  ask('GET', `/api/timeline?from=${from}&to=${to}&ahead=${-new Date(from).getTimezoneOffset()}`).then(view => { Object.assign(mine, { busy: false, view, days: view.days }); if (local.day === mine) { before = ''; draw() } }, () => { mine.busy = false })
}
function timeline(d, isSmall) {
  const t = timelineOf(d)
  if (!t) return none('No AI tool has worked on this day, as far as this server knows.')
  const hour = at => new Date(at).toLocaleTimeString([], { hour: 'numeric' }), several = d.computers.length > 1
  return h('div', { className: `day${isSmall ? ' small' : ''}` },
    h('div', { className: 'row key' }, Object.entries(DID).map(([k, w]) => h('span', { className: k, tip: TIPS[`did_${k}`] }, w))),
    h('div', { className: 'hours', ariaHidden: 'true' }, t.ticks.map(x => h('span', { style: { left: `${x.x}%` } }, hour(x.at)))),
    t.rows.map(r => h('div', { className: 'did' }, h('div', { className: 'row' }, h('strong', {}, r.name), several && h('span', { className: 'soft' }, r.computer), h('span', { className: 'soft end', tip: TIPS.worked }, `${workedFor(r.worked)} at work`)),
      h('div', { className: 'spans', role: 'img', 'aria-label': `${r.name} on ${r.computer}: ${workedFor(r.worked)} at work, ${r.marks.length} stretches`, style: { '--lanes': String(r.lanes) } },
        t.ticks.map(x => h('i', { style: { left: `${x.x}%` } })), r.marks.map(m => h('b', { className: m.state, 'data-tip': stretchWords(m), style: { left: `${m.x}%`, width: `${m.wide}%`, '--lane': String(m.lane) } }))))))
}
const dayPage = () => { const day = local.dayAt ?? today(); dayOf(day); const { view, days } = local.day, all = [...new Set([...days, day, today()])].sort().reverse(), at = all.indexOf(day), isOpen = opened.has('stretches')
  const to = d => () => { local.dayAt = d === today() ? null : d; draw(true) }, list = view?.computers.flatMap(c => c.tools.flatMap(t => t.stretches.map(x => ({ ...x, name: t.name, computer: c.name })))).sort((a, b) => b.from - a.from) ?? []
  return h('section', { className: 'stack' }, top('Your day', 'day'), h('div', { className: 'row' }, h('div', { className: 'pick' },
    h('button', { id: 'day-before', tip: TIPS.dayBefore, ariaLabel: 'The day before', disabled: at >= all.length - 1, onclick: to(all[at + 1]) }, '←'),
    h('select', { id: 'day-pick', ariaLabel: 'Day', tip: TIPS.dayPick, onchange: e => to(e.target.value)() }, all.map(d => h('option', { value: d, selected: d === day }, d === today() ? 'Today' : new Date(dayRange(d).from).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })))),
    h('button', { id: 'day-after', tip: TIPS.dayAfter, ariaLabel: 'The day after', disabled: at <= 0, onclick: to(all[at - 1]) }, '→'))),
  !view ? none('Looking…') : timeline(view, false),
  list.length > 0 && h('details', { open: isOpen, ontoggle: e => { if (e.currentTarget.open) opened.add('stretches'); else opened.delete('stretches') } }, h('summary', { tip: TIPS.asList }, `As a list, ${list.length} ${list.length === 1 ? 'stretch' : 'stretches'}`), h('ul', { className: 'list tight' }, list.slice(0, 200).map(x => entry(`${x.name} on ${x.computer}`, stretchWords(x))), list.length > 200 && h('li', { className: 'soft' }, `And ${list.length - 200} more.`))),
  days.length > 0 && removal('days', 'Takes away what was worked on, of all days.', TIPS.clearDays, 'Delete the timeline', async () => { if (!confirm('Delete the whole timeline, of all days? This can’t be undone.')) return; await ask('DELETE', '/api/timeline'); local.day = null; toast('Deleted'); draw(true) })) }

// --- settings ---
const save = values => act(async () => { state = await ask('PUT', '/api/settings', values()); toast('Saved'); draw(true) })
const check = (label, id, on) => h('label', { className: 'check', tip: TIPS[id] }, h('input', { type: 'checkbox', id, checked: on }), label)
const how = w => h('p', { className: w.look }, w.text)
const typed = id => $('#' + id)?.value.trim() ? { [id]: $('#' + id).value.trim() } : {}
/** Forms with something typed that is not saved yet, by id, with what to call them. */
const edited = new Map()
const SAVES = { address: 'the address', reads: 'what may be read', models: 'your models', messages: 'messages to your phone', https: 'https', limits: 'spending limits' }
/** A form that is saved by its button, and says so while something in it is not. */
const saved = (id, values, ...kids) => h('form', { id: `f-${id}`, className: `stack saves${edited.has(id) ? ' edited' : ''}`, onsubmit: act(async () => { state = await ask('PUT', '/api/settings', values()); edited.delete(id); local.provider = local.meaning = local.phone = undefined; local.chats = null; toast('Saved'); draw(true) }) }, kids)
const saver = (...more) => h('div', { className: 'pick' }, h('button', { tip: TIPS.save }, 'Save'), more, h('span', { className: 'soft unsaved', role: 'status' }, 'Not saved yet'))
const noteEdit = e => { const f = e.target.closest?.('form.saves'), id = f?.id.slice(2); if (f) { edited.set(id, SAVES[id]); f.classList.add('edited') } }
for (const kind of ['input', 'change']) $('#main').addEventListener(kind, noteEdit)
addEventListener('beforeunload', e => { if (edited.size) e.preventDefault() })
/** One line that tells how it stands, and opens to change it. */
const folded = (key, title, status, help, ...kids) => { const isOpen = opened.has(`part ${key}`)
  return h('section', { className: 'part' }, h('h3', {}, h('button', { id: `o-${key}`, type: 'button', className: 'line', tip: TIPS.openPart, ariaExpanded: String(isOpen), onclick: () => { if (!opened.delete(`part ${key}`)) opened.add(`part ${key}`); draw(true) } }, h('span', { className: 'title' }, title), h('span', { className: status.look }, status.text.split('. ')[0].replace(/\.$/, '')))),
    isOpen && h('div', { className: 'whole stack' }, h('div', { className: 'row' }, h('div', { className: 'grow' }, how(status)), h('a', { href: `#howto/${help}`, tip: TIPS.help }, 'How to')), kids)) }
const ALERT_ON = { waiting: 'A tool waits for you', done: 'A tool is done', stuck: 'A tool seems stuck or stopped with an error', spend: 'Spending goes over a limit set under Costs', tasks: 'A task is stuck or waits for review' }
/** The services that can bring a message to a phone: what to call them, a word about each, and its fields. */
const SERVICES = {
  ntfy: ['ntfy, no account needed', 'The free app ntfy, for iPhone and Android. Also with an ntfy server of your own.', (c, secret) => [
    field('Address of your ntfy topic', 'alertUrl', { tip: TIPS.alertUrl, value: c.alertUrl, placeholder: 'https://ntfy.sh/a-name-nobody-can-guess' }),
    h('div', {}, h('button', { type: 'button', className: 'quiet', tip: TIPS.guess, onclick: e => { $('#alertUrl').value = `https://ntfy.sh/emberjar-${[...crypto.getRandomValues(new Uint8Array(12))].map(b => b.toString(36).padStart(2, '0')).join('')}`; noteEdit(e) } }, 'Make one up for me')),
    field('Access token, if the topic needs one', 'alertToken', secret('alertToken', c.alertToken))]],
  telegram: ['Telegram', 'Free, for iPhone and Android. You make a bot of your own in Telegram, which takes about two minutes.', (c, secret) => [
    field('Token of your bot, from @BotFather', 'telegramToken', secret('telegramToken', c.telegramToken)),
    field('Chat it writes to', 'telegramChat', { tip: TIPS.telegramChat, value: c.telegramChat, placeholder: 'Press the button below' }),
    h('div', { className: 'pick' }, h('button', { id: 'find-chat', type: 'button', className: 'quiet', tip: TIPS.findChat, onclick: act(findChat) }, 'Find my chat'), (local.chats ?? []).map(x => h('button', { type: 'button', tip: TIPS.pickChat, onclick: e => { $('#telegramChat').value = x.id; noteEdit(e) } }, x.name))),
    local.chats?.length === 0 && h('p', { className: 'soft' }, 'Nobody has written to your bot yet. Open it in Telegram, press Start, and press Find my chat again.')]],
  discord: ['Discord', 'Free, for iPhone and Android. It writes into a channel of a Discord server of your own.', (c, secret) => [field('Address of the webhook', 'discordHook', secret('discordHook', c.discordHook))]],
  gotify: ['Gotify, on a server of yours', 'Free, and nothing leaves your network. Its app is for Android only.', (c, secret) => [
    field('Address of your Gotify server', 'gotifyUrl', { tip: TIPS.gotifyUrl, value: c.gotifyUrl, placeholder: 'http://192.168.1.20:8080' }), field('Token of an app you made there', 'gotifyToken', secret('gotifyToken', c.gotifyToken))]],
}
async function findChat() {
  const token = typed('telegramToken')
  if (token.telegramToken) state = await ask('PUT', '/api/settings', { alertBy: 'telegram', ...token })
  local.chats = (await ask('POST', '/api/alerts/chats', {})).chats; draw(true)
  const box = $('#telegramChat'); if (local.chats.length === 1 && box) { box.value = local.chats[0].id; box.dispatchEvent(new Event('input', { bubbles: true })); toast(`Found ${local.chats[0].name}. Press Save`) }
}
function phone(c, secret) {
  const by = Object.hasOwn(SERVICES, local.phone ?? c.alertBy) ? local.phone ?? c.alertBy : '', [, about, fields] = SERVICES[by] ?? [], told = Object.entries(ALERT_ON).filter(([k]) => c.costs || k !== 'spend')
  const given = () => Object.fromEntries(['alertUrl', 'telegramChat', 'gotifyUrl'].filter(id => $('#' + id)).map(id => [id, $('#' + id).value.trim()]))
  // What can't be chosen now stays as it was.
  const chosen = () => [...told.filter(([k]) => $(`#on-${k}`).checked).map(([k]) => k), ...c.alertOn.filter(k => !told.some(([id]) => id === k))]
  return folded('messages', 'Messages to your phone', alertWords(state.alerts), 'alerts', saved('messages', () => ({ alertBy: by, ...given(), ...Object.assign({}, ...['alertToken', 'telegramToken', 'discordHook', 'gotifyToken'].map(typed)), alertOn: chosen(), alertWords: $('#alertWords').checked, alertAfter: Number($('#alertAfter').value) || 0 }),
    h('div', { className: 'field', tip: TIPS.alertBy }, h('label', { htmlFor: 'alertBy' }, 'Send them through'), h('select', { id: 'alertBy', onchange: e => { local.phone = e.target.value; e.target.blur(); draw(true) } }, [...Object.entries(SERVICES).map(([k, [w]]) => [k, w]), ['', 'Nothing, messages are off']].map(([k, w]) => h('option', { value: k, selected: k === by }, w)))),
    about && h('p', { className: 'soft' }, about), fields?.(c, secret),
    h('div', { role: 'group', ariaLabel: 'Tell me when' }, h('strong', {}, 'Tell me when'), told.map(([k, w]) => h('label', { className: 'check', tip: TIPS[`on_${k}`] }, h('input', { type: 'checkbox', id: `on-${k}`, checked: c.alertOn.includes(k) }), w))),
    field('Tell that a tool is done only after so many minutes of work', 'alertAfter', { tip: TIPS.alertAfter, type: 'number', min: 0, max: 1440, value: String(c.alertAfter) }),
    check('Also send the titles of tasks and projects', 'alertWords', c.alertWords),
    saver(state.alerts.state !== 'off' && by === c.alertBy && h('button', { type: 'button', tip: TIPS.alertTest, onclick: act(async () => { state = await ask('POST', '/api/alerts/test', {}); toast('Sent. It should be on your phone now'); draw(true) }) }, 'Send a trial message'))))
}
function secureWay(c, secret) {
  const v = state.https, chosen = local.provider ?? c.httpsProvider, pick = e => { local.provider = e.target.value; draw(true) }
  return folded('https', 'Encrypted connection (https)', state.isSecure ? { look: 'good', text: 'On, with the certificate files you gave this server.' } : httpsWords(v), 'https', saved('https', () => ({ httpsProvider: chosen, ...(chosen && { httpsName: $('#httpsName').value.trim(), ...typed('httpsToken'), httpsAgreed: $('#httpsAgreed').checked }), onlyHttps: Boolean(chosen && $('#onlyHttps')?.checked) }),
    v.at && h('p', {}, 'Open this page as ', h('a', { href: v.at, tip: TIPS.httpsAt }, v.at), '. The old address goes on working.'),
    !state.isSecure && [h('div', { className: 'field', tip: TIPS.httpsProvider }, h('label', { htmlFor: 'httpsProvider' }, 'Where your name is'), h('select', { id: 'httpsProvider', onchange: pick }, [['', 'Nowhere, leave https off'], ['duckdns', 'DuckDNS, a free name'], ['cloudflare', 'Cloudflare, a domain of your own']].map(([k, w]) => h('option', { value: k, selected: k === chosen }, w)))),
      chosen && [field('Name for this server', 'httpsName', { tip: TIPS.httpsName, value: c.httpsName, placeholder: chosen === 'duckdns' ? 'my-hub.duckdns.org' : 'hub.example.com' }), field(chosen === 'duckdns' ? 'DuckDNS token' : 'Cloudflare API token', 'httpsToken', secret('httpsToken', c.httpsToken)),
        h('label', { className: 'check', tip: TIPS.httpsAgreed }, h('input', { type: 'checkbox', id: 'httpsAgreed', checked: c.httpsAgreed }), h('span', {}, 'I accept the ', h('a', { href: 'https://letsencrypt.org/repository/', target: '_blank', rel: 'noreferrer' }, 'terms of Let’s Encrypt'), ', which gives out the certificate')),
        v.state === 'ready' && check('Only by https, turn the old address away', 'onlyHttps', c.onlyHttps)],
      saver()]))
}
function safekeeping() {
  const { staged, previous } = state.backup, when = at => new Date(at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
  return folded('backup', 'Backup and restore', staged ? { look: 'bad', text: 'A backup is ready to be restored.' } : { look: 'soft', text: 'Download one, or put one back.' }, 'backup',
    h('p', { className: 'soft' }, 'One file with your history, costs, timeline, skills, settings, keys and the locked vault. Without a password, whoever gets it can read all but the vault and use your keys. A lost password can’t be brought back.'),
    h('form', { className: 'stack', onsubmit: act(async () => {
      const password = $('#lock').value
      if (password !== $('#lock2').value) throw new Error('The two passwords are not the same.')
      if (!password && !confirm('Make a backup without a password? Whoever gets the file can read your history and use your keys.')) return
      toast('Making the backup. This can take a while'); const { at, name } = await ask('POST', '/api/backup', { password, withDocs: $('#withDocs').checked })
      const a = h('a', { href: at, download: name }); document.body.append(a); a.click(); a.remove(); $('#lock').value = $('#lock2').value = ''; toast('The download has begun')
    }) }, field('Password for the file', 'lock', { tip: TIPS.lock, type: 'password', autocomplete: 'new-password' }), field('The same password again', 'lock2', { tip: TIPS.lock, type: 'password', autocomplete: 'new-password' }), h('label', { className: 'check', tip: TIPS.withDocs }, h('input', { type: 'checkbox', id: 'withDocs' }), 'With the text of the docs too, which makes it much larger'), h('div', {}, h('button', { tip: TIPS.backup }, 'Download a backup'))),
    staged ? h('div', { className: 'hit' }, h('strong', {}, `A backup of ${when(staged.at)} is ready to be restored`), h('p', {}, `Made by version ${staged.version}, ${amount(staged.bytes)}. It takes the place of all that is here now, keys and paired computers too. What is here now stays on this server’s disk until the next restore.`),
      h('div', { className: 'pick' }, h('button', { className: 'main', tip: TIPS.restoreNow, onclick: act(async () => { if (!confirm('Replace all that is on this server with the backup? This server starts anew. Keys and computers are then as they were at the time of the backup, so you may have to sign in with a key from then.')) return; const { byHand } = await ask('POST', '/api/restore/start', {}); toast(byHand ? 'Now stop and start this server by hand: it was not set up by the installer' : 'This server starts anew with the backup') }) }, 'Restore it now'), h('button', { tip: TIPS.restoreDrop, onclick: act(async () => { state = await ask('DELETE', '/api/restore'); draw(true) }) }, 'Leave it')))
    : h('form', { className: 'stack', onsubmit: act(async () => { const f = $('#from').files[0]; if (!f) throw new Error('Choose the file first.'); toast('Reading the backup. Nothing is replaced yet'); state = await ask('POST', '/api/restore', f, { 'emberjar-password': encodeURIComponent($('#unlock').value) }); toast('The backup is good'); draw(true) }) },
      h('strong', {}, 'Restore'), h('div', { className: 'field', tip: TIPS.restoreFile }, h('label', { htmlFor: 'from' }, 'Backup file'), h('input', { id: 'from', type: 'file', accept: '.gz,.enc' })), field('Its password, if it has one', 'unlock', { tip: TIPS.unlock, type: 'password', autocomplete: 'off' }), h('div', {}, h('button', { tip: TIPS.restore }, 'Read it in'))),
    previous && h('p', { className: 'soft' }, `What was here before the restore of ${when(previous)} is still on this server’s disk.`))
}
/** A key for an AI tool: what it is offered counts at once. */
const keyRow = k => h('li', {}, h('div', { className: 'grow' }, h('strong', {}, k.name), h('span', { className: 'soft' }, k.seen ? `used ${ago(k.seen)}` : 'not used since this server started')),
  k.role === 'tools' && h('select', { id: `few-${k.id}`, ariaLabel: `What ${k.name} is offered`, tip: TIPS.fewTools, onchange: act(async e => { const few = e.target.value === 'few'; e.target.blur(); state = await ask('PATCH', `/api/keys/${k.id}`, { few }); toast(few ? 'It is offered the main abilities now' : 'It is offered all abilities now'); draw(true) }) }, h('option', { value: 'all', selected: !k.few }, 'All abilities'), h('option', { value: 'few', selected: k.few }, 'Main abilities')),
  h('button', { className: 'quiet', tip: TIPS.removeKey, ariaLabel: `Remove the key ${k.name}`, onclick: act(async () => { if (confirm(`Take away the key ${k.name}? What uses it stops working.`)) await ask('DELETE', `/api/keys/${k.id}`) }) }, 'Remove'))
const keyPart = () => { const { own, groups } = keyGroups(state.keys, state.computers), n = state.keys.length
  return folded('keys', 'Keys', { look: 'soft', text: `${n} key${n === 1 ? '' : 's'}. Each lets one browser or AI tool in.` }, 'keys', h('strong', {}, 'For signing in'), h('ul', { className: 'list tight' }, own.map(keyRow)),
    groups.length > 0 && h('p', { className: 'soft' }, h('strong', {}, 'For AI tools. '), 'A tool is offered all that this server can do, or only the main abilities: docs, conversations, skills, notes and handoffs. Fewer suit small models. A change counts at once.'),
    groups.map(g => h('div', { className: 'stack' }, h('div', {}, foldIn(`keys ${g.id}`, `g-${g.id}`, `${g.name}, ${g.keys.length} key${g.keys.length === 1 ? '' : 's'}`, TIPS.keyGroup)), opened.has(`keys ${g.id}`) && h('ul', { className: 'list tight' }, g.keys.map(keyRow))))) }
/** One address and key for all that one's own models do here. Whoever searches by meaning elsewhere keeps the fields for it. */
function ownModels(c, secret) {
  if (c.modelUrls.length) lookModels()
  const m = meaningOf(c, local.models?.embeds), way = local.meaning ?? m.now
  return saved('models', () => { local.models = null; return { modelUrls: $('#modelUrls').value.split(/[\s,]+/).filter(Boolean), ...typed('modelKey'), ...(way === 'other' ? { embedUrl: $('#embedUrl').value.trim(), embedModel: $('#embedModel').value.trim(), ...typed('embedKey') } : way !== m.now && meaningFrom(way)) } },
    h('p', { className: 'soft' }, 'Ollama, LM Studio or another server that speaks the OpenAI way, on a computer in your network. For the page ', h('a', { href: '#ask', tip: TIPS.ask }, 'Ask'), ', for programs that can’t use MCP, and to search by meaning.'),
    h('div', { className: 'pair' }, field('Addresses', 'modelUrls', { tip: TIPS.modelUrls, value: c.modelUrls.join(', '), placeholder: 'http://192.168.1.20:11434' }), field('Key, if they need one', 'modelKey', secret('modelKey', c.modelKey))),
    h('div', { className: 'field', tip: TIPS.meaning }, h('label', { htmlFor: 'meaning' }, 'Search docs by meaning with'), h('select', { id: 'meaning', onchange: e => { local.meaning = e.target.value; e.target.blur(); draw(true) } }, m.ways.map(([k, w]) => h('option', { value: k, selected: k === way }, w)))),
    h('p', { className: 'soft' }, 'Finds passages that use other words than you do. ', c.modelUrls.length > 0 && !local.models?.isNew && m.ways.length === 2 && 'No such model was found at your addresses. One is nomic-embed-text. ', 'After a change, docs you already have are read again, one after the other.'),
    way === 'other' && [field('Address', 'embedUrl', { tip: TIPS.embedUrl, value: c.embedUrl, placeholder: 'http://192.168.1.20:11434/v1' }), field('Model', 'embedModel', { tip: TIPS.embedModel, value: c.embedModel, placeholder: 'nomic-embed-text:latest' }), field('Its own key, if it needs one', 'embedKey', secret('embedKey', c.embedKey))], saver())
}
function settings() {
  const c = state.settings, secret = (id, isSet) => ({ id, tip: TIPS[id], type: 'password', autocomplete: 'off', placeholder: isSet ? 'Set. Type to replace it' : 'None' })
  const group = (id, ...kids) => h('section', { className: 'setting', id: `t-${id}`, tabIndex: -1 }, h('h2', {}, GROUPS[id]), h('div', { className: 'stack' }, kids))
  // Short fields that belong together stand side by side where there is room.
  const pair = (...two) => h('div', { className: 'pair' }, two)
  return [h('div', { className: 'stack' }, top('Settings', 'update'), h('div', { className: 'row' }, h('nav', { className: 'pick grow', ariaLabel: 'Parts of the settings' }, Object.entries(GROUPS).map(([id, name]) => h('a', { href: `#settings/${id}`, tip: TIPS.group, onclick: () => setTimeout(goal) }, name))), h('button', { id: 'sign-out', tip: TIPS.signOut, onclick: act(async () => { await ask('POST', '/api/logout', {}); signIn() }) }, 'Sign out'))),
    group('general', h('p', {}, `Version ${state.version}. ${state.update.word || 'Not looked yet'}${state.update.at ? `, ${ago(state.update.at)}` : ''}.`), !state.update.isPossible && h('p', { className: 'soft' }, 'This server was not set up by the installer, so it does not update itself.'),
      h('div', { className: 'row' }, h('label', { className: 'check grow', tip: TIPS.autoUpdate }, h('input', { type: 'checkbox', id: 'autoUpdate', checked: c.autoUpdate, onchange: e => save(() => ({ autoUpdate: e.target.checked }))(e) }), 'Update automatically'), h('button', { tip: TIPS.check, disabled: state.update.busy, onclick: act(async () => { await ask('POST', '/api/update', {}); toast('Looking for a newer version') }) }, state.update.busy ? 'Working...' : 'Check now')),
      saved('address', () => ({ publicUrl: $('#publicUrl').value.trim() }), field('Address of this server, for install lines and AI tools', 'publicUrl', { tip: TIPS.publicUrl, value: c.publicUrl, placeholder: location.origin }), saver()), h('div', { className: 'stack', id: 't-count' }, costSwitch())),
    group('docs', saved('reads', () => ({ allowedHosts: $('#allowedHosts').value.split(/[\s,]+/).filter(Boolean), onlyAllowed: $('#onlyAllowed').checked, autoAdd: $('#autoAdd').checked, ...typed('githubToken') }),
      check('Add missing docs by itself, when an agent looks for a library or a prompt names one its project uses', 'autoAdd', c.autoAdd), pair(field('Hosts to allow', 'allowedHosts', { tip: TIPS.allowedHosts, value: c.allowedHosts.join(', '), placeholder: 'wiki.lan, *.example.com' }), field('GitHub token, for private repositories', 'githubToken', secret('githubToken', c.githubToken))),
      h('p', { className: 'soft' }, 'Addresses in your own network are off limits unless you name them under Hosts.'), check('Read only from these hosts', 'onlyAllowed', c.onlyAllowed), saver())),
    group('models', ownModels(c, secret)), group('messages', phone(c, secret)), group('safety', secureWay(c, secret), safekeeping(), keyPart())]
}

// --- how-to ---
const goTo = link => link.startsWith('#howto/') ? TIPS.steps : TIPS[link.slice(1).split('/')[0]]
const rich = words => pieces(words).map(p => p.code ? h('code', {}, p.code) : p.label ? b(p.label) : !p.link ? p.text
  : p.link[0] === '#' ? h('a', { href: p.link, tip: goTo(p.link) }, p.text) : h('a', { href: p.link, target: '_blank', rel: 'noreferrer', tip: `Opens ${new URL(p.link).host} in a new tab` }, p.text))
const said = x => typeof x === 'string' ? rich(x) : copied(x.code, x.where)
/** Steps in order. A line to copy belongs to the step before it. */
const inOrder = all => { const items = []; for (const x of all) if (typeof x === 'string' || items.length === 0) items.push([said(x)]); else items.at(-1).push(said(x)); return h('ol', { className: 'steps' }, items.map(i => h('li', {}, i))) }
const table = ([heads, ...rows]) => h('table', { className: 'means' }, h('thead', {}, h('tr', {}, heads.map(t => h('th', { scope: 'col' }, t)))), h('tbody', {}, rows.map(([first, ...rest]) => h('tr', {}, h('th', { scope: 'row' }, rich(first)), rest.map(c => h('td', {}, rich(c)))))))
const slug = title => title.toLowerCase().replace(/[^a-z]+/g, '-')
const howto = () => { const groups = findTasks(HOWTO, local.task), isOne = local.task.trim() !== '' && groups.flatMap(g => g.items).length === 1
  return [h('div', { className: 'stack' }, h('h1', {}, 'How-to'), h('p', {}, 'Every task on this server and in the tray app, step by step. Press a task to open its steps.'),
    field('Find a task', 'task', { tip: TIPS.find, type: 'search', placeholder: 'private repository, island, https...', value: local.task, oninput: e => { local.task = e.target.value; draw(true) } })),
  h('div', { className: 'guide' }, h('ul', { className: 'toc' }, groups.map(g => h('li', {}, h('a', { href: `#howto/${slug(g.title)}`, tip: `Goes to ${g.items.length} ${g.items.length === 1 ? 'task' : 'tasks'}` }, g.title)))),
    h('div', { className: 'tasks' }, groups.length === 0 && h('p', {}, 'No task has all these words. Try fewer.'), groups.map(g => h('section', { id: `t-${slug(g.title)}` }, h('h2', {}, g.title), g.items.map(i => h('details', { id: `t-${i.id}`, open: isOne || opened.has(`task ${i.id}`), ontoggle: e => { if (e.currentTarget.open) opened.add(`task ${i.id}`); else opened.delete(`task ${i.id}`) } },
      h('summary', { tip: TIPS.task }, i.title), h('div', { className: 'stack' }, i.about && h('p', {}, rich(i.about)), inOrder(i.steps), i.table && table(i.table), i.more && h('div', { className: 'more' }, i.more.map(x => typeof x === 'string' ? h('p', {}, rich(x)) : said(x))))))))))] }
/** `#howto/add-docs` opens that task and goes there. */
function goal() { const to = location.hash.split('/')[1], id = MOVED[to] ?? to, node = id && document.getElementById(`t-${id}`); if (!node) return; if (node instanceof HTMLDetailsElement) { node.open = true; opened.add(`task ${id}`) } node.scrollIntoView(); (node.querySelector('summary') ?? node).focus({ preventScroll: true }) }

// --- about ---
const isDark = matchMedia('(prefers-color-scheme: dark)')
const picture = p => h('a', { className: 'shot', href: `/shots/${p.shot}${isDark.matches && !p.isTray ? '-dark' : ''}.webp`, target: '_blank', tip: TIPS.shot }, h('picture', {}, !p.isTray && h('source', { srcset: `/shots/${p.shot}-dark.webp`, media: '(prefers-color-scheme: dark)' }), h('img', { src: `/shots/${p.shot}.webp`, alt: p.alt, width: p.size[0], height: p.size[1] })))
const points = all => h('ul', { className: 'points' }, all.map(x => h('li', {}, rich(x))))
/** The first points, and the others behind a button. */
const brief = (id, all, n = 2) => [points(all.slice(0, n)), all.length > n && h('div', {}, foldIn(`about ${id}`, `more-${id}`, 'More', TIPS.openPart)), opened.has(`about ${id}`) && points(all.slice(n))]
const about = () => [h('div', { className: 'stack' }, h('h1', {}, 'About Emberjar'), h('p', { className: 'lead' }, ABOUT.lead), h('p', { className: 'soft' }, `This server runs version ${state.version}. The pictures show made-up work. Press one to see it in full.`)),
  h('div', { className: 'tiles' }, ABOUT.parts.map(p => h('section', { className: `stack${p.isTray ? ' tall' : ''}` }, picture(p), h('h2', {}, p.title), brief(p.shot, p.points), h('p', { className: 'row' }, h('a', { href: `#howto/${p.how}`, tip: TIPS.steps }, 'How to do it'), p.isTray ? h('a', { href: p.page, target: '_blank', rel: 'noreferrer', tip: TIPS.trayLink }, 'See it on GitHub') : h('a', { href: p.page, tip: TIPS.showMe }, 'Open the page'))))),
  h('div', { className: 'cols' }, [['privacy', ABOUT.privacy], ['limits', ABOUT.limits]].map(([id, x]) => h('section', { className: 'stack' }, h('h2', {}, x.title), brief(id, x.points, 3))),
    h('section', { className: 'stack' }, h('h2', {}, ABOUT.tools.title), h('p', {}, `${ABOUT.tools.rows.length} functions, from searching docs to taking over work.`), h('div', {}, foldIn('about tools', 'more-tools', 'Show them all', TIPS.openPart)), opened.has('about tools') && table([['Function', 'What it is for'], ...ABOUT.tools.rows.map(([name, words]) => [`\`${name}\``, words])])),
    h('section', { className: 'stack' }, h('h2', {}, 'Links'), h('ul', { className: 'plain' }, ABOUT.links.map(([words, link]) => h('li', {}, rich(`[${words}](${link})`)))), h('p', { className: 'soft' }, 'Free and open source, under the MIT license.')))]

// --- all of it ---
const PAGES = { live, docs, history, tasks, ask: asking, skills, day: dayPage, costs, vault, connect, activity, settings, howto, about }
const placeNow = () => placeOf(location.hash, state.settings.modelUrls.length > 0, state.settings.costs)
/** The links of a menu, made anew only when others are needed, so that the focus stays on the one that was pressed. */
function links(nav, all) {
  const is = all.map(l => `${l.href}:${l.name}:${l.badge?.kind ?? ''}:${l.badge?.count ?? ''}`).join(' ')
  if (nav.dataset.is !== is) { nav.dataset.is = is; nav.replaceChildren(...all.map(l => h('a', { href: l.href, tip: TIPS[l.tip] }, l.name, l.badge && h('span', { className: `nav-badge b-${l.badge.kind}`, ariaLabel: `${l.badge.count}` }, String(l.badge.count))))) }
  all.forEach((l, i) => { const a = nav.children[i], was = a.getAttribute('aria-current'); if (l.on) a.setAttribute('aria-current', l.on); else a.removeAttribute('aria-current'); if (l.on && !was) a.scrollIntoView({ block: 'nearest', inline: 'nearest' }) })
}
function drawMenu({ menu, tabs }) {
  const badges = navBadges(state)
  links($('#menu'), menu.map(m => ({ href: '#' + m.to, name: m.name, tip: m.tip, badge: badges[m.to] ?? null, on: m.isOn && (tabs.length ? 'true' : 'page') })))
  const on = menu.find(m => m.isOn).name
  // On a narrow screen the button stands for the menu, and tells where one is.
  $('#more span').textContent = on; $('#more').ariaLabel = `Menu: ${on}`
  $('#tabs').hidden = tabs.length === 0; $('#tabs').ariaLabel = on
  links($('#tabs'), tabs.map(t => ({ href: '#' + t.id, name: t.name, tip: t.id, on: t.isOn && 'page' })))
}
// --- theme switcher: system, light or dark ---
const THEMES = [['system', 'Auto'], ['light', 'Light'], ['dark', 'Dark']]
let themeMode = 'system'
try { const kept = localStorage.getItem('emberjar-theme'); if (THEMES.some(([k]) => k === kept)) themeMode = kept } catch { /* private mode */ }
function applyTheme(next) {
  themeMode = next
  if (next === 'system') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = next
  try { localStorage.setItem('emberjar-theme', next) } catch { /* ignore */ }
  const btn = $('#theme'), label = THEMES.find(([k]) => k === next)[1]
  if (btn) { btn.textContent = next === 'dark' ? '☾ Dark' : next === 'light' ? '☀ Light' : '◐ Auto'; btn.ariaLabel = `Colors: ${label}` }
}
$('#theme')?.addEventListener('click', () => applyTheme(THEMES[(THEMES.findIndex(([k]) => k === themeMode) + 1) % THEMES.length][0]))
applyTheme(themeMode)
const more = $('#more')
function unfold(isOpen) { more.ariaExpanded = String(isOpen) }
more.addEventListener('click', () => { hideTip(); unfold(more.ariaExpanded !== 'true') })
// It closes after a choice, by Escape, by a press beside it and when the keyboard goes on to the page.
$('#menu').addEventListener('click', e => { if (e.target.closest('a') && more.ariaExpanded === 'true') { unfold(false); more.focus({ preventScroll: true }) } })
addEventListener('keydown', e => { if (e.key === 'Escape' && more.ariaExpanded === 'true') { unfold(false); more.focus({ preventScroll: true }) } })
addEventListener('pointerdown', e => { if (!e.target.closest?.('#more, #menu')) unfold(false) })
addEventListener('focusin', e => { if (!e.target.closest?.('#more, #menu')) unfold(false) })
let drawn = '', isPressed = false
// A button that is being pressed must not be replaced under the finger.
addEventListener('pointerdown', () => { isPressed = true })
for (const end of ['pointerup', 'pointercancel']) addEventListener(end, () => setTimeout(() => { isPressed = false; if (state) draw() }))
/** Drawn anew when something changed. What is typed, and where the cursor stands, stays; an open list or a chosen file is waited for. */
function draw(isAsked = false) {
  const main = $('#main'), place = placeNow(), at = place.page, isOther = at !== page
  drawMenu(place)
  const waiting = state.computers.filter(c => c.online).flatMap(c => c.tools).filter(t => t.state === 'waiting').length
  document.title = `${waiting ? `(${waiting}) ` : ''}Emberjar`
  if (!isAsked && !isOther && (main.contains(document.activeElement) && document.activeElement.matches('select') || [...main.querySelectorAll('input[type=file]')].some(i => i.files.length))) return
  const now = JSON.stringify([at, state, Math.floor(Date.now() / 60_000)])
  if (!isAsked && (now === before || isPressed && !isOther)) return
  before = now; page = at
  const next = [PAGES[at]()].flat().filter(Boolean), looks = next.map(n => n.outerHTML).join('') + [...state.computers, ...state.docs, ...state.keys].map(x => x.id)
  if (!isAsked && !isOther && looks === drawn) return
  drawn = looks
  const kept = isOther ? [] : [...main.querySelectorAll('input[id]:not([type=checkbox]):not([type=file]), textarea[id]')].filter(i => i.type === 'search' || !isAsked && i.value !== i.defaultValue).map(i => [i.id, i.value])
  const typing = !isOther && main.contains(document.activeElement) && document.activeElement.matches('input[id], textarea[id]') ? document.activeElement : null, spot = typing?.selectionStart, spotEnd = typing?.selectionEnd
  const focus = document.activeElement?.textContent, focusId = document.activeElement?.id, had = main.contains(document.activeElement)
  // What is not saved yet stays too, whatever kind of field it is in.
  const held = isOther ? [] : [...main.querySelectorAll('form.saves :is(input, select)[id]')].filter(i => edited.has(i.closest('form').id.slice(2))).map(i => [i.id, i.value, i.checked])
  main.replaceChildren(...next)
  for (const [id, v] of kept) if ($('#' + id)) $('#' + id).value = v
  for (const [id, v, isOn] of held) if ($('#' + id)) Object.assign($('#' + id), { value: v, checked: isOn })
  if (typing && $('#' + typing.id)) { const i = $('#' + typing.id); i.focus({ preventScroll: true }); if (spot != null) i.setSelectionRange(spot, spotEnd) }
  if (had && !isOther && focusId && $('#' + CSS.escape(focusId))) $('#' + CSS.escape(focusId)).focus({ preventScroll: true })
  else if (had && !isOther) [...main.querySelectorAll('button')].find(b => b.textContent === focus)?.focus({ preventScroll: true })
  keepTip()
  if (isOther) { scrollTo(0, 0); if (['howto', 'settings'].includes(at)) goal(); if (at === 'docs' && !local.presets) ask('GET', '/api/presets').then(p => { local.presets = p; if (page === 'docs') { $('#presets')?.replaceWith(browseList()); $('#offers')?.replaceWith(offerList()) } }, () => {}) }
}
let events = null
function signIn() { edited.clear(); events?.close(); events = null; state = null; $('#hub').hidden = true; $('#login').hidden = false; $('#key').focus() }
async function open() {
  state = await ask('GET', '/api/state')
  $('#login').hidden = true; $('#hub').hidden = false; page = ''; draw()
  events?.close()
  events = new EventSource('/api/events')
  events.onmessage = e => { state = JSON.parse(e.data); $('#lost').hidden = true; draw() }
  events.onerror = () => { $('#lost').hidden = false; if (events?.readyState === EventSource.CLOSED) setTimeout(() => { if (state) open().catch(() => {}) }, 4000) }
}
told($('.name'), TIPS.home); told(more, TIPS.menu); told($('#theme'), TIPS.theme); told($('#key'), TIPS.key); told($('#login button'), TIPS.signIn)
addEventListener('hashchange', () => { if (state) { const isSame = placeNow().page === page
  if (!isSame && edited.size && !confirm(`Not saved yet: ${[...edited.values()].join(', ')}. Leave without saving?`)) { globalThis.history.replaceState(null, '', `#${page}`); return }
  if (!isSame) { edited.clear(); local.provider = local.meaning = undefined; local.key = null; local.talk = null; local.job = null } if (page === 'howto') local.task = ''; draw(true); if (isSame) goal(); else if (!document.activeElement?.matches('summary, #tabs a')) $('#main').focus({ preventScroll: true }) } })
$('#login').addEventListener('submit', async e => {
  e.preventDefault()
  const word = $('#login .word')
  try { await ask('POST', '/api/login', { key: $('#key').value.trim() }); $('#key').value = ''; word.textContent = ''; await open() } catch (x) { word.textContent = x.message }
})
open().catch(() => {})
