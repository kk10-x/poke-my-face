// GPU particle portrait. Each particle's offset from "home" and its velocity
// live in a float texture that a fragment shader integrates every frame, so the
// CPU cost stays flat however many particles there are.
import * as THREE from 'three'
import { GPUComputationRenderer } from 'three/examples/jsm/misc/GPUComputationRenderer.js'
import type { Source } from './sources'
import { gridSize } from './framing'

/** Detail levels, lowest first: the grid width of a 4:3 picture (see gridSize). */
export const LEVELS = [160, 240, 320, 400, 480]
export const MAX_POKES = 16

const simShader = /* glsl */ `
uniform vec4 uPokes[${MAX_POKES}];   // xy position, zw drag velocity (world units/s)
uniform float uPower[${MAX_POKES}];  // 0 = unused slot
uniform float uDt;
uniform float uTime;
uniform float uAspect;
const float RADIUS = 0.24;
const float SPRING = 7.0;
const float DAMPING = 3.2;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }

void main() {
  vec2 uv = gl_FragCoord.xy / resolution.xy;
  vec4 s = texture2D(uState, uv);
  vec2 off = s.xy;
  vec2 vel = s.zw;
  vec2 pos = (uv * 2.0 - 1.0) * vec2(uAspect, 1.0) + off;

  for (int i = 0; i < ${MAX_POKES}; i++) {
    if (uPower[i] <= 0.0) continue;
    vec2 d = pos - uPokes[i].xy;
    float r = length(d);
    if (r >= RADIUS) continue;
    float f = 1.0 - r / RADIUS;
    float n = hash(uv + fract(uTime));
    vec2 away = r > 0.0001 ? d / r : vec2(cos(n * 6.283), sin(n * 6.283));
    vel += uDt * uPower[i] * f * (away * (22.0 + 26.0 * n) + uPokes[i].zw * 9.0);
  }

  vel += (-SPRING * off - DAMPING * vel) * uDt;
  off += vel * uDt;
  gl_FragColor = vec4(off, vel);
}
`

const vertexShader = /* glsl */ `
uniform sampler2D uState;
uniform sampler2D uColor;
uniform sampler2D uMask;
uniform vec2 uCrop;
uniform float uMirror;
uniform float uMaskTopDown;
uniform float uPointSize;
uniform float uAspect;
attribute vec2 ref;
varying vec3 vColor;

void main() {
  vec4 s = texture2D(uState, ref);
  vec2 uv = 0.5 + (ref - 0.5) * uCrop;
  if (uMirror > 0.5) uv.x = 1.0 - uv.x;
  float person = texture2D(uMask, vec2(uv.x, uMaskTopDown > 0.5 ? 1.0 - uv.y : uv.y)).r;
  vec3 c = texture2D(uColor, uv).rgb;
  float luma = dot(c, vec3(0.299, 0.587, 0.114));
  float flying = min(length(s.xy), 1.0);
  vColor = c * (1.0 + flying * 0.9);
  vec3 p = vec3((ref * 2.0 - 1.0) * vec2(uAspect, 1.0) + s.xy, luma * 0.22 + flying * 0.5);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = uPointSize / -mv.z;
  if (person < 0.5) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); gl_PointSize = 0.0; }
}
`

const fragmentShader = /* glsl */ `
varying vec3 vColor;
void main() {
  if (length(gl_PointCoord - 0.5) > 0.5) discard;
  gl_FragColor = vec4(vColor, 1.0);
}
`

interface Poke { x: number; y: number; vx: number; vy: number; power: number; ttl: number }

export class Engine {
  readonly count: number
  /** Width over height of the picture; world units span ±aspect by ±1. */
  readonly aspect: number
  private renderer: THREE.WebGLRenderer
  private gpu: GPUComputationRenderer
  private state: ReturnType<GPUComputationRenderer['addVariable']>
  private scene = new THREE.Scene()
  readonly camera = new THREE.PerspectiveCamera(45, 1, 0.1, 20)
  private material: THREE.ShaderMaterial
  private geometry = new THREE.BufferGeometry()
  private pokes: Poke[] = []
  private time = 0
  private rows: number

  constructor(renderer: THREE.WebGLRenderer, level: number, aspect: number) {
    this.renderer = renderer
    this.aspect = aspect
    const { cols, rows } = gridSize(level, aspect)
    this.rows = rows
    this.count = cols * rows

    this.gpu = new GPUComputationRenderer(cols, rows, renderer)
    this.gpu.setDataType(THREE.HalfFloatType) // renderable on every WebGL2 GPU
    const initial = this.gpu.createTexture() // all zero: every particle at home
    this.state = this.gpu.addVariable('uState', simShader, initial)
    this.gpu.setVariableDependencies(this.state, [this.state])
    Object.assign(this.state.material.uniforms, {
      uPokes: { value: Array.from({ length: MAX_POKES }, () => new THREE.Vector4()) },
      uPower: { value: new Array<number>(MAX_POKES).fill(0) },
      uDt: { value: 0 },
      uTime: { value: 0 },
      uAspect: { value: aspect },
    })
    const error = this.gpu.init()
    if (error) throw new Error(error)

    const refs = new Float32Array(this.count * 2)
    for (let i = 0; i < this.count; i++) {
      refs[i * 2] = ((i % cols) + 0.5) / cols
      refs[i * 2 + 1] = (Math.floor(i / cols) + 0.5) / rows
    }
    this.geometry.setAttribute('ref', new THREE.BufferAttribute(refs, 2))
    this.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.count * 3), 3))

    this.material = new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader,
      uniforms: {
        uState: { value: null },
        uColor: { value: null },
        uMask: { value: null },
        uCrop: { value: new THREE.Vector2(1, 1) },
        uMirror: { value: 0 },
        uMaskTopDown: { value: 0 },
        uPointSize: { value: 1 },
        uAspect: { value: aspect },
      },
    })
    const points = new THREE.Points(this.geometry, this.material)
    points.frustumCulled = false
    this.scene.add(points)
  }

  resize(width: number, height: number) {
    this.renderer.setSize(width, height, false)
    this.camera.aspect = width / height
    const half = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2))
    // Back off far enough to fit the portrait on both wide and tall screens.
    this.camera.position.z = Math.max(1.06 / half, (this.aspect * 1.06) / (half * this.camera.aspect))
    this.camera.updateProjectionMatrix()
    const bufferHeight = height * this.renderer.getPixelRatio()
    const spacing = 2 / this.rows
    this.material.uniforms.uPointSize.value = (spacing * 1.15 * bufferHeight) / (2 * half)
  }

  /** x, y in world units; vx, vy is the drag velocity. */
  poke(x: number, y: number, vx: number, vy: number, tap: boolean) {
    this.pokes.push({ x, y, vx, vy, power: tap ? 1.8 : 0.8, ttl: tap ? 0.14 : 0.07 })
    if (this.pokes.length > MAX_POKES) this.pokes.shift()
  }

  render(source: Source, dt: number) {
    const step = Math.min(dt, 1 / 30) // a stalled tab must not explode the springs
    this.time += step
    const u = this.state.material.uniforms
    for (let i = 0; i < MAX_POKES; i++) {
      const p = this.pokes[i]
      u.uPower.value[i] = p ? p.power : 0
      if (p) u.uPokes.value[i].set(p.x, p.y, p.vx, p.vy)
    }
    u.uDt.value = step
    u.uTime.value = this.time
    this.gpu.compute()
    for (const p of this.pokes) p.ttl -= step
    this.pokes = this.pokes.filter((p) => p.ttl > 0)

    const m = this.material.uniforms
    m.uState.value = this.gpu.getCurrentRenderTarget(this.state).texture
    m.uColor.value = source.color
    m.uMask.value = source.mask
    m.uCrop.value.copy(source.crop)
    m.uMirror.value = source.mirror ? 1 : 0
    m.uMaskTopDown.value = source.maskTopDown ? 1 : 0
    this.renderer.setRenderTarget(null)
    this.renderer.render(this.scene, this.camera)
  }

  dispose() {
    this.gpu.dispose()
    this.geometry.dispose()
    this.material.dispose()
  }
}
