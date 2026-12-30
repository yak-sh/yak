// The willow stands in Mossvale's own square: it stops a hero there, leaves
// every street and doorway open, and changes nothing elsewhere.
import { test } from '@yaks/testing'
import { walk } from '@yaks/voxel/walker'
import { seedBuildings } from './buildings_fixture.ts'
import { footing } from './sim.ts'
import { groundAt, streetsOf, vale, villageOf, wallsNear } from './terrain.ts'
import { resumed } from './teleport.ts'
import { seedThemes } from './themes_fixture.ts'
import { dressing, rooted } from './willow-row.ts'

function assert(ok: unknown, message = 'Expected a truthy value'): asserts ok {
  if (!ok) throw new Error(message)
}

function assertEquals(actual: unknown, expected: unknown, message?: string) {
  if (!Object.is(actual, expected)) {
    throw new Error(
      `${message ? `${message}: ` : ''}expected ${expected}, got ${actual}`,
    )
  }
}

seedThemes()
seedBuildings()
let v = vale(0.25), grown = rooted(v)
let village = villageOf('mossvale')!
let trunk = wallsNear(grown, 123.5, 127).at(-1)!
let laid = dressing(v, 'mossvale', 0.2)
// Walk from a point for two seconds, heading (dx, dz).
let go = (at: typeof v, x: number, z: number, dx: number, dz: number) => {
  let b = { x, y: groundAt(at, x, z), z, vy: 0, yaw: 0, speed: 0, gait: 'idle' }
  for (let i = 0; i < 120; i++) {
    b = walk(footing(at), b, { x: dx, z: dz, jump: false }, 1 / 60, 5) as never
  }
  return b
}
let past = go(v, 127, 127, -1, 0), stopped = go(grown, 127, 127, -1, 0)
let freed = go(grown, trunk.x + 0.2, trunk.z, 1, 0)
let deeper = go(grown, trunk.x + 1, trunk.z, -1, 0)
let spot = { x: trunk.x, z: trunk.z, yaw: 0 }

test('the trunk stops a hero who walked through that spot before', () => {
  assert(past.x < trunk.x - trunk.r, `walked to ${past.x}`)
  assert(Math.hypot(stopped.x - trunk.x, stopped.z - trunk.z) >= trunk.r)
})

test('a hero saved where the trunk now stands can walk out', () => {
  assert(
    Math.hypot(freed.x - trunk.x, freed.z - trunk.z) > trunk.r,
    `still at ${freed.x}, ${freed.z}`,
  )
})

test('a hero caught in the trunk cannot walk through it', () =>
  assert(deeper.x > trunk.x, `walked to ${deeper.x}`))

test('a reload in the trunk is sent elsewhere, and only in this look', () => {
  assertEquals(resumed(grown, spot), null)
  assert(resumed(v, spot))
})

test('the trunk leaves the streets clear', () => {
  let street = streetsOf(v, village)
  for (let a = 0; a < 32; a++) {
    let t = a / 16 * Math.PI, r = trunk.r + 0.4
    let x = trunk.x + Math.cos(t) * r, z = trunk.z + Math.sin(t) * r
    assertEquals(street.lay(x, z, 0)?.path ?? false, false, `${x}, ${z}`)
  }
})

test('away from the square the ground is as it was', () =>
  assertEquals(grown.bump(20, 20), v.bump(20, 20)))

test('fronds hang above a hero and what is drawn is finite', () => {
  let foot = groundAt(v, trunk.x, trunk.z)
  let fronds = laid.soft.filter((b) => (b.bend ?? 0) > 0.05)
  assert(fronds.length > 100)
  assert(fronds.every((b) => b.at[1] > foot + 2.5))
  assert(
    [...laid.hard, ...laid.soft].every((b) =>
      [...b.at, ...b.size].every(Number.isFinite)
    ),
  )
})
