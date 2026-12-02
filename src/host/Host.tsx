import { useEffect, useRef, useState } from 'react'
import * as THREE from 'three'
import QRCode from 'qrcode'
import { Engine, LEVELS } from './engine'
import { qualityController } from './quality'
import { cameraSource, demoSource, MODELS, type ModelName, type Source } from './sources'
import { appUrl, connect } from '../net'
import { screenPeers } from '../direct'

interface Room { code: string; url: string; qr: string }

/** The address a phone should open. localhost means nothing to a phone. */
async function joinUrl(code: string) {
  const info = await fetch(appUrl('api/info')).then((r) => r.json())
  const base = info.publicUrl ? new URL(`${info.publicUrl.replace(/\/$/, '')}/`) : appUrl('.')
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)
  if (local && info.lan[0]) base.hostname = info.lan[0]
  const url = new URL('join', base)
  url.search = `room=${code}`
  return url.href
}

export default function Host() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const cursorsRef = useRef<HTMLDivElement>(null)
  const controls = useRef({ toggleSource: () => {}, toggleModel: () => {} })
  const strictness = useRef(Number(localStorage.getItem('strictness') ?? 0.7))
  const [strict, setStrict] = useState(strictness.current)
  const [room, setRoom] = useState<Room | null>(null)
  const [players, setPlayers] = useState(0)
  const [direct, setDirect] = useState(0)
  const [stats, setStats] = useState({ fps: 0, count: 0, pokes: 0, cost: 0 })
  const [sourceKind, setSourceKind] = useState<Source['kind']>('demo')
  const [notice, setNotice] = useState('')
  const [online, setOnline] = useState(false)
  // Small screens start with the QR code tucked away so it doesn't cover the face.
  const [showQr, setShowQr] = useState(() => (localStorage.getItem('qr') ?? (matchMedia('(max-width: 700px), (max-height: 500px)').matches ? 'off' : 'on')) === 'on')
  const [model, setModel] = useState<ModelName>('sharp')

  useEffect(() => {
    const canvas = canvasRef.current!
    const params = new URLSearchParams(location.search)
    const fixed = LEVELS.indexOf(Number(params.get('n')))
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' })
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5))
    renderer.setClearColor('#07060d')

    const start = fixed >= 0 ? fixed : 2
    const quality = qualityController(start, LEVELS.length)
    let level = start
    let source = demoSource()
    let engine = new Engine(renderer, LEVELS[level], source.aspect)
    let alive = true
    let switching = false
    const fit = () => engine.resize(canvas.clientWidth, canvas.clientHeight)
    fit()
    window.addEventListener('resize', fit)

    const asked = params.get('model')
    // Phones get the small model unless asked otherwise: the large one costs them frames.
    const preferred: ModelName = matchMedia('(pointer: coarse)').matches ? 'fast' : 'sharp'
    let modelName: ModelName = asked && asked in MODELS ? (asked as ModelName) : preferred
    setModel(modelName)
    const maskWidth = Number(params.get('mask')) || 256

    async function useSource(kind: Source['kind']) {
      if (switching) return
      switching = true
      try {
        if (kind === 'camera') setNotice('Starting camera…')
        const next = kind === 'camera' ? await cameraSource(modelName, maskWidth) : demoSource()
        if (!alive) return next.dispose()
        source.dispose()
        source = next
        setSourceKind(next.kind)
        setNotice(next.note)
      } catch (err) {
        setNotice(`Camera unavailable (${(err as Error).message}). Showing the demo face.`)
      } finally {
        switching = false
      }
    }
    controls.current.toggleSource = () => void useSource(source.kind === 'camera' ? 'demo' : 'camera')
    controls.current.toggleModel = () => {
      if (switching) return
      modelName = modelName === 'fast' ? 'sharp' : 'fast'
      setModel(modelName)
      void useSource('camera')
    }
    if (!params.has('demo')) void useSource('camera')

    // ---- pokes: from phones, and from the mouse on this screen ----
    const cursors = new Map<number, { el: HTMLElement; x: number; y: number; t: number }>()
    let pokeCount = 0
    let lastPoke = 0
    const poke = (x: number, y: number, dx: number, dy: number, tap: boolean, seconds: number) => {
      pokeCount++
      lastPoke = performance.now()
      const speed = (d: number) => THREE.MathUtils.clamp(d / Math.max(seconds, 0.016), -5, 5)
      engine.poke(x, y, speed(dx), speed(dy), tap)
    }
    const point = new THREE.Vector3()
    const placeCursor = (el: HTMLElement, x: number, y: number) => {
      point.set(x, y, 0.1).project(engine.camera)
      el.style.transform = `translate(${((point.x + 1) / 2) * canvas.clientWidth}px, ${((1 - point.y) / 2) * canvas.clientHeight}px)`
    }

    // A poke from a player, whichever route it took.
    const playerPoke = (id: number, msg: { x: number; y: number; dx: number; dy: number; tap: boolean }) => {
      const c = cursors.get(id)
      if (!c) return
      const now = performance.now()
      // Pad coordinates (0..1, y down) to world units.
      c.x = (msg.x * 2 - 1) * engine.aspect
      c.y = 1 - msg.y * 2
      poke(c.x, c.y, msg.dx * 2 * engine.aspect, -msg.dy * 2, msg.tap, (now - c.t) / 1000)
      c.t = now
      c.el.style.opacity = '1'
      placeCursor(c.el, c.x, c.y)
    }
    const peers = screenPeers(
      params.get('direct') !== 'off',
      (id, data) => link.send({ type: 'signal', id, data }),
      playerPoke,
      (n) => { if (alive) setDirect(n) },
    )

    let token = ''
    let code = ''
    const link = connect(
      (): Record<string, string> => (code ? { role: 'host', room: code, token } : { role: 'host' }),
      (msg) => {
        if (msg.type === 'room') {
          const changed = msg.code !== code
          code = msg.code
          token = msg.token
          // The server resends the player list after every (re)connect.
          cursors.forEach((c) => c.el.remove())
          cursors.clear()
          peers.closeAll()
          setPlayers(0)
          if (changed) {
            void joinUrl(code).then(async (url) => {
              const qr = await QRCode.toDataURL(url, { margin: 1, width: 320 })
              if (alive) setRoom({ code: msg.code, url, qr })
            })
          }
        } else if (msg.type === 'join') {
          const el = document.createElement('div')
          el.className = 'cursor'
          el.style.setProperty('--c', msg.color)
          el.style.opacity = '0'
          cursorsRef.current!.append(el)
          cursors.set(msg.id, { el, x: 0, y: 0, t: 0 })
          setPlayers(cursors.size)
        } else if (msg.type === 'leave') {
          cursors.get(msg.id)?.el.remove()
          cursors.delete(msg.id)
          peers.drop(msg.id)
          setPlayers(cursors.size)
        } else if (msg.type === 'poke') {
          playerPoke(msg.id, msg)
        } else if (msg.type === 'signal') {
          if (cursors.has(msg.id)) void peers.signal(msg.id, msg.data)
        }
      },
      setOnline,
    )

    const ray = new THREE.Raycaster()
    const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0)
    let last: { x: number; y: number; t: number } | null = null
    const mouse = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect()
      const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, 1 - ((e.clientY - rect.top) / rect.height) * 2)
      ray.setFromCamera(ndc, engine.camera)
      const hit = ray.ray.intersectPlane(plane, new THREE.Vector3())
      if (!hit) return
      const now = performance.now()
      const tap = e.type === 'pointerdown'
      poke(hit.x, hit.y, last && !tap ? hit.x - last.x : 0, last && !tap ? hit.y - last.y : 0, tap, last ? (now - last.t) / 1000 : 0)
      last = { x: hit.x, y: hit.y, t: now }
    }
    canvas.addEventListener('pointermove', mouse)
    canvas.addEventListener('pointerdown', mouse)

    // ---- frame loop, with automatic quality step-down ----
    let raf = 0
    let prev = performance.now()
    let frames = 0
    let elapsed = 0
    let warmup = 3
    const rebuild = () => {
      engine.dispose()
      engine = new Engine(renderer, LEVELS[level], source.aspect)
      fit()
    }
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop)
      const dt = (now - prev) / 1000
      prev = now
      source.threshold = strictness.current
      source.update()
      if (source.aspect !== engine.aspect) rebuild()
      engine.render(source, dt)
      cursors.forEach((c) => { if (now - c.t > 900) c.el.style.opacity = '0' })
      if (dt > 0.5) return void (frames = elapsed = 0) // the tab was hidden
      frames++
      elapsed += dt
      if (elapsed < 1) return
      const fps = Math.round(frames / elapsed)
      setStats({ fps, count: engine.count, pokes: pokeCount, cost: Math.round(source.cost) })
      frames = elapsed = 0
      if (warmup > 0) return void warmup--
      // A hidden or unfocused window is throttled; that says nothing about the GPU.
      const next = fixed < 0 && !document.hidden && document.hasFocus() ? quality.sample(fps, now - lastPoke > 3000) : null
      if (next === null) return
      level = next
      rebuild()
      warmup = 2
    }
    raf = requestAnimationFrame(loop)

    return () => {
      alive = false
      cancelAnimationFrame(raf)
      link.close()
      peers.closeAll()
      window.removeEventListener('resize', fit)
      canvas.removeEventListener('pointermove', mouse)
      canvas.removeEventListener('pointerdown', mouse)
      cursors.forEach((c) => c.el.remove())
      source.dispose()
      engine.dispose()
      renderer.dispose()
    }
  }, [])

  return (
    <main className="host">
      <canvas ref={canvasRef} />
      <div ref={cursorsRef} className="cursors" />
      <header>
        <h1>Poke My Face</h1>
        <p>{stats.count.toLocaleString()} particles · {stats.fps} fps · {stats.pokes.toLocaleString()} pokes{stats.cost > 0 && ` · cut-out ${stats.cost} ms`}</p>
        <button onClick={() => controls.current.toggleSource()}>
          {sourceKind === 'camera' ? 'Use demo face' : 'Use my camera'}
        </button>
        {sourceKind === 'camera' && (
          <button onClick={() => controls.current.toggleModel()}>
            {model === 'fast' ? 'Sharper cut-out' : 'Faster cut-out'}
          </button>
        )}
        {sourceKind === 'camera' && (
          <label>
            Cut-out strictness
            <input
              type="range" min="0.3" max="0.97" step="0.01" value={strict}
              onChange={(e) => {
                strictness.current = Number(e.target.value)
                setStrict(strictness.current)
                localStorage.setItem('strictness', e.target.value)
              }}
            />
          </label>
        )}
        {notice && <p className="notice">{notice}</p>}
      </header>
      <button
        className="qr-toggle"
        aria-expanded={showQr}
        onClick={() => {
          localStorage.setItem('qr', showQr ? 'off' : 'on')
          setShowQr(!showQr)
        }}
      >
        {showQr ? 'Hide QR' : `Show QR${room ? ` · ${room.code}` : ''} · ${players} playing`}
      </button>
      <aside hidden={!showQr}>
        {room && online ? (
          <>
            <img src={room.qr} alt={`QR code to join room ${room.code}`} />
            <strong>{room.code}</strong>
            <span>Scan to poke · {players} playing{direct > 0 && ` (${direct} direct)`}</span>
            <a href={room.url} target="_blank" rel="noreferrer">{room.url}</a>
          </>
        ) : <span>Connecting to the relay…</span>}
      </aside>
    </main>
  )
}
