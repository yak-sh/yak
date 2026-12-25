// Village streets reach the buildings as placed, and their grown ground is
// walkable at the voxel size a nearby hero sees.
import { patchOf } from '@yaks/voxel/ground'
import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { seedBuildings } from './buildings_fixture.ts'
import { halfOf } from './props.ts'
import { EDGE, streets } from './streets.ts'
import {
  chunkOf,
  flat,
  groundAt,
  hearthOf,
  streetsOf,
  vale,
  villagesNear,
} from './terrain.ts'
import { seedThemes } from './themes_fixture.ts'

seedThemes()

seedBuildings()

let gap = (
  p: { kind: string; turn?: number; x: number; z: number },
  x: number,
  z: number,
) => {
  let [w, d] = halfOf(p.kind, p.turn)
  return Math.hypot(
    Math.max(0, Math.abs(x - p.x) - w),
    Math.max(0, Math.abs(z - p.z) - d),
  )
}

let side = EDGE * 2 + 1

let square = streets([10, 20], [], [], [[10 + EDGE, 20]], () => 0)

test('street shelter keeps its radius at cells and beyond the grid', () => {
  for (
    let [x, z, r, near] of [
      [10, 20, 0, false],
      [10, 20, -1, false],
      [10, 20, 0.1, true],
      [10.4, 20.3, 0.49, false],
      [10.4, 20.3, 0.51, true],
      [10.4, 26.6, 1, true],
      [10, 27, 1, false],
      [10, 27, 1.01, true],
      [10 + EDGE + 0.5, 20, 0.5, false],
      [10 + EDGE + 0.5, 20, 0.51, true],
      [10 + EDGE + 1, 20, 1, false],
      [10 + EDGE + 1, 20, 1.01, true],
    ] as [number, number, number, boolean][]
  ) {
    assertEquals(square.near(x, z, r), near, `${x}, ${z}; radius ${r}`)
  }
})

// One house below a slope, a square north of it and one way in from the west.
let rise = (_: number, z: number) => 5 + Math.max(0, 58 - z) * 0.2
let prop = { kind: 'smithy.plaster', x: 64, z: 64, seed: 0 }
let house = flat(rise, [], [prop]).buildings(64, 64, 0)[0]
let way: [number, number] = [34, 40]
let village = streets([64, 40], [house], [], [way], rise)

test('a street reaches each door and way in without crossing the house', () => {
  assert(village.lay(...way, rise(...way))?.path)
  assertEquals(village.doors.length, house.doors.length)
  for (let at of village.doors) assert(village.lay(...at, house.y)?.path)
  for (let [j] of village.cells) {
    let x = village.at[0] + j % side - EDGE
    let z = village.at[1] + Math.floor(j / side) - EDGE
    assert(gap(prop, x, z) >= 0.9, `${x}, ${z}`)
  }
})

test('a street climbs by steps a walker can take', () => {
  for (let [j, y] of village.cells) {
    for (let next of [j + 1, j + side]) {
      if (next == j + 1 && j % side == side - 1) continue
      let other = village.cells.get(next)
      if (other != null) assert(Math.abs(other - y) <= 0.55, `${j}: ${y}`)
    }
  }
})

test('a village street is the same height grown as cold', () => {
  let v = vale(), [home] = villagesNear(...hearthOf('mossvale')!, 1)
  let cells = [...streetsOf(v, home).cells.keys()].filter((_, i) => i % 8 == 0)
  for (let j of cells) {
    let x = home.at[0] + j % side - EDGE
    let z = home.at[1] + Math.floor(j / side) - EDGE
    let cold = groundAt(v, x, z)
    patchOf(v, chunkOf(x), chunkOf(z))
    assertEquals(groundAt(v, x, z), cold, `${x}, ${z}`)
  }
})
