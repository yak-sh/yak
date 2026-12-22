// A walker over a game's ground: rocks, ledges, roofs, water and doors.
import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { type Body, type Ground, walk } from './walker.ts'

let flat = (
  o: Partial<Ground> & { high?: (x: number) => number; roof?: number } = {},
): Ground => {
  let { high = () => 5, roof = Infinity, ...rest } = o
  return {
    water: 0,
    surface: high,
    space: (x) => [high(x), roof],
    walls: () => [],
    ...rest,
  }
}

let start: Body = {
  x: 20,
  y: 5,
  z: 20,
  vy: 0,
  yaw: 0,
  speed: 0,
  gait: 'idle',
}

// Half a second east, jumping on the third frame if asked.
let east = (g: Ground, jump = false, opens = true) => {
  let b = start
  for (let f = 0; f < 32; f++) {
    b = walk(
      g,
      b,
      { x: 1, z: 0, jump: jump && f == 2 },
      1 / 60,
      5,
      undefined,
      opens,
    )
  }
  return b
}

test('a walker slides along a wall it meets at a slant', () => {
  let g = flat({ walls: () => [{ x: 21, z: 20, r: 0.5, top: 9 }] })
  let b = walk(g, start, { x: 0.7, z: 0.7, jump: false }, 0.1, 5)
  assertEquals([b.x, b.z > 20], [20, true])
})

test('a jump carries a walker up onto a rock or a ledge a metre tall', () => {
  let rock = flat({ walls: () => [{ x: 22.5, z: 20, r: 0.8, top: 6 }] })
  let ledge = flat({ high: (x) => x > 21.5 ? 6 : 5 })
  for (let g of [rock, ledge]) {
    assert(east(g).x < 22)
    let up = east(g, true)
    assert(up.x > 22)
    assertEquals(up.y, 6)
  }
})

test('deep water stops a walker', () => {
  let g = flat({ water: 4.8, high: (x) => x > 21 ? 3 : 5 })
  assert(east(g).x < 21)
})

test('a low roof stops a jump short', () => {
  let b = start
  let g = flat({ roof: 7 })
  for (let f = 0; f < 10; f++) {
    b = walk(g, b, { x: 0, z: 0, jump: f == 0 }, 1 / 60, 5)
    assert(b.y + 1.75 <= 7)
  }
})

test('a shut door stops only a walker that opens none', () => {
  let g = flat({
    built: {
      hits: () => false,
      shut: (x) => x > 21,
      floor: () => -Infinity,
      ceiling: () => Infinity,
    },
  })
  assert(east(g).x > 22)
  assert(east(g, false, false).x < 21)
})
