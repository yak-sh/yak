import type { Raster } from './mockup.ts'

// Drawings are matched at a quarter of their size, then to the pixel.
let Q = 4
// Half a matched block, and how far it may have moved, in quarter pixels.
let HALF = 32, ACROSS = 40, DOWN = 10
// A block that agrees less than this shows something else.
let ALIKE = .6

/** Values kept at the centers of `cols` by `rows` cells of `w` by `h` pixels,
 * `depth` of them a cell, read smoothly between: `at(x, y, c)`. */
export let between = (
  cells: ArrayLike<number>,
  [cols, rows, depth]: [number, number, number],
  w: number,
  h: number,
) => {
  let near = (v: number, most: number) =>
    Math.min(Math.max(v - .5, 0), most - 1)
  return (x: number, y: number, c: number): number => {
    let u = near(x / w, cols), v = near(y / h, rows), q = u | 0, r = v | 0
    let q1 = Math.min(q + 1, cols - 1), r1 = Math.min(r + 1, rows - 1)
    let a = cells[(r * cols + q) * depth + c]
    let b = cells[(r * cols + q1) * depth + c]
    let d = cells[(r1 * cols + q) * depth + c]
    let e = cells[(r1 * cols + q1) * depth + c]
    let top = a + (b - a) * (u - q), low = d + (e - d) * (u - q)
    return top + (low - top) * (v - r)
  }
}

type Gray = { width: number; height: number; data: Float32Array }

/** A raster's brightness, each pixel the mean of `n` by `n`. */
let gray = (img: Raster, n: number): Gray => {
  let width = Math.floor(img.width / n), height = Math.floor(img.height / n)
  let data = new Float32Array(width * height)
  for (let y = 0; y < height * n; y++) {
    for (let x = 0; x < width * n; x++) {
      let i = (y * img.width + x) * 4
      data[(y / n | 0) * width + (x / n | 0)] +=
        (img.data[i] + img.data[i + 1] + img.data[i + 2]) / (3 * n * n)
    }
  }
  return { width, height, data }
}

/** How alike `a` around (x, y) and `b` around (x + dx, y + dy) are, whatever
 * their light: 1 for the same drawing, 0 for unrelated or blank ones. */
let alike = (
  a: Gray,
  b: Gray,
  [x, y, dx, dy]: number[],
  half: number,
  step: number,
) => {
  let n = 0, most = 0, sa = 0, sb = 0, aa = 0, bb = 0, ab = 0
  for (let j = y - half; j < y + half; j += step) {
    if (j < 0 || j >= a.height) continue
    for (let i = x - half; i < x + half; i += step) {
      if (i < 0 || i >= a.width) continue
      most++
      let k = i + dx, l = j + dy
      if (k < 0 || k >= b.width || l < 0 || l >= b.height) continue
      let u = a.data[j * a.width + i], v = b.data[l * b.width + k]
      n++
      sa += u
      sb += v
      aa += u * u
      bb += v * v
      ab += u * v
    }
  }
  if (n * 2 < most) return 0
  let spread = (aa - sa * sa / n) * (bb - sb * sb / n)
  return spread > n ? (ab - sa * sb / n) / Math.sqrt(spread) : 0
}

/** The move from (ox, oy), within `across` and `down`, where they are most
 * alike, the shortest one when several are. */
let found = (
  [ox, oy, across, down]: number[],
  score: (dx: number, dy: number) => number,
) => {
  let best = { score: -1, dx: ox, dy: oy }
  for (let dy = oy - down; dy <= oy + down; dy++) {
    for (let dx = ox - across; dx <= ox + across; dx++) {
      let s = score(dx, dy) - 1e-4 * Math.hypot(dx - ox, dy - oy)
      if (s > best.score) best = { score: s, dx, dy }
    }
  }
  return best
}

let median = (list: number[]) => list.sort((a, b) => a - b)[list.length >> 1]

/** Where what `right` shows stands in `left`, across the strip they share:
 * `at(x, y, 0)` pixels to its right and `at(x, y, 1)` below. */
let drift = (left: Raster, right: Raster, shared: number) => {
  let { height } = right, start = left.width - shared
  let cols = Math.max(1, Math.round(shared / 192))
  let rows = Math.max(1, Math.round(height / 256))
  let [a, b, fineA, fineB] = [
    gray(right, Q),
    gray(left, Q),
    gray(right, 1),
    gray(left, 1),
  ]
  let moves: ([number, number] | undefined)[] = []
  for (let r = 0; r < rows; r++) {
    for (let q = 0; q < cols; q++) {
      let x = Math.floor((q + .5) * shared / cols)
      let y = Math.floor((r + .5) * height / rows)
      let from = Math.round(start / Q)
      let far = found(
        [0, 0, ACROSS, DOWN],
        (dx, dy) => alike(a, b, [x / Q | 0, y / Q | 0, from + dx, dy], HALF, 2),
      )
      if (far.score < ALIKE) {
        moves.push(undefined)
        continue
      }
      let near = found(
        [far.dx * Q, far.dy * Q, Q, Q],
        (dx, dy) => alike(fineA, fineB, [x, y, start + dx, dy], HALF * Q, 5),
      )
      moves.push([near.dx, near.dy])
    }
  }
  // Each cell takes the middle of its neighbors, so one bad match is ignored.
  let known = moves.filter((m) => !!m)
  let cells = moves.flatMap((_, i) => {
    let r = i / cols | 0, q = i % cols
    let around = moves.filter((m, j) =>
      m && Math.abs((j / cols | 0) - r) < 2 && Math.abs(j % cols - q) < 2
    ) as [number, number][]
    let list = around.length ? around : known
    return list.length
      ? [0, 1].map((c) => median(list.map((m) => m[c])))
      : [0, 0]
  })
  return between(cells, [cols, rows, 2], shared / cols, height / rows)
}

// Catmull-Rom weights of the four pixels around a point `t` past the second.
let weights = (t: number) => [
  ((2 - t) * t - 1) * t / 2,
  ((3 * t - 5) * t * t + 2) / 2,
  ((4 - 3 * t) * t + 1) * t / 2,
  (t - 1) * t * t / 2,
]

/** `left` moved so what it repeats of `right`, in its last `shared` columns,
 * stands where `right` has it. The image model repaints that strip a little
 * to one side. The move eases to none by the far edge. */
export let align = (left: Raster, right: Raster, shared: number): Raster => {
  let { width, height, data: from } = left, start = width - shared
  let at = drift(left, right, shared)
  let data = new Uint8Array(from.length)
  for (let y = 0; y < height; y++) {
    let edge = [at(0, y, 0), at(0, y, 1)]
    for (let x = 0; x < width; x++) {
      let t = Math.min(1, x / start), ease = t * t * (3 - 2 * t)
      let dx = x < start ? ease * edge[0] : at(x - start, y, 0)
      let dy = x < start ? ease * edge[1] : at(x - start, y, 1)
      let o = (y * width + x) * 4,
        i = Math.floor(x + dx),
        j = Math.floor(y + dy)
      let across = weights(x + dx - i), down = weights(y + dy - j)
      let r = 0, g = 0, b = 0
      for (let v = 0; v < 4; v++) {
        if (!down[v]) continue
        let row = Math.min(Math.max(j + v - 1, 0), height - 1) * width
        for (let u = 0; u < 4; u++) {
          let k = (row + Math.min(Math.max(i + u - 1, 0), width - 1)) * 4
          let part = down[v] * across[u]
          r += from[k] * part
          g += from[k + 1] * part
          b += from[k + 2] * part
        }
      }
      let byte = (n: number) => Math.min(255, Math.max(0, Math.round(n)))
      data[o] = byte(r)
      data[o + 1] = byte(g)
      data[o + 2] = byte(b)
      data[o + 3] = 255
    }
  }
  return { width, height, data }
}
