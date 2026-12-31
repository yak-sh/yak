// Neighbouring squares are charted apart, so what crosses their border must
// come out as if drawn once.
import { equal, ok, test } from '@yaks/testing'
import { above } from './above.ts'
import type { Bit } from './bits.ts'

let bits: Bit[] = [
  { at: [8, 1, 8], size: [5, 1, 3], turn: [0.3, 0.7, -0.4], hex: 0x2a8f86 },
  { at: [7.5, 3, 6], size: [1, 2, 4], turn: [0, 0.2, 0], hex: 0xbacc30 },
]
let whole = above(bits, [0, 0, 16])
let parts = [0, 8].flatMap((z) => [0, 8].map((x) => above(bits, [x, z, 8])))

test('blocks across a border chart the same from either side', () => {
  for (let { px, box: [x, z] } of parts) {
    for (let k = 0; k < 8; k++) {
      let from = (x + (z + k) * 16) * 4
      equal(px.slice(k * 32, k * 32 + 32), whole.px.slice(from, from + 32))
    }
  }
})

test('the order blocks arrive in does not change what shows', () =>
  equal(above([...bits].reverse(), [0, 0, 16]).px, whole.px))

test('a turned block covers the ground it turns over', () => {
  let long = (turn: number) =>
    above([{ at: [8, 0, 8], size: [8, 1, 1], turn: [0, turn, 0], hex: 1 }], [
      0,
      0,
      16,
    ]).px
  let at = (px: Uint8ClampedArray, x: number, z: number) =>
    px[(x + z * 16) * 4 + 3]
  ok(at(long(0), 5, 7) > at(long(0), 7, 5))
  ok(at(long(Math.PI / 2), 7, 5) > at(long(Math.PI / 2), 5, 7))
})
