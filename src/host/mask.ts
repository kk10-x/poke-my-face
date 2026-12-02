// Cleans up the raw person-confidence mask: steadies flicker over time, applies
// the strictness threshold and drops small islands (bits of furniture, noise).

const CELL = 4 // island detection runs on a grid this many pixels coarse
/** Blobs smaller than this share of the largest one are dropped. */
const KEEP_RATIO = 0.25
const SMOOTHING = 0.6 // weight of the newest frame

export function maskCleaner() {
  let smooth = new Float32Array(0)

  /** `confidence(i)` is 0..1 "this pixel is a person". Writes 0 or 255 into `out`. */
  return function clean(confidence: (i: number) => number, w: number, h: number, threshold: number, out: Uint8Array) {
    const fresh = smooth.length !== w * h
    if (fresh) smooth = new Float32Array(w * h)
    for (let i = 0; i < smooth.length; i++) {
      const v = confidence(i)
      smooth[i] = fresh ? v : smooth[i] + SMOOTHING * (v - smooth[i])
    }

    const gw = Math.ceil(w / CELL)
    const gh = Math.ceil(h / CELL)
    const solid = new Uint8Array(gw * gh)
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        const px = Math.min(w - 1, x * CELL + (CELL >> 1))
        const py = Math.min(h - 1, y * CELL + (CELL >> 1))
        solid[y * gw + x] = smooth[py * w + px] >= threshold ? 1 : 0
      }
    }

    // Flood fill to find connected blobs.
    const label = new Int32Array(gw * gh)
    const sizes = [0]
    const stack: number[] = []
    for (let start = 0; start < solid.length; start++) {
      if (!solid[start] || label[start]) continue
      const id = sizes.push(0) - 1
      label[start] = id
      stack.push(start)
      while (stack.length) {
        const c = stack.pop()!
        sizes[id]++
        const x = c % gw
        const around = [x > 0 ? c - 1 : -1, x < gw - 1 ? c + 1 : -1, c - gw, c + gw]
        for (const n of around) {
          if (n >= 0 && n < solid.length && solid[n] && !label[n]) {
            label[n] = id
            stack.push(n)
          }
        }
      }
    }
    const biggest = Math.max(...sizes)

    // Keep large blobs, grown by one cell so their fine edges survive.
    const keep = new Uint8Array(gw * gh)
    for (let c = 0; c < label.length; c++) {
      if (!label[c] || sizes[label[c]] < biggest * KEEP_RATIO) continue
      const cx = c % gw
      const cy = (c / gw) | 0
      for (let y = Math.max(0, cy - 1); y <= Math.min(gh - 1, cy + 1); y++) {
        for (let x = Math.max(0, cx - 1); x <= Math.min(gw - 1, cx + 1); x++) keep[y * gw + x] = 1
      }
    }

    for (let y = 0; y < h; y++) {
      const row = ((y / CELL) | 0) * gw
      for (let x = 0; x < w; x++) {
        const i = y * w + x
        out[i] = keep[row + ((x / CELL) | 0)] && smooth[i] >= threshold ? 255 : 0
      }
    }
  }
}
