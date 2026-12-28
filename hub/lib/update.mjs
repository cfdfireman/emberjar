// Looks among this project's releases on GitHub for a newer hub, tries it, and only then puts it in the place of this one.
//   <home>/releases/<version>/   each version        <home>/current   a link to the one that runs
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, symlinkSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { join } from 'node:path'

export const HUB = { repo: 'cfdfireman/emberjar', tag: 'v', file: 'emberjar-hub.tar.gz' }
export const TRAY = { repo: 'cfdfireman/Claude-Live-Status', tag: 'tray-v', file: 'LiveStatusTray.exe' }
const LARGEST = 300 * 1024 * 1024
const three = v => /^(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/.exec(v)?.slice(1).map(Number) ?? null
export const isNewer = (a, b) => { const [x, y] = [three(a), three(b)]; if (!x || !y) return false; for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false }

/** The newest finished release that has the file, with a checksum. `after`: only one newer than that. */
export function pick(releases, place, after = null) {
  let best = null
  for (const r of Array.isArray(releases) ? releases : []) {
    const version = String(r.tag_name ?? '').startsWith(place.tag) ? r.tag_name.slice(place.tag.length) : ''
    if (r.draft || r.prerelease || !three(version) || after !== null && !isNewer(version, after) || best && !isNewer(version, best.version)) continue
    const a = (r.assets ?? []).find(a => a.name === place.file && String(a.browser_download_url).startsWith(`https://github.com/${place.repo}/releases/download/`) && /^sha256:[0-9a-f]{64}$/i.test(a.digest ?? ''))
    if (a) best = { version, url: a.browser_download_url, sha256: a.digest.slice(7).toLowerCase() }
  }
  return best
}
export async function sha256(file) { const h = createHash('sha256'); await pipeline(createReadStream(file), h); return h.digest('hex') }
const run = (program, args, options) => new Promise((yes, no) => execFile(program, args, { windowsHide: true, maxBuffer: 1 << 24, ...options }, (e, out, err) => e ? no(new Error(`${program}: ${(err || e.message).trim().slice(-300)}`)) : yes(out)))

export class Releases {
  constructor({ fetch: f = fetch } = {}) { this.fetch = f }
  async find(place, after) {
    const answer = await this.fetch(`https://api.github.com/repos/${place.repo}/releases?per_page=30`, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'emberjar' }, signal: AbortSignal.timeout(30_000) })
    if (answer.status === 404) return null
    if (!answer.ok) throw new Error(`GitHub answered ${answer.status}`)
    return pick(await answer.json(), place, after)
  }
  /** The very file that was released, or an error. */
  async get(release, to) {
    const answer = await this.fetch(release.url, { signal: AbortSignal.timeout(600_000) })
    if (!answer.ok || Number(answer.headers.get('content-length') ?? 0) > LARGEST) throw new Error('The new version could not be fetched.')
    await pipeline(Readable.fromWeb(answer.body), createWriteStream(to + '.part'))
    if (await sha256(to + '.part') !== release.sha256) { rmSync(to + '.part', { force: true }); throw new Error('What arrived is not the file that was released.') }
    renameSync(to + '.part', to)
  }
}

/** The programs for the computers. They come by way of the hub, so that a computer needs to reach nothing else. */
export class Programs {
  constructor({ folder, bundled, releases }) { Object.assign(this, { folder, bundled, releases }); this.known = new Map(); this.going = new Map() }
  static ALL = { 'LiveStatusTray.exe': TRAY, ...Object.fromEntries(['emberjar-node-win-x64.exe', 'emberjar-node-linux-x64', 'emberjar-node-linux-arm64'].map(file => [file, { ...HUB, file }])) }
  /** Where the file lies and its checksum. Asked for twice at once, it is fetched once. */
  get(name) {
    if (!Object.hasOwn(Programs.ALL, name)) return Promise.resolve(null)
    if (!this.going.has(name)) this.going.set(name, this.find(name).finally(() => this.going.delete(name)))
    return this.going.get(name)
  }
  async find(name) {
    const own = join(this.bundled, name)
    if (existsSync(own)) return this.sum(own)
    const kept = join(this.folder, name)
    let release = null
    // The hub's option came to the tray app with 0.7.0.
    try { release = await this.releases.find(Programs.ALL[name], name === 'LiveStatusTray.exe' ? '0.6.9' : null) } catch (e) { if (!existsSync(kept)) throw e }
    if (release && (!existsSync(kept) || (await this.sum(kept)).sha256 !== release.sha256)) { mkdirSync(this.folder, { recursive: true }); await this.releases.get(release, kept) }
    return existsSync(kept) ? this.sum(kept) : null
  }
  async sum(path) {
    const { size, mtimeMs } = statSync(path), mark = `${size} ${mtimeMs}`
    if (this.known.get(path)?.mark !== mark) this.known.set(path, { mark, sha256: await sha256(path) })
    return { path, size, sha256: this.known.get(path).sha256 }
  }
}

export class Update {
  constructor({ home, version, releases, run: r = run, leave, log = () => {}, platform = process.platform, now = Date.now }) { Object.assign(this, { home, version, releases, run: r, leave, log, platform, now }); this.state = { word: '', at: null, next: null, busy: false } }
  /** Only a hub the installer set up can put a new one in its place. */
  get isPossible() { return Boolean(this.home) && existsSync(join(this.home, 'releases')) }

  async check({ install = true } = {}) {
    if (this.state.busy) return this.state
    this.state = { ...this.state, busy: true }
    try {
      const release = await this.releases.find(HUB, this.version)
      this.state = { word: release ? `Version ${release.version} is there` : 'Up to date', at: this.now(), next: release?.version ?? null, busy: Boolean(release && install && this.isPossible) }
      if (this.state.busy) await this.install(release)
    } catch (e) { this.state = { ...this.state, word: `The update failed: ${e.message}`, at: this.now() }; this.log(this.state.word) }
    this.state = { ...this.state, busy: false }
    return this.state
  }

  async install(release) {
    const all = join(this.home, 'releases'), to = join(all, release.version), fresh = to + '.new', file = join(all, `${release.version}.tar.gz`)
    try {
      rmSync(fresh, { recursive: true, force: true })
      mkdirSync(fresh, { recursive: true })
      await this.releases.get(release, file)
      await this.run('tar', ['-xzf', `${release.version}.tar.gz`, '-C', `${release.version}.new`, '--no-same-owner'], { cwd: all })
      await this.run('npm', ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: fresh, timeout: 600_000, shell: this.platform === 'win32' })
      // It has to run here, engine and all, before it may take over.
      await this.run(process.execPath, ['server.mjs', '--check'], { cwd: fresh, timeout: 180_000 })
      rmSync(to, { recursive: true, force: true })
      renameSync(fresh, to)
      this.point(to)
      this.log(`updated to ${release.version}`)
      this.tidy(release.version)
      this.state = { ...this.state, word: `Updated to ${release.version}. It starts again now.` }
      this.leave()
    } finally { rmSync(fresh, { recursive: true, force: true }); rmSync(file, { force: true }) }
  }
  point(to) {
    const link = join(this.home, 'current')
    rmSync(link + '.new', { recursive: true, force: true })
    symlinkSync(to, link + '.new', 'junction')
    if (this.platform === 'win32') rmSync(link, { recursive: true, force: true })
    renameSync(link + '.new', link)
  }
  /** This one stays, to go back to by hand. */
  tidy(next) { for (const v of readdirSync(join(this.home, 'releases'))) if (three(v) && v !== next && v !== this.version) rmSync(join(this.home, 'releases', v), { recursive: true, force: true }) }
}
