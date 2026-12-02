import { test } from 'node:test'
import assert from 'node:assert/strict'
import { maskCleaner } from '../src/host/mask.ts'

const W = 64
const H = 48
const rect = (x0, y0, x1, y1, v) => (i) => {
  const x = i % W
  const y = (i / W) | 0
  return x >= x0 && x < x1 && y >= y0 && y < y1 ? v : 0
}
const any = (...fns) => (i) => Math.max(...fns.map((f) => f(i)))
const run = (confidence, threshold = 0.5) => {
  const out = new Uint8Array(W * H)
  maskCleaner()(confidence, W, H, threshold, out)
  return (x, y) => out[y * W + x]
}

test('keeps the person and drops a small detached island', () => {
  const at = run(any(rect(20, 8, 48, 48, 1), rect(0, 40, 8, 48, 1)))
  assert.equal(at(30, 30), 255)
  assert.equal(at(3, 44), 0)
})

test('keeps a second person of comparable size', () => {
  const at = run(any(rect(0, 8, 24, 48, 1), rect(40, 16, 60, 48, 1)))
  assert.equal(at(10, 30), 255)
  assert.equal(at(50, 30), 255)
})

test('a stricter threshold removes unsure pixels', () => {
  const scene = any(rect(20, 8, 40, 48, 0.95), rect(40, 8, 56, 48, 0.6))
  assert.equal(run(scene, 0.5)(48, 30), 255)
  assert.equal(run(scene, 0.8)(48, 30), 0)
  assert.equal(run(scene, 0.8)(30, 30), 255)
})

test('an empty frame produces an empty mask', () => {
  assert.equal(run(() => 0)(10, 10), 0)
})

test('one noisy frame does not flip a settled pixel', () => {
  const clean = maskCleaner()
  const out = new Uint8Array(W * H)
  clean(rect(0, 0, W, H, 1), W, H, 0.3, out)
  clean(() => 0, W, H, 0.3, out)
  assert.equal(out[0], 255)
})
