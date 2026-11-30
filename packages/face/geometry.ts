export type Point = { x: number; y: number }
export type Rect = Point & { w: number; h: number }
export type Detection = { box: Rect; score: number }
type Size = { w: number; h: number }

let clamped = (x: number, max: number) => Math.max(0, Math.min(max, x))

let bounded = ({ x, y, w, h }: Rect, size: Size) => {
  let left = clamped(x, size.w), top = clamped(y, size.h)
  return {
    x: left,
    y: top,
    w: clamped(x + w, size.w) - left,
    h: clamped(y + h, size.h) - top,
  }
}

let span = (start: number, length: number): [number, number] => {
  if (start >= 0 && start + length <= 1) return [start, length]
  let from = clamped(start, 1), to = clamped(start + length, 1)
  if (from < to) return [from, to - from]
  let width = Math.min(length, 1)
  return [start < 0 ? 0 : 1 - width, width]
}

/** Clip an overlapping selection or move it to the nearest edge. */
export let clampBox = (box: Rect | null): Rect | null => {
  if (
    !box || ![box.x, box.y, box.w, box.h].every(Number.isFinite) ||
    box.w <= 0 || box.h <= 0
  ) return null
  let [x, w] = span(box.x, box.w)
  let [y, h] = span(box.y, box.h)
  return { x, y, w, h }
}

/** Widen a normalized face box, include shoulders, and bound the crop to
 * the oriented source image. The returned rectangle is in whole pixels. */
export let portrait = (b: Rect, size: Size): Rect => {
  let x = Math.floor((b.x - b.w * 0.4) * size.w)
  let y = Math.floor((b.y - b.h * 0.23) * size.h)
  let right = Math.ceil((b.x + b.w * 1.4) * size.w)
  let bottom = Math.ceil((b.y + b.h * 1.65) * size.h)
  return bounded({ x, y, w: right - x, h: bottom - y }, size)
}

let intersection = (a: Rect, b: Rect) =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) *
  Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))

/** Confidence-first non-maximum suppression, including across tile edges. */
export let distinct = <T extends Detection>(faces: T[], max: number): T[] => {
  let kept: T[] = []
  for (let face of faces.toSorted((a, b) => b.score - a.score)) {
    if (
      kept.some(({ box }) => {
        let both = intersection(box, face.box)
        return both / (box.w * box.h + face.box.w * face.box.h - both) > 0.3
      })
    ) continue
    kept.push(face)
    if (kept.length == max) break
  }
  return kept
}

export let normalized = (face: Detection, size: Size): Detection => {
  let at = (p: Point): Point => ({
    x: clamped(p.x / size.w, 1),
    y: clamped(p.y / size.h, 1),
  })
  let b = bounded(face.box, size)
  return {
    box: { ...at(b), w: b.w / size.w, h: b.h / size.h },
    score: face.score,
  }
}
