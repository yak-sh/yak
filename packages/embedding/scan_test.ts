import { ok, test } from '@yaks/testing'
import { scores, simd } from './scan.ts'

test('both scans score every held vector alike', () => {
  let seed = 7
  let next = () =>
    (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32
  // Widths the module takes and one it leaves, and sizes across a block's edge.
  for (let dim of [16, 24, 384, 1024]) {
    for (let size of [0, 1, 256, 259]) {
      // The extremes too: every coordinate at its largest, all one sign.
      for (let full of [false, true]) {
        let query = Float32Array.from(
          { length: dim },
          () => full ? 1 : next() - .5,
        )
        let length = Math.hypot(...query)
        query = query.map((x) => x / length)
        let codes = Int8Array.from(
          { length: dim * size },
          () => full ? -127 : Math.round(next() * 254 - 127),
        )
        let scales = new Float32Array(size).fill(1 / (127 * Math.sqrt(dim)))
        let a = scores(query, codes, scales, size)
        let b = simd(query, codes, scales, size)
        ok(a.length == b.length, `${dim} wide, ${size}`)
        ok(
          a.every((x, i) => Math.abs(x - b[i]) < 1e-4),
          `${dim} wide, ${size} vectors, full ${full}`,
        )
      }
    }
  }
  ok(
    simd(new Float32Array(16), new Int8Array(16), new Float32Array(1), 1)[0] ==
      0,
  )
})
