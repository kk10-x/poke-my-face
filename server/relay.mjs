// Room relay: one host screen per room, many phones. Phones send pokes, the
// relay validates them and forwards to the host. No video ever passes through.
// Transport-agnostic (takes anything with send/close) so it can be unit tested.
import { randomBytes, randomInt } from 'node:crypto'

export const MAX_PHONES = 12
export const MAX_ROOMS = 100
export const POKES_PER_SECOND = 60
// No I/O/0/1: the code may be read off a screen and typed.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
export const COLORS = ['#ff5d73', '#ffd23f', '#3ee6a8', '#4cc9f0', '#b388ff', '#ff9f45',
  '#f72585', '#9ef01a', '#00f5d4', '#fee440', '#7b9cff', '#ff70e0']

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
const num = (v) => typeof v === 'number' && Number.isFinite(v)

/** Returns a clean poke message, or null if the payload is not a valid poke. */
export function parsePoke(msg) {
  if (!msg || msg.type !== 'poke') return null
  const { x, y, dx, dy, tap } = msg
  if (![x, y, dx, dy].every(num)) return null
  return {
    x: clamp(x, 0, 1), y: clamp(y, 0, 1),
    dx: clamp(dx, -1, 1), dy: clamp(dy, -1, 1),
    tap: tap === true,
  }
}

export function createRelay({ now = Date.now } = {}) {
  const rooms = new Map() // code -> { token, host, phones: Map<id, phone> }
  let nextId = 1

  const send = (sock, obj) => { if (sock) sock.send(JSON.stringify(obj)) }

  function newCode() {
    let code
    do {
      code = Array.from({ length: 4 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('')
    } while (rooms.has(code))
    return code
  }

  /** A host opens a room, or reclaims its old one after a reload using the token. */
  function addHost(sock, { code, token } = {}) {
    let room = code ? rooms.get(code) : undefined
    if (room && room.token !== token) room = undefined
    if (room) {
      room.host?.close()
    } else {
      if (rooms.size >= MAX_ROOMS) { send(sock, { type: 'error', reason: 'server-full' }); sock.close(); return null }
      code = newCode()
      room = { token: randomBytes(12).toString('hex'), host: null, phones: new Map() }
      rooms.set(code, room)
    }
    room.host = sock
    send(sock, { type: 'room', code, token: room.token })
    for (const p of room.phones.values()) {
      send(sock, { type: 'join', id: p.id, color: p.color })
      send(p.sock, { type: 'host-back' })
    }
    return {
      message() {},
      close() {
        if (room.host !== sock) return // already replaced by a reconnect
        room.host = null
        if (room.phones.size === 0) rooms.delete(code)
        else for (const p of room.phones.values()) send(p.sock, { type: 'host-left' })
      },
    }
  }

  function addPhone(sock, { code } = {}) {
    const room = code ? rooms.get(code) : undefined
    const reject = (reason) => { send(sock, { type: 'error', reason }); sock.close(); return null }
    if (!room) return reject('no-room')
    if (room.phones.size >= MAX_PHONES) return reject('room-full')

    const used = new Set([...room.phones.values()].map((p) => p.color))
    const phone = { id: nextId++, color: COLORS.find((c) => !used.has(c)), sock, windowStart: now(), count: 0 }
    room.phones.set(phone.id, phone)
    send(sock, { type: 'joined', color: phone.color })
    send(room.host, { type: 'join', id: phone.id, color: phone.color })

    return {
      message(raw) {
        const t = now()
        if (t - phone.windowStart >= 1000) { phone.windowStart = t; phone.count = 0 }
        if (++phone.count > POKES_PER_SECOND) return
        let msg
        try { msg = JSON.parse(raw) } catch { return }
        const poke = parsePoke(msg)
        if (poke) send(room.host, { type: 'poke', id: phone.id, ...poke })
      },
      close() {
        if (!room.phones.delete(phone.id)) return
        send(room.host, { type: 'leave', id: phone.id })
        if (!room.host && room.phones.size === 0) rooms.delete(code)
      },
    }
  }

  return { addHost, addPhone, rooms }
}
