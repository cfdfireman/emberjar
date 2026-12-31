// The vault: passwords, tokens and keys that AI tools may use without ever seeing them. They are locked and unlocked on the person's computers
// only (tray/src/Vault.cs). What is here is of no use to whoever takes it: names, what each is for, and the locked rest. Nothing here can unlock it.
import { createHash, timingSafeEqual } from 'node:crypto'
import { readJson, remove, writeJson } from './files.mjs'
import { cleanName } from './keys.mjs'

const HOUR = 3_600_000
const ID = /^[0-9a-f]{16}$/, NAME = /^[a-z0-9][a-z0-9._-]{0,59}$/, ENV = /^[A-Za-z_][A-Za-z0-9_]{0,59}$/, LOCKED = /^[A-Za-z0-9+/=]{16,90000}$/, SMALL = /^[A-Za-z0-9+/=]{16,600}$/, HASH = /^[0-9a-f]{64}$/
const MOST = { items: 500, devices: 50, asking: 10 }
export const HOWS = ['once', 'hour', 'again', 'no', 'late', 'refused']
export class NotSo extends Error {}
const must = (is, words) => { if (!is) throw new NotSo(words) }
// The two ways back in that only the person has: a long code made by the computer, and a password of their own. Of a password the check is as
// slow to try as the lock itself.
const isRescue = r => r && SMALL.test(r.box) && HASH.test(r.check)
const isMaster = m => isRescue(m) && SMALL.test(m.salt) && Number.isInteger(m.rounds) && m.rounds >= 1_000_000 && m.rounds <= 100_000_000
const TRIES = 5, REST = 10 * 60_000
const fits = (token, way) => Boolean(way) && timingSafeEqual(createHash('sha256').update(token).digest(), Buffer.from(way.check, 'hex'))
const isText = (s, most) => typeof s === 'string' && s.length <= most && !/\p{Cc}/u.test(s)

export class Vault {
  constructor({ path, now = Date.now }) { this.path = path; this.now = now; this.value = readJson(path); this.listeners = new Set(); this.wrong = [] }
  listen(f) { this.listeners.add(f); return () => this.listeners.delete(f) }
  keep() { if (this.value) writeJson(this.path, this.value); else remove(this.path); for (const f of this.listeners) f() }

  /** For the page and the AI tools: nothing locked goes along. */
  view() {
    if (!this.value) return null
    this.tidy()
    return { made: this.value.made, hasMaster: Boolean(this.value.master), items: this.value.items.map(({ box: _, ...i }) => i), devices: this.value.devices.map(({ id, name, state, made }) => ({ id, name, state, made })) }
  }

  /** For a computer. The locked parts are only for those that were let in. */
  give(device) {
    if (!this.value) return { id: null, items: [], devices: [] }
    this.tidy()
    const isIn = this.value.devices.some(d => d.id === device && d.state === 'in')
    // What the recovery code or the master password opens is given only to who has shown to know it. How to work it out is no secret.
    const { rescue, master } = this.value
    return { id: this.value.id, master: master ? { salt: master.salt, rounds: master.rounds, ...(isIn && { box: master.box }) } : null, ...(isIn && { rescue: rescue.box }), items: this.value.items.map(({ box, ...i }) => isIn ? { ...i, box } : i), devices: this.value.devices.map(d => d.state === 'in' && d.id !== device ? { id: d.id, name: d.name, state: d.state } : d) }
  }

  // Who asked to be let in and was not within the hour has to ask again.
  tidy() { this.value.devices = this.value.devices.filter(d => d.state === 'in' || this.now() - d.made < HOUR) }

  /** What a computer wants. What it says about the locked parts can't be checked here: the other computers do that. */
  act(who, m) {
    const v = this.value
    must(m && typeof m === 'object', 'That is nothing for the vault.')
    if (m.do === 'make') {
      must(!v, 'There is a vault already. Ask to be let in.')
      must(ID.test(m.vault) && ID.test(m.device) && isRescue(m.rescue), 'That is no vault.')
      this.value = { v: 1, id: m.vault, made: this.now(), rescue: { box: m.rescue.box, check: m.rescue.check }, master: null, devices: [{ id: m.device, name: who, state: 'in', made: this.now() }], items: [] }
      return this.keep()
    }
    must(v && m.vault === v.id, 'This is not the vault that is here. It may have been started anew.')
    this.tidy()
    const known = v.devices.find(d => d.id === m.device)
    if (m.do === 'ask') {
      must(ID.test(m.device) && SMALL.test(m.pub) && SMALL.test(m.proof), 'That can not be let in.')
      must(known?.state !== 'in', 'This computer is in the vault already.')
      must(v.devices.length < MOST.devices && v.devices.filter(d => d.state === 'asks' && d.id !== m.device).length < MOST.asking, 'Too many computers ask to be let in. Try again in an hour.')
      v.devices = [...v.devices.filter(d => d.id !== m.device), { id: m.device, name: who, state: 'asks', made: this.now(), pub: m.pub, proof: m.proof }]
      return this.keep()
    }
    // After the computer was set up anew, or with the passphrase forgotten: whoever has the recovery code can show it, without telling it.
    if (m.do === 'back') {
      this.wrong = this.wrong.filter(at => this.now() - at < REST)
      must(this.wrong.length < TRIES, 'Too many wrong tries. Wait 10 minutes.')
      const isRight = ID.test(m.device) && HASH.test(m.token) && (fits(m.token, v.rescue) || fits(m.token, v.master))
      if (!isRight) this.wrong.push(this.now())
      must(isRight, 'That is not right for this vault.')
      must(known || v.devices.length < MOST.devices, 'There are too many computers in the vault. Remove one on Emberjar\'s page.')
      v.devices = [...v.devices.filter(d => d.id !== m.device), { id: m.device, name: who, state: 'in', made: this.now() }]
      return this.keep()
    }
    must(known?.state === 'in' || m.do === 'leave', 'This computer has not been let in.')
    if (m.do === 'let') {
      const d = v.devices.find(d => d.id === m.id && d.state === 'asks')
      must(d, 'That computer no longer asks.')
      must(SMALL.test(m.wrap) && SMALL.test(m.by), 'That can not be passed on.')
      Object.assign(d, { state: 'in', wrap: m.wrap, by: m.by }); delete d.proof; delete d.pub
    } else if (m.do === 'put') {
      const { id, name, about, env, only, changed, box } = m.item ?? {}
      must(ID.test(id) && NAME.test(name), 'A name has small letters, digits, dots and dashes.')
      must(ENV.test(env) && isText(about, 200) && Number.isSafeInteger(changed) && Array.isArray(only) && only.length <= 20 && only.every(o => isText(o, 200) && o !== '') && LOCKED.test(box), 'That can not be kept.')
      must(!v.items.some(i => i.name === name && i.id !== id), `There is one named ${name} already.`)
      const old = v.items.find(i => i.id === id)
      must(old || v.items.length < MOST.items, 'The vault is full.')
      v.items = [...v.items.filter(i => i.id !== id), { id, name, about, env, only, changed, by: who, used: old?.used ?? null, box }].sort((a, b) => a.name < b.name ? -1 : 1)
    } else if (m.do === 'rescue') {
      must(isRescue(m.rescue), 'That is no recovery code.')
      v.rescue = { box: m.rescue.box, check: m.rescue.check }
    } else if (m.do === 'master') {
      must(m.master === null || isMaster(m.master), 'That is no master password.')
      v.master = m.master && { box: m.master.box, check: m.master.check, salt: m.master.salt, rounds: m.master.rounds }
    } else if (m.do === 'drop') must(this.dropItem(m.id), 'That is gone already.')
    else if (m.do === 'leave') must(this.dropDevice(m.device), 'This computer is not in the vault.')
    else throw new NotSo('The vault does not know how to do that.')
    this.keep()
  }

  /** What was asked for and how it went, for the list of what AI tools did. Null if it is no such thing. */
  used(m) {
    if (!this.value || !Array.isArray(m?.names) || m.names.length === 0 || m.names.length > 10 || !m.names.every(n => NAME.test(n)) || !HOWS.includes(m.how) || !isText(m.by, 100) || !isText(m.what, 1000) || !isText(m.why, 300)) return null
    const isDone = ['once', 'hour', 'again'].includes(m.how), at = this.now()
    if (isDone) { for (const i of this.value.items) if (m.names.includes(i.name)) i.used = at; this.keep() }
    return { at, who: cleanName(m.by) || 'A program', tool: 'credential', about: m.what.slice(0, 300), library: '', to: m.names.join(', '), why: m.why.slice(0, 200), how: m.how, ok: isDone, ms: null }
  }

  dropItem(id) { const n = this.value?.items.length ?? 0; if (n) this.value.items = this.value.items.filter(i => i.id !== id); return n !== (this.value?.items.length ?? 0) }
  dropDevice(id) { const n = this.value?.devices.length ?? 0; if (n) this.value.devices = this.value.devices.filter(d => d.id !== id); return n !== (this.value?.devices.length ?? 0) }
  /** The person, on the page. */
  remove(kind, id) { const is = kind === 'items' ? this.dropItem(id) : this.dropDevice(id); if (is) this.keep(); return is }
  clear() { const had = this.value !== null; this.value = null; this.keep(); return had }

  /** For an AI tool: what there is and how to use it. */
  words() {
    const all = this.view()?.items ?? []
    if (all.length === 0) return 'There are no credentials. The person can add some in the tray app, under Credentials. Never ask them to type one into the chat.'
    return `${all.map(i => `- ${i.name}: ${i.about || 'no description'}. The command gets it as ${i.env}.${i.only.length ? ` Only for commands that begin with ${i.only.join(' or ')}.` : ''}`).join('\n')}

You never see the credentials themselves. To use one, run your command through emberjar on the person's Windows computer:
  emberjar run --with ${all[0].name} --why "what you need it for" -- <program> <arguments>
The person is asked first and sees the whole command. The program finds the credential in the environment variable named above, and it is hidden in what the program prints. For a request without a program of its own:
  emberjar run --with ${all[0].name} --why "..." -- curl.exe -sS --variable %${all[0].env} --expand-header "Authorization: Bearer {{${all[0].env}}}" https://api.example.com/
Give the command enough time, as the person has up to 5 minutes to answer. Do not try to print, encode, store or pass on a credential. If the person says no, do not ask again in another way: ask them what to do instead. If emberjar is not found, it is at %LOCALAPPDATA%\\LiveStatusTray\\bin\\emberjar.exe.`
  }
}
