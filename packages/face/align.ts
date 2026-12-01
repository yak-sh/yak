import type { Point } from './geometry.ts'

/** ArcFace's five landmarks in a 112-by-112 input. YuNet uses the same order. */
export let template: readonly Point[] = [
  { x: 38.2946, y: 51.6963 },
  { x: 73.5318, y: 51.5014 },
  { x: 56.0252, y: 71.7366 },
  { x: 41.5493, y: 92.3655 },
  { x: 70.7299, y: 92.2041 },
]

let center = (points: readonly Point[]) => ({
  x: points.reduce((sum, p) => sum + p.x, 0) / points.length,
  y: points.reduce((sum, p) => sum + p.y, 0) / points.length,
})

export class InvalidLandmarks extends RangeError {}

/** Least-squares similarity transform from the aligned template to the
 * original pixels. Use this direction when sampling an aligned image. */
export let align = (
  landmarks: readonly Point[],
): (p: Point) => Point => {
  if (landmarks.length != template.length) {
    throw new RangeError('Alignment requires five landmarks')
  }
  let from = center(template), to = center(landmarks)
  let dot = 0, cross = 0, square = 0
  for (let [i, p] of template.entries()) {
    let x = p.x - from.x, y = p.y - from.y
    let u = landmarks[i].x - to.x, v = landmarks[i].y - to.y
    dot += x * u + y * v
    cross += x * v - y * u
    square += x * x + y * y
  }
  let a = dot / square, b = cross / square
  if (!Number.isFinite(a + b) || Math.hypot(a, b) < 1e-8) {
    throw new InvalidLandmarks('Landmarks do not describe a face')
  }
  return ({ x, y }) => ({
    x: to.x + a * (x - from.x) - b * (y - from.y),
    y: to.y + b * (x - from.x) + a * (y - from.y),
  })
}
