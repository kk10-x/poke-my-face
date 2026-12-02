// Picks a particle level from the measured frame rate.
export const SLOW_FPS = 45
export const FAST_FPS = 58
const SLOW_SECONDS = 3
const FAST_SECONDS = 8
const MAX_FAILURES = 2
/** A step down must buy at least this much speed, or it was not the particles. */
const WORTHWHILE = 1.15
const HOLD_SECONDS = 60

export function qualityController(start: number, levels: number) {
  let level = start
  let slow = 0
  let fast = 0
  const failures = new Array<number>(levels).fill(0)
  let before: number | null = null // frame rate that caused the last step down
  let hold = 0
  return {
    /** Feed one second of frame rate. Returns the new level, or null to stay. */
    sample(fps: number, idle: boolean): number | null {
      if (before !== null) {
        const gained = fps >= before * WORTHWHILE
        before = null
        if (!gained) {
          // Something else is the bottleneck (the cut-out, the camera, a capped
          // display): take the particles back and stop trading them away.
          failures[level + 1]--
          slow = fast = 0
          hold = HOLD_SECONDS
          return ++level
        }
      }
      if (hold > 0) hold--
      slow = fps < SLOW_FPS && hold === 0 ? slow + 1 : 0
      fast = fps >= FAST_FPS ? fast + 1 : 0
      if (slow >= SLOW_SECONDS && level > 0) {
        failures[level]++
        before = fps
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
