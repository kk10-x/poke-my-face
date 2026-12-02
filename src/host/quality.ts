// Picks a particle level from the measured frame rate.
export const SLOW_FPS = 45
export const FAST_FPS = 58
const SLOW_SECONDS = 3
const FAST_SECONDS = 8
const MAX_FAILURES = 2

export function qualityController(start: number, levels: number) {
  let level = start
  let slow = 0
  let fast = 0
  const failures = new Array<number>(levels).fill(0)
  return {
    /** Feed one second of frame rate. Returns the new level, or null to stay. */
    sample(fps: number, idle: boolean): number | null {
      slow = fps < SLOW_FPS ? slow + 1 : 0
      fast = fps >= FAST_FPS ? fast + 1 : 0
      if (slow >= SLOW_SECONDS && level > 0) {
        failures[level]++
        slow = fast = 0
        return --level
      }
      // Stepping up rebuilds the particles, so only do it while nobody is poking.
      if (fast >= FAST_SECONDS && idle && level < levels - 1 && failures[level + 1] < MAX_FAILURES) {
        slow = fast = 0
        return ++level
      }
      return null
    },
  }
}
