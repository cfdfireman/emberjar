// The command line in the container, for when the page can't be reached.
const USAGE = `emberjar key admin [name]    a key to sign in to the page
emberjar key tools [name]    a key for AI tools
emberjar code                a code to pair a computer with
emberjar list                all keys and computers
emberjar revoke <id>         takes one away`
export function command(keys, [what, a, ...more], say) {
  if (what === 'key' && ['admin', 'tools'].includes(a)) { say(keys.make(a, more.join(' ') || (a === 'admin' ? 'Sign-in' : 'AI tools')).token); return 0 }
  if (what === 'code') { say(`${keys.makeCode().code}   (works once, for 15 minutes)`); return 0 }
  if (what === 'list') { for (const k of keys.list()) say(`${k.id}  ${k.role.padEnd(8)}  ${k.name}`); return 0 }
  if (what === 'revoke' && a) { const isDone = keys.revoke(a); say(isDone ? 'Taken away.' : 'There is no such id.'); return isDone ? 0 : 1 }
  say(USAGE)
  return 2
}
