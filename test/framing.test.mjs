import { test } from 'node:test'
import assert from 'node:assert/strict'
import { framing, gridSize, LANDSCAPE } from '../src/host/framing.ts'

test('a landscape webcam is used whole', () => {
  assert.deepEqual(framing(640, 480), { aspect: LANDSCAPE, cropX: 1, cropY: 1 })
})

test('an upright phone camera keeps its full height', () => {
  assert.deepEqual(framing(480, 640), { aspect: 0.75, cropX: 1, cropY: 1 })
})

test('very wide and very tall frames are trimmed', () => {
  const wide = framing(1280, 720)
  assert.equal(wide.aspect, LANDSCAPE)
  assert.ok(Math.abs(wide.cropX - 0.75) < 1e-9)
  assert.equal(framing(400, 1000).aspect, 9 / 16)
  assert.ok(framing(400, 1000).cropY < 1)
})

test('turning the picture keeps the particle count', () => {
  assert.deepEqual(gridSize(320, LANDSCAPE), { cols: 320, rows: 240 })
  assert.deepEqual(gridSize(320, 0.75), { cols: 240, rows: 320 })
})
