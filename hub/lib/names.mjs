// Which project a bare name means. Anybody can take any free name at npm or PyPI, so that a package has the name says little: npm's caddy,
// grafana and pydantic have nothing to do with what the world knows by these names. What counts is how much a package is used, and
// whether a well-known project has exactly that name.
const NPM = 'https://registry.npmjs.org/', PATIENCE = 30_000
// Downloads in a week: with fewer a package is hardly the one that is meant, and with so many it is, whatever else has the name.
const USED = 10_000, LOVED = 1_000_000
// Stars on GitHub: from here a project counts as known, and from here it goes before a package that is used a fair bit.
const KNOWN = 1000, FAMOUS = 10_000
// So many has the project behind a Python package, where nothing else speaks for it.
const LIKED = 200

export const encoded = name => name.replace('/', '%2f')
// Addresses that begin with these are of people, not of projects.
const repoIn = s => /github\.com[/:](?!sponsors\/|orgs\/)([\w-]+\/[\w.-]+?)(?:\.git)?(?:[#/?]|$)/i.exec(s ?? '')?.[1].toLowerCase() ?? ''
const urlOf = s => { try { return new URL(s) } catch { return null } }
const siteOf = s => { const h = urlOf(s)?.hostname.replace(/^www\./, '') ?? ''; return /(^|\.)(github|npmjs|pypi)\.(com|org)$/.test(h) ? '' : h }
const ownerOf = repo => repo.split('/')[0]
const isDocs = u => /^docs?\./.test(u.hostname) || /\.readthedocs\.(io|org)$/.test(u.hostname) || /\/(docs?|documentation)(\/|$)/i.test(u.pathname)
const short = s => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > 90 ? `${t.slice(0, 89)}…` : t }

/** Where the docs of a known project are: its site for docs, where it has one, else its files on GitHub. */
export async function docsOf(project, fetch) {
  const files = { kind: 'github', url: `https://github.com/${project.repo}` }, home = siteOf(project.home) ? urlOf(project.home) : null
  if (home?.protocol !== 'https:') return files
  // Without the stroke at its end all that lies beside it would be read too.
  if (isDocs(home)) return { kind: 'web', url: home.origin + home.pathname.replace(/(\/[^/.]+)$/, '$1/') }
  const bare = home.hostname.replace(/^www\./, ''), own = bare.split('.').slice(-2).join('.')
  // The site itself comes first, as it may lead right to the docs.
  for (const at of [home.href, `https://docs.${bare}/`, new URL('docs/', home.href.replace(/[?#].*$/, '').replace(/\/?$/, '/')).href]) try {
    const a = await fetch(at, { signal: AbortSignal.timeout(10_000) }), to = urlOf(a.url || at)
    await a.body?.cancel()
    // Many sites answer everything with their front page, or lead elsewhere.
    if (!a.ok || !/html/.test(a.headers.get('content-type') ?? '') || !isDocs(to) || !`.${to.hostname}`.endsWith(`.${own}`)) continue
    // Often it leads on to the first page. The docs are all that lies beside it, or in the project's own folder where many share the place.
    const top = /^.*?\/(?:docs?|documentation)(?=\/|$)/i.exec(to.pathname)?.[0] ?? '', next = to.pathname.slice(top.length).split('/')[1] ?? ''
    return { kind: 'web', url: `${to.origin}${top}/${next.toLowerCase() === project.repo.split('/')[1].toLowerCase() ? `${next}/` : ''}` }
  } catch { /* No such site. */ }
  return files
}

/**
 * The source for a name, null where nobody has it, or an error that tells why it is not clear. `github` finds projects, the best known
 * first. `isNpm`: it is known to be npm's, as a project lists it there.
 */
export async function sourceFor(name, { fetch, github, version = '', isNpm = false }) {
  const isSure = isNpm || name.startsWith('@'), wait = () => ({ signal: AbortSignal.timeout(PATIENCE) })
  const get = async url => { const a = await fetch(url, wait()); return a.ok ? await a.json() : null }
  // No number where it can't be learned, and none at all for a package that is too new or too little used to be counted.
  const count = async () => { const a = await fetch(`https://api.npmjs.org/downloads/point/last-week/${name}`, wait()); return a.ok ? (await a.json()).downloads ?? null : a.status === 404 ? 0 : null }
  const [npm, uses, py, all] = await Promise.all([get(NPM + encoded(name)), isSure ? null : count().catch(() => null),
    isSure || !/^[\w.-]+$/.test(name) ? null : get(`https://pypi.org/pypi/${name}/json`).catch(() => null), isSure ? [] : github(name).catch(() => null)])
  // One that is given up counts only where nobody else has the name.
  const known = all?.find(p => (!p.isOld || !npm && !py) && p.stars >= KNOWN && p.repo.split('/')[1].toLowerCase() === name.toLowerCase())
  // By the site only where there is no repository to tell: a client for a server often names the server's.
  const isOf = (repo, home) => Boolean(known && (repo ? repo === known.repo.toLowerCase() : siteOf(home) && siteOf(home) === siteOf(known.home)))

  const repo = repoIn(npm?.repository?.url ?? npm?.homepage), site = siteOf(npm?.homepage) && /^https?:/.test(npm.homepage) ? npm.homepage : ''
  const isMeant = Boolean(npm) && (isSure || isOf(repo, site)
    || uses >= LOVED && !known
    // Without GitHub nobody says whether something better known has the name.
    || (uses >= LOVED || all && (uses === null || uses >= USED)) && (repo || site)
      // A famous project of that name goes before it, unless everybody uses the package. It goes first even then where both are by the same people: theirs is the main one.
      && !(known?.stars >= FAMOUS && (!(uses >= LOVED) || ownerOf(repo) === ownerOf(known.repo.toLowerCase()))))
  const asNpm = { kind: 'npm', library: name, url: `https://www.npmjs.com/package/${name}` }, asPython = { kind: 'pypi', library: name, url: `https://pypi.org/project/${name}/` }

  const links = Object.entries(py?.info?.project_urls ?? {}), pyRepo = links.map(([, u]) => repoIn(u)).find(Boolean) ?? ''
  const manual = links.find(([k, u]) => /^(documentation|docs)$/i.test(k) && siteOf(u) && /^https:/.test(u))?.[1]
  const isLiked = async () => Boolean(pyRepo) && (await get(`https://api.github.com/repos/${pyRepo}`).catch(() => null))?.stargazers_count >= LIKED
  const isPython = Boolean(py) && (isOf(pyRepo, py.info?.home_page) || !known && (!npm || all && !isMeant && await isLiked()))

  if (version) {
    // Only the package itself has its older versions: a site tells of the newest.
    const has = given => Object.keys(given ?? {}).some(v => v === version || v.startsWith(version + '.'))
    if (isMeant && !(isPython && has(py.releases) && !has(npm.versions))) return asNpm
    if (isPython) return asPython
  } else {
    if (isMeant) return site ? { kind: 'web', library: name, url: site } : repo ? { kind: 'github', library: name, url: `https://github.com/${repo}` } : asNpm
    if (known) return { library: name, ...await docsOf(known, fetch) }
    if (isPython) return manual ? { kind: 'web', library: name, url: manual } : asPython
  }
  if (!npm && !py) return null
  const has = [npm && `npm has a package ${name}${npm.description ? ` (“${short(npm.description)}”)` : ''}`, py && `PyPI has ${npm ? 'one' : `a package ${name}`}${py.info?.summary ? ` (“${short(py.info.summary)}”)` : ''}${manual ? ` with docs at ${manual}` : ''}`].filter(Boolean).join(', and ')
  throw new Error(`It is not clear what ${name}${version && ` ${version}`} means. ${has}, but that may not be the one that is meant.${all ? '' : ' GitHub, which tells what is well known, did not answer: try again in a minute.'} Give the web address of its docs or owner/repo${npm ? `, or npm:${name}` : ''}${py ? `, or pypi:${name}` : ''} for the package.`)
}
