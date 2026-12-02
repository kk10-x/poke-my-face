import { test } from 'node:test'
import assert from 'node:assert/strict'
import { qualityController } from '../src/host/quality.ts'

const feed = (q, fps, seconds, idle = true) => Array.from({ length: seconds }, () => q.sample(fps, idle)).filter((v) => v !== null)

test('steps down after sustained slow frames, not after a blip', () => {
  const q = qualityController(2, 5)
  assert.deepEqual(feed(q, 30, 2), [])
  assert.deepEqual(feed(q, 60, 1), [])
  assert.deepEqual(feed(q, 30, 3), [1])
})

test('recovers when frames are fast again, but only while idle', () => {
  const q = qualityController(2, 5)
  feed(q, 30, 3)
  assert.deepEqual(feed(q, 60, 20, false), [])
  assert.deepEqual(feed(q, 60, 1), [2])
})

test('gives up on a level that proved too slow twice', () => {
  const q = qualityController(1, 3)
  feed(q, 60, 8) // up to 2
  feed(q, 30, 3) // fails once
  feed(q, 60, 8)
  feed(q, 30, 3) // fails twice
  assert.deepEqual(feed(q, 60, 30), [])
})

test('takes particles back when stepping down did not speed anything up', () => {
  const q = qualityController(2, 5)
  assert.deepEqual(feed(q, 30, 3), [1])
  assert.deepEqual(feed(q, 31, 1), [2])
  assert.deepEqual(feed(q, 30, 40), []) // and holds there
})
