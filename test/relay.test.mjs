import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRelay, parsePoke, parseSignal, MAX_PHONES, POKES_PER_SECOND, SIGNALS_PER_WINDOW } from '../server/relay.mjs'

function sock() {
  const s = { out: [], closed: false, send: (m) => s.out.push(JSON.parse(m)), close: () => { s.closed = true } }
  s.last = () => s.out.at(-1)
  return s
}
function open(relay) {
  const host = sock()
  const peer = relay.addHost(host)
  const { code, token } = host.out[0]
  return { host, peer, code, token }
}
const poke = JSON.stringify({ type: 'poke', x: 0.5, y: 0.5, dx: 0, dy: 0, tap: true })

test('parsePoke clamps ranges and rejects junk', () => {
  assert.deepEqual(parsePoke({ type: 'poke', x: 5, y: -1, dx: 9, dy: -9 }), { x: 1, y: 0, dx: 1, dy: -1, tap: false })
  assert.equal(parsePoke({ type: 'poke', x: 'a', y: 0, dx: 0, dy: 0 }), null)
  assert.equal(parsePoke({ type: 'poke', x: NaN, y: 0, dx: 0, dy: 0 }), null)
  assert.equal(parsePoke(null), null)
})

test('a phone joins and its pokes reach the host', () => {
  const relay = createRelay()
  const { host, code } = open(relay)
  const phone = sock()
  const peer = relay.addPhone(phone, { code })
  assert.equal(phone.last().type, 'joined')
  assert.equal(host.last().type, 'join')
  peer.message(poke)
  assert.equal(host.last().type, 'poke')
  peer.message('not json')
  peer.close()
  assert.equal(host.last().type, 'leave')
})

test('unknown rooms and full rooms are rejected', () => {
  const relay = createRelay()
  const lost = sock()
  assert.equal(relay.addPhone(lost, { code: 'ZZZZ' }), null)
  assert.equal(lost.last().reason, 'no-room')
  const { code } = open(relay)
  for (let i = 0; i < MAX_PHONES; i++) assert.ok(relay.addPhone(sock(), { code }))
  const extra = sock()
  assert.equal(relay.addPhone(extra, { code }), null)
  assert.equal(extra.last().reason, 'room-full')
})

test('flooding phones are rate limited per second', () => {
  let t = 0
  const relay = createRelay({ now: () => t })
  const { host, code } = open(relay)
  const peer = relay.addPhone(sock(), { code })
  for (let i = 0; i < POKES_PER_SECOND + 20; i++) peer.message(poke)
  assert.equal(host.out.filter((m) => m.type === 'poke').length, POKES_PER_SECOND)
  t = 1000
  peer.message(poke)
  assert.equal(host.out.filter((m) => m.type === 'poke').length, POKES_PER_SECOND + 1)
})

test('only the token holder can reclaim a room', () => {
  const relay = createRelay()
  const { peer, code, token } = open(relay)
  relay.addPhone(sock(), { code })
  peer.close()
  const thief = sock()
  relay.addHost(thief, { code, token: 'wrong' })
  assert.notEqual(thief.out[0].code, code)
  const back = sock()
  relay.addHost(back, { code, token })
  assert.equal(back.out[0].code, code)
  assert.equal(back.last().type, 'join')
})

test('empty rooms are cleaned up', () => {
  const relay = createRelay()
  const { peer, code } = open(relay)
  const phone = relay.addPhone(sock(), { code })
  peer.close()
  phone.close()
  assert.equal(relay.rooms.size, 0)
})

test('setup messages are routed between one phone and its screen', () => {
  const relay = createRelay()
  const { host, peer, code } = open(relay)
  const phone = sock()
  const player = relay.addPhone(phone, { code })
  const id = host.last().id
  player.message(JSON.stringify({ type: 'signal', data: { description: { type: 'offer', sdp: 'v=0', extra: 1 } } }))
  assert.deepEqual(host.last(), { type: 'signal', id, data: { description: { type: 'offer', sdp: 'v=0' } } })
  peer.message(JSON.stringify({ type: 'signal', id, data: { description: { type: 'answer', sdp: 'v=0' } } }))
  assert.equal(phone.last().data.description.type, 'answer')
})

test('setup messages are validated and capped', () => {
  const offer = { type: 'signal', data: { description: { type: 'offer', sdp: 'v=0' } } }
  assert.equal(parseSignal(offer, 'answer'), null)
  assert.equal(parseSignal({ type: 'signal', data: { description: { type: 'offer', sdp: 'x'.repeat(7000) } } }, 'offer'), null)
  assert.equal(parseSignal({ type: 'signal', data: {} }, 'offer'), null)
  const relay = createRelay({ now: () => 0 })
  const { host, code } = open(relay)
  const player = relay.addPhone(sock(), { code })
  for (let i = 0; i < SIGNALS_PER_WINDOW + 10; i++) player.message(JSON.stringify(offer))
  assert.equal(host.out.filter((m) => m.type === 'signal').length, SIGNALS_PER_WINDOW)
  player.message(poke) // setup traffic does not use up the poke allowance
  assert.equal(host.last().type, 'poke')
})
