// Stands in for the docs engine: the same words in the same form, without the net. What it was asked goes to FAKE_LOG's place, /asked.
import { createServer } from 'node:http'
const port = Number(process.argv[process.argv.indexOf('--port') + 1]), asked = [], libraries = new Set(), jobs = new Map()
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const bad = m => { throw new Error(m) }
const does = {
  scrape_docs: a => { const j = id(jobs.size + 1); jobs.set(j, a); if (!/broken|empty/.test(a.url)) libraries.add(a.library); return `Scraping job started with ID: ${j}.` },
  refresh_version: a => libraries.has(a.library) ? does.scrape_docs({ ...a, url: 'again' }) : bad('Library not found'),
  get_job_info: a => { const j = jobs.get(a.jobId) ?? bad('Job not found'); return `Job Info:\n\n- ID: ${a.jobId}\n  Status: ${j.url.includes('broken') ? 'failed\n  Error: the site said no' : j.url.includes('slow') ? 'running' : 'completed'}` },
  list_pages: a => libraries.has(a.library) ? `Indexed pages for ${a.library} (4 total pages, showing 1-1):` : bad(`Library ${a.library} not found in store.`),
  search_docs: a => libraries.has(a.library) ? ['one', 'two', 'three', 'four'].slice(0, a.limit).map((n, i) => `\n${'-'.repeat(60)}\nResult ${i + 1}: https://docs.example.com/${a.library}/${n}\n\n## ${n}\n${'text '.repeat(100)}\n`).join('') : bad(`Library ${a.library} not found in store.`),
  read_page: a => `> Source: ${a.pathOrUrl}\n\npage ${a.maxChars} ${a.version ?? ''}`, fetch_url: async a => { if (a.url.startsWith('http://127.0.0.1')) await (await fetch(a.url)).text(); return `fetched ${a.url}` }, remove_docs: a => libraries.delete(a.library) ? 'removed' : bad('Library not found in store.'), cancel_job: () => 'cancelled',
}
createServer(async (q, r) => {
  if (q.url === '/asked') return r.end(JSON.stringify({ asked, env: Object.fromEntries(Object.entries(process.env).filter(([k]) => /DOCS_MCP|OPENAI|SECRET|GITHUB/.test(k))) }))
  if (q.url === '/die') { r.end(); process.exit(7) }
  let s = ''; for await (const p of q) s += p
  const m = JSON.parse(s)
  if (m.method === 'tools/call') asked.push(m.params)
  let result = {}
  if (m.method === 'tools/call') try { result = { content: [{ type: 'text', text: await does[m.params.name](m.params.arguments) }] } } catch (e) { result = { isError: true, content: [{ type: 'text', text: e.message }] } }
  r.setHeader('content-type', 'text/event-stream'); r.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: m.id, result })}\n\n`)
}).listen(port, '127.0.0.1')
