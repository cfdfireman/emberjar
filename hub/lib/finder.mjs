// Which libraries are worth asking. The engine is asked for each library by itself, and each time it goes through the words of all of them:
// with hundreds that takes seconds. One look into its index says where the best passages lie. It is only read, by a thread of its own, so that
// a long look holds nothing up, and where it can't be read all libraries are asked as before.
import { existsSync } from 'node:fs'
import { Worker } from 'node:worker_threads'

const SMALL = new Set('a an and are as at be by for from i if in is it of on or that the this to was with you'.split(' '))
/** The question in the words of the index, as the engine puts it: the whole of it, or any of its words. */
export function matchOf(query) {
  const words = query.replaceAll('"', ' ').split(/\s+/).filter(w => /[\p{L}\p{N}]/u.test(w)).slice(0, 40), own = words.filter(w => !SMALL.has(w.toLowerCase()))
  return [...new Set([words.join(' '), ...(own.length ? own : words)])].filter(Boolean).map(w => `"${w}"`).join(' OR ')
}

export class Finder {
  constructor({ path, patience = 3000, log = () => {} }) { Object.assign(this, { path, patience, log, asked: new Map(), next: 1, worker: null }) }
  start() {
    const worker = this.worker = new Worker(new URL('./finder-worker.mjs', import.meta.url), { workerData: this.path })
    const end = why => { if (this.worker === worker) this.worker = null; for (const [n, a] of this.asked) if (a.worker === worker) this.answer(n, null, why) }
    worker.on('message', ({ n, found, error }) => this.answer(n, found ?? null, error))
    worker.on('error', e => end(e.message)).on('exit', () => end('it ended'))
    // It must not keep the hub from ending.
    worker.unref()
  }
  answer(n, found, error) {
    const a = this.asked.get(n)
    if (!a) return
    this.asked.delete(n); clearTimeout(a.clock)
    if (error) this.log(`the index could not be looked into: ${error}`)
    a.done(found && new Set(found.map(f => f.toLowerCase())))
  }
  /** Those with the best passages, each as name@version, or null where that can't be said. */
  async near(query, most) {
    const match = matchOf(query)
    if (!match || !existsSync(this.path)) return null
    if (!this.worker) this.start()
    const n = this.next++, { worker } = this
    return new Promise(done => {
      this.asked.set(n, { done, worker, clock: setTimeout(() => this.answer(n, null, 'it took too long'), this.patience) })
      worker.postMessage({ n, match, most })
    })
  }
  async close() { await this.worker?.terminate() }
}
