// A canvas of pixels that fills shapes with smooth edges, and the few shapes
// a chart is made of. Pure: it reads no font file, no platform and no clock.
// A shape is its contours, each a flat run of points `[x0, y0, x1, y1, …]`
// closed back to its first, filled where the winding is not zero.

/** Red, green and blue, 0 to 255. */
export type Colour = readonly [number, number, number]

/** A closed outline, as `[x0, y0, x1, y1, …]`. */
export type Contour = number[]

/** Pixels to draw on, laid out in units `scale` pixels wide. */
export type Canvas = {
  /** Its width and height in pixels. */
  w: number
  h: number
  /** Four bytes a pixel, row by row from the top left; clear where nothing
   * was drawn. */
  px: Uint8Array
  /** Fill `contours` with `colour`, at `alpha` from 0 to 1. */
  fill: (contours: Contour[], colour: Colour, alpha?: number) => void
}

// Sample rows a pixel: across a row the cover is exact.
let SUB = 4

/** A clear canvas `w` by `h` units, drawn at `scale` pixels a unit. */
export let canvas = (w: number, h: number, scale = 1): Canvas => {
  let W = Math.round(w * scale), H = Math.round(h * scale)
  let px = new Uint8Array(W * H * 4)
  let acc = new Float32Array(W + 1)
  let fill = (contours: Contour[], colour: Colour, alpha = 1) => {
    // Each edge that rises or falls: where it starts, ends, and which way.
    let edges: number[][] = []
    let top = Infinity, foot = -Infinity
    for (let c of contours) {
      for (let i = 0; i < c.length; i += 2) {
        let j = (i + 2) % c.length
        let x0 = c[i] * scale, y0 = c[i + 1] * scale
        let x1 = c[j] * scale, y1 = c[j + 1] * scale
        if (y0 == y1) continue
        edges.push(y0 < y1 ? [x0, y0, x1, y1, 1] : [x1, y1, x0, y0, -1])
        top = Math.min(top, y0, y1)
        foot = Math.max(foot, y0, y1)
      }
    }
    if (!edges.length) return
    let last = Math.min(H - 1, Math.ceil(foot) - 1)
    for (let y = Math.max(0, Math.floor(top)); y <= last; y++) {
      let from = W, to = -1
      for (let s = 0; s < SUB; s++) {
        let sy = y + (s + 0.5) / SUB
        let cross: number[][] = []
        for (let [x0, y0, x1, y1, dir] of edges) {
          if (y0 <= sy && sy < y1) {
            cross.push([x0 + (sy - y0) * (x1 - x0) / (y1 - y0), dir])
          }
        }
        cross.sort((a, b) => a[0] - b[0])
        let wound = 0, left = 0
        for (let [x, dir] of cross) {
          if (wound != 0) {
            let a = Math.max(0, Math.min(W, left)),
              b = Math.max(0, Math.min(W, x))
            if (b > a) {
              let ia = Math.floor(a), ib = Math.floor(b)
              if (ia == ib) acc[ia] += b - a
              else {
                acc[ia] += ia + 1 - a
                for (let i = ia + 1; i < ib; i++) acc[i] += 1
                acc[ib] += b - ib
              }
              from = Math.min(from, ia)
              to = Math.max(to, Math.min(W - 1, ib))
            }
          }
          wound += dir
          left = x
        }
      }
      for (let x = from; x <= to; x++) {
        let sa = Math.min(1, acc[x] / SUB) * alpha
        acc[x] = 0
        if (sa <= 0) continue
        let at = (y * W + x) * 4, da = px[at + 3] / 255
        let oa = sa + da * (1 - sa)
        for (let k = 0; k < 3; k++) {
          px[at + k] = Math.round(
            (colour[k] * sa + px[at + k] * da * (1 - sa)) / oa,
          )
        }
        px[at + 3] = Math.round(oa * 255)
      }
      acc[W] = 0
    }
  }
  return { w: W, h: H, px, fill }
}

/** A rectangle. */
export let rect = (x: number, y: number, w: number, h: number): Contour => [
  x,
  y,
  x + w,
  y,
  x + w,
  y + h,
  x,
  y + h,
]

let reversed = (c: Contour): Contour => {
  let out: number[] = []
  for (let i = c.length - 2; i >= 0; i -= 2) out.push(c[i], c[i + 1])
  return out
}

/** A rectangle's outline, `t` thick, drawn inside it. */
export let frame = (
  x: number,
  y: number,
  w: number,
  h: number,
  t: number,
): Contour[] =>
  w <= 2 * t || h <= 2 * t
    ? [rect(x, y, w, h)]
    : [rect(x, y, w, h), reversed(rect(x + t, y + t, w - 2 * t, h - 2 * t))]

/** A circle. */
export let circle = (cx: number, cy: number, r: number): Contour => {
  let out: number[] = []
  for (let i = 0; i < 24; i++) {
    let a = i / 24 * 2 * Math.PI
    out.push(cx + r * Math.cos(a), cy + r * Math.sin(a))
  }
  return out
}

/** A circle's outline, `t` thick, drawn inside it. */
export let ring = (cx: number, cy: number, r: number, t: number): Contour[] => [
  circle(cx, cy, r),
  reversed(circle(cx, cy, r - t)),
]

/** A straight stroke from `a` to `b`, `t` thick. */
export let stroke = (
  a: readonly [number, number],
  b: readonly [number, number],
  t: number,
): Contour => {
  let dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1
  let nx = -dy / len * t / 2, ny = dx / len * t / 2
  return [
    a[0] + nx,
    a[1] + ny,
    b[0] + nx,
    b[1] + ny,
    b[0] - nx,
    b[1] - ny,
    a[0] - nx,
    a[1] - ny,
  ]
}
