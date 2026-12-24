// The world's ground: its shape, what grows where, and where things are. Pure
// numbers from rand.ts, the levels' rows as regions.ts lays them out and the
// ways between them (ways.ts), so every page grows the same world and the
// store keeps none of it. What lives in the store is what moves or changes:
// players, creatures, what they carry and what they have done. A chunk's
// grown ground and what stands in it are kept on shelves (`keepIn`): the
// page's are rows of its own graph (kept.ts).
//
// Everything here is in metres, from the world's origin. The ground is a
// smooth height (`rise`): the lie of the land as the places shape it
// (regions.ts), with the roads' beds laid in. A chunk of it is grown alone
// (`patch`), rounded to voxels of whatever size is asked, so a finer voxel
// draws the same hills in smaller steps, and grown beside its neighbours it
// is the same chunk. Where things stand (trees, rocks, buildings, the
// creatures' homes) is decided on the smooth height and a half-metre grid,
// never on the voxels, so it is the same at every voxel size.
//
// A chunk's ground is a stack of height maps: the surface, then a ceiling or
// a bridge underside and the floor beneath it. The ridge cave and river
// bridges grow the lower pair; movement and the mesher read the same stack.
//
// Each place's kind (features.ts) says what the ground is topped with where
// it holds, and what grows and stands there; the region's wild says so where
// none of them holds, and near a border the two regions' wilds mix. What each
// place builds stands round its middle, laid out once for its level. A
// building among it is raised on the ground at its middle, as rounded to
// voxels, and lays the ground round it as it needs (`lay`).
import {
  chunkKey,
  columnAt,
  type Field,
  layersOf,
  NONE,
  type Patch,
  type Shelf,
  shelf,
  spaceIn,
  SPAN_UNIT,
  topOf,
  usedRegions,
} from '@yaks/voxel/ground'
import { dressed, PLANS } from './buildings.ts'
import { comp } from './bundle.ts'
import { changed } from './designs.ts'
import { caveAt } from './caves.ts'
import { type Feature, FEATURES, isA, Top } from './features.ts'
import {
  inMemory as memosInMemory,
  type Memo,
  memo,
  type Memos,
  memos,
  MOST,
  under,
  useMemos,
} from './memos.ts'
import { NATURE } from './nature.ts'
import type { Vec } from '@yaks/voxel/mesh'
import type { Bundle } from './net.ts'
import {
  levelAt,
  levelOf,
  LEVELS,
  SIZE,
  type Spot,
  useThemes,
} from './levels.ts'
import { bulk, halfOf, KINDS, raisedOf, useBuildingKinds } from './props.ts'
import { clamp, fbm, hash, lerp, rand, smooth } from '@yaks/game'
import {
  type Blend,
  blend,
  blendsIn,
  borderOf,
  boundariesIn,
  boundaryAt,
  levelsNear,
  lie,
  pick,
  type Placed,
  placesAt,
  placesIn,
  placesOf,
  refreshRegions,
} from './regions.ts'
import {
  type Building,
  type Cut,
  near,
  placed,
  type Station,
  veils,
  within,
} from './solid.ts'
import { EDGE, type Street, streets } from './streets.ts'
import {
  along,
  bedAt,
  BRIDGE_BANK,
  bridgeAt,
  bridgePartsIn,
  clearOf,
  EASE,
  forgetWays,
  laneEntriesOf,
  lanesIn,
  near as close,
  off,
  ROAD,
  type Road,
  roadNames,
  roadsIn,
  roadsOf,
  SHORE,
  toLane,
  toRoad,
  worn,
} from './ways.ts'

export { SHORE, SIZE, type Spot }

/** The voxel edge the ground is grown at unless asked for another, in
 * metres. */
export let VOXEL = 0.25
/** Sizes offered in settings, from fine to chunky; each divides a chunk. */
export let VOXELS = [0.125, 0.25, 0.5, 1, 2]
/** The water's surface, in metres. */
export let WATER = 4.8
/** A chunk's side, in metres: the ground is grown and drawn a chunk at a
 * time. */
export let CHUNK = 16
// What stands on the ground stands on a grid this fine, in metres.
let GRID = 0.5

// How long (x, z) is. Not Math.hypot, which takes several times as long, and
// the ground measures a distance for every column several times over.
let norm = (x: number, z: number) => Math.sqrt(x * x + z * z)
let dist = (x: number, z: number, [a, b]: Spot) => norm(x - a, z - b)
let snap = (x: number) => (Math.floor(x / GRID) + 0.5) * GRID

// Every step a build standing aside may take from where it was planned, a
// cell of the grid at a time, up to 12 metres either way, shortest first.
let STEPS: Spot[] = Array.from({ length: 49 * 49 }, (_, j): Spot => [
  (j % 49 - 24) * GRID,
  (Math.floor(j / 49) - 24) * GRID,
]).sort((p, q) => norm(p[0], p[1]) - norm(q[0], q[1]))

/** A prop: something standing on the ground that is part of the world's
 * shape (a tree, a rock, a flower, a house, a signpost), at (x, z) metres,
 * turned `turn` quarter turns (a building's front, its south, to the east
 * for one). */
export type Prop = {
  kind: string
  x: number
  z: number
  seed: number
  turn?: number
  natural?: true
}

/** Something a walker cannot pass: a circle at (x, z) of radius r, in metres,
 * up to height `top`. */
export type Wall = {
  x: number
  z: number
  r: number
  top: number
  prop?: Prop
}

/** Where what is grown is kept: the ground and the walls at each voxel size,
 * and what stands in each chunk at any of them. */
export type Shelves = {
  ground: (voxel: number) => Shelf<Patch>
  walls: (voxel: number) => Shelf<Wall[]>
  planted: Shelf<Prop[]>
  memos: Memos
}

// How many chunks' ground a vale keeps, of how many their walls, and of how
// many what stands there.
export let PATCHES = 200
export let WALLS = 200
export let PLANTED = 400

/** The world's ground as a page or a worker grows it, at one voxel size: how
 * high the smooth ground is anywhere, how a chunk's ground grows, what stands
 * in it and what a walker bumps into there; and the chunks' ground grown so
 * far or handed in (`adopt`), kept for the chunks asked about last. */
export type Vale = Field & {
  world?: true
  rise: (x: number, z: number) => number
  plant: (ci: number, ck: number) => Prop[]
  bump: (ci: number, ck: number) => Wall[]
  /** the walls worked out so far */
  walls: Shelf<Wall[]>
  /** the buildings whose ground comes within `r` metres of (x, z) */
  buildings: (x: number, z: number, r: number) => Building[]
  /** its villages' streets, by level */
  streets: Memo<Street>
  /** what stands beside those streets, by level */
  furnishings: Memo<Prop[]>
  /** the walks found on it (walk.ts), by their ends */
  routes: Memo<Vec[]>
}

/** Which chunk a point lies in. */
export let chunkOf = (m: number): number => Math.floor(m / CHUNK)

// A cache of the last `most` things asked for, most recent last. What a
// walker asks it asks again and again of the one chunk it is in, so the last
// thing asked for is answered first, before the map is touched.
let kept = <T>(most: number, make: (ci: number, ck: number) => T) => {
  let got = new Map<number, T>()
  let last = NaN, was: T
  let read = (ci: number, ck: number): T => {
    let k = chunkKey(ci, ck)
    if (k === last) return was
    let v = got.get(k)
    if (v === undefined) v = make(ci, ck)
    else got.delete(k)
    got.set(k, v)
    if (got.size > most) got.delete(got.keys().next().value!)
    last = k
    return was = v
  }
  return Object.assign(read, {
    clear: () => {
      got.clear()
      last = NaN
    },
    drop: (take: (ci: number, ck: number) => boolean) => {
      for (let key of got.keys()) {
        let ci = Math.floor(key / 0x2000000) - 0x1000000
        let ck = key - (ci + 0x1000000) * 0x2000000 - 0x1000000
        if (take(ci, ck)) {
          got.delete(key)
          if (key == last) last = NaN
        }
      }
    },
  })
}

// How strongly a point belongs to each kind of place holding it (the
// strongest of its places of that kind, and how far that one's middle is),
// and the kind of place its wild is, where none of them holds (levels.ts
// `wild`). A holder reads every point into the one Hold it keeps, so growing
// the ground makes nothing new per column.
type Hold = {
  wild?: Feature
  fs: Feature[]
  k: number[]
  far: number[]
}
let holder = () => {
  let w: Hold = { fs: [], k: [], far: [] }
  return (near: Placed[], x: number, z: number, wild?: string): Hold => {
    w.fs.length = w.k.length = w.far.length = 0
    w.wild = wild ? FEATURES[wild] : undefined
    for (let p of near) {
      let d = dist(x, z, p.at)
      if (d >= p.holds) continue
      let k = p.f.hold(d), i = w.fs.indexOf(p.f)
      if (i < 0) {
        w.fs.push(p.f)
        w.k.push(k)
        w.far.push(d)
      } else if (k > w.k[i]) {
        w.k[i] = k
        w.far[i] = d
      }
    }
    return w
  }
}

// Of the kinds holding a point more than `min` and less than `below` whose
// feature `has` what is asked, the strongest; -1 if none.
let lead = (
  w: Hold,
  min: number,
  has: (f: Feature) => unknown = () => true,
  below = Infinity,
) => {
  let best = -1
  for (let i = 0; i < w.fs.length; i++) {
    let k = w.k[i]
    if (k > min && k < below && (best < 0 || k > w.k[best]) && has(w.fs[i])) {
      best = i
    }
  }
  return best
}

// What the kinds holding a point cover it with, strongest first; none if
// none of them says.
let coverOf = (w: Hold, n: number, x: number, z: number) => {
  for (let i = lead(w, 0.42); i >= 0; i = lead(w, 0.42, undefined, w.k[i])) {
    let t = w.fs[i].cover?.(n, w.far[i], x, z)
    if (t != null) return t
  }
}

// What tops a point: what the kinds holding it cover it with; else what the
// wild covers, or grass.
let cover = (w: Hold, n: number, x: number, z: number) =>
  coverOf(w, n, x, z) ?? w.wild?.cover?.(n, Infinity, x, z) ?? Top.grass

// Of the kinds that say `what` grows, the one holding a point strongest,
// else the wild's; `h` picks among what it grows.
let pickOf = (w: Hold, what: 'grows' | 'stones', h: number, rest: string) => {
  let i = lead(w, 0.35, (f) => f[what])
  let xs = w.fs[i]?.[what] ?? w.wild?.[what]
  return xs ? xs[h % xs.length] : rest
}

// The wild fills the ground between places. A place replaces that share of
// the wild as its hold grows, instead of leaving bare ground around a site.
let weigh = (w: Hold, by: (f: Feature) => number | undefined) => {
  let sum = 0, held = 0
  for (let i = 0; i < w.fs.length; i++) {
    sum += (by(w.fs[i]) ?? 0) * w.k[i]
    held = Math.max(held, w.k[i])
  }
  return sum + (w.wild ? by(w.wild) ?? 0 : 0) * (1 - Math.min(1, held))
}

// The wild of a point's region, of the two it blends with the one `roll`
// picks.
let wildOf = (b: Blend, roll: number) => levelOf(pick(b, roll))?.wild

// What grows underfoot where no place says: flowers and grass on green
// ground. Nothing does on these tops unless a place asks for it.
let DECOR: [string, number][] = [
  ['flower', 0.018],
  ['tuft', 0.032],
  ['mushroom', 0.002],
]
let GREEN = new Set([Top.grass, Top.lush, Top.dry])
// The most that grows underfoot anywhere: a roll over it grows nothing.
let LUSH = Math.max(
  ...[DECOR, ...Object.values(FEATURES).map((f) => f.decor ?? [])].map((l) =>
    l.reduce((a, [, c]) => a + c, 0)
  ),
)
let BARE = new Set([
  Top.path,
  Top.stone,
  Top.snow,
  Top.sand,
  Top.ice,
  Top.ash,
  Top.ember,
  Top.clay,
])

// The ground's smooth height where the places `near` and the `roads` may
// reach: the lie of the land, shaped by its border, then eased into each
// road's bed. The road leaves a broad pass through a ridge and a dry ford
// across a river, so the land remains walkable on either side.
let rising = (
  near: Placed[],
  roads: Road[],
  boundary = boundaryAt,
) =>
(x: number, z: number) => {
  let h = lie(x, z, near)
  let border = boundary(x, z)
  if (border.ridge > 0) {
    let pass = 0
    for (let r of roads) {
      if (!close(r.c, x, z, ROAD + EASE + 8)) continue
      let d = off(r.c, x, z, along(r.c, x, z))
      pass = Math.max(pass, 1 - smooth(ROAD + EASE, ROAD + EASE + 8, d))
    }
    h += border.ridge * (8 + fbm(x / 11, z / 11, 89, 3) * 5) * (1 - pass)
  }
  if (border.river > 0) {
    h = lerp(h, Math.min(h, WATER - 1.1), border.river)
  }
  for (let r of roads) {
    if (!close(r.c, x, z, ROAD + EASE)) continue
    let t = along(r.c, x, z), d = off(r.c, x, z, t)
    h = lerp(h, bedAt(r, t), 1 - smooth(ROAD, ROAD + EASE, d))
  }
  let deck = bridgeAt(roads, x, z)
  if (deck != null) return clamp(deck, 0.5, 30)
  if (bridgeAt(roads, x, z, BRIDGE_BANK) != null) {
    h = Math.min(h, WATER - 0.5)
  }
  return clamp(h, 0.5, 30)
}

let riverFloor = (
  near: Placed[],
  boundary: typeof boundaryAt,
  x: number,
  z: number,
) => {
  let h = lie(x, z, near)
  return Math.min(
    WATER - 0.5,
    lerp(h, Math.min(h, WATER - 1.1), boundary(x, z).river),
  )
}

/** The ground's smooth height at (x, z), in metres, before it is rounded to
 * voxels.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { seedThemes } from './themes_fixture.ts'
 * seedThemes()
 * // A village's ground is flattened round its fire.
 * assertEquals(Math.round(rise(128, 128) * 10) / 10, 6.5)
 * ```
 */
export let rise = (x: number, z: number): number =>
  rising(
    placesAt(x, z),
    roadsIn(x, z, x, z, Math.max(ROAD + EASE, BRIDGE_BANK)),
  )(x, z)

/** How steep a height is at (x, z): the most it rises or falls in a metre
 * toward any side. */
export let steep = (
  height: (x: number, z: number) => number,
  x: number,
  z: number,
): number => {
  let c = height(x, z), d = 0.5
  return Math.max(
    Math.abs(height(x + d, z) - c),
    Math.abs(height(x - d, z) - c),
    Math.abs(height(x, z + d) - c),
    Math.abs(height(x, z - d) - c),
  ) / d
}

/** A place that is a village, where it lies in the world. */
export type Village = { level: string; name: string; at: Spot; dress: string }

let VILLAGES: Village[] = Object.keys(LEVELS).flatMap((id) =>
  placesOf(id).filter((p) => isA(p.kind, 'village')).map((p) => ({
    level: id,
    name: p.name,
    at: p.at,
    dress: p.f.dress ?? 'plaster',
  }))
)

let villageDistance = (x: number, z: number, v: Village) => {
  let dx = x - v.at[0], dz = z - v.at[1]
  return dx * dx + dz * dz
}

// Village sites are fixed world data. Index each site in the surrounding
// cells so a lookup up to one cell's radius visits only possible neighbours.
// Designs change buildings and streets, while the sites keep their identity.
let villageCells = new Map<number, Map<number, Village[]>>()
for (let village of VILLAGES) {
  let x = Math.floor(village.at[0] / SIZE),
    z = Math.floor(village.at[1] / SIZE)
  for (let i = x - 1; i <= x + 1; i++) {
    let column = villageCells.get(i)
    if (!column) villageCells.set(i, column = new Map())
    for (let k = z - 1; k <= z + 1; k++) {
      let sites = column.get(k)
      if (!sites) column.set(k, sites = [])
      sites.push(village)
    }
  }
}
let villageCandidates = (x: number, z: number, r: number): Village[] =>
  r > SIZE ? VILLAGES : villageCells.get(Math.floor(x / SIZE))?.get(
    Math.floor(z / SIZE),
  ) ?? []

/** The villages within `r` metres of (x, z), nearest first. */
export let villagesNear = (x: number, z: number, r: number): Village[] => {
  let near: Village[] = []
  let radius = r > 0 ? r * r : 0
  for (let village of villageCandidates(x, z, r)) {
    let distance = villageDistance(x, z, village)
    if (distance < radius) near.push(village)
  }
  if (near.length > 1) {
    near.sort((a, b) => villageDistance(x, z, a) - villageDistance(x, z, b))
  }
  return near
}

/** The fire of the village nearest (x, z), within `r` metres; or null. */
export let hearthNear = (x: number, z: number, r = Infinity): Spot | null => {
  let nearest: Village | null = null, best = r > 0 ? r * r : 0
  for (let village of villageCandidates(x, z, r)) {
    let distance = villageDistance(x, z, village)
    if (distance < best) {
      nearest = village
      best = distance
    }
  }
  return nearest?.at ?? null
}

/** The village of a level, if it has one. */
export let villageOf = (id: string): Village | null =>
  VILLAGES.find((v) => v.level == id) ?? null

/** Where a level's village fire is, if it has a village. */
export let hearthOf = (id: string): Spot | null => villageOf(id)?.at ?? null

// What each level builds, laid out the first time it is asked for: each
// place's builds round its middle, with village plots and aside props taking
// the nearest clear step from where planned (STEPS). Every plot leaves the
// outer ways and earlier builds clear; a signpost stands by each road out.
// The ground a build takes is an axis-aligned box: its turned span, trunk or
// row, or foot.
let plans = PLANS
let builtReach = -1
let refreshBuildings = (force = false) => {
  if (!force && plans == PLANS) return
  memos.structures.drop()
  memos.street.drop()
  memos.furnishings.drop()
  raising = new WeakMap()
  builtReach = -1
  plans = PLANS
}
/** The ground a structure stands on, metres east–west and north–south, as it
 * stands turned. */
export let spanOf = (p: Prop): [number, number] | undefined => {
  let s = KINDS[p.kind].span
  return s && (p.turn ?? 0) & 1 ? [s[1], s[0]] : s
}
let half = (p: Prop): [number, number] => {
  return halfOf(p.kind, p.turn)
}
/** What a level builds, in world metres: what its places build round their
 * middles, and the signpost beside each road out. */
export let builtOf = (id: string): Prop[] => {
  refreshBuildings()
  let got = memos.structures.get(id)
  if (got) return got
  let built: Prop[] = []
  let places = placesOf(id)
  let clear = (p: Prop, x: number, z: number) => {
    let [w, d] = half(p)
    return built.every((q) => {
      let [qw, qd] = half(q)
      let room = KINDS[p.kind].raise || KINDS[q.kind].raise ? 4 : 1
      return Math.abs(x - q.x) >= w + qw + room ||
        Math.abs(z - q.z) >= d + qd + room
    }) &&
      roadsIn(x - w, z - d, x + w, z + d, ROAD + 1).every((r) =>
        clearOf(r.c, x, z, w, d, ROAD)
      ) &&
      lanesIn(x - w, z - d, x + w, z + d, 2).every((c) =>
        clearOf(c, x, z, w, d, 1.4)
      )
  }
  let stand = (b: Prop, [cx, cz]: Spot, move: boolean): Prop => {
    let x0 = snap(cx + b.x), z0 = snap(cz + b.z)
    if (move) {
      for (let [dx, dz] of STEPS) {
        let x = x0 + dx, z = z0 + dz
        if (clear(b, x, z)) return { ...b, x, z }
      }
      throw new Error(`No clear plot for ${b.kind} in ${id}`)
    }
    return { ...b, x: cx + b.x, z: cz + b.z }
  }
  for (let p of places) {
    for (let b of p.f.builds ?? []) {
      let build = { ...b, kind: dressed(b.kind, p.f.dress) }
      built.push(
        stand(build, p.at, isA(p.kind, 'village') || !!KINDS[build.kind].aside),
      )
    }
  }
  for (let r of roadsOf(id)) {
    let sign = r.signs.find((s) => s.level == id)!
    let [x, z] = sign.at
    let kind = sign.heading & 1 ? 'signpost.diagonal' : 'signpost'
    built.push(stand(
      {
        kind,
        x,
        z,
        seed: 0,
        turn: Math.floor(sign.heading / 2),
      },
      [0, 0],
      true,
    ))
  }
  return memos.structures.put(id, built)
}

// How far a build can reach from its place's middle, including its span and
// the farthest clear plot an aside build may take. A chunk uses this bound to
// find builds beyond a level's cell edge.
let SHIFT = Math.max(...STEPS.flatMap(([x, z]) => [Math.abs(x), Math.abs(z)]))
let builtBound = () => {
  refreshBuildings()
  if (builtReach >= 0) return builtReach
  builtReach = Math.ceil(Math.max(
    ...Object.values(FEATURES).flatMap((f) =>
      (f.builds ?? []).map((b) => {
        let p = { ...b, kind: dressed(b.kind, f.dress) }
        let [w, d] = half(p)
        return Math.max(Math.abs(b.x) + w, Math.abs(b.z) + d) +
          (KINDS[p.kind].aside ? SHIFT : 0)
      })
    ),
  ))
  return builtReach
}

/** What is built within the box from (x0, z0) to (x1, z1), in metres. */
export let builtIn = (
  x0: number,
  z0: number,
  x1: number,
  z1: number,
): Prop[] => {
  let out: Prop[] = []
  let reach = builtBound()
  for (
    let gz = Math.floor((z0 - reach) / SIZE);
    gz <= Math.floor((z1 + reach) / SIZE);
    gz++
  ) {
    for (
      let gx = Math.floor((x0 - reach) / SIZE);
      gx <= Math.floor((x1 + reach) / SIZE);
      gx++
    ) {
      for (let p of builtOf(levelAt(gx, gz).id)) {
        if (p.x >= x0 && p.x < x1 && p.z >= z0 && p.z < z1) out.push(p)
      }
    }
  }
  return [
    ...out,
    ...bridgePartsIn(x0, z0, x1, z1),
  ]
}

/** What is built within `r` metres of (x, z). */
export let builtNear = (x: number, z: number, r: number): Prop[] =>
  builtIn(x - r, z - r, x + r, z + r).filter((p) => dist(x, z, [p.x, p.z]) < r)

/** The square and streets to the doors of a village, in world metres. */
export let streetsOf = (v: Vale, village: Village): Street => {
  let path = v.streets.get(village.level)
  if (path) return path
  let buildings = builtOf(village.level).flatMap((p) => {
    let b = buildingOf(v, p)
    return b && dist(b.x, b.z, village.at) < 44 ? [b] : []
  })
  let props = builtOf(village.level).filter((p) =>
    dist(p.x, p.z, village.at) < EDGE - 2
  )
  let entries = [
    ...roadsOf(village.level).map((r): Spot =>
      r.from == village.level
        ? [r.c.xs[0], r.c.zs[0]]
        : [r.c.xs.at(-1)!, r.c.zs.at(-1)!]
    ),
    ...laneEntriesOf(village.level),
  ]
  return v.streets.put(
    village.level,
    streets(village.at, buildings, props, entries, v.rise),
  )
}

// Gardens and stalls use the land's materials and stand beside, never on, a
// street. Fieldstone walls face the lower side of a sloping building plot.
let detailsOf = (v: Vale, village: Village): Prop[] => {
  let got = v.furnishings.get(village.level)
  if (got) return got
  let [cx, cz] = village.at, street = streetsOf(v, village)
  let props = builtOf(village.level)
  let buildings = props.flatMap((p) => {
    let b = buildingOf(v, p)
    return b && dist(b.x, b.z, village.at) < 44 ? [b] : []
  })
  let roads = roadsIn(cx - 42, cz - 42, cx + 42, cz + 42, ROAD + 4)
  let lanes = lanesIn(cx - 42, cz - 42, cx + 42, cz + 42, 4)
  let out: Prop[] = []
  let offPath = (p: Prop, apron = false) => {
    let [w, d] = half(p)
    return roads.every((r) => clearOf(r.c, p.x, p.z, w, d, ROAD)) &&
      lanes.every((c) => clearOf(c, p.x, p.z, w, d, 1.4)) &&
      [-1, 0, 1].every((i) =>
        [-1, 0, 1].every((k) => {
          let laid = street.lay(p.x + i * w, p.z + k * d, 0)
          return apron ? !laid?.path : !laid
        })
      )
  }
  let clear = (p: Prop) => {
    let [w, d] = half(p)
    return v.rise(p.x, p.z) > SHORE + 0.3 &&
      offPath(p) &&
      !props.some((q) => {
        let [qw, qd] = half(q)
        return Math.abs(p.x - q.x) < w + qw + 1 &&
          Math.abs(p.z - q.z) < d + qd + 1
      }) && !out.some((q) => {
        let [qw, qd] = half(q)
        return Math.abs(p.x - q.x) < w + qw + 1 &&
          Math.abs(p.z - q.z) < d + qd + 1
      })
  }
  let plots: [string, Spot[]][] = [
    ['garden', [
      [-28, 14],
      [28, 14],
      [-28, -14],
      [28, -14],
      [-20, 17],
      [20, 17],
      [-34, 2],
      [34, 2],
    ]],
    ['stall', [[-3, 10], [3, 10], [-3, -10], [3, -10], [-13, 12], [13, 12], [
      -13,
      -12,
    ], [13, -12]]],
  ]
  plots[0][1].push(
    ...Array.from({ length: 17 * 17 }, (_, j): Spot => [
      (j % 17 - 8) * 4,
      (Math.floor(j / 17) - 8) * 4,
    ]).filter(([x, z]) => Math.hypot(x, z) > 18 && Math.hypot(x, z) < 38)
      .sort((a, b) =>
        Math.abs(Math.hypot(...a) - 26) - Math.abs(Math.hypot(...b) - 26)
      ),
  )
  plots[1][1].push(
    ...Array.from({ length: 21 * 21 }, (_, j): Spot => [
      (j % 21 - 10) * 2,
      (Math.floor(j / 21) - 10) * 2,
    ]).filter(([x, z]) => Math.hypot(x, z) > 8 && Math.hypot(x, z) < 22)
      .sort((a, b) =>
        Math.abs(Math.hypot(...a) - 12) - Math.abs(Math.hypot(...b) - 12)
      ),
  )
  for (let [kind, spots] of plots) {
    let count = 0
    for (let [x, z] of spots) {
      let p: Prop = {
        kind: `${kind}.${village.dress}`,
        x: cx + x,
        z: cz + z,
        seed: count,
      }
      if (clear(p)) out.push(p), count++
      if (count == 2) break
    }
  }
  let wall = (b: Building, x: number, z: number, turn: number) => {
    if (b.y - v.rise(x, z) < 0.6) return
    let p: Prop = {
      kind: `retaining.${village.dress}`,
      x,
      z,
      turn,
      seed: out.length,
    }
    // The wall holds the plot lip from the graded apron beside a street.
    if (
      offPath(p, true) &&
      !buildings.some((q) =>
        q != b &&
        x > q.foot[0] - 0.5 && x < q.foot[2] + 0.5 &&
        z > q.foot[1] - 0.5 && z < q.foot[3] + 0.5
      )
    ) out.push(p)
  }
  let lip = 0.7
  for (let b of buildings) {
    let [w, n, e, s] = b.foot
    for (let x = w + 1; x < e - 0.5; x += 2) {
      wall(b, x, n - lip, 0)
      wall(b, x, s + lip, 0)
    }
    for (let z = n + 1; z < s - 0.5; z += 2) {
      wall(b, w - lip, z, 1)
      wall(b, e + lip, z, 1)
    }
  }
  return v.furnishings.put(village.level, out)
}

// The smooth height of the ground across a box, and the lists of what may
// reach it, found once for all of its points: `m` metres round the box are
// counted in, for what looks beside a point.
let area = (v: Vale, x0: number, z0: number, x1: number, z1: number, m = 2) => {
  let near = placesIn(x0 - m, z0 - m, x1 + m, z1 + m)
  let roads = roadsIn(x0 - m, z0 - m, x1 + m, z1 + m, ROAD + EASE + 1.5)
  let lanes = lanesIn(x0 - m, z0 - m, x1 + m, z1 + m, 3)
  let built = builtIn(x0 - 12, z0 - 12, x1 + 12, z1 + 12)
  built.push(
    ...VILLAGES.filter((p) =>
      p.at[0] > x0 - 50 && p.at[0] < x1 + 50 &&
      p.at[1] > z0 - 50 && p.at[1] < z1 + 50
    ).flatMap((p) => detailsOf(v, p)).filter((p) =>
      p.x >= x0 - 12 && p.x < x1 + 12 &&
      p.z >= z0 - 12 && p.z < z1 + 12
    ),
  )
  let villages = VILLAGES.filter((v) =>
    v.at[0] > x0 - 12 && v.at[0] < x1 + 12 && v.at[1] > z0 - 12 &&
    v.at[1] < z1 + 12
  )
  let streets = VILLAGES.filter((p) =>
    p.at[0] > x0 - EDGE && p.at[0] < x1 + EDGE &&
    p.at[1] > z0 - EDGE && p.at[1] < z1 + EDGE
  ).map((p) => streetsOf(v, p))
  let boundary = boundariesIn(x0 - m, z0 - m, x1 + m, z1 + m)
  return {
    near,
    roads,
    lanes,
    built,
    villages,
    streets,
    boundary,
    height: rising(near, roads, boundary),
  }
}

let streetAt = (
  a: ReturnType<typeof area>,
  x: number,
  z: number,
  h: number,
) => {
  for (let s of a.streets) {
    let laid = s.lay(x, z, h)
    if (laid) return laid
  }
  return null
}

// Whether a point, this far from the nearest lane and road, is taken: by
// what is built, a village's square, or a way.
let takenIn = (a: ReturnType<typeof area>) =>
(
  x: number,
  z: number,
  lane = toLane(a.lanes, x, z),
  road = toRoad(a.roads, x, z),
) =>
  a.built.some((p) => dist(x, z, [p.x, p.z]) < (KINDS[p.kind].foot ?? 0) + 1) ||
  a.villages.some((v) => dist(x, z, v.at) < 6) || worn(lane, road) ||
  !!streetAt(a, x, z, 0)

// Trees and rocks, one chance per cell of a jittered grid, decided on the
// smooth ground so they stand in the same places at every voxel size.
let CELL = 3
let hold = holder()
let sow = (ci: number, ck: number): Prop[] => {
  let x0 = ci * CHUNK, z0 = ck * CHUNK, x1 = x0 + CHUNK, z1 = z0 + CHUNK
  let a = area(vale(), x0, z0, x1, z1)
  let taken = takenIn(a)
  let props = a.built.filter((p) =>
    p.x >= x0 && p.x < x1 && p.z >= z0 && p.z < z1
  ).map((p): Prop => NATURE[p.kind] ? { ...p, natural: true } : p)
  for (let gk = Math.floor(z0 / CELL); gk * CELL < z1; gk++) {
    for (let gi = Math.floor(x0 / CELL); gi * CELL < x1; gi++) {
      let x = snap(gi * CELL + rand(gi, gk, 1) * (CELL - GRID))
      let z = snap(gk * CELL + rand(gi, gk, 2) * (CELL - GRID))
      if (x < x0 || x >= x1 || z < z0 || z >= z1) continue
      let y = a.height(x, z)
      if (y <= SHORE || y >= 18 || steep(a.height, x, z) >= 2) continue
      if (taken(x, z)) continue
      let w = hold(a.near, x, z, wildOf(blend(x, z), rand(gi, gk, 7)))
      let tree = 0.04 + weigh(w, (f) => f.trees)
      let rock = 0.03 + weigh(w, (f) => f.rocks)
      let roll = rand(gi, gk, 3), h = hash(gi, gk, 6)
      let grow = roll < tree
      let kind = grow
        ? pickOf(w, 'grows', h, 'oak')
        : roll < tree + rock
        ? pickOf(w, 'stones', h, 'rock')
        : undefined
      if (kind) {
        props.push({
          kind,
          x,
          z,
          seed: hash(gi, gk, grow ? 4 : 5),
          ...NATURE[kind] && { natural: true },
        })
      }
    }
  }
  return props.filter((p) => !caveAt(p.x, p.z, a.height(p.x, p.z)))
}

/** What stands in chunk (ci, ck) of the world: what is built there, and its
 * trees and rocks; not what grows underfoot (`decor`). The same at every
 * voxel size. */
export let propsIn = (ci: number, ck: number): Prop[] =>
  planted.get(ci, ck) ?? planted.put(ci, ck, sow(ci, ck))

/** Keep what stands in a chunk as found elsewhere (a worker), unless it is
 * kept already. */
export let adoptProps = (ci: number, ck: number, props: Prop[]): void => {
  if (!planted.get(ci, ck)) planted.put(ci, ck, props)
}

/** What grows underfoot in a patch's chunk (flowers, grass, reeds and the
 * like), one chance per cell of the grid: what the strongest place holding
 * it says, else the wild's, else on green ground flowers and grass; on sand
 * and stone only what a place strews. */
export let decor = (p: Patch): Prop[] => {
  let V = p.voxel, C = p.n - 2
  let x0 = p.ci * CHUNK, z0 = p.ck * CHUNK
  let a = area(vale(p.voxel), x0, z0, x0 + CHUNK, z0 + CHUNK)
  let taken = takenIn(a)
  let out: Prop[] = []
  let cells = CHUNK / GRID
  for (let dk = 0; dk < cells; dk++) {
    for (let di = 0; di < cells; di++) {
      let gi = p.ci * cells + di, gk = p.ck * cells + dk
      let x = (gi + 0.5) * GRID, z = (gk + 0.5) * GRID
      if (caveAt(x, z, a.height(x, z))) continue
      let roll = rand(gi, gk, 9)
      if (roll >= LUSH) continue
      let t = p.top[Math.floor((x - x0) / V) + Math.floor((z - z0) / V) * C]
      if (t == Top.path || taken(x, z)) continue
      let w = hold(a.near, x, z, wildOf(blend(x, z), rand(gi, gk, 8)))
      let f = w.fs[lead(w, 0.42, (f) => f.decor)]
      if (BARE.has(t) && !f?.strewn) continue
      let list = f?.decor ?? w.wild?.decor ?? (GREEN.has(t) ? DECOR : [])
      let sum = 0
      for (let [kind, chance] of list) {
        if (roll < (sum += chance)) {
          out.push({ kind, x, z, seed: hash(gi, gk, 10) })
          break
        }
      }
    }
  }
  return out
}

// Only a paved column needs the border's kind, rather than every column.
let roadCover = (b: Blend, roads: Road[], x: number, z: number) => {
  let border = borderOf(b)
  return border.kind == 'river' && border.strength > 0.4 &&
      toRoad(roads, x, z) < ROAD
    ? Top.stone
    : Top.path
}

// Chunk (ci, ck)'s ground, grown alone at the vale's voxel edge V. What tops
// each column: snow up high, stone where it is steep, sand at the water, a
// path where a road or a lane runs or a village gathers, and elsewhere
// whatever the places holding it cover it with, strongest first (`cover`);
// and then the ground the buildings need is laid.
let growing = (v: Vale) => (ci: number, ck: number): Patch => {
  let V = v.voxel, C = Math.round(CHUNK / V), n = C + 2
  let x0 = ci * CHUNK, z0 = ck * CHUNK
  let a = area(v, x0, z0, x0 + CHUNK, z0 + CHUNK)
  let blend = blendsIn(x0, z0, x0 + CHUNK, z0 + CHUNK)
  let mid = (j: number) => (j + 0.5) * V
  let i0 = ci * C - 1, k0 = ck * C - 1
  let h = new Int16Array(n * n)
  for (let k = 0; k < n; k++) {
    for (let i = 0; i < n; i++) {
      h[i + k * n] = Math.round(a.height(mid(i0 + i), mid(k0 + k)) / V)
    }
  }
  let get = (i: number, k: number) => h[i + k * n]
  let top = new Uint8Array(C * C), hue = new Float32Array(C * C)
  let region = new Uint8Array(C * C), other = new Uint8Array(C * C)
  let share = new Uint8Array(C * C), regions: string[] = []
  let index = (id: string) => {
    let j = regions.indexOf(id)
    return j < 0 ? regions.push(id) - 1 : j
  }
  for (let dk = 0; dk < C; dk++) {
    for (let di = 0; di < C; di++) {
      let i = di + 1, k = dk + 1, j = di + dk * C
      let x = mid(i0 + i), z = mid(k0 + k)
      let c = get(i, k)
      let slope = Math.max(
        Math.abs(get(i + 1, k) - c),
        Math.abs(get(i - 1, k) - c),
        Math.abs(get(i, k + 1) - c),
        Math.abs(get(i, k - 1) - c),
      )
      let b = blend(x, z)
      region[j] = index(b.a)
      other[j] = index(b.b || b.a)
      share[j] = Math.round((b.t - 0.5) * 510)
      hue[j] = fbm(x / 11, z / 11, 31, 3)
      let gi = Math.floor(x / GRID), gk = Math.floor(z / GRID)
      let w = hold(a.near, x, z, wildOf(b, rand(gi, gk, 8)))
      let most = w.fs[lead(w, 0.42)]
      let paved = a.villages.some((v) =>
        dist(x, z, v.at) <
          4.75 + rand(gi, gk, 5 + levelOf(v.level)!.seed * 101) * 0.75
      )
      top[j] = c * V >= 19
        ? Top.snow
        : slope >= 3
        ? most?.cliff ?? Top.stone
        : c * V <= SHORE
        ? most?.shore ?? Top.sand
        : paved || toRoad(a.roads, x, z) < ROAD || toLane(a.lanes, x, z) < 0.85
        ? roadCover(b, a.roads, x, z)
        : cover(w, fbm(x / 3, z / 3, 11, 2), x, z)
    }
  }
  for (let k = 0; k < n; k++) {
    for (let i = 0; i < n; i++) {
      let j = i + k * n
      let x = mid(i0 + i), z = mid(k0 + k)
      let laid = streetAt(a, x, z, h[j] * V)
      if (!laid) continue
      h[j] = Math.round(laid.h / V)
      if (laid.path && i > 0 && i <= C && k > 0 && k <= C) {
        top[i - 1 + (k - 1) * C] = laid.step ? Top.stone : Top.path
      }
    }
  }
  layIn(v, ci, ck, h, top, a)
  let ceiling: Int16Array | null = null, floor: Int16Array | null = null
  let span: Int16Array | undefined
  for (let k = 0; k < n; k++) {
    for (let i = 0; i < n; i++) {
      let j = i + k * n
      let x = mid(i0 + i), z = mid(k0 + k)
      let deck = bridgeAt(a.roads, x, z)
      if (deck != null) {
        if (!ceiling) {
          ceiling = new Int16Array(n * n).fill(NONE)
          floor = new Int16Array(n * n).fill(NONE)
        }
        span ??= new Int16Array(n * n)
        h[j] = Math.round(deck / V)
        span[j] = Math.round((h[j] * V - 0.4) / SPAN_UNIT)
        floor![j] = Math.round(riverFloor(a.near, a.boundary, x, z) / V)
        if (i > 0 && i <= C && k > 0 && k <= C) {
          top[i - 1 + (k - 1) * C] = Top.stone
        }
        continue
      }
      let cave = caveAt(x, z, h[j] * V)
      if (!cave) continue
      if (!ceiling) {
        ceiling = new Int16Array(n * n).fill(NONE)
        floor = new Int16Array(n * n).fill(NONE)
      }
      ceiling[j] = cave.ceiling == null ? NONE : Math.round(cave.ceiling / V)
      if (ceiling[j] != NONE) ceiling[j] = Math.min(ceiling[j], h[j] - 1)
      floor![j] = Math.round(cave.floor / V)
      if (cave.mouth) h[j] = NONE
      if (i > 0 && i <= C && k > 0 && k <= C) {
        top[i - 1 + (k - 1) * C] = Top.stone
      }
    }
  }
  return {
    ci,
    ck,
    voxel: V,
    n,
    layers: ceiling ? [h, ceiling, floor!] : [h],
    span,
    top,
    hue,
    region,
    other,
    share,
    regions,
  }
}

// How far round a building's box the ground it needs is laid, in metres.
let LAID = 5.5

/** The ground a building needs at (x, z), where the ground is `h` metres
 * high: under its walls no higher than its foot, so its floor is never
 * buried; level with its foot a metre and a half out before each door; and
 * a path from there four metres on. A rule of the point and the building, so
 * wherever the ground is grown it is laid the same.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { seedBuildings } from './buildings_fixture.ts'
 * seedBuildings()
 * let v = flat(5, [], [{ kind: 'smithy.plaster', x: 64, z: 64, seed: 0 }])
 * let b = v.buildings(64, 64, 0)[0]
 * assertEquals(lay(b, 63, 64, 7), { h: 5, path: false }) // inside
 * assertEquals(lay(b, b.doors[0].hinge[0], 67.5, 4), { h: 5, path: false })
 * assertEquals(lay(b, b.doors[0].hinge[0], 70, 4).path, true)
 * assertEquals(lay(b, 50, 50, 4), { h: 4, path: false })
 * ```
 */
export let lay = (
  b: Building,
  x: number,
  z: number,
  h: number,
  street = false,
) => {
  let [w, n, e, s] = b.foot
  if (x > w && x < e && z > n && z < s) {
    return { h: Math.min(h, b.y), path: false }
  }
  for (let d of b.doors) {
    let mx = d.hinge[0] + d.along[0] * d.wide / 2
    let mz = d.hinge[2] + d.along[1] * d.wide / 2
    let out = -((x - mx) * d.into[0] + (z - mz) * d.into[1])
    let side = Math.abs((x - mx) * d.along[0] + (z - mz) * d.along[1])
    if (out > 0 && out < 1.6 && side < d.wide / 2 + 0.75) {
      return { h: b.y, path: false }
    }
    if (out >= 1.6 && out < 5.6 && side < 0.65) return { h, path: true }
  }
  let away = Math.hypot(Math.max(w - x, 0, x - e), Math.max(n - z, 0, z - s))
  if (away < 1.2) return { h: b.y, path: false }
  if (!street && away < 3.2) {
    return { h: lerp(h, b.y, smooth(3.2, 1.2, away)), path: false }
  }
  return { h, path: false }
}

// Each vale's buildings, raised the first time each is asked for, by what each
// is and where it stands: a prop read again from a row is a new object.
let raising = new WeakMap<Vale, Memo<Building | null>>()

/** The building prop `p` is in vale `v`, raised on the ground at its middle
 * as rounded to the vale's voxels; null for any other prop. */
export let buildingOf = (v: Vale, p: Prop): Building | null => {
  refreshBuildings()
  if (!KINDS[p.kind].raise) return null
  let got = raising.get(v)
  if (!got) raising.set(v, got = memo(1000))
  let key = `${p.kind}/${p.seed}/${p.turn ?? 0}/${p.x}/${p.z}`
  let b = got.get(key)
  if (b !== undefined) return b
  let V = v.voxel, mid = (m: number) => (Math.floor(m / V) + 0.5) * V
  let base = Math.round(v.rise(mid(p.x), mid(p.z)) / V) * V
  let r = raisedOf(p.kind, p.seed)
  b = r && placed(p.kind, r, [p.x, base, p.z], p.turn ?? 0)
  return got.put(key, b)
}

// The ground the buildings need (`lay`), laid into chunk (ci, ck)'s surface
// `h` (its columns and one more all round, in voxels), and a path in `top`
// (its own columns) where one leads from a door.
let layIn = (
  v: Vale,
  ci: number,
  ck: number,
  h: Int16Array,
  top: Uint8Array,
  a?: ReturnType<typeof area>,
) => {
  let V = v.voxel, C = Math.round(CHUNK / V), n = C + 2
  let i0 = ci * C - 1, k0 = ck * C - 1
  let mid = (j: number) => (j + 0.5) * V
  let col = (m: number, o: number) =>
    Math.max(0, Math.min(n - 1, Math.floor(m / V) - o))
  let cx = (ci + 0.5) * CHUNK, cz = (ck + 0.5) * CHUNK
  for (let b of v.buildings(cx, cz, CHUNK / 2 + V + LAID)) {
    for (let k = col(b.box[1] - LAID, k0); k <= col(b.box[3] + LAID, k0); k++) {
      for (
        let i = col(b.box[0] - LAID, i0);
        i <= col(b.box[2] + LAID, i0);
        i++
      ) {
        let x = mid(i0 + i), z = mid(k0 + k)
        let j = i + k * n
        let got = lay(b, x, z, h[j] * V, !!(a && streetAt(a, x, z, 0)))
        h[j] = Math.round(got.h / V)
        let own = i > 0 && i <= C && k > 0 && k <= C
        if (got.path && own && top[i - 1 + (k - 1) * C] != Top.stone) {
          top[i - 1 + (k - 1) * C] = Top.path
        }
      }
    }
  }
}

// The buildings of a vale whose ground comes within r of (x, z): of those
// whose ground reaches each cell of the lattice (levels.ts `SIZE`) that the
// square round (x, z) covers, found among what is `built` within a chunk of
// the cell, as nothing built reaches further from its middle (`bumping`). A
// walker asks of the one cell it is in, again and again.
let housing = (
  v: Vale,
  built: (x0: number, z0: number, x1: number, z1: number) => Prop[],
) => {
  let reaching = kept(64, (gi: number, gk: number): Building[] => {
    let x0 = gi * SIZE, z0 = gk * SIZE, x1 = x0 + SIZE, z1 = z0 + SIZE
    return built(x0 - CHUNK, z0 - CHUNK, x1 + CHUNK, z1 + CHUNK).flatMap(
      (p) => {
        let b = buildingOf(v, p)
        if (!b) return []
        let [w, n, e, s] = b.box
        return w <= x1 && e >= x0 && n <= z1 && s >= z0 ? [b] : []
      },
    )
  })
  let cell = (m: number) => Math.floor(m / SIZE)
  return (x: number, z: number, r: number): Building[] => {
    let out: Building[] = []
    for (let gk = cell(z - r); gk <= cell(z + r); gk++) {
      for (let gi = cell(x - r); gi <= cell(x + r); gi++) {
        for (let b of reaching(gi, gk)) {
          if (near(b, x, z, r) && !out.includes(b)) out.push(b)
        }
      }
    }
    return out
  }
}

/** Where heroes make things within `r` metres of (x, z) (craft.ts): the
 * stations standing in the open, and the ones buildings house.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { seedBuildings } from './buildings_fixture.ts'
 * seedBuildings()
 * let v = flat(5, [], [{ kind: 'smithy.plaster', x: 64, z: 64, seed: 0 }])
 * assertEquals(stationsNear(v, 64, 64, 12).map((s) => s.craft), ['forge'])
 * assertEquals(stationsNear(v, 90, 64, 12), [])
 * ```
 */
export let stationsNear = (
  v: Vale,
  x: number,
  z: number,
  r: number,
): Station[] => [
  ...propsNear(v, x, z, r).flatMap((p): Station[] => {
    let craft = KINDS[p.kind].station
    return craft ? [{ craft, x: p.x, y: standAt(v, p), z: p.z }] : []
  }),
  ...v.buildings(x, z, r).flatMap((b) =>
    b.stations.filter((s) => dist(x, z, [s.x, s.z]) < r)
  ),
]

// What a walker bumps into in a chunk: solid props, trunks and posts. A
// building's voxels answer beside these in solid.ts. Where a prop stands is
// found only for one that reaches the chunk, as it costs more than the rest.
let bumping = (v: Vale) => (ci: number, ck: number): Wall[] => {
  let x0 = ci * CHUNK, z0 = ck * CHUNK, x1 = x0 + CHUNK, z1 = z0 + CHUNK
  let walls: Wall[] = []
  let reaches = (x: number, z: number, r: number) =>
    norm(Math.max(x0 - x, 0, x - x1), Math.max(z0 - z, 0, z - z1)) < r + 1
  for (let k = ck - 1; k <= ck + 1; k++) {
    for (let i = ci - 1; i <= ci + 1; i++) {
      for (let p of v.plant(i, k)) {
        let kind = KINDS[p.kind], y: number | undefined
        let add = (x: number, z: number, r: number, tall: number) => {
          if (reaches(x, z, r)) {
            walls.push({
              x,
              z,
              r,
              top: (y ??= standAt(v, p)) + tall,
              ...p.natural && { prop: p },
            })
          }
        }
        if (kind.solid) {
          let { r, tall } = bulk(p.kind, p.seed)
          add(p.x, p.z, r, tall)
        } else if (kind.girth) {
          // A trunk or a post is too tall to jump; a row as tall as it is
          // drawn.
          let tall = kind.row ? bulk(p.kind, p.seed).tall : 3
          let row = kind.row ?? 0
          let across = !!((p.turn ?? 0) & 1)
          for (let dx = -row; dx <= row + 1e-9; dx += kind.girth) {
            add(
              p.x + (across ? 0 : dx),
              p.z + (across ? dx : 0),
              kind.girth,
              tall,
            )
          }
        }
      }
    }
  }
  return walls
}

// The world's ground at each voxel size asked for, made once.
let vales = new Map<number, Vale>()

/** Shelves in memory alone: where the world keeps what it grows unless
 * `keepIn` says. */
let inMemory = (): Shelves => ({
  ground: () => shelf(PATCHES),
  walls: () => shelf(WALLS),
  planted: shelf(PLANTED),
  memos: memosInMemory(),
})
let shelves = inMemory()
let planted = shelves.planted

/** Keep what the world grows on these shelves from now on: in memory when
 * none are given. */
export let keepIn = (next: Shelves = inMemory()): void => {
  shelves = next
  planted = next.planted
  useMemos(next.memos)
  for (let v of vales.values()) {
    v.patches = next.ground(v.voxel)
    v.walls = next.walls(v.voxel)
  }
}

/** Forget the ground and props kept: what a worker does between asks, as the
 * page keeps them. */
export let forget = (v: Vale): void => {
  v.patches.drop(() => true)
  planted.drop(() => true)
}

// The metres that chunks (ci, ck) to (cj, cl) read as they are grown and
// drawn, with the props two chunks round them that theirs are spaced from.
let readBy = (ci: number, ck: number, cj: number, cl: number) => {
  let m = 3 * CHUNK
  return {
    x0: ci * CHUNK - m,
    z0: ck * CHUNK - m,
    x1: (cj + 1) * CHUNK + m,
    z1: (cl + 1) * CHUNK + m,
  }
}

// The cells whose levels are laid out for a box. The buildings near a point
// are found a whole cell at a time (`housing`), so the levels round that cell
// are laid out too.
let cellsRead = ({ x0, z0, x1, z1 }: ReturnType<typeof readBy>) => {
  let reach = CHUNK + builtBound()
  let cell = (at: number) => Math.floor(at / SIZE)
  let first = (at: number) => cell(cell(at) * SIZE - reach)
  let final = (at: number) => cell((cell(at) + 1) * SIZE + reach)
  let out: { x: number; z: number; level: string }[] = []
  for (let gz = first(z0); gz <= final(z1); gz++) {
    for (let gx = first(x0); gx <= final(x1); gx++) {
      out.push({ x: gx * SIZE, z: gz * SIZE, level: levelAt(gx, gz).id })
    }
  }
  return out
}

/** The names of what chunks (ci, ck) to (cj, cl) may read as they are grown
 * and drawn: roads, what levels build, and villages' streets and furnishings.
 * Props are sown at the usual voxel size, so its streets are read too. */
export let waysNear = (
  v: Vale,
  ci: number,
  ck: number,
  cj = ci,
  cl = ck,
): Record<'road' | 'structures' | 'street' | 'furnishings', string[]> => {
  let box = readBy(ci, ck, cj, cl), { x0, z0, x1, z1 } = box
  let sizes = [...new Set([v.voxel, VOXEL])]
  let villages = VILLAGES.filter(({ at: [x, z] }) =>
    x > x0 - EDGE && x < x1 + EDGE && z > z0 - EDGE && z < z1 + EDGE
  ).flatMap(({ level }) => sizes.map((size) => `${size}/${level}`))
  return {
    road: roadNames(x0, z0, x1, z1),
    structures: [...new Set(cellsRead(box).map((c) => c.level))],
    street: villages,
    furnishings: villages,
  }
}

/** The names of the further roads those chunks read where this thread holds
 * no row of what a level builds, or of its village: laying a level out reads
 * every road in its cell. */
export let roadsToLay = (
  v: Vale,
  ci: number,
  ck: number,
  cj = ci,
  cl = ck,
): string[] => {
  let names = waysNear(v, ci, ck, cj, cl)
  let level = (key: string) => key.slice(key.indexOf('/') + 1)
  let lacking = new Set([
    ...names.structures.filter((id) => !memos.structures.get(id)),
    ...names.street.filter((key) => !memos.street.get(key)).map(level),
    ...names.furnishings.filter((key) => !memos.furnishings.get(key))
      .map(level),
  ])
  let road = new Set<string>()
  for (let { x, z, level } of cellsRead(readBy(ci, ck, cj, cl))) {
    if (!lacking.has(level)) continue
    for (let name of roadNames(x, z, x + SIZE, z + SIZE)) road.add(name)
  }
  return [...road]
}

/** A design's old and new reach over chunks; the optional region list is a
 * chunk's grown cover, which makes the common theme check exact. */
export type Affects = (ci: number, ck: number, regions?: string[]) => boolean
let themeRows: Bundle[] | null = null
let buildingRows: Bundle[] | null = null
let any: Affects = () => true

let themeAffects = (lands: Set<string>, frontier: boolean): Affects => {
  let named = (id: string) =>
    lands.has(id) || lands.has(levelOf(id)?.source ?? '') ||
    (frontier && id.startsWith('frontier_'))
  return (ci, ck, regions) => {
    if (regions?.some(named)) return true
    if (regions && !frontier) return false
    let x = ci * CHUNK, z = ck * CHUNK
    // Include the column halo shared with neighbours. An uncached prop list
    // has no patch's region index, so read the same global border function.
    for (let dz = -1; dz <= CHUNK + 1; dz += 2) {
      for (let dx = -1; dx <= CHUNK + 1; dx += 2) {
        let b = blend(x + dx, z + dz)
        if (named(b.a) || (b.t < 1 && named(b.b))) return true
      }
    }
    return false
  }
}

let buildingAffects =
  (kinds: Set<string>, half: number): Affects => (ci, ck) => {
    let x = (ci + 0.5) * CHUNK, z = (ck + 0.5) * CHUNK
    return levelsNear(x, z, SIZE * 2 + half).some((id) =>
      placesOf(id).some((p) => {
        let builds = p.f.builds ?? []
        if (!builds.some((b) => kinds.has(b.kind))) return false
        // A changed footprint may move later builds at the same place. The
        // village's streets and retaining walls also read its buildings.
        let reach = Math.max(
          ...builds.map((b) =>
            Math.max(Math.abs(b.x), Math.abs(b.z)) + half + 12
          ),
          isA(p.kind, 'village') ? 55 : 0,
        )
        return Math.abs(x - p.at[0]) < reach + CHUNK &&
          Math.abs(z - p.at[1]) < reach + CHUNK
      })
    )
  }

/** Retire ground and collision derived from the previous designs. */
export let refreshTerrain = (affects: Affects = any, frontier = false) => {
  refreshBuildings(frontier)
  if (frontier) {
    memos.road.drop()
    forgetWays()
  }
  memos.route.drop()
  memos.forage.drop()
  planted.drop((ci, ck) => affects(ci, ck))
  for (let v of vales.values()) {
    v.patches.drop((ci, ck, p) => affects(ci, ck, usedRegions(p)))
    v.buildings = housing(v, builtIn)
    v.walls.drop(() => true)
  }
}

/** Install a watched theme change and name the chunks it can change. */
export let installThemeDesigns = (rows: Bundle[]): Affects => {
  if (rows == themeRows) return () => false
  let lands = changed(themeRows ?? [], rows, 'theme_design', 'land')
  if (themeRows && !lands.size) return () => false
  let frontier = useThemes(rows)
  if (frontier) refreshRegions()
  let affects = themeRows ? themeAffects(lands, frontier) : any
  themeRows = rows
  if (lands.size || frontier) refreshTerrain(affects, frontier)
  return affects
}

/** Install the store's building plans throughout this world's derived data. */
export let installBuildingDesigns = (rows: Bundle[]): {
  affects: Affects
  kinds: Set<string>
} => {
  if (rows == buildingRows) return { affects: () => false, kinds: new Set() }
  let kinds = changed(buildingRows ?? [], rows, 'building_design', 'kind')
  if (buildingRows && !kinds.size) return { affects: () => false, kinds }
  let sizes = [...buildingRows ?? [], ...rows].flatMap((row) => {
    let d = comp(row, 'building_design')
    if (!kinds.has(String(d.kind))) return []
    let size = d.size
    return Array.isArray(size) ? Math.max(...size.map(Number)) : 0
  })
  let half = Math.max(0, ...sizes) / 2
  useBuildingKinds(rows, kinds)
  let affects = buildingRows ? buildingAffects(kinds, half) : any
  buildingRows = rows
  if (kinds.size) refreshTerrain(affects)
  return { affects, kinds }
}

/** The world's ground grown at a voxel edge of `voxel` metres, which must
 * divide CHUNK. Deterministic: every page and worker grows the same.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { regionOf } from './regions.ts'
 * import { seedDesigns } from './designs_fixture.ts'
 * seedDesigns()
 * // A chunk grown alone meets its neighbour at their seam: the column past
 * // its east edge is its neighbour's first, and its last is the column
 * // before the neighbour's.
 * let v = vale(1), a = v.grow(-2, 3), n = a.n
 * let b = v.grow(-1, 3)
 * let seam = (p: typeof a, i: number) =>
 *   Array.from({ length: n }, (_, k) => p.layers[0][i + k * n])
 * assertEquals(seam(a, n - 1), seam(b, 1))
 * assertEquals(seam(a, n - 2), seam(b, 0))
 * // Each column is in the region that holds its middle, at every voxel
 * // size: here, where Mossvale meets Birchmere.
 * for (let p of [a, vale(0.5).grow(-2, 3)]) {
 *   let C = p.n - 2, V = p.voxel
 *   let at = (j: number) =>
 *     regionOf(-32 + (j % C + 0.5) * V, 48 + (Math.floor(j / C) + 0.5) * V)
 *   assertEquals([...p.region].filter((r, j) => p.regions[r] != at(j)), [])
 *   let ids = new Set([...p.region].map((r) => p.regions[r]))
 *   assertEquals([...ids].sort(), ['birchmere', 'mossvale'])
 * }
 * ```
 */
export let vale = (voxel = VOXEL): Vale => {
  let got = vales.get(voxel)
  if (got) return got
  let v: Vale = {
    voxel,
    world: true,
    rise,
    grow: (ci, ck) => grow(ci, ck),
    plant: propsIn,
    bump: (ci, ck) => v.walls.get(ci, ck) ?? v.walls.put(ci, ck, bumps(ci, ck)),
    walls: shelves.walls(voxel),
    buildings: (x, z, r) => houses(x, z, r),
    patches: shelves.ground(voxel),
    streets: under('street', `${voxel}/`),
    furnishings: under('furnishings', `${voxel}/`),
    routes: under('route', `${voxel}/`),
  }
  let grow = growing(v), bumps = bumping(v)
  let houses = housing(v, builtIn)
  vales.set(voxel, v)
  return v
}

/** The same ground with spent natural props omitted from its walls. The
 * predicate reads the page's gathering state, so a cached wall can stop
 * blocking as soon as its resource is gathered or grow back with it. */
export let withoutSpent = (v: Vale, spent: (p: Prop) => boolean): Vale => ({
  ...v,
  routes: v.world ? under('route', `${v.voxel}/spent/`) : memo(MOST.route),
  bump: (ci, ck) => v.bump(ci, ck).filter((w) => !w.prop || !spent(w.prop)),
})

/** Ground `high` metres up, or as high as `high` says at each point, holding
 * nothing but `walls` and `props`: somewhere to try a rule with nothing else
 * in the way. */
export let flat = (
  high: number | ((x: number, z: number) => number),
  walls: Wall[] = [],
  props: Prop[] = [],
  voxel = VOXEL,
): Vale => {
  let rise = typeof high == 'number' ? () => high : high
  let within =
    <T extends { x: number; z: number }>(xs: T[], r: number) =>
    (ci: number, ck: number) =>
      xs.filter((p) =>
        p.x >= ci * CHUNK - r && p.x < (ci + 1) * CHUNK + r &&
        p.z >= ck * CHUNK - r && p.z < (ck + 1) * CHUNK + r
      )
  let v: Vale = {
    voxel,
    rise,
    grow: (ci, ck) => {
      let C = Math.round(CHUNK / voxel), n = C + 2
      let h = new Int16Array(n * n)
      if (typeof high == 'number') h.fill(Math.round(high / voxel))
      else {
        for (let k = 0; k < n; k++) {
          for (let i = 0; i < n; i++) {
            h[i + k * n] = Math.round(
              rise((ci * C + i - 0.5) * voxel, (ck * C + k - 0.5) * voxel) /
                voxel,
            )
          }
        }
      }
      let top = new Uint8Array(C * C)
      layIn(v, ci, ck, h, top)
      return {
        ci,
        ck,
        voxel,
        n,
        layers: [h],
        top,
        hue: new Float32Array(C * C),
        region: new Uint8Array(C * C),
        other: new Uint8Array(C * C),
        share: new Uint8Array(C * C).fill(255),
        regions: ['mossvale'],
      }
    },
    plant: within(props, 0),
    bump: within(walls, 8),
    walls: shelf(WALLS),
    buildings: (x, z, r) => houses(x, z, r),
    patches: shelf(PATCHES),
    streets: memo(MOST.street),
    furnishings: memo(MOST.furnishings),
    routes: memo(MOST.route),
  }
  let houses = housing(
    v,
    (x0, z0, x1, z1) =>
      props.filter((p) => p.x >= x0 && p.x < x1 && p.z >= z0 && p.z < z1),
  )
  return v
}

// The column (x, z) lies in, from a patch kept, or null when none is.
let column = (v: Vale, x: number, z: number) => {
  let p = v.patches.get(chunkOf(x), chunkOf(z))
  return p ? { p, j: columnAt(p, x, z) } : null
}

// The upper terrain before an open cave mouth removes its top.
let surfaceAt = (v: Vale, x: number, z: number): number => {
  let c = column(v, x, z), V = v.voxel
  if (c && c.p.layers[0][c.j] != NONE) return c.p.layers[0][c.j] * V
  let mx = (Math.floor(x / V) + 0.5) * V, mz = (Math.floor(z / V) + 0.5) * V
  let h = Math.round(v.rise(mx, mz) / V) * V
  let street = false
  if (v.world) {
    for (let s of VILLAGES) {
      if (dist(mx, mz, s.at) >= EDGE) continue
      let laid = streetsOf(v, s).lay(mx, mz, h)
      if (laid) h = laid.h, street = true
    }
  }
  for (let b of v.buildings(mx, mz, LAID)) {
    h = Math.round(lay(b, mx, mz, h, street).h / V) * V
  }
  return Math.round(h / V) * V
}

/** The exposed ground under (x, z), including an open cave mouth. */
export let groundAt = (v: Vale, x: number, z: number): number => {
  let c = column(v, x, z)
  if (c) return topOf(c.p, c.j)
  let surface = surfaceAt(v, x, z)
  let mx = (Math.floor(x / v.voxel) + 0.5) * v.voxel
  let mz = (Math.floor(z / v.voxel) + 0.5) * v.voxel
  let cave = caveAt(mx, mz, surface)
  return cave?.mouth ? Math.round(cave.floor / v.voxel) * v.voxel : surface
}

// The layers at a column, deepest last, in metres; NONE where a cave is not.
let columns = new WeakMap<
  Vale,
  Map<number, { patch?: Patch; layers: number[] }>
>()
let layersAt = (v: Vale, x: number, z: number): number[] => {
  let key = chunkKey(Math.floor(x / v.voxel), Math.floor(z / v.voxel))
  let c = column(v, x, z)
  let cache = columns.get(v)
  if (!cache) columns.set(v, cache = new Map())
  let known = cache.get(key)
  if (known && known.patch == c?.p) return known.layers
  let layers: number[]
  if (c) {
    layers = layersOf(c.p, c.j)
  } else {
    let surface = surfaceAt(v, x, z)
    let mx = (Math.floor(x / v.voxel) + 0.5) * v.voxel
    let mz = (Math.floor(z / v.voxel) + 0.5) * v.voxel
    let deck = v.world
      ? bridgeAt(roadsIn(mx, mz, mx, mz, ROAD + EASE), mx, mz)
      : null
    let cave = caveAt(mx, mz, surface)
    layers = deck != null
      ? [
        surface,
        Math.round((surface - 0.4) / SPAN_UNIT) * SPAN_UNIT,
        Math.round(riverFloor(placesAt(mx, mz), boundaryAt, mx, mz) / v.voxel) *
        v.voxel,
      ]
      : cave
      ? [
        cave.mouth ? NONE : surface,
        cave.ceiling == null ? NONE : Math.min(
          Math.round(cave.ceiling / v.voxel),
          Math.round(surface / v.voxel) - 1,
        ) * v.voxel,
        Math.round(cave.floor / v.voxel) * v.voxel,
      ]
      : [surface]
  }
  cache.set(key, { patch: c?.p, layers })
  if (cache.size > 20_000) cache.delete(cache.keys().next().value!)
  return layers
}

/** The open space a point at height y is in: the floor it stands over and
 * the roof over it (Infinity under the sky). A point in rock is in the space
 * over it. */
export let spaceOf = (
  v: Vale,
  x: number,
  y: number,
  z: number,
): [number, number] => spaceIn(layersAt(v, x, z), y)

/** The floor under a point at height `y` over (x, z), in metres: the ground
 * of the open space it is in, the surface or a cave's floor.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let v = flat(5)
 * assertEquals([floorUnder(v, 3, 9, 3), roofOver(v, 3, 9, 3)], [5, Infinity])
 * ```
 */
export let floorUnder = (v: Vale, x: number, y: number, z: number): number =>
  spaceOf(v, x, y, z)[0]

/** The roof over a point at height `y` over (x, z), in metres: the ceiling
 * of the cave it is in, or Infinity under the sky. */
export let roofOver = (v: Vale, x: number, y: number, z: number): number =>
  spaceOf(v, x, y, z)[1]

/** What a walker bumps into near (x, z). */
export let wallsNear = (v: Vale, x: number, z: number): Wall[] =>
  v.bump(chunkOf(x), chunkOf(z))

/** What stands within `r` metres of (x, z). */
export let propsNear = (v: Vale, x: number, z: number, r: number): Prop[] => {
  let out: Prop[] = []
  for (let ck = chunkOf(z - r); ck <= chunkOf(z + r); ck++) {
    for (let ci = chunkOf(x - r); ci <= chunkOf(x + r); ci++) {
      for (let p of v.plant(ci, ck)) {
        if (dist(x, z, [p.x, p.z]) < r) out.push(p)
      }
    }
  }
  return out
}

/** The roofs on posts (props/kit.ts `roof`) that hide the ground before a
 * hero whose feet are at `feet`, seen from `eye` (solid.ts `veils`). */
export let canopies = (v: Vale, feet: Vec, eye: Vec): Cut[] => {
  let mx = (feet[0] + eye[0]) / 2, mz = (feet[2] + eye[2]) / 2
  let r = Math.hypot(feet[0] - eye[0], feet[2] - eye[2]) / 2 + 4
  return propsNear(v, mx, mz, r).flatMap((p) => {
    let { roof } = KINDS[p.kind]
    if (roof == null) return []
    let [w, d] = halfOf(p.kind, p.turn), y = standAt(v, p) + roof
    let cut: Cut = {
      id: `${p.kind}/${p.x}/${p.z}`,
      box: [p.x - w, p.z - d, p.x + w, p.z + d],
      from: y - 0.05,
      top: y + 1,
    }
    return veils(cut, feet, eye) ? [cut] : []
  })
}

/** A structure's foundation: stone from the lowest ground under it up to the
 * ground it stands on, as `[min, size]` in metres; `null` for a prop that is
 * not a structure, or where the ground under it is level.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let well = { kind: 'well', x: 50.25, z: 50.25, seed: 0 }
 * import { levelGround, fallenGround } from './terrain_fixture.ts'
 * let level = levelGround
 * assertEquals(foundation(level, well), null)
 * // The ground falls away to 3.5 m on its west side.
 * let v = fallenGround
 * assertEquals(foundation(v, well)?.[0][1], 3.5)
 * assertEquals(foundation(v, well)?.[1][1], 1.48)
 * ```
 */
export let foundation = (
  v: Vale,
  p: Prop,
): [[number, number, number], [number, number, number]] | null => {
  let span = spanOf(p)
  if (!span) return null
  let [w, d] = span
  let base = groundAt(v, p.x, p.z)
  let low = base
  // The ground is level across a column, so each column under it is asked once.
  let columns = (mid: number, wide: number) => {
    let at: number[] = [], last = NaN
    for (let m = mid - wide / 2; m <= mid + wide / 2 + 1e-6; m += v.voxel / 2) {
      let column = Math.floor(m / v.voxel)
      if (column != last) at.push(m)
      last = column
    }
    return at
  }
  let zs = columns(p.z, d)
  for (let x of columns(p.x, w)) {
    for (let z of zs) low = Math.min(low, groundAt(v, x, z))
  }
  if (low >= base) return null
  return [[p.x - w / 2, low, p.z - d / 2], [w, base - low - 0.02, d]]
}

/** Where a prop stands, in metres: a structure on the ground at its middle
 * (a foundation fills below), anything else on the lowest ground in its cell
 * of the grid, so a trunk never hangs over a step. */
export let standAt = (v: Vale, p: Prop): number => {
  if (KINDS[p.kind].span) return groundAt(v, p.x, p.z)
  let r = GRID / 2 - 1e-6
  return Math.min(
    groundAt(v, p.x - r, p.z - r),
    groundAt(v, p.x + r, p.z - r),
    groundAt(v, p.x - r, p.z + r),
    groundAt(v, p.x + r, p.z + r),
  )
}

/** Whether a point, in metres, is under the ground or inside a building:
 * somewhere the camera must not look out from.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { seedBuildings } from './buildings_fixture.ts'
 * seedBuildings()
 * // Flat ground 5 m up, under a hall.
 * let hall = { kind: 'hall.plaster', x: 30, z: 30, seed: 0 }
 * let v = flat(5, [], [hall])
 * let b = v.buildings(30, 30, 0)[0]
 * assertEquals(inside(v, 10, 4, 10), true) // underground
 * assertEquals(inside(v, 30, b.floors[0] + 1, 30), true)
 * assertEquals(inside(v, 30, b.top + 1, 30), false)
 * ```
 */
export let inside = (v: Vale, x: number, y: number, z: number): boolean => {
  if (y < floorUnder(v, x, y, z) + 0.3) return true
  return !!within(v, x, y, z)
}
