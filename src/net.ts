// A WebSocket that reconnects, with the URL rebuilt on every attempt so the
// host can reclaim its room with the latest token.
export interface Link {
  send(msg: object): void
  close(): void
}

/** Resolves a path against wherever the app is mounted ("/" or "/some-prefix/"). */
export const appUrl = (path: string) => new URL(path, document.baseURI)

export function connect(
  query: () => Record<string, string>,
  onMessage: (msg: any) => void,
  onStatus: (online: boolean) => void,
): Link {
  let ws: WebSocket
  let stopped = false
  let timer = 0
  const open = () => {
    const url = appUrl('ws')
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    url.search = new URLSearchParams(query()).toString()
    ws = new WebSocket(url)
    ws.onopen = () => onStatus(true)
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data)
      if (msg.type === 'error') stopped = true // retrying won't fix a bad code
      onMessage(msg)
    }
    ws.onclose = () => {
      onStatus(false)
      if (!stopped) timer = window.setTimeout(open, 1500)
    }
  }
  open()
  return {
    send(msg) {
      // Drop rather than queue when the network backs up: stale pokes are noise.
      if (ws.readyState === WebSocket.OPEN && ws.bufferedAmount < 2048) ws.send(JSON.stringify(msg))
    },
    close() {
      stopped = true
      clearTimeout(timer)
      ws.close()
    },
  }
}
