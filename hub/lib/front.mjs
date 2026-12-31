// One port that speaks both http and https. Programs that still have the http address go on working while they are moved over, and
// nobody has to learn a second port.
import { createServer } from 'node:http'
import { createServer as createTls } from 'node:tls'

/** `secure` gives the certificate of the moment or null, `onlySecure` whether http is turned away, `name` the name in the certificate. */
export function createFront(handler, { secure, onlySecure = () => false, name = () => '', patience = 10_000 }) {
  let had = null
  // Asked anew for each connection: a certificate runs out, or the name is changed, without anybody telling.
  const renew = () => {
    const now = secure()
    if (now && (now.cert !== had?.cert || now.key !== had.key)) {
      // One that cannot be used is as good as none. Connections that are open keep the one they began with.
      try { tls.setSecureContext({ cert: now.cert, key: now.key }) } catch { had = null; return false }
    }
    had = now
    return Boolean(now)
  }

  const server = createServer((q, a) => {
    const [path] = q.url.split('?')
    if (q.socket.encrypted || !onlySecure() || q.method === 'GET' && path === '/healthz' || !renew()) return handler(q, a)
    // Never to the host the request names: that is whatever the asker wrote. Its port is taken, as the way here may lead through another.
    const { host } = q.headers, port = host ? /:(\d{1,5})$/.exec(host)?.[1] ?? 80 : q.socket.localPort, to = `https://${name()}:${port}`
    // Not to be remembered: the person may turn this off again.
    const head = { 'cache-control': 'no-store' }
    if (name() && ['GET', 'HEAD'].includes(q.method)) return a.writeHead(308, { ...head, location: to + (q.url.startsWith('/') ? q.url : '/') }).end()
    // The computers move over to it by themselves, once it has proven to be the same hub. Told only when all has arrived: whoever is still
    // sending while the connection closes gets an error in place of the answer.
    q.on('end', () => a.writeHead(426, { ...head, upgrade: 'TLS/1.2, HTTP/1.1', ...(name() && { 'emberjar-https': to }), 'content-type': 'application/json' }).end(JSON.stringify({ error: name() ? `This server is only to be reached by https now. Use the address ${to}` : 'This server is only to be reached by https now.' }))).resume()
  })

  // What begins a connection of http is node's own. It gets the bare connections and the ones that come out of the encryption, so that
  // time limits, counting and closing are the same for both.
  const [begin] = server.listeners('connection')
  server.removeListener('connection', begin)
  const tls = createTls({ ALPNProtocols: ['http/1.1'], handshakeTimeout: patience }, socket => begin.call(server, socket))
  tls.on('tlsClientError', (e, socket) => socket.destroy())

  // `early` have said nothing yet, `wrapped` are encrypted: node's list of open connections does not know them, or not from the start.
  const early = new Set(), wrapped = new Set()
  server.on('connection', socket => {
    const leave = () => socket.destroy(), late = setTimeout(leave, patience)
    const settle = () => { clearTimeout(late); early.delete(socket); socket.removeListener('end', leave) }
    early.add(socket)
    // One that breaks off is nothing to talk about, but without a listener it would end the program.
    socket.on('error', () => {}).once('end', leave).once('close', () => { settle(); wrapped.delete(socket) })
    socket.once('data', first => {
      settle()
      socket.pause()
      socket.unshift(first)
      // Each handshake begins with this byte, and no request of http does.
      if (first[0] !== 0x16) { begin.call(server, socket); socket.resume() }
      else if (renew()) { wrapped.add(socket); tls.emit('connection', socket) }
      else socket.destroy()
    })
  })
  const { close, closeAllConnections } = server
  return Object.assign(server, {
    renew,
    close(done) { for (const s of early) s.destroy(); return close.call(server, done) },
    closeAllConnections() { for (const s of [...early, ...wrapped]) s.destroy(); closeAllConnections.call(server) },
  })
}
