// Prints the lines the How-to page gives for the container, so that GitHub can run them as they stand there.
//   node tools/howto.mjs <task> [task...]
import { HOWTO } from '../hub/public/help.js'
for (const id of process.argv.slice(2)) {
  const task = HOWTO.flatMap(g => g.items).find(i => i.id === id)
  const lines = [...(task?.steps ?? []), ...(task?.more ?? [])].filter(x => x.where === 'In the container, as root').map(x => x.code)
  if (lines.length === 0) { console.error(`No lines for the container in ${id}`); process.exit(1) }
  console.log(lines.join('\n'))
}
