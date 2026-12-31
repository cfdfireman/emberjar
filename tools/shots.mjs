// Takes the pictures of the About page, of a hub with made-up work, and looks whether every control of the page has its tooltip.
//   node tools/shots.mjs [folder with the tray app's own test pictures]
// SHOTS_DATA names a folder to keep: the docs in it are not read again the next time.
// Needs Microsoft Edge or, named by SHOTS_BROWSER, another browser that Playwright knows. It fills a hub of its own in a temporary folder.
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Keys } from '../hub/lib/keys.mjs'
import { Timeline } from '../hub/lib/timeline.mjs'

const hub = fileURLToPath(new URL('../hub/', import.meta.url)), to = join(hub, 'public/shots'), PORT = 8431, at = `http://127.0.0.1:${PORT}`
const { chromium } = createRequire(join(hub, 'package.json'))('playwright')
const pause = ms => new Promise(r => setTimeout(r, ms))
mkdirSync(to, { recursive: true })
const kept = process.env.SHOTS_DATA, data = kept || mkdtempSync(join(tmpdir(), 'emberjar-shots-'))
if (kept) for (const old of ['keys', 'codes', 'history.db', 'activity.json', 'usage.db', 'skills', 'skills.json', 'timeline.db', 'timeline.db-wal', 'timeline.db-shm', 'timeline.db-journal', 'alerts.json']) rmSync(join(kept, old), { recursive: true, force: true })
const admin = new Keys(data).make('admin', 'Sign-in').token
// A made-up day of work, in hours before now.
new Timeline({ path: join(data, 'timeline.db') }).close()
{
  const db = new DatabaseSync(join(data, 'timeline.db')), cols = db.prepare('PRAGMA table_info(stretches)').all().map(c => c.name)
  for (const [computer, tool, name, state, title, project, from, to] of [
    ['Desk', 'claude', 'Claude', 'working', 'Build the cart', 'shop', 6.6, 5.1], ['Desk', 'claude', 'Claude', 'waiting', 'Build the cart', 'shop', 5.1, 4.8], ['Desk', 'claude', 'Claude', 'working', 'Build the cart', 'shop', 4.8, 2.4], ['Desk', 'claude', 'Claude', 'working', 'Write the release notes', 'website', 4.2, 3.6],
    ['Desk', 'copilot', 'Copilot', 'working', 'Name the price fields', 'shop', 1.9, 1.3], ['Desk', 'copilot', 'Copilot', 'stuck', 'Name the price fields', 'shop', 1.3, .8], ['Laptop', 'codex', 'Codex', 'working', 'Find the broken link', 'website', 5.8, 4.5], ['Laptop', 'codex', 'Codex', 'waiting', 'Find the broken link', 'website', 4.5, 4.2], ['Laptop', 'codex', 'Codex', 'working', 'Find the broken link', 'website', 4.2, 3.1]]) {
    const row = { pc: computer, computer, tool, name, state, title, project, began: Math.round(Date.now() - from * 36e5), ended: Math.round(Date.now() - to * 36e5) }, has = cols.filter(c => row[c] !== undefined)
    db.prepare(`INSERT INTO stretches (${has}) VALUES (${has.map(() => '?')})`).run(...has.map(c => row[c]))
  }
  db.close()
}
// As the installer sets it up.
mkdirSync(join(data, 'home/releases'), { recursive: true })
const server = spawn(process.execPath, ['server.mjs'], { cwd: hub, stdio: 'inherit', env: { ...process.env, EMBERJAR_DATA: data, EMBERJAR_HOME: join(data, 'home'), EMBERJAR_PORT: String(PORT), EMBERJAR_HOST: '127.0.0.1', EMBERJAR_ENGINE_PORT: '6299' } })
const ask = async (method, path, body, token = admin) => {
  const r = await fetch(at + path, { method, headers: { ...(token && { authorization: `Bearer ${token}` }), 'content-type': 'application/json' }, ...(body && { body: JSON.stringify(body) }) }), text = await r.text()
  if (!r.ok) throw new Error(`${path}: ${r.status} ${text.slice(0, 200)}`)
  return text ? JSON.parse(text) : null
}
// In place of Ollama: a model that looks something up and then answers.
const model = createServer(async (q, r) => {
  if (q.url === '/v1/models') return r.end(JSON.stringify({ data: ['qwen3:8b', 'gemma3:4b'].map(id => ({ id })) }))
  let text = ''; for await (const c of q) text += c
  const isBack = JSON.parse(text).messages.at(-1).role === 'tool', say = d => r.write(`data: ${JSON.stringify(d.usage ? d : { choices: [{ delta: d }] })}\n\n`)
  if (isBack) say({ content: 'Round only once, after the sum. You settled this for the shop: lines are added in tenths of a cent, and the total is rounded half up.\n\n```js\nconst total = Math.round(lines.reduce((sum, l) => sum + l.tenths, 0) / 10)\n```\nThat way prices with three decimals no longer add up to a cent too much.' })
  else say({ tool_calls: [{ index: 0, id: 'a', function: { name: 'search_history', arguments: JSON.stringify({ query: 'round cart total' }) } }] })
  say({ usage: { prompt_tokens: 2100, completion_tokens: 120 } }); r.end('data: [DONE]\n\n')
})
await new Promise(r => model.listen(8432, '127.0.0.1', r))
let browser, isOver = false
try {
  for (let i = 0; ; i++) { try { if ((await ask('GET', '/healthz')).engine === 'ready') break } catch { /* not yet */ } if (i > 90) throw new Error('The hub did not start'); await pause(1000) }
  await ask('PUT', '/api/settings', { publicUrl: 'http://emberjar.lan:8420' })
  const pair = async (name, os) => (await ask('POST', '/api/pair', { code: (await ask('POST', '/api/code', {})).code, name, os }, '')).token
  const desk = await pair('Desk', 'windows'), laptop = await pair('Laptop', 'linux')
  const keyOf = async (pc, tool, name) => (await ask('POST', '/api/connect', { tool, name, key: '', off: false }, pc)).key
  const claude = await keyOf(desk, 'claude', 'Claude Code'), codex = await keyOf(laptop, 'codex', 'Codex')
  const call = (token, name, args) => ask('POST', '/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, token)
  const has = new Set((await ask('GET', '/api/state')).docs.map(d => d.url || d.slug))
  if (has.size === 0) for (const source of ['react', 'npm:zod', 'pypi:httpx', 'expressjs/express']) await ask('POST', '/api/docs', { source })

  const line = (mark, depth, text, more = {}) => ({ mark, depth, text, ...more })
  const crew = (trade, name, task, time, share, bar, now) => [line('agent', 1, task, { time, bar }), line('now', 2, now, { about: name, time, share, crew: { trade, name, model: 'Opus 5.6' } })]
  const tool = (id, name, state, word, model, source, lines = [], more = {}) => ({ id, name, state, word, model, source, at: new Date().toISOString(), there: true, lines, ...more })
  const setup = (tools, others = []) => ({ may: true, docs: true, first: true, others, history: 'new', did: '', done: [], tools: tools.map(([id, name, on]) => ({ id, name, on, first: on })) })
  await ask('PUT', '/api/settings', { webLog: true })
  // Whole numbers: the server takes no fractions of a byte.
  const GB = 1024 ** 3, began = Date.now() + 1000
  const report = async () => {
    const now = Date.now()
    await ask('POST', '/api/report', { v: 1, app: 'tray 0.18.0', os: 'windows', pc: { cpu: 23, used: Math.round(11.4 * GB), memory: Math.round(32 * GB), filled: Math.round(412 * GB), disk: Math.round(931 * GB) }, webs: [{ id: 'made-up', at: began, by: 'Claude', what: 'https://registry.npmjs.org/zod/latest', to: 'registry.npmjs.org', why: 'Look up the newest version of zod' }], setup: setup([['claude', 'Claude Code', true], ['codex', 'Codex', true], ['copilot', 'GitHub Copilot', false], ['cursor', 'Cursor', false]], ['android-studio', 'lmstudio']), tools: [
      tool('claude', 'Claude', 'working', 'working', 'Opus 5.6', 'VS Code', [line('head', 0, 'shop', { about: '2 of 4 steps' }), line('done', 0, '2 steps done', { key: 'd' }), line('now', 0, 'Build the cart', { time: '1m 20s · ≈ 50 s left' }), ...crew('build', 'Frontend developer', 'Cart total in the header', '2m · ≈3m left', 42, 'ddnoo', 'Editing Header.tsx'), ...crew('test', 'Tester', 'Tests of the price sum', '1m · ≈1m left', 70, 'dddno', 'Running the tests'), line('open', 0, 'Run the tests', { time: '≈ 1 min' })], { ai: { asked: now, got: now - 9000 } }),
      tool('copilot', 'Copilot', 'waiting', 'needs you', 'gpt-5', 'VS Code'), tool('gemini', 'Gemini', 'idle', 'idle', 'Gemini 3 Pro', 'Gemini CLI')] }, desk)
    await ask('POST', '/api/report', { v: 1, app: 'node 0.3.0', os: 'linux', pc: { cpu: 8, used: Math.round(3.1 * GB), memory: Math.round(16 * GB), filled: Math.round(96 * GB), disk: Math.round(238 * GB) }, setup: setup([['codex', 'Codex', true], ['opencode', 'OpenCode', true]]), tools: [
      tool('codex', 'Codex', 'working', 'working', 'gpt-5', 'Terminal', [line('head', 0, 'website'), line('now', 0, 'Find the broken link', { time: '35s' }), line('open', 0, 'Fix it')], { ai: { asked: now - 9000, got: now } })] }, laptop)
  }
  const reporting = (async () => { while (!isOver) { await report().catch(() => {}); await pause(1000) } })()
  for (let i = 0; ; i++) { const { docs } = await ask('GET', '/api/state'); if (docs.every(d => d.state !== 'reading')) { console.log(docs.map(d => `${d.library}: ${d.state} ${d.error}`).join('\n')); break } if (i > 280) throw new Error('Reading the docs took too long'); await pause(1000) }
  const ago = min => Date.now() - min * 60_000, talk = (tool, name, session, title, project, start, ...lines) => ({ tool, name, session, title, project, messages: lines.map((text, n) => ({ n, role: n % 2 ? 'assistant' : 'user', at: ago(start - n * 2), text })) })
  await ask('POST', '/api/history', { v: 1, talks: [
    talk('claude', 'Claude Code', 'a', 'Round the cart total', 'shop', 3000, 'The cart total is off by a cent for some orders. Why?', 'Each line is rounded before the sum. Prices with three decimals then add up to a cent too much.', 'Then round only once.', 'Done. The total is now summed in tenths of a cent and rounded half up at the end. I added a test with the order that failed.'),
    talk('copilot', 'GitHub Copilot', 'b', 'Name the price fields', 'shop', 9000, 'What do we call the price before tax?', 'I suggest netPrice, and grossPrice with tax.', 'Good, use these everywhere.', 'All 14 places are renamed.')] }, desk)
  await ask('POST', '/api/history', { v: 1, talks: [
    talk('codex', 'Codex', 'c', 'Show the cart total in the header', 'website', 400, 'Show the cart total in the header, also on a phone.', 'It now stands beside the cart sign. On a phone only the number shows.'),
    talk('opencode', 'OpenCode', 'd', 'Move the site to the new server', 'website', 6000, 'Which steps are left for the move?', 'Two: change the DNS entry, then switch the old server off after a day.')] }, laptop)
  const V = 'a1'.repeat(8), D = 'b2'.repeat(8), box = Buffer.from('made up, nothing is in it').toString('base64'), safe = (what, more, pc = desk) => ask('POST', '/api/vault', { do: what, vault: V, device: D, ...more }, pc)
  if (kept) await ask('DELETE', '/api/vault')
  await safe('make', { rescue: { box, check: '0'.repeat(64) } })
  for (const [n, name, about, env, only] of [[1, 'github-token', 'Releases and issues of the shop', 'GITHUB_TOKEN', ['gh release', 'gh issue']], [2, 'npm-publish', 'Publishes the website’s packages', 'NPM_TOKEN', ['npm publish']], [3, 'weather-api', 'Test key for the weather service', 'WEATHER_KEY', []]]) await safe('put', { item: { id: String(n).repeat(16), name, about, env, only, changed: Date.now() - n * 86_400_000, box } })
  await safe('ask', { device: 'c3'.repeat(8), pub: box, proof: box }, laptop)
  await safe('used', { names: ['npm-publish'], how: 'no', by: 'Copilot', what: 'npm publish --access public', why: 'To release version 2' }); await safe('used', { names: ['github-token'], how: 'once', by: 'Claude Code', what: 'gh release list --repo shop/web', why: 'To see which version is out' })
  await ask('PUT', '/api/settings', { modelUrls: ['http://127.0.0.1:8432'] })
  await call(claude, 'save_note', { kind: 'decision', title: 'Prices are kept in tenths of a cent', text: 'Rounded once, half up, after the sum.', project: 'shop' })
  await call(codex, 'save_note', { kind: 'fact', title: 'The test server is rebuilt every night', text: 'At 2:00. Data on it is gone then.', project: 'website' })
  await call(claude, 'leave_handoff', { title: 'Cart total: the header is left', project: 'shop', text: 'Goal: the same total everywhere. Done and tested: the sum. Left: use it in the header, also on a phone.', to: 'Codex' })
  // Made-up work of a month: more on some days, less at the end of each week.
  const dayOf = n => new Date(Date.now() - n * 86_400_000).toLocaleDateString('sv'), hex = (a, n) => `${a}${n}`.padEnd(16, '0').replace(/[^0-9a-f]/g, 'a')
  const rows = (tool, model, project, size, more = {}) => Array.from({ length: 30 }, (_, n) => ({ tool, session: hex(tool.length + project.length, n), day: dayOf(n), model, kind: '', local: false, project, n: [12e3, 9e5, 5e4, 0, 1.1e4].map(x => Math.round(x * size * (1 + Math.sin(n * 1.7) * .6) * ([5, 6].includes(n % 7) ? .15 : 1))), ...more }))
  await ask('POST', '/api/usage', { v: 1, day: dayOf(0), rows: [...rows('claude', 'claude-opus-5-6', 'shop', 5), ...rows('claude', 'claude-sonnet-5-6', 'website', 3), ...rows('gemini', 'gemini-3.1-pro-preview', 'shop', 1), ...rows('lmstudio', 'qwen/qwen3-8b', '', .4, { local: true })] }, desk)
  await ask('POST', '/api/usage', { v: 1, day: dayOf(0), rows: rows('codex', 'gpt-5.1-codex', 'website', 4) }, laptop)
  await call(codex, 'find_skill', { task: 'write unit tests for a C# class', why: 'The price sum has no tests yet' })
  await call(claude, 'search_history', { query: 'cart total rounding', why: 'To see how it was settled before' })
  await call(claude, 'search_docs', { query: 'use form actions', library: 'react', why: 'To send the order form without a page reload' })
  await call(codex, 'search_docs', { query: 'timeouts', library: 'httpx', why: 'The link check hangs on slow sites' })
  await call(claude, 'search_docs', { query: 'parse a form safely', library: 'zod', why: 'To check the prices before they are saved' })
  await call(codex, 'agent_status', {})
  await call(claude, 'fetch_page', { url: 'https://nodejs.org/en/about' })

  browser = await chromium.launch({ ...(process.env.SHOTS_BROWSER ? { channel: process.env.SHOTS_BROWSER } : { channel: 'msedge' }), args: [`--host-resolver-rules=MAP emberjar.lan:8420 127.0.0.1:${PORT}`] })
  const maker = await browser.newPage()
  const webp = async (png, name, most = Infinity) => {
    const [bytes, w, h] = await maker.evaluate(async ([from, most]) => { const i = new Image(); i.src = 'data:image/png;base64,' + from; await i.decode(); const c = document.createElement('canvas'); [c.width, c.height] = [i.width, Math.min(i.height, most)]; c.getContext('2d').drawImage(i, 0, 0); return [c.toDataURL('image/webp', .84).split(',')[1], c.width, c.height] }, [png.toString('base64'), most])
    writeFileSync(join(to, `${name}.webp`), Buffer.from(bytes, 'base64')); console.log(`${name}.webp ${w}x${h} ${Math.round(bytes.length * .75 / 1024)} KB`)
  }
  const bare = new Set(), wrong = []
  for (const colorScheme of ['light', 'dark']) {
    const context = await browser.newContext({ viewport: { width: 1240, height: 800 }, deviceScaleFactor: 1.5, colorScheme, reducedMotion: 'reduce' }), page = await context.newPage()
    page.on('console', m => { if (m.type() === 'error') wrong.push(m.text()) }); page.on('pageerror', e => wrong.push(e.message))
    const end = colorScheme === 'dark' ? '-dark' : ''
    await page.goto('http://emberjar.lan:8420/'); await page.fill('#key', admin); await page.click('#login button'); await page.waitForSelector('.pc'); wrong.length = 0
    // Without the tooltip of what the mouse stood on last.
    const still = async () => { await page.mouse.move(2, 400); await page.evaluate(() => document.activeElement?.blur()); await pause(400); return page.screenshot() }
    const open = async name => { await page.evaluate(n => { location.hash = n }, name); await pause(900)
      for (const x of await page.evaluate(() => [...document.querySelectorAll('button,input,select,summary,a')].filter(n => n.checkVisibility() && !n.closest('[data-tip]')).map(n => `${location.hash} ${n.localName} ${n.textContent.slice(0, 40) || n.id}`))) bare.add(x)
      for (const x of await page.evaluate(async () => { for (const i of document.images) { i.loading = 'eager'; await i.decode().catch(() => {}) } return [...(document.body.innerText.match(/\[object \w+\]|\bundefined\b|\bNaN\b/g) ?? []).map(w => `${location.hash} says ${w}`), ...[...document.images].filter(i => !i.naturalWidth).map(i => `${location.hash} lacks ${i.src}`)] })) wrong.push(x) }
    await open('live'); await webp(await still(), `live${end}`)
    await page.setViewportSize({ width: 1920, height: 1080 })
    for (let i = 0; i < 3; i++) await call(i % 2 ? codex : claude, 'search_docs', { query: ['keep state between renders', 'lift state up', 'reset state with a key'][i], library: 'react', why: ['The cart forgets its items', 'The header needs the cart total too', 'The form must be empty after an order'][i] })
    call(claude, 'fetch_page', { url: 'https://nodejs.org/api/net.html' }).catch(() => {}); await pause(1600)
    // The page draws itself anew when something moves; a picture taken in that moment is taken again.
    const flow = async (left = 5) => { try { await page.mouse.move(2, 400); return await page.locator('[data-id=flow]').screenshot() } catch (e) { if (left === 0 || !/not attached/.test(e.message)) throw e; return flow(left - 1) } }
    await webp(await flow(), `flow${end}`); await page.setViewportSize({ width: 1240, height: 800 })
    await open('docs'); await page.fill('#q', 'form actions'); await page.fill('#in', 'react'); await page.click('#main form .main'); await page.waitForSelector('.hit'); await pause(300); await webp(await still(), `docs${end}`)
    await open('history'); await page.fill('#hq', 'cart total'); await page.click('#main form .main'); await page.waitForSelector('.hit'); await pause(300); await webp(await still(), `history${end}`)
    await page.click('.hit button'); await page.waitForSelector('.talk'); await open('history'); await page.locator('#main button').first().click(); await pause(300)
    await open('ask'); await page.waitForSelector('#aq'); await page.fill('#aq', 'How do we round the cart total?'); await page.click('#main form .main'); await page.waitForSelector('.said pre'); await pause(500); await webp(await still(), `ask${end}`)
    await open('costs'); await page.waitForSelector('.bars'); await pause(300); await webp(await still(), `costs${end}`)
    await open('skills'); await page.waitForSelector('.switch'); await webp(await still(), `skills${end}`); await page.click('#catalogue'); await page.waitForSelector('.group'); await page.locator('.group summary').first().click(); await open('skills'); await page.fill('#sq', 'write tests for C#'); await page.click('#main form .main'); await page.waitForSelector('.list .open'); await pause(300)
    await page.locator('.list .open').first().click(); await page.waitForSelector('pre.text'); await open('skills'); await page.locator('#main button').first().click(); await page.getByRole('button', { name: 'Write one' }).click(); await page.waitForSelector('textarea'); await open('skills'); await page.locator('#main button').first().click(); await page.getByRole('button', { name: 'Clear' }).click()
    for (const name of ['vault', 'connect', 'settings']) { await open(name); await webp(await still(), `${name}${end}`) }
    await open('day'); await page.waitForSelector('.spans'); await webp(await still(), `activity${end}`); await open('activity'); await page.locator('#looks .line').first().click(); await open('activity'); await open('tasks')
    await page.evaluate(() => { location.hash = 'howto' }); await pause(400); await page.evaluate(() => document.querySelectorAll('details').forEach(d => { d.open = true })); await open('howto'); await open('about')
    await context.close()
  }
  const tray = process.argv[2]
  if (tray) for (const [from, name] of [['sample.png', 'tray']]) if (existsSync(join(tray, from))) await webp(readFileSync(join(tray, from)), name, 695)
  console.log(bare.size ? `WITHOUT A TOOLTIP:\n${[...bare].join('\n')}` : 'Every control has its tooltip.'); console.log(wrong.length ? `ERRORS ON THE PAGE:\n${[...new Set(wrong)].join('\n')}` : 'No errors on the page.')
  isOver = true; await reporting
  if (bare.size || wrong.length) process.exitCode = 1
} finally {
  isOver = true
  await browser?.close(); server.kill(); model.close(); await pause(1500)
  if (!kept) rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
}
