// How things move in the world: what of a vale a walker walks on and into
// (`footing`, stepped by @yaks/voxel/walker), and where a creature heads next.
// Plain functions over plain values; the page keeps each mover's values in its
// graph (`position` and `motion`) and calls these once a frame.
//
// The ground is a stack of heightfields of voxels: the surface, and under it
// any caves (terrain.ts). A building is solid as it is drawn (solid.ts): its
// walls stop a walker, its floors and stairs carry it, and its doors open for
// it unless it is a creature.
import { slid } from '@yaks/game'
import {
  type Body,
  fits,
  floorAt,
  type Ground,
  RADIUS,
  turn,
  walk,
} from '@yaks/voxel/walker'
import type { Combat } from './beasts.ts'
import { wander } from './rules.ts'
import { beforeFoot, hits, over, shut, standOn } from './solid.ts'
import {
  groundAt,
  hearthNear,
  spaceOf,
  streetsOf,
  type Vale,
  villagesNear,
  wallsNear,
  WATER,
} from './terrain.ts'
import { EDGE } from './streets.ts'
import { nearWay } from './ways.ts'

/** How far from a village's fire no creature comes. */
export let SAFE = 15

let footings = new WeakMap<Vale, Ground>()

/** A vale as a walker meets it.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { walk } from '@yaks/voxel/walker'
 * import { ledgeGround, rockGround } from './terrain_fixture.ts'
 * // Run at a rock a metre tall and jump: up onto it. A ledge of ground as
 * // tall is the same.
 * let run = (at: typeof rockGround) => {
 *   let c = { x: 20, y: 5, z: 20, vy: 0, yaw: 0, speed: 0, gait: 'idle' }
 *   for (let f = 0; f < 32; f++) {
 *     c = walk(footing(at), c, { x: 1, z: 0, jump: f == 2 }, 1 / 60, 5)
 *   }
 *   return [c.x > 22, c.y]
 * }
 * assertEquals(run(rockGround), [true, 6])
 * assertEquals(run(ledgeGround), [true, 6])
 * ```
 */
export let footing = (v: Vale): Ground => {
  let g = footings.get(v)
  if (!g) {
    footings.set(
      v,
      g = {
        water: WATER,
        surface: (x, z) => groundAt(v, x, z),
        space: (x, y, z) => spaceOf(v, x, y, z),
        walls: (x, z) => wallsNear(v, x, z),
        built: {
          hits: (x, z, lo, hi, r) => hits(v, x, z, lo, hi, r),
          shut: (x, z, lo, hi, r) => shut(v, x, z, lo, hi, r),
          floor: (x, z, y, r) => standOn(v, x, z, y, r),
          ceiling: (x, z, y, r) => over(v, x, z, y, r),
        },
      },
    )
  }
  return g
}

type Foot = { x: number; y: number; z: number }

/** One short stride of a dash, a pull or a push: on over the ground, or null
 * at a wall, deep water, or, for a creature, the edge of shelter. */
export let striding = (v: Vale, creature = false) =>
<P extends Foot>(
  at: P,
  to: { x: number; z: number },
): P | null =>
  !fits(footing(v), to.x, to.z, at.y, RADIUS, !creature) ||
    creature && sheltered(v, to.x, to.z) && !sheltered(v, at.x, at.z)
    ? null
    : { ...at, ...to, y: floorAt(footing(v), to.x, to.z, at.y) }

/** Whether nothing solid stands between two places on the ground. */
export let clear = (v: Vale, from: Foot, to: { x: number; z: number }) => {
  let g = footing(v)
  let end = slid(
    { x: from.x, y: from.y, z: from.z },
    to,
    (at, to) =>
      fits(g, to.x, to.z, at.y, 0.05, false)
        ? { ...to, y: floorAt(g, to.x, to.z, at.y) }
        : null,
  )
  return Math.hypot(end.x - to.x, end.z - to.z) < 0.01
}

/** Where a creature is when nothing is after it: where its wandering puts it
 * at time `t` (ms), stood clear of any wall, facing the way it is going.
 * Every page puts it in the same place, so a wandering creature needs no
 * position of its own. Explicit spawns may wander within shelter.
 *
 * ```ts
 * import { assert, assertEquals } from '@std/assert'
 * import { flat } from './terrain.ts'
 * let v = flat(5)
 * let a = rest(v, [60, 60], 5, 7, 1000)
 * assertEquals(a, rest(v, [60, 60], 5, 7, 1000))
 * assert(Math.hypot(a.x - 60, a.z - 60) <= 5)
 * assertEquals(a.y, 5)
 * ```
 */
export let rest = (
  v: Vale,
  home: [number, number],
  roam: number,
  seed: number,
  t: number,
  shelter = true,
  /** where its home was a quarter of a second ago, when that moves */
  was = home,
): Body => {
  let clearRoam = !shelter || openRoam(v, home, roam)
  let clear = ([x, z]: [number, number]): [number, number] => {
    for (let w of wallsNear(v, x, z)) {
      let dx = x - w.x, dz = z - w.z, d = Math.hypot(dx, dz)
      let reach = w.r + RADIUS * 2
      if (d < reach && d > 1e-6) {
        ;[x, z] = [w.x + (dx / d) * reach, w.z + (dz / d) * reach]
      }
    }
    return [x, z]
  }
  let at = (time: number, home: [number, number]) => {
    let to = beforeFoot(
      v,
      home,
      clear(wander(home, roam, seed, time)),
      RADIUS * 2,
    )
    return !shelter || clearRoam &&
        Math.hypot(to[0] - home[0], to[1] - home[1]) <=
          roam + 4
      ? to
      : beforeShelter(v, home, to)
  }
  let [x, z] = at(t / 1000, home)
  let [px, pz] = at((t - 250) / 1000, was)
  let speed = Math.hypot(x - px, z - pz) / 0.25
  return {
    x,
    y: groundAt(v, x, z),
    z,
    vy: 0,
    yaw: speed > 0.05 ? Math.atan2(x - px, z - pz) : 0,
    speed,
    gait: speed > 0.25 ? 'walk' : 'idle',
  }
}

/** Whether (x, z) is within reach of a village's fire, where no creature
 * comes. */
export let inVillage = (x: number, z: number) => !!hearthNear(x, z, SAFE)

// The fire's rack stays close to its hearth. Creatures give the square,
// village streets and outer ways enough room that a walker can pass.
let SHELTER = 16
let ROOM = 3.5
/** Whether a point, or a disk of radius `r` around it, meets shelter from
 * creatures: the village square, a street, a road or a lane. */
export let sheltered = (v: Vale, x: number, z: number, r = 0): boolean => {
  // `flat()` has no world roads or villages laid in its ground.
  if (!v.world) return false
  if (hearthNear(x, z, SHELTER + r)) return true
  for (let s of villagesNear(x, z, EDGE + ROOM + r)) {
    if (streetsOf(v, s).near(x, z, ROOM + 0.9 + r)) return true
  }
  return nearWay(x, z, ROOM + r)
}

// The named world and a creature's home do not change between frames. If
// its whole roam clears every shelter, its wandering needs no path checks.
let open = new WeakMap<Vale, WeakMap<[number, number], Map<number, boolean>>>()
let openRoam = (v: Vale, home: [number, number], roam: number) => {
  let places = open.get(v)
  if (!places) open.set(v, places = new WeakMap())
  let sizes = places.get(home)
  if (!sizes) places.set(home, sizes = new Map())
  let got = sizes.get(roam)
  if (got != null) return got
  // A wall may push the wander point a little beyond its nominal roam.
  let clear = !sheltered(v, ...home, roam + 4)
  sizes.set(roam, clear)
  return clear
}

// Wandering is not a sequence of steps, so a sheltered destination must
// settle at the boundary before it is shown.
let beforeShelter = (v: Vale, from: [number, number], to: [number, number]) => {
  let mid: [number, number] = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2]
  let lo = 0, hi = sheltered(v, ...mid) ? 0.5 : sheltered(v, ...to) ? 1 : 0
  if (!hi) return to
  for (let i = 0; i < 5; i++) {
    let t = (lo + hi) / 2
    let x = from[0] + (to[0] - from[0]) * t
    let z = from[1] + (to[1] - from[1]) * t
    if (sheltered(v, x, z)) hi = t
    else lo = t
  }
  return [from[0] + (to[0] - from[0]) * lo, from[1] + (to[1] - from[1]) * lo]
}

/** A creature's next step: toward its quarry when it has one, stopping at
 * the edge of its reach, and otherwise back to its wandering. It never comes
 * into village shelter unless explicitly placed there. */
export let prowl = (
  v: Vale,
  b: Body,
  beast: Combat,
  home: [number, number],
  roam: number,
  seed: number,
  t: number,
  dt: number,
  quarry: { x: number; z: number } | null,
  shelter = true,
  was = home,
): Body => {
  let back = rest(v, home, roam, seed, t, shelter, was)
  let [gx, gz] = quarry ? [quarry.x, quarry.z] : [back.x, back.z]
  let dx = gx - b.x, dz = gz - b.z
  let d = Math.hypot(dx, dz)
  let stop = quarry ? beast.reach * 0.75 : 0.1
  let far = Math.hypot(b.x - home[0], b.z - home[1]) > roam + 2
  let speed = quarry
    ? beast.speed
    : far
    ? beast.speed * 0.55
    : beast.speed * 0.4
  let push = d > stop
    ? { x: dx / d, z: dz / d, jump: false }
    : { x: 0, z: 0, jump: false }
  let n = walk(
    footing(v),
    b,
    push,
    dt,
    speed,
    (x, z) => shelter && sheltered(v, x, z),
    false,
  )
  if (quarry && d <= stop) n.yaw = turn(b.yaw, Math.atan2(dx, dz), dt * 10)
  return n
}
