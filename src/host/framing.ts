// Shape of the particle picture for a given camera frame.

export const LANDSCAPE = 4 / 3
const TALLEST = 9 / 16

/**
 * The picture follows the camera's shape, so a phone held upright keeps its whole
 * height. Frames wider than 4:3 (or taller than 9:16) are cropped to the limit.
 * `cropX` and `cropY` are the share of the frame that is used in each direction.
 */
export function framing(width: number, height: number) {
  const frame = width > 0 && height > 0 ? width / height : LANDSCAPE
  const aspect = Math.min(LANDSCAPE, Math.max(TALLEST, frame))
  return { aspect, cropX: Math.min(1, aspect / frame), cropY: Math.min(1, frame / aspect) }
}

/** Particle columns and rows: the same total as a 4:3 grid `level` wide. */
export function gridSize(level: number, aspect: number) {
  const cols = Math.round(Math.sqrt((level * level * aspect) / LANDSCAPE))
  return { cols, rows: Math.round(cols / aspect) }
}
