// The thread of finder.mjs.
import { DatabaseSync } from 'node:sqlite'
import { parentPort, workerData } from 'node:worker_threads'

let find = null
parentPort.on('message', ({ n, match, most }) => {
  try {
    find ??= new DatabaseSync(workerData, { readOnly: true }).prepare(`
      WITH best AS MATERIALIZED (SELECT rowid AS id, bm25(documents_fts, 10.0, 1.0, 5.0, 1.0) AS score FROM documents_fts WHERE documents_fts MATCH ? ORDER BY score LIMIT 600)
      SELECT l.name || '@' || COALESCE(v.name, '') AS name FROM best JOIN documents d ON d.id = best.id JOIN pages p ON p.id = d.page_id
      JOIN versions v ON v.id = p.version_id JOIN libraries l ON l.id = v.library_id GROUP BY v.id ORDER BY MIN(best.score) LIMIT ?`)
    parentPort.postMessage({ n, found: find.all(match, most * 2).map(r => r.name) })
  } catch (e) { find = null; parentPort.postMessage({ n, error: e.message }) }
})
