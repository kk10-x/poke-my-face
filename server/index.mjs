// HTTP + WebSocket server. Serves the built client from dist/ and relays pokes.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { networkInterfaces } from 'node:os'
import { extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WebSocketServer } from 'ws'
import { createRelay } from './relay.mjs'

const PORT = Number(process.env.PORT ?? 8787)
const PUBLIC_URL = process.env.PUBLIC_URL ?? '' // set when behind a tunnel or reverse proxy
const DIST = resolve(fileURLToPath(new URL('../dist', import.meta.url)))
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' }

/** Private IPv4 addresses a phone on the same Wi-Fi could reach, likeliest first. */
function lanAddresses() {
  const rank = (ip) => (ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : 2)
  return Object.values(networkInterfaces()).flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal && !i.address.startsWith('169.254.'))
    .map((i) => i.address)
    .sort((a, b) => rank(a) - rank(b))
}

const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url ?? '/', 'http://x')
  if (pathname === '/api/info') {
    res.writeHead(200, { 'content-type': 'application/json' })
    return res.end(JSON.stringify({ publicUrl: PUBLIC_URL, lan: lanAddresses() }))
  }
  // Anything without a file extension is a client route and gets index.html.
  const rel = extname(pathname) ? pathname.slice(1) : 'index.html'
  const file = resolve(join(DIST, rel))
  if (!file.startsWith(DIST + sep)) { res.writeHead(403); return res.end() }
  try {
    const body = await readFile(file)
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' })
    res.end(body)
  } catch {
    res.writeHead(404)
    res.end('Not found. Did you run `npm run build`?')
  }
})

const relay = createRelay()
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 512 })

wss.on('connection', (ws, req) => {
  const q = new URL(req.url ?? '/', 'http://x').searchParams
  const params = { code: q.get('room')?.toUpperCase(), token: q.get('token') }
  const peer = q.get('role') === 'host' ? relay.addHost(ws, params) : relay.addPhone(ws, params)
  if (!peer) return
  ws.isAlive = true
  ws.on('pong', () => { ws.isAlive = true })
  ws.on('message', (data) => peer.message(data.toString()))
  ws.on('close', () => peer.close())
  ws.on('error', () => ws.terminate())
})

// Phones that lock their screen vanish without a close frame; ping them out.
setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) { ws.terminate(); continue }
    ws.isAlive = false
    ws.ping()
  }
}, 15000).unref()

server.listen(PORT, () => console.log(`poke-my-face relay on http://localhost:${PORT}`))
