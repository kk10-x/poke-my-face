// Where the particles get their picture: a webcam with person segmentation, or a
// drawn demo face so everything can be tried (and tested) without a camera.
import * as THREE from 'three'
import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision'
import { maskCleaner } from './mask'
import { framing, LANDSCAPE } from './framing'

export interface Source {
  kind: 'camera' | 'demo'
  color: THREE.Texture
  /** Person mask, red channel. Row order is given by `maskTopDown`. */
  mask: THREE.Texture
  maskTopDown: boolean
  /** Width over height of the picture. Changes if a phone camera is rotated. */
  aspect: number
  /** Crop that maps the particle grid onto the source frame. */
  crop: THREE.Vector2
  mirror: boolean
  note: string
  /** Cut-out strictness: person confidence needed to keep a pixel. */
  threshold: number
  /** Recent cost of one cut-out pass in milliseconds (0 when there is none). */
  cost: number
  update(): void
  dispose(): void
}

const MEDIAPIPE_VERSION = '1.2.3' // keep in step with package.json
const WASM = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/wasm`
const MODELS_AT = 'https://storage.googleapis.com/mediapipe-models/image_segmenter'
export const MODELS = {
  /** Small and quick; tends to take chairs with it. One mask: person. */
  fast: { url: `${MODELS_AT}/selfie_segmenter/float16/latest/selfie_segmenter.tflite`, backgroundFirst: false },
  /** Six classes (background, hair, skin, clothes...). Larger and slower. */
  sharp: { url: `${MODELS_AT}/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite`, backgroundFirst: true },
}
export type ModelName = keyof typeof MODELS

function maskTexture(data: Uint8Array<ArrayBuffer>, w: number, h: number) {
  const t = new THREE.DataTexture(data, w, h, THREE.RedFormat, THREE.UnsignedByteType)
  t.magFilter = t.minFilter = THREE.LinearFilter
  t.unpackAlignment = 1
  t.needsUpdate = true
  return t
}

export async function cameraSource(modelName: ModelName, maskWidth = 256): Promise<Source> {
  const model = MODELS[modelName]
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera needs localhost or HTTPS')
  const stream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 }, audio: false })
  const video = document.createElement('video')
  video.muted = true
  video.playsInline = true
  video.srcObject = stream
  await video.play()

  let color = new THREE.VideoTexture(video)
  let mask: THREE.DataTexture = maskTexture(new Uint8Array([255]), 1, 1)
  let segmenter: ImageSegmenter | null = null
  let note = ''
  const clean = maskCleaner()
  // The models look at about 256 px anyway. Handing them a small copy of the
  // frame keeps the mask (read back and cleaned on the CPU) small too.
  const small = document.createElement('canvas')
  const smallCtx = small.getContext('2d')!
  let size = ''
  /** Sizes the copy and the crop to the frame; true if the frame changed shape. */
  const reframe = () => {
    const { videoWidth: w, videoHeight: h } = video
    if (size === `${w}x${h}`) return false
    size = `${w}x${h}`
    const scale = Math.min(1, maskWidth / Math.max(w, h))
    small.width = Math.round(w * scale)
    small.height = Math.round(h * scale)
    return true
  }
  reframe()
  const first = framing(video.videoWidth, video.videoHeight)
  try {
    const files = await FilesetResolver.forVisionTasks(WASM)
    segmenter = await ImageSegmenter.createFromOptions(files, {
      baseOptions: { modelAssetPath: model.url, delegate: 'GPU' },
      runningMode: 'VIDEO',
      outputConfidenceMasks: true,
      outputCategoryMask: false,
    })
  } catch (err) {
    console.warn('Segmentation unavailable', err)
    note = 'Person cut-out unavailable; showing the whole frame.'
  }

  let frame = 0
  let lastTime = -1
  const source: Source = {
    kind: 'camera',
    color,
    mask,
    maskTopDown: true,
    aspect: first.aspect,
    crop: new THREE.Vector2(first.cropX, first.cropY),
    mirror: true,
    note,
    threshold: 0.7,
    cost: 0,
    update() {
      if (reframe()) {
        const next = framing(video.videoWidth, video.videoHeight)
        source.aspect = next.aspect
        source.crop.set(next.cropX, next.cropY)
        color.dispose() // a texture cannot change size in place
        color = new THREE.VideoTexture(video)
        source.color = color
      }
      // The mask moves slowly, so segment every 2nd frame, or less often when a
      // pass is expensive, leaving most frames free to draw particles.
      const every = source.cost > 24 ? 4 : source.cost > 12 ? 3 : 2
      if (!segmenter || ++frame < every || video.currentTime === lastTime) return
      frame = 0
      lastTime = video.currentTime
      const began = performance.now()
      smallCtx.drawImage(video, 0, 0, small.width, small.height)
      segmenter.segmentForVideo(small, began, (result) => {
        const m = result.confidenceMasks?.at(model.backgroundFirst ? 0 : -1)
        if (!m) return
        const floats = m.getAsFloat32Array()
        if (mask.image.width !== m.width || mask.image.height !== m.height) {
          mask.dispose()
          mask = maskTexture(new Uint8Array(m.width * m.height), m.width, m.height)
          source.mask = mask
        }
        const out = mask.image.data as Uint8Array
        const confidence = model.backgroundFirst ? (i: number) => 1 - floats[i] : (i: number) => floats[i]
        clean(confidence, m.width, m.height, source.threshold, out)
        mask.needsUpdate = true
        const ms = performance.now() - began
        source.cost = source.cost ? source.cost * 0.9 + ms * 0.1 : ms
      })
    },
    dispose() {
      stream.getTracks().forEach((t) => t.stop())
      segmenter?.close()
      color.dispose()
      mask.dispose()
    },
  }
  return source
}

function drawDemo(ctx: CanvasRenderingContext2D, t: number, asMask: boolean) {
  const { width: w, height: h } = ctx.canvas
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, w, h)
  const sway = Math.sin(t * 0.8) * 10
  const paint = (color: string) => { ctx.fillStyle = asMask ? '#fff' : color; ctx.fill() }
  const ellipse = (x: number, y: number, rx: number, ry: number, color: string) => {
    ctx.beginPath(); ctx.ellipse(x + sway, y, rx, ry, 0, 0, Math.PI * 2); paint(color)
  }
  ellipse(320, 520, 230, 130, '#3a5bd9') // shoulders
  ellipse(320, 340, 55, 80, '#c98a68') // neck
  ellipse(320, 190, 135, 150, '#2b1d18') // hair
  ellipse(320, 225, 112, 138, '#e8ac86') // face
  ellipse(320, 105, 118, 55, '#2b1d18') // fringe
  if (asMask) return
  const blink = t % 3.5 < 0.14 ? 0.12 : 1
  for (const x of [276, 364]) {
    ellipse(x, 205, 24, 15 * blink, '#fff')
    ellipse(x + Math.sin(t) * 5, 205, 9, 10 * blink, '#24150f')
    ellipse(x, 176, 28, 5, '#3a251c')
  }
  ellipse(320, 255, 13, 24, '#d3926d') // nose
  ellipse(320, 305, 40, 10 + Math.max(0, Math.sin(t * 2)) * 8, '#8d2f3a') // mouth
}

export function demoSource(): Source {
  const make = () => {
    const c = document.createElement('canvas')
    c.width = 640
    c.height = 480
    return c.getContext('2d')!
  }
  const face = make()
  const cut = make()
  drawDemo(face, 0, false)
  drawDemo(cut, 0, true)
  const color = new THREE.CanvasTexture(face.canvas)
  const mask = new THREE.CanvasTexture(cut.canvas)
  return {
    kind: 'demo',
    color,
    mask,
    maskTopDown: false, // canvas textures are flipped on upload, like video
    aspect: LANDSCAPE,
    crop: new THREE.Vector2(1, 1),
    mirror: false,
    note: '',
    threshold: 0.5,
    cost: 0,
    update() {
      const t = performance.now() / 1000
      drawDemo(face, t, false)
      drawDemo(cut, t, true)
      color.needsUpdate = mask.needsUpdate = true
    },
    dispose() {
      color.dispose()
      mask.dispose()
    },
  }
}
