// A walker's step over voxel ground, as plain values: the game keeps each
// mover's body and calls these once a frame.
//
// The ground is whatever the game answers with (`Ground`): floors and roofs,
// water, round things in the way, and what is built on it. A walker steps up
// half a metre without a thought, needs a jump for more, and cannot pass a
// wall (a trunk, a rock), deep water, or a roof too low for it.

/** A mover as a frame steps it: where it is, how fast it rises, which way it
 * faces, how fast it went, and its gait. */
export type Body = {
  x: number
  y: number
  z: number
  vy: number
  yaw: number
  speed: number
  gait: string
}

/** Which way a walker is pushed, in world metres, at most 1 long, and
 * whether it jumps. */
export type Push = { x: number; z: number; jump: boolean }

/** A round thing in a walker's way, a trunk or a rock: its centre, radius and
 * top, in metres. */
export type Wall = { x: number; z: number; r: number; top: number }

/** What a walker walks on and into, in metres with `y` up. */
export type Ground = {
  /** the water's level: wading below it is slow, deep water stops a walker */
  water: number
  /** the top of the land at (x, z) */
  surface: (x: number, z: number) => number
  /** the floor and roof of the open space at height `y` over (x, z); the
   * roof is Infinity under the sky */
  space: (x: number, y: number, z: number) => [number, number]
  /** the round things near (x, z) */
  walls: (x: number, z: number) => readonly Wall[]
  /** what is built on the land, solid as it is drawn, each within `r` of
   * (x, z) */
  built?: {
    /** whether anything is solid from height `lo` up to `hi` */
    hits: (x: number, z: number, lo: number, hi: number, r: number) => boolean
    /** whether a shut door stands from `lo` up to `hi` */
    shut: (x: number, z: number, lo: number, hi: number, r: number) => boolean
    /** the highest top at or under height `y`, or −Infinity */
    floor: (x: number, z: number, y: number, r: number) => number
    /** the lowest underside over height `y`, or Infinity */
    ceiling: (x: number, z: number, y: number, r: number) => number
  }
}

let STEP = 0.55
let GRAVITY = 24
let JUMP = 7.6

/** A walker's radius, in metres. */
export let RADIUS = 0.34

// How much room a walker needs over its feet, in metres.
let HEAD = 1.75

/** Whether a walker whose feet are at `y` fits at (x, z): nothing over a
 * step above its feet and under its head is in the way, and, for one that
 * `opens` none, no shut door. A walker coming `from` inside a wall, one that
 * grew where it stood, fits wherever is further out of it.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * // Flat land 5 m up, with a trunk at (10, 10).
 * let g = {
 *   water: 0,
 *   surface: () => 5,
 *   space: (): [number, number] => [5, Infinity],
 *   walls: () => [{ x: 10, z: 10, r: 0.5, top: 9 }],
 * }
 * assertEquals(fits(g, 20, 20, 5), true)
 * assertEquals(fits(g, 10.3, 10, 5), false) // in the trunk
 * assertEquals(fits(g, 20, 20, 4), false) // land over a step above its feet
 * // Caught in the trunk, it may leave but go no deeper.
 * let caught = { x: 10.3, z: 10 }
 * assertEquals(fits(g, 10.4, 10, 5, 0.3, true, caught), true)
 * assertEquals(fits(g, 10.2, 10, 5, 0.3, true, caught), false)
 * ```
 */
export let fits = (
  g: Ground,
  x: number,
  z: number,
  y: number,
  r = RADIUS,
  opens = true,
  from?: { x: number; z: number },
): boolean => {
  let [floor, roof] = g.space(x, y + STEP, z)
  if (floor > y + STEP || roof < y + HEAD) return false
  if (roof == Infinity && floor < g.water - 0.7) return false
  for (let w of g.walls(x, z)) {
    let dx = w.x - x, dz = w.z - z, reach = w.r + r
    if (dx * dx + dz * dz >= reach * reach || w.top <= y + STEP) continue
    if (!from) return false
    let was = Math.hypot(w.x - from.x, w.z - from.z)
    if (was >= w.r + RADIUS - 1e-6 || Math.hypot(dx, dz) <= was) return false
  }
  if (g.built?.hits(x, z, y + STEP, y + HEAD, r)) return false
  return opens || !g.built?.shut(x, z, y + STEP, y + HEAD, r)
}

/** What a walker whose feet are at `y` stands on at (x, z): the floor, or
 * the top of a wall or of something built no more than a step above its feet,
 * as it steps up onto land.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * // A rock a metre tall at (10, 10), on land 5 m up.
 * let g = {
 *   water: 0,
 *   surface: () => 5,
 *   space: (): [number, number] => [5, Infinity],
 *   walls: () => [{ x: 10, z: 10, r: 1, top: 6 }],
 * }
 * assertEquals(floorAt(g, 10, 10, 6), 6) // on it
 * assertEquals(floorAt(g, 10.5, 10, 5.6), 6) // a jump comes down on it
 * assertEquals(floorAt(g, 14, 10, 6), 5) // past it
 * ```
 */
export let floorAt = (g: Ground, x: number, z: number, y: number): number => {
  let floor = g.space(x, y + STEP, z)[0]
  for (let w of g.walls(x, z)) {
    let dx = w.x - x, dz = w.z - z, reach = w.r + RADIUS
    if (
      w.top > floor && w.top <= y + STEP && dx * dx + dz * dz < reach * reach
    ) floor = w.top
  }
  return Math.max(
    floor,
    g.built?.floor(x, z, y + STEP, RADIUS * 0.6) ?? -Infinity,
  )
}

/** Turn from angle `a` toward `b` by at most `k`, the short way round. */
export let turn = (a: number, b: number, k: number): number => {
  let d = Math.atan2(Math.sin(b - a), Math.cos(b - a))
  return a + Math.max(-k, Math.min(k, d))
}

/** One step of a walker: move as pushed, slide along what is in the way,
 * climb a voxel, jump and bump its head, fall. `speed` is metres a second at
 * a full push; `keepOut` says where it may not go; one that `opens` doors
 * goes through them.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let g = {
 *   water: 0,
 *   surface: () => 5,
 *   space: (): [number, number] => [5, Infinity],
 *   walls: () => [],
 * }
 * let b = { x: 20, y: 5, z: 20, vy: 0, yaw: 0, speed: 0, gait: 'idle' }
 * assertEquals(walk(g, b, { x: 1, z: 0, jump: false }, 0.1, 5).x, 20.5)
 * // A jump leaves the ground.
 * assertEquals(walk(g, b, { x: 0, z: 0, jump: true }, 0.1, 5).gait, 'jump')
 * ```
 */
export let walk = (
  g: Ground,
  b: Body,
  push: Push,
  dt: number,
  speed: number,
  keepOut?: (x: number, z: number) => boolean,
  opens = true,
): Body => {
  let air = b.gait == 'jump'
  let wading = g.surface(b.x, b.z) < g.water - 0.15
  let pace = speed * (wading ? 0.6 : 1)
  let dx = push.x * pace * dt, dz = push.z * pace * dt
  let len = Math.hypot(dx, dz)
  // The ground a walker's edge meets decides whether it passes, so a cliff
  // stops it a body's width short rather than halfway in.
  let ok = (x: number, z: number) => {
    if (keepOut?.(x, z) && !keepOut(b.x, b.z)) return false
    if (!fits(g, x, z, b.y, RADIUS, opens, b)) return false
    let mx = x - b.x, mz = z - b.z, m = Math.hypot(mx, mz)
    return !m ||
      fits(g, x + (mx / m) * RADIUS, z + (mz / m) * RADIUS, b.y, 0.05, opens, b)
  }
  let x = b.x, z = b.z
  if (len > 1e-5) {
    if (ok(b.x + dx, b.z + dz)) [x, z] = [b.x + dx, b.z + dz]
    else if (ok(b.x + dx, b.z)) x = b.x + dx
    else if (ok(b.x, b.z + dz)) z = b.z + dz
  }
  let yaw = Math.hypot(push.x, push.z) > 0.05
    ? turn(b.yaw, Math.atan2(push.x, push.z), dt * 14)
    : b.yaw
  let floor = floorAt(g, x, z, b.y)
  let vy = b.vy, y = b.y
  if (!air && push.jump) {
    vy = JUMP
    air = true
  }
  if (!air && y - floor > STEP) air = true
  if (air) {
    vy -= GRAVITY * dt
    y += vy * dt
    let roof = Math.min(
      g.built?.ceiling(x, z, b.y + STEP, RADIUS) ?? Infinity,
      g.space(x, b.y + STEP, z)[1],
    )
    if (vy > 0 && y + HEAD > roof) {
      y = Math.max(b.y, roof - HEAD)
      vy = 0
    }
    if (y <= floor) {
      y = floor
      vy = 0
      air = false
    }
  } else {
    y = floor
    vy = 0
  }
  let moved = Math.hypot(x - b.x, z - b.z) / Math.max(dt, 1e-3)
  return {
    ...b,
    x,
    y,
    z,
    vy,
    yaw,
    speed: moved,
    gait: air ? 'jump' : moved > 3.2 ? 'run' : moved > 0.25 ? 'walk' : 'idle',
  }
}

/** A direction in the plane a camera looks along, `[right, ahead]`, projected
 * onto the world's ground. */
export let stepPush = (
  look: number,
  [x, y]: [number, number],
): { x: number; z: number } => ({
  x: Math.cos(look) * x - Math.sin(look) * y,
  z: -Math.sin(look) * x - Math.cos(look) * y,
})

/** A player's step, moving `[right, ahead]` in the view that looks along
 * `look`. Keys keep the body facing ahead, and backing is slower than walking
 * forward; with `faceMove`, as under a thumbstick, the body faces where it
 * goes. While `looking`, it keeps the way it faced.
 *
 * ```ts
 * import { assert, assertAlmostEquals, assertEquals } from '@std/assert'
 * let g = {
 *   water: 0,
 *   surface: () => 5,
 *   space: (): [number, number] => [5, Infinity],
 *   walls: () => [],
 * }
 * let b = { x: 20, y: 5, z: 20, vy: 0, yaw: Math.PI, speed: 0, gait: 'idle' }
 * let back = stride(g, b, [0, -1], 0, 0.1, 5)
 * let left = stride(g, b, [-1, 0], 0, 0.1, 5)
 * let right = stride(g, b, [1, 0], 0, 0.1, 5)
 * let ahead = stride(g, b, [0, 1], 0, 0.1, 5)
 * assert(back.z > b.z && back.z - b.z < b.z - ahead.z)
 * assert(left.x < b.x && right.x > b.x)
 * assertEquals([back.yaw, left.yaw, right.yaw, ahead.yaw],
 *   [Math.PI, Math.PI, Math.PI, Math.PI])
 * assertEquals(stride(g, { ...b, yaw: 0 }, [0, 0], 0, 0.1, 5).yaw, 0)
 * assertAlmostEquals(stride(g, b, [1, 0], Math.PI / 2, 0.1, 5).yaw,
 *   -Math.PI / 2)
 * assertEquals(stride(g, b, [0, 1], 0, 0.1, 5, false, true).yaw, b.yaw)
 * let touch = stride(g, b, [1, 0], 0, 0.1, 5, false, false, true)
 * assert(touch.x > b.x)
 * assertAlmostEquals(touch.yaw, Math.PI / 2)
 * let turned = stride(g, b, [1, 0], -Math.PI / 2, 0.1, 5,
 *   false, false, true)
 * assert(turned.z > b.z && Math.abs(turned.x - b.x) < 1e-9)
 * ```
 */
export let stride = (
  g: Ground,
  b: Body,
  move: [number, number],
  look: number,
  dt: number,
  speed: number,
  jump = false,
  looking = false,
  faceMove = false,
): Body => {
  let [x, y] = move
  let push = { ...stepPush(look, move), jump }
  let n = walk(g, b, push, dt, speed * (y < 0 && !faceMove ? 0.6 : 1))
  let face = look + Math.PI
  let moving = x || y
  return {
    ...n,
    yaw: moving && faceMove
      ? Math.atan2(push.x, push.z)
      : moving && !looking
      ? Math.atan2(Math.sin(face), Math.cos(face))
      : b.yaw,
  }
}
