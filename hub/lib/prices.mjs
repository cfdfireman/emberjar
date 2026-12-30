// What the makers take for their models, in US dollars per million tokens. A list comes with the hub; a newer one is fetched once a day
// from the LiteLLM project, which keeps one for all makers. Where a price changes, the days before keep the old one.
import { readFileSync } from 'node:fs'
import { readJson, writeJson } from './files.mjs'

export const SOURCE = 'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json'
const BUNDLED = JSON.parse(readFileSync(new URL('./prices.json', import.meta.url), 'utf8'))
// Whose own price counts where several sell the same model: the maker's, and that of a place that only passes it on last.
const FROM = ['anthropic', 'openai', 'gemini', 'xai', 'deepseek', 'mistral', 'moonshot', 'dashscope', 'zai', 'minimax', 'cohere_chat', 'openrouter', 'vertex_ai-language-models', 'vertex_ai']
const FIELDS = { i: 'input_cost_per_token', o: 'output_cost_per_token', r: 'cache_read_input_token_cost', w: 'cache_creation_input_token_cost', l: 'cache_creation_input_token_cost_above_1hr' }
const TIERS = [100, 200, 272]

/** The names a model goes by are cut down to one: without the maker, the day it came out, and what a tool adds to it. */
export function plain(model) {
  let s = String(model).toLowerCase().trim().split('/').at(-1).replace(/\[[^\]]*\]$/, '').replace(/:free$/, '').replace(/@.*$/, '').replace(/-(?:\d{8}|\d{4}-\d\d-\d\d|latest)$/, '')
  if (s.startsWith('claude')) s = s.replace(/(\d)\.(\d)/g, '$1-$2')
  return s
}

/** What of the big list is of use here. Throws where it does not look as it should. */
export function pick(all) {
  const found = {}, rank = {}
  const per = n => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n < 0.01 ? Math.round(n * 1e12) / 1e6 : undefined
  for (const [name, m] of Object.entries(all)) {
    const at = FROM.indexOf(m?.litellm_provider)
    if (at < 0 || !['chat', 'responses'].includes(m.mode) || name.length > 120) continue
    const p = {}
    for (const [k, field] of Object.entries(FIELDS)) if (per(m[field]) !== undefined) p[k] = per(m[field])
    if (p.i === undefined || p.o === undefined) continue
    for (const t of TIERS) {
      const more = {}
      for (const [k, field] of Object.entries(FIELDS)) { const v = per(m[`${field}_above_${t}k_tokens`]); if (v !== undefined) more[k] = v }
      if (Object.keys(more).length) (p.t ??= {})[t] = more
    }
    for (const [k, field] of [['us', 'us'], ['fast', 'fast']]) { const v = m.provider_specific_entry?.[field]; if (typeof v === 'number' && v >= 1 && v <= 20) p[k] = v }
    const id = plain(name)
    // A name with its day says the same as the one without, which is the newer.
    const place = at * 2 + (name.toLowerCase().split('/').at(-1) === id ? 0 : 1)
    if (rank[id] === undefined || place < rank[id]) { rank[id] = place; found[id] = p }
  }
  return found
}

export class Prices {
  constructor({ path, fetch: f = fetch, now = Date.now, log = () => {}, isOn = () => true, bundled = BUNDLED }) {
    Object.assign(this, { path, fetch: f, now, log, isOn, bundled })
    const had = readJson(path)
    this.at = had?.at ?? bundled.at
    this.models = Object.fromEntries(Object.entries(bundled.models).map(([k, p]) => [k, [['', p]]]))
    if (had?.models && typeof had.models === 'object') Object.assign(this.models, had.models)
  }

  take(models, day) {
    for (const [name, p] of Object.entries(models)) {
      const had = this.models[name]
      if (!had) this.models[name] = [['', p]]
      else if (JSON.stringify(had.at(-1)[1]) !== JSON.stringify(p)) { if (had.at(-1)[0] === day) had.at(-1)[1] = p; else had.push([day, p]) }
    }
  }

  async refresh() {
    if (!this.isOn()) return false
    try {
      const answer = await this.fetch(SOURCE, { signal: AbortSignal.timeout(60_000) })
      if (!answer.ok) throw new Error(`the answer was ${answer.status}`)
      const text = await answer.text()
      if (text.length > 40_000_000) throw new Error('it is far too long')
      const models = pick(JSON.parse(text)), known = Object.keys(this.bundled.models)
      // Half of them gone means that the list has another form now, not that the models are.
      if (known.filter(k => models[k]).length < known.length / 2) throw new Error('it does not look as it did')
      this.take(models, new Date(this.now()).toISOString().slice(0, 10))
      this.at = this.now()
      writeJson(this.path, { at: this.at, models: this.models })
      return true
    } catch (e) { this.log(`The prices could not be fetched, the ones from ${new Date(this.at).toISOString().slice(0, 10)} stay: ${e.message}`); return false }
  }

  priceOf(model, day) {
    const all = this.models[plain(model)]
    return all ? (all.findLast(([from]) => from <= day) ?? all[0])[1] : null
  }

  /** What these tokens cost at the maker's API, or null where no price is known. `kind` has "here", "fast", "us" and how long the requests were. */
  cost({ model, kind = '', day, local, i, r, w, l, o }) {
    const words = kind.split(' ')
    if (local || words.includes('here')) return 0
    const base = this.priceOf(model, day)
    if (!base) return null
    const long = Number(/(\d+)k/.exec(kind)?.[1] ?? 0), tier = Object.keys(base.t ?? {}).map(Number).filter(t => t <= long).at(-1)
    const p = { ...base, ...(tier && base.t[tier]) }, write = p.w ?? p.i
    return (i * p.i + r * (p.r ?? p.i) + w * write + l * (p.l ?? write) + o * p.o) / 1e6 * (words.includes('us') ? base.us ?? 1 : 1) * (words.includes('fast') ? base.fast ?? 1 : 1)
  }
}
