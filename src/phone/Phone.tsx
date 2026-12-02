import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { appUrl, connect, type Link } from '../net'
import { phonePeer, type PhonePeer } from '../direct'

const SEND_EVERY_MS = 33
const REASONS: Record<string, string> = {
  'no-room': 'That room does not exist. Scan the code on the big screen again.',
  'room-full': 'This room is full.',
}

export default function Phone() {
  const code = (new URLSearchParams(location.search).get('room') ?? '').toUpperCase()
  const link = useRef<Link | null>(null)
  const peer = useRef<PhonePeer | null>(null)
  const [direct, setDirect] = useState(false)
  const dot = useRef<HTMLDivElement>(null)
  const last = useRef({ x: 0, y: 0, t: 0 })
  const [color, setColor] = useState('')
  const [status, setStatus] = useState('Joining…')

  useEffect(() => {
    let failed = false
    // Until (and unless) a direct channel opens, pokes go through the relay.
    const own = phonePeer(
      fetch(appUrl('api/info')).then((r) => r.json()).then((i) => i.stun as string, () => ''),
      (data) => link.current?.send({ type: 'signal', data }),
      setDirect,
    )
    peer.current = own
    link.current = connect(
      () => ({ role: 'phone', room: code }),
      (msg) => {
        if (msg.type === 'joined') { setColor(msg.color); setStatus(''); void own.start() }
        else if (msg.type === 'signal') void own.signal(msg.data)
        else if (msg.type === 'host-left') { own.close(); setStatus('The big screen disconnected. Waiting for it…') }
        else if (msg.type === 'host-back') { setStatus(''); void own.start() }
        else if (msg.type === 'error') { failed = true; setStatus(REASONS[msg.reason] ?? 'Could not join.') }
      },
      (online) => {
        if (online) return
        own.close()
        if (!failed) setStatus('Reconnecting…')
      },
    )
    return () => {
      own.close()
      link.current?.close()
    }
  }, [code])

  function handle(e: PointerEvent<HTMLDivElement>) {
    const tap = e.type === 'pointerdown'
    if (!tap && !e.currentTarget.hasPointerCapture(e.pointerId)) return
    if (tap) {
      e.currentTarget.setPointerCapture(e.pointerId)
      navigator.vibrate?.(15)
    }
    const now = performance.now()
    if (!tap && now - last.current.t < SEND_EVERY_MS) return
    const r = e.currentTarget.getBoundingClientRect()
    const x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width))
    const y = Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))
    const msg = { type: 'poke', x, y, dx: tap ? 0 : x - last.current.x, dy: tap ? 0 : y - last.current.y, tap }
    if (!peer.current?.send(msg)) link.current?.send(msg)
    last.current = { x, y, t: now }
    if (dot.current) {
      dot.current.style.left = `${x * 100}%`
      dot.current.style.top = `${y * 100}%`
    }
  }

  return (
    <main className="phone" style={{ ['--c' as string]: color || '#888' }}>
      <h1>Poke the face</h1>
      <p>{status || 'Tap or swipe. Watch your colour on the big screen.'}</p>
      <div className="pad" onPointerDown={handle} onPointerMove={handle}>
        <div ref={dot} className="dot" />
      </div>
      <p className="code">Room {code || '????'} · {direct ? 'direct connection' : 'via server'}</p>
      <p className="fine">A direct connection lets this phone and the screen see each other's IP address.</p>
    </main>
  )
}
