// Direct phone-to-screen pokes over a WebRTC data channel. The relay only
// carries the setup messages; if no direct path opens, pokes keep using it.

export interface Signal {
  description?: RTCSessionDescriptionInit
  candidate?: RTCIceCandidateInit
}
export interface Poke { x: number; y: number; dx: number; dy: number; tap: boolean }

const MAX_PER_SECOND = 60
const MAX_BYTES = 512
// Stale pokes are noise: never resend or reorder-wait for them.
const CHANNEL: RTCDataChannelInit = { ordered: false, maxRetransmits: 0 }

const config = (stun: string): RTCConfiguration => ({ iceServers: stun ? [{ urls: stun }] : [] })

/** Holds candidates that arrive before the remote description is in place. */
function candidateQueue(pc: RTCPeerConnection) {
  let waiting: RTCIceCandidateInit[] = []
  const add = (c: RTCIceCandidateInit) => pc.addIceCandidate(c).catch((e) => console.warn('Bad candidate', e))
  return {
    push(c: RTCIceCandidateInit) {
      if (pc.remoteDescription) void add(c)
      else waiting.push(c)
    },
    flush() {
      waiting.forEach((c) => void add(c))
      waiting = []
    },
  }
}

export interface PhonePeer {
  start(): Promise<void>
  signal(data: Signal): Promise<void>
  /** False when there is no healthy direct channel; use the relay instead. */
  send(msg: object): boolean
  close(): void
}

export function phonePeer(stun: Promise<string>, signal: (data: Signal) => void, onChange: (direct: boolean) => void): PhonePeer {
  let pc: RTCPeerConnection | null = null
  let channel: RTCDataChannel | null = null
  let queue: ReturnType<typeof candidateQueue> | null = null
  let attempt = 0

  const healthy = () => channel?.readyState === 'open' && pc?.connectionState === 'connected'
  const update = () => onChange(healthy())
  function close() {
    attempt++
    pc?.close()
    pc = channel = queue = null
    onChange(false)
  }

  return {
    async start() {
      close()
      const mine = attempt
      if (typeof RTCPeerConnection === 'undefined') return
      const server = await stun
      if (mine !== attempt) return // superseded while waiting
      const next = new RTCPeerConnection(config(server))
      pc = next
      queue = candidateQueue(next)
      channel = next.createDataChannel('pokes', CHANNEL)
      channel.onopen = channel.onclose = update
      next.onconnectionstatechange = update
      next.onicecandidate = (e) => { if (e.candidate && mine === attempt) signal({ candidate: e.candidate.toJSON() }) }
      try {
        const offer = await next.createOffer()
        if (mine !== attempt) return
        signal({ description: { type: 'offer', sdp: offer.sdp } })
        await next.setLocalDescription(offer) // candidates follow the offer
      } catch (e) {
        console.warn('Direct connection unavailable', e)
      }
    },
    async signal({ description, candidate }) {
      if (!pc) return
      try {
        if (candidate) queue!.push(candidate)
        if (description) {
          await pc.setRemoteDescription(description)
          queue?.flush()
        }
      } catch (e) {
        console.warn('Direct connection failed', e)
      }
    },
    send(msg) {
      if (!healthy() || channel!.bufferedAmount > 2048) return false
      channel!.send(JSON.stringify(msg))
      return true
    },
    close,
  }
}

/** Same checks the relay applies, for pokes that never pass through it. */
function readPoke(raw: unknown): Poke | null {
  if (typeof raw !== 'string' || raw.length > MAX_BYTES) return null
  try {
    const m = JSON.parse(raw)
    if (m?.type !== 'poke' || ![m.x, m.y, m.dx, m.dy].every(Number.isFinite)) return null
    const clamp = (v: number, lo: number) => Math.min(1, Math.max(lo, v))
    return { x: clamp(m.x, 0), y: clamp(m.y, 0), dx: clamp(m.dx, -1), dy: clamp(m.dy, -1), tap: m.tap === true }
  } catch {
    return null
  }
}

export function screenPeers(
  enabled: boolean,
  signal: (id: number, data: Signal) => void,
  onPoke: (id: number, poke: Poke) => void,
  onCount: (direct: number) => void,
) {
  const peers = new Map<number, { pc: RTCPeerConnection; queue: ReturnType<typeof candidateQueue> }>()
  const stun: Promise<string> = fetch(new URL('api/info', document.baseURI)).then((r) => r.json()).then((i) => i.stun, () => '')
  const count = () => onCount([...peers.values()].filter((p) => p.pc.connectionState === 'connected').length)

  function drop(id: number) {
    peers.get(id)?.pc.close()
    peers.delete(id)
    count()
  }

  // Setup messages are handled one at a time so a candidate can't overtake its offer.
  let chain: Promise<void> = Promise.resolve()

  async function handle(id: number, { description, candidate }: Signal) {
    if (description) {
      drop(id)
      const pc = new RTCPeerConnection(config(await stun))
      const entry = { pc, queue: candidateQueue(pc) }
      peers.set(id, entry)
      pc.onconnectionstatechange = count
      pc.onicecandidate = (e) => { if (e.candidate) signal(id, { candidate: e.candidate.toJSON() }) }
      pc.ondatachannel = ({ channel }) => {
        let windowStart = 0
        let seen = 0
        channel.onmessage = (e) => {
          const now = performance.now()
          if (now - windowStart >= 1000) { windowStart = now; seen = 0 }
          const poke = ++seen <= MAX_PER_SECOND ? readPoke(e.data) : null
          if (poke) onPoke(id, poke)
        }
      }
      await pc.setRemoteDescription(description)
      entry.queue.flush()
      const answer = await pc.createAnswer()
      signal(id, { description: { type: 'answer', sdp: answer.sdp } })
      await pc.setLocalDescription(answer)
    } else if (candidate) {
      peers.get(id)?.queue.push(candidate)
    }
  }

  return {
    signal(id: number, data: Signal) {
      if (!enabled || typeof RTCPeerConnection === 'undefined') return Promise.resolve()
      chain = chain.then(() => handle(id, data)).catch((e) => console.warn('Direct connection failed', e))
      return chain
    },
    drop,
    closeAll() {
      ;[...peers.keys()].forEach(drop)
    },
  }
}
