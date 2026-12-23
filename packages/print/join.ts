import { align, between } from './align.ts'
import type { Raster } from './mockup.ts'

// Color is matched in cells this many pixels wide, broader than any detail.
let CELL = 64
// Pixels further apart than this show different things, not different light.
let SAME = 48
// Detail changes over from one drawing to the other within this many pixels.
let FEATHER = 6

let lerp = (a: number, b: number, t: number) => a + (b - a) * t

/** How much brighter `a` is than `b` in each cell of the strip they share,
 * per channel, smoothed: `at(x, y, c)` reads it between cells. */
let shading = (
  a: Raster,
  b: Raster,
  overlap: number,
) => {
  let { height } = a, off = b.width - overlap
  let cols = Math.ceil(overlap / CELL), rows = Math.ceil(height / CELL)
  let sums = new Float64Array(cols * rows * 3), n = new Uint32Array(cols * rows)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < overlap; x++) {
      let cell = (y / CELL | 0) * cols + (x / CELL | 0)
      let i = (y * a.width + x) * 4, j = (y * b.width + off + x) * 4
      let apart = 0
      for (let c = 0; c < 3; c++) {
        apart = Math.max(apart, Math.abs(a.data[i + c] - b.data[j + c]))
      }
      if (apart > SAME) continue
      for (let c = 0; c < 3; c++) {
        sums[cell * 3 + c] += a.data[i + c] - b.data[j + c]
      }
      n[cell]++
    }
  }
  let cells = new Float32Array(sums.length)
  for (let r = 0; r < rows; r++) {
    for (let q = 0; q < cols; q++) {
      for (let c = 0; c < 3; c++) {
        let sum = 0, count = 0
        for (let j = Math.max(0, r - 1); j <= Math.min(rows - 1, r + 1); j++) {
          for (
            let i = Math.max(0, q - 1);
            i <= Math.min(cols - 1, q + 1);
            i++
          ) {
            sum += sums[(j * cols + i) * 3 + c]
            count += n[j * cols + i]
          }
        }
        cells[(r * cols + q) * 3 + c] = count ? sum / count : 0
      }
    }
  }
  return between(cells, [cols, rows, 3], CELL, CELL)
}

/** The column to change drawings at in each row, top to bottom: the path of
 * least `cost`, moving at most one column a row. */
let cut = (cost: Float32Array, width: number, height: number): Int32Array => {
  let total = Float64Array.from(cost)
  for (let y = 1; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let up = (y - 1) * width + x
      total[y * width + x] += Math.min(
        total[up],
        x ? total[up - 1] : Infinity,
        x < width - 1 ? total[up + 1] : Infinity,
      )
    }
  }
  let path = new Int32Array(height), at = 0
  for (let y = height - 1; y >= 0; y--) {
    let from = y == height - 1 ? 0 : Math.max(0, at - 1)
    let to = y == height - 1 ? width - 1 : Math.min(width - 1, at + 1)
    let best = from
    for (let x = from; x <= to; x++) {
      if (total[y * width + x] < total[y * width + best]) best = x
    }
    path[y] = at = best
  }
  return path
}

/** What the second drawing starts from: a canvas `width` wide, flat gray but
 * for `right`'s first `shared` columns, which stand at its right edge. */
export let begun = (right: Raster, width: number, shared: number): Raster => {
  let { height } = right, data = new Uint8Array(width * height * 4)
  for (let i = 0; i < data.length; i++) data[i] = i % 4 == 3 ? 255 : 128
  for (let y = 0; y < height; y++) {
    let from = y * right.width * 4
    data.set(
      right.data.subarray(from, from + shared * 4),
      (y * width + width - shared) * 4,
    )
  }
  return { width, height, data }
}

/** One picture `width` wide from two drawings of the same height that share a
 * strip: `right`, and `left`, which was drawn on from `right`'s left edge.
 * `left` is moved to line up with `right` (`align`) and takes its color where
 * they meet. The change from one to the other follows the path where the two
 * agree best. */
export let join = (left: Raster, right: Raster, width: number): Raster => {
  let { height } = right, overlap = left.width + right.width - width
  if (
    left.height != height || overlap < 4 * CELL ||
    overlap > Math.min(left.width, right.width)
  ) throw new Error('The two drawings do not share a strip of this picture')
  left = align(left, right, overlap)
  let start = left.width - overlap, shade = shading(right, left, overlap)
  let data = new Uint8Array(width * height * 4)
  // The left drawing, in the right one's color where they meet, easing back
  // to its own by its far edge.
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < left.width; x++) {
      let i = (y * left.width + x) * 4, o = (y * width + x) * 4
      let t = Math.min(1, x / start), ease = t * t * (3 - 2 * t)
      for (let c = 0; c < 3; c++) {
        let v = left.data[i + c] + ease * shade(x - start, y, c)
        data[o + c] = Math.min(255, Math.max(0, Math.round(v)))
      }
      data[o + 3] = 255
    }
  }
  let cost = new Float32Array(overlap * height), rim = overlap >> 3
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < overlap; x++) {
      let i = (y * right.width + x) * 4, o = (y * width + start + x) * 4
      let d = 0
      for (let c = 0; c < 3; c++) d += Math.abs(right.data[i + c] - data[o + c])
      cost[y * overlap + x] = x < rim || x >= overlap - rim ? 1e9 : d * d + 1
    }
  }
  let path = cut(cost, overlap, height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < right.width; x++) {
      let part = Math.min(
        1,
        Math.max(0, (x - path[y] + FEATHER) / (2 * FEATHER)),
      )
      if (!part) continue
      let i = (y * right.width + x) * 4, o = (y * width + start + x) * 4
      for (let c = 0; c < 3; c++) {
        data[o + c] = Math.round(lerp(data[o + c], right.data[i + c], part))
      }
      data[o + 3] = 255
    }
  }
  return { width, height, data }
}
