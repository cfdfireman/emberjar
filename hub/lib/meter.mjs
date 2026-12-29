// Counts what really goes over each connection this process opens, as bytes on the wire: packed as sent, with all that belongs to the
// protocol. The hub loads it into itself, and with --import into the docs engine, which then sends what it counts to the hub.
import { Socket } from 'node:net'

const listeners = new Set(), open = new Map()
let clock = null

function look(socket) {
  const m = open.get(socket), down = socket.bytesRead - m.down, up = socket.bytesWritten - m.up
  if (down <= 0 && up <= 0) return
  Object.assign(m, { down: m.down + down, up: m.up + up })
  for (const l of listeners) l({ host: m.host, ip: m.ip, down, up })
}

function begin(every) {
  const connect = Socket.prototype.connect
  Socket.prototype.connect = function (...args) {
    // Node hands its own arguments on as one list.
    const to = Array.isArray(args[0]) ? args[0][0] : args[0]
    if (listeners.size && to?.port) {
      open.set(this, { host: String(to.servername || to.host || 'localhost'), ip: '', down: 0, up: 0 })
      this.once('connect', () => { const m = open.get(this); if (m) m.ip = this.remoteAddress ?? '' })
      this.once('close', () => { if (open.has(this)) look(this); open.delete(this) })
    }
    return connect.apply(this, args)
  }
  clock = setInterval(() => { for (const s of open.keys()) look(s) }, every)
  clock.unref()
}

/** Tells of each connection what went over it since the last time. Returns how to end that. */
export function meter(tell, every = 250) {
  listeners.add(tell)
  if (!clock) begin(every)
  return () => listeners.delete(tell)
}

if (process.env.EMBERJAR_METER && process.send) meter(m => { if (process.connected) process.send({ meter: m }) })
