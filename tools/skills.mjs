// Makes hub/skills, the library of skills that comes with the hub, from a copy of https://github.com/affaan-m/ECC (MIT):
//   node tools/skills.mjs <its folder> <its commit>
// Nothing in it is run. The texts are taken as they are; what a reader should know beforehand is noted beside them.
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const [, , from, commit] = process.argv, to = fileURLToPath(new URL('../hub/skills', import.meta.url))
// Read from the first to the last line, by somebody who looked for wrong advice and for orders to the AI tool.
const READ = ['csharp-testing', 'dotnet-patterns', 'kotlin-patterns', 'kotlin-testing', 'kotlin-coroutines-flows', 'android-clean-architecture', 'compose-multiplatform-patterns', 'error-handling', 'git-workflow', 'accessibility', 'architecture-decision-records']
// It is under another license (CC BY-SA 4.0), and it is about gathering what can be found of a person.
const LEFT_OUT = ['osint-investigation']
const GROUPS = {
  'framework-language': 'Languages and frameworks', database: 'Databases', 'workflow-quality': 'Tests and ways of working', 'documentation-context': 'Documentation', 'documentation-governance': 'Documentation', 'documentation-change-impact': 'Documentation', 'documentation-module-governance': 'Documentation', 'documentation-test-regression': 'Tests and ways of working',
  'optimization-workflows': 'Speed', security: 'Security', 'research-apis': 'Research', 'business-content': 'Writing and business', 'operator-workflows': 'Running a business', 'prediction-market-skills': 'Trading and paid services', 'operator-desk-patterns': 'Running a business', 'ito-compute': 'Trading and paid services', 'nasiko-control-plane': 'Trading and paid services',
  'social-distribution': 'Writing and business', 'media-generation': 'Pictures, sound and video', orchestration: 'Working with AI agents', 'swift-apple': 'Apple', 'config-health': 'Working with AI agents', 'agentic-patterns': 'Working with AI agents', 'devops-infra': 'Servers and deployment', 'machine-learning': 'Machine learning', 'supply-chain-domain': 'Supply chain',
  'document-processing': 'Documents', 'ecc-contribution-review': 'Working with AI agents', 'skill-unified-memory': 'Working with AI agents',
}
const NOTES = [
  ['Needs programs of the ECC project, which are not part of Emberjar', /\becc-universal\b|\bnpx ecc\b|~\/\.claude\/(?:scripts|homunculus|hooks)|CLAUDE_PLUGIN_ROOT|\becc (?:install|status|memory|sessions|doctor)\b/],
  ['Has commands that delete without asking', /\brm -[a-z]*r[a-z]*f|\brm -[a-z]*f[a-z]*r|Remove-Item[^\n]*-Recurse|git reset --hard|git clean -[a-z]*f|DROP (?:TABLE|DATABASE)/i],
  ['Has commands that run a program straight from the internet', /(?:curl|wget)[^\n|]*\|\s*(?:sudo\s+)?(?:ba|z)?sh\b|\biex\b|\bnpx (?:-y|--yes)\b|\buvx\b/],
  ['Speaks of switching safety checks off', /--dangerously|bypassPermissions|--no-verify|--yolo|verify=False|--insecure/],
  ['Asks for a paid account or key', /\b[A-Z][A-Z0-9]+_(?:API_KEY|TOKEN|SECRET)\b/],
  ['Can post or send in your name', /\b(?:post|publish|send)\b[^.\n]{0,40}\b(?:tweet|LinkedIn|Slack|e?mail|Discord|Telegram|TikTok|YouTube)\b/i],
]
const field = (head, name) => {
  const m = new RegExp(`^\\s*${name}:\\s*(.*)$`, 'm').exec(head)
  if (!m) return ''
  // Longer texts stand on the lines below, further in.
  if (/^[>|][+-]?$/.test(m[1].trim())) return head.slice(m.index + m[0].length).split('\n').slice(1).reduce((s, l) => s.end || !/^\s+\S/.test(l) ? { ...s, end: true } : { text: `${s.text} ${l.trim()}` }, { text: '' }).text.trim()
  return m[1].trim().replace(/^(["'])(.*)\1$/, '$2')
}
const files = at => readdirSync(at, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(join(at, e.name)) : e.isFile() ? [join(at, e.name)] : [])

const modules = JSON.parse(readFileSync(join(from, 'manifests/install-modules.json'), 'utf8')).modules, group = {}
for (const m of modules) for (const p of m.paths ?? []) if (p.startsWith('skills/')) group[p.split('/')[1]] ??= GROUPS[m.id] ?? 'Other'
rmSync(to, { recursive: true, force: true })
const all = []
for (const name of readdirSync(join(from, 'skills')).sort()) {
  if (LEFT_OUT.includes(name)) continue
  const at = join(from, 'skills', name), kept = []
  let text = ''
  for (const f of files(at)) {
    const body = readFileSync(f)
    // Text only: nobody could read the rest over the hub.
    if (body.includes(0) || body.length > 300_000) continue
    const as = relative(at, f).replaceAll('\\', '/')
    mkdirSync(dirname(join(to, name, as)), { recursive: true }); cpSync(f, join(to, name, as))
    kept.push(as); text += body.toString('utf8') + '\n'
  }
  const main = readFileSync(join(at, 'SKILL.md'), 'utf8').replaceAll('\r\n', '\n'), head = /^---\n([\s\S]*?)\n---/.exec(main)?.[1] ?? ''
  const origin = field(head, 'origin') || field(head, 'author')
  all.push({
    name, about: field(head, 'description').slice(0, 1000), group: group[name] ?? 'Other', size: text.length, files: kept.filter(f => f !== 'SKILL.md').sort(),
    ...(origin && !['ECC', 'community'].includes(origin) && { origin }), license: field(head, 'license') || 'MIT', ...(READ.includes(name) && { read: true }),
    notes: NOTES.filter(([, is]) => is.test(text)).map(([n]) => n),
  })
}
cpSync(join(from, 'LICENSE'), join(to, 'LICENSE'))
writeFileSync(join(to, 'index.json'), `{"from":"https://github.com/affaan-m/ECC","commit":${JSON.stringify(commit)},"all":[\n${all.map(s => JSON.stringify(s)).join(',\n')}\n]}\n`)
console.log(`${all.length} skills, ${all.reduce((s, x) => s + x.size, 0)} characters, ${statSync(join(to, 'index.json')).size} bytes of index`)
for (const [n] of NOTES) console.log(all.filter(s => s.notes.includes(n)).length, n)
console.log('no words on what it is for:', all.filter(s => s.about.length < 30).map(s => s.name).join(' ') || 'none')
