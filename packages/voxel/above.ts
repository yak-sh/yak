// Blocks (bits.ts) seen from straight above, for a chart: what is highest
// shows, lit from the north-west, with a short shade to the south-east. The
// picture is mostly clear, so it lies over ground already charted.
import type { Bit } from './bits.ts'
import type { ChartBox as Box } from './chartbook.ts'

/** A picture of a square of the world, a pixel a metre: RGBA, clear where
 * nothing stands. */
export type Overlay = { px: Uint8ClampedArray<ArrayBuffer>; box: Box }

// Samples along a pixel's side, and how far a shade falls, in samples.
let PER = 4, FALL = 3
let SHADE = 0.34

/** Blocks as they look from above over a square of whole metres. The same
 * blocks drawn over neighbouring squares meet without a seam.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let { px } = above([
 *   { at: [1.5, 0, 1.5], size: [1, 1, 1], hex: 0x804020 },
 *   { at: [1.5, 2, 1.5], size: [1, 1, 1], hex: 0x204080 },
 * ], [0, 0, 4])
 * let at = (x: number, z: number) => [...px.slice((x + z * 4) * 4, (x + z * 4) * 4 + 4)]
 * assertEquals(at(0, 0), [0, 0, 0, 0])
 * assertEquals(at(1, 1)[3], 255)
 * assertEquals(at(1, 1)[2] > at(1, 1)[0], true) // the upper block shows
 * ```
 */
export let above = (bits: Iterable<Bit>, box: Box): Overlay => {
  let [x0, z0, side] = box
  // A margin holds what shades or lights the square from outside it.
  let N = side * PER + 2 * FALL, S = 1 / PER
  let ox = x0 - FALL * S, oz = z0 - FALL * S
  let tops = new Float32Array(N * N).fill(-Infinity)
  let hexes = new Uint32Array(N * N)
  let clip = (n: number) => Math.max(0, Math.min(N, n))
  for (let { at: [x, y, z], size: [w, h, d], turn, hex } of bits) {
    let [a, b, c] = turn ?? [0, 0, 0]
    let ca = Math.cos(a), sa = Math.sin(a)
    let cb = Math.cos(b), sb = Math.sin(b)
    let cc = Math.cos(c), sc = Math.sin(c)
    // Each side of the block, in the world: leaned about z then x, and
    // turned about y, as three/scatter.ts stands it.
    let ux = cb * cc + sb * sa * sc, uy = ca * sc, uz = cb * sa * sc - sb * cc
    let vx = sb * sa * cc - cb * sc, vy = ca * cc, vz = sb * sc + cb * sa * cc
    let wx = sb * ca, wy = -sa, wz = cb * ca
    let rx = (Math.abs(ux) * w + Math.abs(vx) * h + Math.abs(wx) * d) / 2
    let rz = (Math.abs(uz) * w + Math.abs(vz) * h + Math.abs(wz) * d) / 2
    let i1 = clip(Math.ceil((x + rx - ox) * PER))
    let k1 = clip(Math.ceil((z + rz - oz) * PER))
    let i0 = clip(Math.floor((x - rx - ox) * PER))
    for (let k = clip(Math.floor((z - rz - oz) * PER)); k < k1; k++) {
      for (let i = i0; i < i1; i++) {
        let dx = ox + (i + 0.5) * S - x, dz = oz + (k + 0.5) * S - z
        // Where a plumb line here leaves the block, between its three pairs
        // of faces.
        let low = -Infinity, high = Infinity
        let cross = (from: number, up: number, half: number) => {
          if (Math.abs(up) < 1e-6) {
            if (Math.abs(from) > half) high = -Infinity
            return
          }
          let p = (-half - from) / up, q = (half - from) / up
          low = Math.max(low, Math.min(p, q))
          high = Math.min(high, Math.max(p, q))
        }
        cross(ux * dx + uz * dz, uy, w / 2)
        cross(vx * dx + vz * dz, vy, h / 2)
        cross(wx * dx + wz * dz, wy, d / 2)
        let j = i + k * N
        if (high < low || y + high <= tops[j]) continue
        tops[j] = y + high
        hexes[j] = hex
      }
    }
  }
  let px = new Uint8ClampedArray(side * side * 4)
  for (let k = 0; k < side; k++) {
    for (let i = 0; i < side; i++) {
      let r = 0, g = 0, b = 0, share = 0, dark = 0
      for (let q = 0; q < PER * PER; q++) {
        let j = i * PER + q % PER + FALL +
          (k * PER + Math.floor(q / PER) + FALL) * N
        let top = tops[j]
        if (top == -Infinity) {
          if (tops[j - FALL - FALL * N] > -Infinity) dark += SHADE
          continue
        }
        let rise = Math.max(-1, Math.min(1, top - tops[j - 1 - N]))
        let light = 1 + rise * 0.16
        r += (hexes[j] >> 16 & 255) * light
        g += (hexes[j] >> 8 & 255) * light
        b += (hexes[j] & 255) * light
        share++
      }
      let all = share + dark, o = (i + k * side) * 4
      if (!all) continue
      px[o] = r / all
      px[o + 1] = g / all
      px[o + 2] = b / all
      px[o + 3] = all / (PER * PER) * 255
    }
  }
  return { px, box }
}

/** Lay a picture over a chart, where the two squares meet.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let ground = new Uint8ClampedArray(16).fill(100)
 * let over = new Uint8ClampedArray([200, 0, 0, 255])
 * overlay(ground, [0, 0, 2], { px: over, box: [1, 1, 1] })
 * assertEquals([...ground.slice(8)], [100, 100, 100, 100, 200, 0, 0, 100])
 * ```
 */
export let overlay = (
  onto: Uint8ClampedArray,
  [x0, z0, side]: Box,
  { px, box: [x, z, n] }: Overlay,
): void => {
  for (let k = Math.max(z0, z); k < Math.min(z0 + side, z + n); k++) {
    for (let i = Math.max(x0, x); i < Math.min(x0 + side, x + n); i++) {
      let from = (i - x + (k - z) * n) * 4, to = (i - x0 + (k - z0) * side) * 4
      let a = px[from + 3] / 255
      if (!a) continue
      for (let c = 0; c < 3; c++) {
        onto[to + c] += (px[from + c] - onto[to + c]) * a
      }
    }
  }
}
