// The ways across the world: the roads between levels next to each other, and
// in each level the lanes from its village out to its places. Each outer way
// meets the village streets, which wind among the placed buildings and props.
// A road wobbles as a trodden way does; its bed is the lie of the land along it
// (regions.ts), evened out, cut down where it would climb too steeply, and
// never under water; over a river it rises to a stone span. A signpost stands
// beside each end, naming where it leads. Authored routes stay fixed; beyond
// them, neighbouring cells join by deterministic roads grown when nearby.
import { isA } from './features.ts'
import {
  levelAt,
  levelOf,
  LEVELS,
  type Side,
  SIZE,
  type Spot,
} from './levels.ts'
import { memos } from './memos.ts'
import { boundaryAt, lie } from './regions.ts'
import {
  alongCourse as along,
  clearOfCourse as clearOf,
  type Course,
  course as sampleCourse,
  fbm,
  lerp,
  nearCourse as near,
  offCourse as off,
  partCourse as part,
} from '@yaks/game'

export { along, clearOf, type Course, near, off }

/** Ground at or under this height, in metres, is shore: sand, never dry. */
export let SHORE = 5

/** A road's half-width, and how far round it its bed eases into the ground,
 * in metres. */
export let ROAD = 1.5
export let EASE = 3.5
// The lowest a road's bed runs, in metres; the bridge's bed clears water
// high enough to show the river beneath its stone deck.
let DRY = SHORE + 0.3
let BRIDGE = 6.5
export let BRIDGE_HALF = 2.75
export let BRIDGE_BANK = 6
// How steep a road's bed may run, in metres a metre, and how far either way
// along it its bed is evened out, in metres.
let GRADE = 0.45
let EVEN = 5
// How far along a road from its end, and how far aside it, its signpost
// stands, in metres.
let POST = 18
let ASIDE = 2.75
// A village's last stretch is laid with its plots and door streets, after
// the buildings stand. The long road ends where that shared layout begins.
export let VILLAGE_REACH = 48

let norm = (x: number, z: number) => Math.sqrt(x * x + z * z)

// How far a course may stray from the line between its ends, in metres.
let WOBBLE = 7

/** A trodden course, with Mossvale's seeded wobble and straight approach. */
export let course = (
  a: Spot,
  b: Spot,
  s: number,
  wob = WOBBLE,
  straight = 0,
): Course => {
  let len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
  let bend = Math.max(0.01, 1 - straight / len)
  return sampleCourse(
    a,
    b,
    (t) =>
      (fbm(t * 6, a[0] + b[0], 21 + s, 2) - 0.5) * wob *
      Math.sin(Math.PI * Math.min(1, t / bend)),
  )
}

/** A signpost: its destination, broad road name, position in world metres,
 * and eight-way heading along the road (east, northeast, north, etc.). */
export type Sign = {
  level: string
  to: string
  side: Side
  at: Spot
  heading: number
}

/** A road between two levels: its course between their village streets,
 * the height of its bed every metre along it, and its two
 * signposts. */
export type Road = {
  from: string
  to: string
  c: Course
  bed: Float64Array
  river: Float64Array
  signs: [Sign, Sign]
}

/** Where a hero arrives in a level, in world metres: one of its places. */
export let arriveOf = (id: string): Spot => {
  let lv = levelOf(id)!
  let [x, z] = lv.places[lv.arrive].at
  return [lv.cell[0] * SIZE + x, lv.cell[1] * SIZE + z]
}

let sideTo = (from: string, to: string) =>
  (Object.entries(levelOf(from)!.roads) as [Side, string][])
    .find(([, id]) => id == to)?.[0] ??
    (() => {
      let [ax, az] = levelOf(from)!.cell, [bx, bz] = levelOf(to)!.cell
      return (bx > ax
        ? 'east'
        : bx < ax
        ? 'west'
        : bz > az
        ? 'south'
        : 'north') as Side
    })()

let snap = (x: number) => (Math.floor(x / 0.5) + 0.5) * 0.5

// A road's signpost, `m` metres along it from the end at `t` (0 or 1),
// standing aside to the right of a hero leaving by it.
let post = (
  c: Course,
  t: number,
  level: string,
  to: string,
  m = POST,
): Sign => {
  let len = c.xs.length - 1
  let i = Math.round(
    t ? len - Math.min(m, len / 2) : Math.min(m, len / 2),
  )
  let j = Math.min(len, Math.max(0, i + (t ? -1 : 1)))
  let ux = c.xs[j] - c.xs[i], uz = c.zs[j] - c.zs[i]
  let u = norm(ux, uz) || 1
  let ahead = Math.min(len, Math.max(0, i + (t ? -6 : 6)))
  let dx = c.xs[ahead] - c.xs[i], dz = c.zs[ahead] - c.zs[i]
  return {
    level,
    to,
    side: sideTo(level, to),
    at: [snap(c.xs[i] - (uz / u) * ASIDE), snap(c.zs[i] + (ux / u) * ASIDE)],
    heading: (Math.round(Math.atan2(-dz, dx) * 4 / Math.PI) + 8) % 8,
  }
}

// The road between two levels' arrivals: its course, its bed graded along
// it, and a signpost at each end.
let road = (from: string, to: string): Road => {
  let a = levelOf(from)!, b = levelOf(to)!
  let s = (a.seed + b.seed) * 101
  let whole = course(arriveOf(from), arriveOf(to), s)
  let village = (id: string) =>
    isA(levelOf(id)!.places[levelOf(id)!.arrive].kind, 'village')
  let lo = village(from) ? VILLAGE_REACH : 0
  let hi = whole.xs.length - 1 - (village(to) ? VILLAGE_REACH : 0)
  let c = part(whole, lo, hi + 1)
  let n = c.xs.length
  let river = c.xs.map((x, i) => boundaryAt(x, c.zs[i]).river)
  let raw = c.xs.map((x, i) =>
    Math.max(
      DRY,
      lie(x, c.zs[i]),
      river[i] > 0.75 ? BRIDGE : DRY,
    )
  )
  let bed = raw.map((_, i) => {
    let lo = Math.max(0, i - EVEN), hi = Math.min(n - 1, i + EVEN)
    let sum = 0
    for (let j = lo; j <= hi; j++) sum += raw[j]
    return sum / (hi - lo + 1)
  })
  for (let i = 1; i < n; i++) bed[i] = Math.min(bed[i], bed[i - 1] + GRADE)
  for (let i = n - 2; i >= 0; i--) {
    bed[i] = Math.min(bed[i], bed[i + 1] + GRADE)
  }
  return {
    from,
    to,
    c,
    bed: bed.map((h) => Math.max(DRY, h)),
    river,
    signs: [
      post(c, 0, from, to, village(from) ? 4 : POST),
      post(c, 1, to, from, village(to) ? 4 : POST),
    ],
  }
}

// A road by its two ends, laid the first time it is asked for.
type Ends = [from: string, to: string]
let nameOf = ([from, to]: Ends) => `${from}/${to}`
let roadOf = (ends: Ends): Road => {
  let key = nameOf(ends)
  return memos.road.get(key) ?? memos.road.put(key, road(...ends))
}

// Every authored road's ends, each once.
let authored: Ends[] | null = null
let AUTHORED = () =>
  authored ??= Object.values(LEVELS).flatMap((lv) =>
    Object.values(lv.roads).filter((to) => lv.id < to)
      .map((to): Ends => [lv.id, to])
  )

// The ends of the roads a level grows to its frontier neighbours.
let neighbours = (id: string): Ends[] => {
  let lv = levelOf(id)
  if (!lv) return []
  let [gx, gz] = lv.cell
  return [[gx - 1, gz], [gx + 1, gz], [gx, gz - 1], [gx, gz + 1]]
    .map(([x, z]) => levelAt(x, z))
    .filter((to) => !LEVELS[id] || !LEVELS[to.id])
    .map((to) => [id, to.id].sort() as Ends)
}

// A road that may be near: its ends, the box it cannot leave (it strays no
// further than its wobble from the straight line between them), and the road
// itself once something asks about ground inside that box.
type Near = { ends: Ends; box: Course['box']; road?: Road }
let nearOf = (ends: Ends): Near => {
  let [ax, az] = arriveOf(ends[0]), [bx, bz] = arriveOf(ends[1])
  return {
    ends,
    box: [
      Math.min(ax, bx) - WOBBLE,
      Math.min(az, bz) - WOBBLE,
      Math.max(ax, bx) + WOBBLE,
      Math.max(az, bz) + WOBBLE,
    ],
  }
}
let meets = (
  box: Course['box'],
  x0: number,
  z0: number,
  x1: number,
  z1: number,
) => box[0] < x1 && box[2] > x0 && box[1] < z1 && box[3] > z0

// The roads that may meet a box, none of them laid for it.
let nearIn = (x0: number, z0: number, x1: number, z1: number): Near[] =>
  [
    ...AUTHORED(),
    ...new Map(
      levelsIn(x0, z0, x1, z1).flatMap((lv) => neighbours(lv.id))
        .map((ends) => [nameOf(ends), ends]),
    ).values(),
  ].map(nearOf).filter(({ box }) => meets(box, x0, z0, x1, z1))

/** The names, in the road memo, of the roads that may meet a box. */
export let roadNames = (
  x0: number,
  z0: number,
  x1: number,
  z1: number,
): string[] => nearIn(x0, z0, x1, z1).map(({ ends }) => nameOf(ends))

// A point's road candidates change only when its search box crosses a level
// cell: the roads that come into the cells a cell round it. Ground generation
// asks for many points inside the same cells, one after another.
let nearRoads = new Map<string, Near[]>()
let last = [NaN, NaN, NaN, NaN], lastRoads: Near[] = []
let candidates = (x0: number, z0: number, x1: number, z1: number): Near[] => {
  let gx0 = Math.floor(x0 / SIZE) - 1, gz0 = Math.floor(z0 / SIZE) - 1
  let gx1 = Math.floor(x1 / SIZE) + 1, gz1 = Math.floor(z1 / SIZE) + 1
  if (
    gx0 == last[0] && gz0 == last[1] && gx1 == last[2] && gz1 == last[3]
  ) return lastRoads
  let key = `${gx0} ${gz0} ${gx1} ${gz1}`
  let got = nearRoads.get(key)
  if (!got) {
    let [w, n, e, s] = [gx0, gz0, gx1 + 1, gz1 + 1].map((g) => g * SIZE)
    got = nearIn(w, n, e, s)
    if (nearRoads.size >= 128) {
      nearRoads.delete(nearRoads.keys().next().value!)
    }
    nearRoads.set(key, got)
  }
  last = [gx0, gz0, gx1, gz1]
  return lastRoads = got
}

/** The height of a road's bed `t` of the way along it, in metres. */
export let bedAt = ({ bed }: Road, t: number) => {
  let f = t * (bed.length - 1)
  let i = Math.min(bed.length - 2, Math.floor(f))
  return lerp(bed[i], bed[i + 1], f - i)
}

/** The roads that may pass within `r` metres of the box from (x0, z0) to
 * (x1, z1).
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { seedThemes } from './themes_fixture.ts'
 * seedThemes()
 * // Mossvale's road west, to Birchmere, meets its village streets.
 * let [road] = roadsIn(65, 120, 90, 140, 10).filter((r) => r.to == 'mossvale')
 * assertEquals(road.from, 'birchmere')
 * assertEquals(road.signs[1].side, 'west')
 * ```
 */
export let roadsIn = (
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  r: number,
): Road[] => {
  let out: Road[] = []
  x0 -= r, z0 -= r, x1 += r, z1 += r
  for (let near of candidates(x0, z0, x1, z1)) {
    if (!meets(near.box, x0, z0, x1, z1)) continue
    let road = near.road ??= roadOf(near.ends)
    if (meets(road.c.box, x0, z0, x1, z1)) out.push(road)
  }
  return out
}

/** Every signpost within `r` metres of (x, z). */
export let signsNear = (x: number, z: number, r: number): Sign[] =>
  roadsIn(x, z, x, z, r + POST).flatMap((road) =>
    road.signs.filter((s) => norm(s.at[0] - x, s.at[1] - z) < r)
  )

/** The roads out of a level. */
export let roadsOf = (
  id: string,
): Road[] =>
  [
    ...AUTHORED().filter((ends) => ends.includes(id)),
    ...neighbours(id),
  ].map(roadOf)

/** Resolve one existing road and its outward signs, without laying the
 * other roads out of either land. A chart may call this after themes load. */
export let roadLink = (from: string, to: string) => {
  if (from == to) return undefined
  let ends =
    AUTHORED().find(([a, b]) => a == from && b == to || a == to && b == from) ??
      neighbours(from).find((pair) => pair.includes(to))
  if (!ends) return undefined
  let road = roadOf(ends)
  let [exit, entry] = road.from == from ? road.signs : [...road.signs].reverse()
  return { road, exit, entry }
}

/** The height of a bridge deck over a road's river crossing, or null beyond
 * its stone span. Its width includes the parapets beside the walked road. */
export let bridgeAt = (
  roads: Road[],
  x: number,
  z: number,
  wide = BRIDGE_HALF,
): number | null => {
  for (let r of roads) {
    if (!near(r.c, x, z, wide)) continue
    let t = along(r.c, x, z)
    if (off(r.c, x, z, t) >= wide) continue
    let f = t * (r.c.xs.length - 1)
    let i = Math.min(r.c.xs.length - 2, Math.floor(f)), u = f - i
    if (lerp(r.river[i], r.river[i + 1], u) > 0.75) return bedAt(r, t)
  }
  return null
}

type BridgePart = {
  kind: 'bridgepost' | 'bridgewall'
  x: number
  z: number
  seed: number
  turn: number
}
let bridges = new WeakMap<Road, BridgePart[]>()
let bridgeParts = (r: Road): BridgePart[] => {
  let got = bridges.get(r)
  if (got) return got
  let parts = new Map<string, BridgePart>()
  for (let i = 1; i < r.c.xs.length - 1; i++) {
    let x = r.c.xs[i], z = r.c.zs[i]
    if (r.river[i] < 0.55) continue
    let dx = r.c.xs[i + 1] - r.c.xs[i - 1]
    let dz = r.c.zs[i + 1] - r.c.zs[i - 1]
    let length = Math.hypot(dx, dz) || 1
    for (let side of [-1, 1]) {
      let px = snap(x - side * dz / length * 2.2)
      let pz = snap(z + side * dx / length * 2.2)
      let kind: BridgePart['kind'] = i % 4 == 0 ? 'bridgepost' : 'bridgewall'
      let key = `${px},${pz}`
      let old = parts.get(key)
      if (!old || kind == 'bridgepost') {
        parts.set(key, {
          kind,
          x: px,
          z: pz,
          seed: i + (side + 1) / 2,
          turn: Math.abs(dx) >= Math.abs(dz) ? 0 : 1,
        })
      }
    }
  }
  bridges.set(r, got = [...parts.values()])
  return got
}

/** A road's stone parapets across a river. Its graded bed is the walkable
 * deck, with water visible beside it. */
export let bridgePartsIn = (
  x0: number,
  z0: number,
  x1: number,
  z1: number,
): BridgePart[] =>
  roadsIn(x0 - 4, z0 - 4, x1 + 4, z1 + 4, 0)
    .flatMap(bridgeParts)
    .filter((p) => p.x >= x0 && p.x < x1 && p.z >= z0 && p.z < z1)

// Each level's lanes, from its village out to each of its places.
let paths = new Map<string, Course[]>()
let villageLanes = (id: string): Course[] => {
  let got = paths.get(id)
  if (got) return got
  let lv = levelOf(id)!
  let [ox, oz] = [lv.cell[0] * SIZE, lv.cell[1] * SIZE]
  let world = (at: Spot): Spot => [ox + at[0], oz + at[1]]
  let home = Object.values(lv.places).find((p) => isA(p.kind, 'village'))
  got = !home ? [] : Object.values(lv.places)
    .filter((p) => norm(p.at[0] - home.at[0], p.at[1] - home.at[1]) >= 12)
    .map((p) => course(world(home.at), world(p.at), lv.seed * 101))
  if (paths.size >= 128) paths.delete(paths.keys().next().value!)
  paths.set(id, got)
  return got
}

/** Where a village street joins each lane out to its other places. */
export let laneEntriesOf = (id: string): Spot[] =>
  villageLanes(id).flatMap((c) =>
    c.xs.length > VILLAGE_REACH + 1
      ? [[c.xs[VILLAGE_REACH], c.zs[VILLAGE_REACH]] as Spot]
      : []
  )

let outer = new Map<string, Course[]>()
let lanesOf = (id: string): Course[] => {
  let got = outer.get(id)
  if (got) return got
  got = villageLanes(id).flatMap((c) =>
    c.xs.length > VILLAGE_REACH + 1 ? [part(c, VILLAGE_REACH)] : []
  )
  if (outer.size >= 128) outer.delete(outer.keys().next().value!)
  outer.set(id, got)
  return got
}

// The levels whose cells lie within a cell of the box.
let levelsIn = (x0: number, z0: number, x1: number, z1: number) => {
  let [gx0, gz0] = [Math.floor(x0 / SIZE) - 1, Math.floor(z0 / SIZE) - 1]
  let [gx1, gz1] = [Math.floor(x1 / SIZE) + 1, Math.floor(z1 / SIZE) + 1]
  let out = []
  for (let gz = gz0; gz <= gz1; gz++) {
    for (let gx = gx0; gx <= gx1; gx++) out.push(levelAt(gx, gz))
  }
  return out
}

/** The lanes that may pass within `r` metres of the box from (x0, z0) to
 * (x1, z1). */
export let lanesIn = (
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  r: number,
): Course[] =>
  levelsIn(x0, z0, x1, z1).flatMap((lv) => lanesOf(lv.id)).filter(({ box }) =>
    box[0] - r < x1 && box[2] + r > x0 && box[1] - r < z1 && box[3] + r > z0
  )

// How far round a lane, as a share of its width there, and round a road, in
// metres, nothing grows or stands.
let LANE = 1.3
let CLEAR = ROAD + 1.5

/** How far a point is from the nearest of `lanes`, as a share of the lane's
 * width there: a lane widens as it goes, to 1.6 times as wide. Only a lane
 * it may lie within a lane's width of is measured; further off, how far does
 * not matter. */
export let toLane = (lanes: Course[], x: number, z: number) => {
  let best = Infinity
  for (let c of lanes) {
    if (!near(c, x, z, LANE * 1.6)) continue
    let t = along(c, x, z)
    best = Math.min(best, off(c, x, z, t) / (0.6 + t))
  }
  return best
}

/** How far a point is from the middle of the nearest of `roads`, in metres.
 * Only a road it may lie within `r` of is measured. */
export let toRoad = (roads: Road[], x: number, z: number, r = CLEAR) => {
  let best = Infinity
  for (let { c } of roads) {
    if (near(c, x, z, r)) best = Math.min(best, off(c, x, z, along(c, x, z)))
  }
  return best
}

/** Whether a point this far from the nearest lane, in lane widths, and road,
 * in metres, is on or beside one, where nothing grows. */
export let worn = (lane: number, road: number) => lane < LANE || road < CLEAR

/** Whether (x, z) is on or beside a road or a lane, where nothing grows. */
export let trodden = (x: number, z: number): boolean =>
  worn(
    toLane(lanesIn(x, z, x, z, 2), x, z),
    toRoad(roadsIn(x, z, x, z, CLEAR), x, z),
  )

let ways = new Map<string, { roads: Road[]; lanes: Course[] }>()
let nearbyWays = (x: number, z: number, room: number) => {
  let i = Math.floor(x / 32), k = Math.floor(z / 32)
  let key = `${i},${k},${room}`
  let got = ways.get(key)
  if (got) return got
  let [x0, z0] = [i * 32, k * 32]
  got = {
    roads: roadsIn(x0, z0, x0 + 32, z0 + 32, ROAD + room),
    lanes: lanesIn(x0, z0, x0 + 32, z0 + 32, LANE * 1.6 + room),
  }
  ways.set(key, got)
  return got
}

/** Let go of the indexes over the roads, which hold the roads they found. */
export let forgetWays = (): void => {
  nearRoads.clear()
  ways.clear()
  last = [NaN, NaN, NaN, NaN]
  lastRoads = []
}

/** Whether a point is on or within `room` metres of a traveled way. */
export let nearWay = (x: number, z: number, room: number): boolean => {
  let { roads, lanes } = nearbyWays(x, z, room)
  return toRoad(roads, x, z, ROAD + room) < ROAD + room ||
    lanes.some((c) => {
      let t = along(c, x, z)
      return near(c, x, z, LANE * 1.6 + room) &&
        off(c, x, z, t) < LANE * (0.6 + t) + room
    })
}
