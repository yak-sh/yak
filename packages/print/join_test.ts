import { equal, ok, test, throws } from '@yaks/testing'
import { begun, join } from './join.ts'
import type { Raster } from './mockup.ts'

// A scene as a function of its column and row, seen from `from` on.
let view = (width: number, from: number, light = 0): Raster => {
  let height = 16, data = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let at = x + from
      let v = Math.round(
        110 + 30 * Math.sin(at / 7) + 20 * Math.sin(at / 17.3) + y + light,
      )
      data.set([v, v + 10, v + 20, 255], (y * width + x) * 4)
    }
  }
  return { width, height, data }
}
let off = (a: Raster, b: Raster, from: number, to: number) => {
  let most = 0
  for (let i = 0; i < a.data.length; i++) {
    let x = (i >> 2) % a.width
    if (x >= from && x < to) {
      most = Math.max(most, Math.abs(a.data[i] - b.data[i]))
    }
  }
  return most
}
let whole = view(500, 0), left = view(380, 0), right = view(400, 100)

test('two drawings of one scene join into that scene', () => {
  let made = join(left, right, 500)
  equal([made.width, made.height], [500, 16])
  equal(off(made, whole, 0, 500), 0)
})

test('a lighter second drawing meets the first in its color', () => {
  let made = join(view(380, 0, 12), right, 500)
  ok(off(made, whole, 100, 500) <= 1)
  equal(off(made, view(500, 0, 12), 0, 1), 0)
})

test('a second drawing that drifted sideways is moved back into line', () => {
  let made = join(view(380, 12), right, 500)
  ok(off(made, whole, 120, 500) <= 3, `${off(made, whole, 120, 500)}`)
})

test('the join goes around what only one drawing has', () => {
  // A dark mark in the left drawing alone, across most of the shared strip.
  let marked = view(380, 0)
  for (let y = 0; y < 16; y++) {
    for (let x = 200; x < 340; x++) {
      marked.data.set([0, 0, 0], (y * 380 + x) * 4)
    }
  }
  let made = join(marked, right, 500), steps = 0
  for (let y = 0; y < 16; y++) {
    for (let x = 1; x < 500; x++) {
      let at = (y * 500 + x) * 4
      if (Math.abs(made.data[at] - made.data[at - 4]) > 60) steps++
    }
  }
  // Kept whole or left out: never cut through.
  ok(steps == 0 || steps == 32, `${steps} hard edges`)
})

test('drawings that share too little are refused', () => {
  throws(() => join(left, right, 700), 'do not share')
})

test('the second drawing starts from the strip it shares with the first', () => {
  let start = begun(right, 380, 280)
  equal([start.width, start.height], [380, 16])
  equal([...start.data.slice(0, 4)], [128, 128, 128, 255])
  equal(
    [...start.data.slice(100 * 4, 380 * 4)],
    [...right.data.slice(0, 280 * 4)],
  )
})
