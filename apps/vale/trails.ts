// What goes on along a circuit's ways (levels/circuits.ts): who walks them and
// when, which animals, what grows there this season, and whether the way is
// lit. Everything is read from the shared clock, the weather and the shared
// falls, so two pages agree, one that joins late sees the same, and nothing is
// stored. Only ways through lands near the hero are ever worked out.
import { hashOf, rand, uuidOf } from '@yaks/game'
import type { Vec } from '@yaks/voxel/mesh'
import { weatherAt } from './air.ts'
import { beastId } from './beasts.ts'
import { coverAt } from './cover.ts'
import { DAY, day, seasonAt } from './day.ts'
import { LODES, type Node } from './gather.ts'
import { pressed, rejoin, type Said, type Trail } from './herd.ts'
import { type Home, homesOf } from './homes.ts'
import {
  type Circuit,
  CIRCUITS,
  type Leg,
  type Outing,
  stopOf,
  type Way,
  wayStops,
} from './levels/circuits.ts'
import { bellsLeg } from './levels/drowned-bells.ts'
import type { Spot } from './levels.ts'
import { memo } from './memos.ts'
import { levelsNear, spotOf } from './regions.ts'
import { reedClear } from './rules.ts'
import { chunkKey } from '@yaks/voxel/ground'
import { chunkOf, groundAt, type Vale } from './terrain.ts'
import { arriveOf } from './ways.ts'
import { free } from './wayside.ts'

/** A way of a circuit, named `circuit/way`. */
export type On = { id: string; circuit: Circuit; way: Way }

/** Every way of every circuit. */
export let WAYS: On[] = CIRCUITS.flatMap((circuit) =>
  (circuit.ways ?? []).map((way) => ({
    id: `${circuit.id}/${way.id}`,
    circuit,
    way,
  }))
)

// The stops a leg passes, in the order it passes them.
let passed = ({ circuit, way }: On, { from, to }: Leg) => {
  let stops = wayStops(circuit, way)
  let a = stops.findIndex((s) => s.id == from)
  let b = stops.findIndex((s) => s.id == to)
  if (a < 0 || b < 0) return []
  return a <= b ? stops.slice(a, b + 1) : stops.slice(b, a + 1).reverse()
}

let apart = ([ax, az]: Spot, [bx, bz]: Spot) => Math.hypot(ax - bx, az - bz)
let landsNear = (x: number, z: number, r: number) =>
  new Set(Number.isFinite(x) ? levelsNear(x, z, r) : [])
// Whether a leg passes one of these lands, asked before its road is laid.
let crosses = (w: On, leg: Leg, lands: Set<string>) =>
  passed(w, leg).some((s) => lands.has(s.land))

type Road = NonNullable<ReturnType<typeof bellsLeg>>['road']
let paths = memo<{ roads: Road[]; path: Spot[] }>(64)
/** The road of a leg, a point about each metre, in the direction walked. A leg
 * that stays at its stop is that one point. */
export let pathOf = (on: On, leg: Leg): Spot[] => {
  let stops = passed(on, leg)
  if (!stops.length) return []
  let roads = stops.slice(1).flatMap((to, i) =>
    bellsLeg(stops[i], to)?.road ?? []
  )
  if (roads.length < stops.length - 1) return []
  let key = `${on.id}/${leg.from}/${leg.to}`, got = paths.get(key)
  if (
    got?.roads.length == roads.length &&
    got.roads.every((r, i) => r == roads[i])
  ) return got.path
  let path = roads.length
    ? roads.flatMap(({ from, c }, i) => {
      let at = Array.from(c.xs, (x, j): Spot => [x, c.zs[j]])
      return from == stops[i].land ? at : at.reverse()
    })
    : [arriveOf(stops[0].land)]
  return paths.put(key, { roads, path }).path
}

let mod = (n: number, by: number) => ((n % by) + by) % by
// How hard it must blow or fall, from 0 to 1, to keep people off or feed a find.
let HARD = 0.6

/** Where an outing is bound at a time in ms, and when it set out. The season
 * and weather are those it set out in, so nobody turns in the middle of a road.
 */
let boundAt = (w: On, o: Outing, now: number) => {
  let seconds = now / 1000
  let since = mod(day(seconds) - o.leaves, 1) * DAY
  let left = seconds - since, leg = o.goes[seasonAt(left).season]
  let to = o.storm && passed(w, leg).at(-1)
  if (to && weatherAt(left, ...arriveOf(to.land)).strength >= HARD) {
    leg = { from: leg.from, to: o.storm! }
  }
  return { leg, since, left }
}

/** How far along its way an outing of a pace in metres a second is, in metres.
 * `lag` is how long after the first this one walks, in seconds. */
export let outingAt = (
  w: On,
  o: Outing,
  now: number,
  pace: number,
  lag = 0,
) => {
  let { leg, since, left } = boundAt(w, o, now - lag * 1000)
  let away = mod(o.returns - o.leaves, 1) * DAY, path = pathOf(w, leg)
  // No farther than they can come back from before they set out again.
  let far = Math.min(path.length - 1, away * pace, (DAY - away) * pace)
  let back = (since - away) * pace
  let metres = Math.max(0, back > 0 ? far - back : Math.min(far, since * pace))
  return { leg, path, metres, far, homeward: back > 0, out: metres > 0, left }
}

let on = (path: Spot[], metres: number): Spot => {
  let i = Math.max(0, Math.min(path.length - 2, Math.floor(metres)))
  let u = Math.max(0, metres - i), [x, z] = path[i]
  let [tx, tz] = path[i + 1] ?? path[i]
  return [x + (tx - x) * u, z + (tz - z) * u]
}

export type Walker = {
  id: string
  x: number
  y: number
  z: number
  yaw: number
  walking: boolean
}

// Their pace, in metres a second, and how far apart they keep, in metres.
let FOLK = 1.45, APART = 1.8
/** The people out on a way at a time in ms, each keeping a place in the group,
 * so none walks through another when they turn back; with `near`, those within
 * `r` metres of it. */
export let folkOn = (
  v: Vale,
  w: On,
  now: number,
  near?: { x: number; z: number; r: number },
): Walker[] => {
  let { folk } = w.way
  if (!folk) return []
  let spot = (ms: number): Spot | null => {
    let o = outingAt(w, folk, ms, FOLK)
    if (!o.out) return null
    let lee = coverAt(folk, o, ms / 1000, FOLK)
    return lee ? on(lee.path, lee.metres) : on(o.path, o.metres)
  }
  let mid = spot(now)
  if (!mid) return []
  let [px, pz] = spot(now - 200) ?? mid, [tx, tz] = spot(now + 700) ?? mid
  let dx = tx - mid[0], dz = tz - mid[1]
  let yaw = Math.hypot(dx, dz) > 0.05 ? Math.atan2(-dx, -dz) : 0
  let walking = Math.hypot(mid[0] - px, mid[1] - pz) > 0.01
  let wide = folk.size > 1 ? APART / 2 / Math.sin(Math.PI / folk.size) : 0
  return Array.from({ length: folk.size }, (_, n) => n).flatMap((n) => {
    let a = n / folk.size * Math.PI * 2
    let x = mid[0] + Math.cos(a) * wide, z = mid[1] + Math.sin(a) * wide
    if (near && apart([x, z], [near.x, near.z]) > near.r) return []
    return [{
      id: `${w.id}/folk/${n}`,
      x,
      y: groundAt(v, x, z),
      z,
      yaw,
      walking,
    }]
  })
}

/** The people out on the ways within `r` metres of (x, z). */
export let folkNear = (
  v: Vale,
  x: number,
  z: number,
  r: number,
  now: number,
): Walker[] => {
  let lands = landsNear(x, z, r)
  return WAYS.flatMap((w) =>
    w.way.folk && crosses(w, boundAt(w, w.way.folk, now).leg, lands)
      ? folkOn(v, w, now, { x, z, r })
      : []
  )
}

let HERD = 1.4, WIDE = 2.4
let stationOn = (w: On, i: number, now: number): Spot | null => {
  let { path, metres } = outingAt(w, w.way.animals!, now, HERD, i * 1.1)
  if (!path.length) return null
  let [x, z] = on(path, metres)
  if (!i) return [x, z]
  let a = i * 2.4 + hashOf(w.id) % 6
  return [x + Math.cos(a) * WIDE, z + Math.sin(a) * WIDE]
}

/** The animals of the ways near (x, z), as homes that move, as a herd's do
 * (herd.ts `herding`): one in a fight keeps the home it had when that began,
 * and one left behind is led back along the road. */
export let animalsNear = (
  x: number,
  z: number,
  r: number,
  now: number,
  said: (eid: string) => Said,
): Home[] => {
  let lands = landsNear(x, z, r + 48)
  return WAYS.flatMap((w) => {
    let { animals } = w.way
    if (!animals || !crosses(w, boundAt(w, animals, now).leg, lands)) return []
    let { leg, path } = outingAt(w, animals, now, HERD)
    let level = passed(w, leg)[0]?.land
    if (!level) return []
    return Array.from({ length: animals.size }, (_, i) => i).flatMap(
      (i): Home[] => {
        let eid = uuidOf(`trail/${w.id}/${i}`), { since, at } = said(eid)
        let home = stationOn(w, i, since || now)
        if (!home) return []
        let was: Spot = home, by = !since && at ? at : undefined
        if (by) {
          let way = { xs: path.map((p) => p[0]), zs: path.map((p) => p[1]) }
          was = home = rejoin(way, [by.x, by.z], home)
        } else if (!since) was = stationOn(w, i, now - 250) ?? home
        if (
          apart(home, [x, z]) >= r && !(at && apart([at.x, at.z], [x, z]) < r)
        ) return []
        return [{
          eid,
          beast: animals.beast,
          level,
          home,
          roam: 1.2,
          seed: hashOf(eid),
          respawn: 180,
          herd: true,
          was,
          ...by && { by },
        }]
      },
    )
  })
}

// The animals that leave hoofprints; any other leaves round pads.
let HOOFED = [
  'beast:aurochs',
  'beast:boar',
  'beast:deer',
  'beast:goat',
  'beast:mammoth',
  'beast:ram',
  'beast:ridgeram',
  'beast:stag',
  'beast:strider',
]
let hoofed = (beast: string) => HOOFED.some((name) => beastId(name) == beast)

/** The tracks the animals of the ways near (x, z) have left today, as far as
 * they have walked. They fade before the animals next set out. */
export let wayPrints = (
  x: number,
  z: number,
  r: number,
  now: number,
): Trail[] => {
  let lands = landsNear(x, z, r)
  return WAYS.flatMap((w) => {
    let { animals } = w.way
    if (!animals || !crosses(w, boundAt(w, animals, now).leg, lands)) return []
    let { leg, path, metres, far, homeward } = outingAt(w, animals, now, HERD)
    if (path.length < 2) return []
    let id = `${w.id}/${leg.from}/${leg.to}`
    let left = mod(animals.leaves - day(now / 1000), 1) * DAY
    return [{
      id,
      prints: pressed(id, () => [path.map((p) => p[0]), path.map((p) => p[1])])
        .slice(0, Math.floor(homeward ? far : metres) * 2),
      fresh: Math.min(1, left / 60),
      pads: !hoofed(animals.beast),
    }]
  })
}

let FEW = 5, ROUND = 16
let grown = memo<Node[]>(64)
let wayOfFind = new WeakMap<Node, On>()
let findAt = (w: On, now: number) => {
  let { season } = seasonAt(now / 1000), find = w.way.finds?.[season]
  let stop = find && (stopOf(w.circuit, find.at) ??
    wayStops(w.circuit, w.way).find((s) => s.id == find.at))
  let mid = stop && spotOf(stop.land, stop.place)
  return mid && LODES[find!.lode] ? { season, lode: find!.lode, mid } : null
}

/** What grows on a way this season, clear of roads and trees round its stop. */
export let findsOn = (v: Vale, w: On, now: number): Node[] => {
  let find = findAt(w, now)
  if (!find) return []
  let { season, lode, mid } = find
  let key = `${w.id}/${season}`, got = grown.get(key)
  if (got) return got
  let out: Node[] = [], salt = hashOf(key)
  for (let n = 0; n < 240 && out.length < FEW; n++) {
    let a = rand(n, salt, 1) * Math.PI * 2
    let r = 3 + rand(n, salt, 2) * ROUND
    let x = Math.round((mid[0] + Math.cos(a) * r) * 10) / 10
    let z = Math.round((mid[1] + Math.sin(a) * r) * 10) / 10
    if (!free(v, x, z, 0.5)) continue
    if (out.some((o) => Math.hypot(o.x - x, o.z - z) < 3)) continue
    let node = { eid: uuidOf(`find/${key}@${x},${z}`), lode, x, z }
    wayOfFind.set(node, w)
    out.push(node)
  }
  return grown.put(key, out)
}

/** The finds within `r` metres of (x, z). Ground is looked over only for a find
 * whose stop is that near. */
export let findsNear = (
  v: Vale,
  x: number,
  z: number,
  r: number,
  now: number,
): Node[] =>
  WAYS.flatMap((w) => {
    let mid = findAt(w, now)?.mid
    return mid && apart(mid, [x, z]) < r + ROUND + 3
      ? findsOn(v, w, now).filter((n) => apart([n.x, n.z], [x, z]) < r)
      : []
  })

/** Whether a node is a find that is rich just now, given the ways that are
 * lit. */
export let richFind = (
  n: Node,
  lit: ReadonlySet<string>,
  now: number,
): boolean => {
  let w = wayOfFind.get(n)
  return !!w && richOn(w, lit.has(w.id), now, [n.x, n.z])
}

/** Whether a way is lit: every animal of its pack is down. `homes` are those
 * of the pack's land. */
export let litOn = (
  { way: { pack } }: On,
  homes: Home[],
  falls: Map<string, { at: number }[]>,
  now: number,
): boolean =>
  !!pack && reedClear(
    homes.filter((h) =>
      h.level == pack.land && h.den == pack.den && h.atPlace == pack.place &&
      !!h.respawn
    ),
    falls,
    now,
  )

/** Whether the finds of a way are rich: it is lit, or the weather that feeds
 * them has just been over them. */
export let richOn = (w: On, lit: boolean, now: number, at: Spot): boolean =>
  lit || [0, 45, 90].some((ago) => {
    let sky = weatherAt(now / 1000 - ago, ...at)
    return sky.kind == w.way.rich && sky.strength >= HARD
  })

// Lamps stand this far apart, in metres, from the first one in.
let FIRST = 12, EVERY = 23
let stood = memo<Vec | null>(512)
let lampAt = (v: Vale, w: On, path: Spot[], i: number): Vec | null => {
  let key = `${w.id}/${i}`, got = stood.get(key)
  if (got !== undefined) return got
  let [x, z] = path[i], [tx, tz] = path[i + 1]
  let long = Math.hypot(tx - x, tz - z) || 1
  for (let side of [1, -1]) {
    let px = x - (tz - z) / long * 2.2 * side
    let pz = z + (tx - x) / long * 2.2 * side
    if (free(v, px, pz, 0.2)) {
      return stood.put(key, [px, groundAt(v, px, pz), pz])
    }
  }
  return stood.put(key, null)
}
let posts = (w: On) => {
  let path = w.way.lit ? pathOf(w, w.way.lit) : []
  let n = Math.max(0, Math.ceil((path.length - 1 - FIRST) / EVERY))
  return { path, at: Array.from({ length: n }, (_, k) => FIRST + k * EVERY) }
}

/** Where the lamps of a way stand, beside the road it lights. */
export let lampsOn = (v: Vale, w: On): Vec[] => {
  let { path, at } = posts(w)
  return at.map((i) => lampAt(v, w, path, i)).filter((at) => at != null)
}

/** The ways whose lit stretch passes within `r` metres of (x, z). */
export let litWaysNear = (x: number, z: number, r: number): On[] => {
  let lands = landsNear(x, z, r)
  return WAYS.filter((w) =>
    w.way.pack && w.way.lit && crosses(w, w.way.lit, lands) &&
    pathOf(w, w.way.lit).some((p) => apart(p, [x, z]) < r)
  )
}

/** The lamps of the ways near (x, z), nearest first. One new place is looked
 * over each call, so a long road costs no frame much. */
export let lampsNear = (v: Vale, x: number, z: number, r: number) => {
  let fresh = true
  return litWaysNear(x, z, r).flatMap((w) => {
    let { path, at } = posts(w)
    return at.filter((i) => apart(path[i], [x, z]) < r).flatMap((i) => {
      if (stood.get(`${w.id}/${i}`) === undefined) {
        if (!fresh) return []
        fresh = false
      }
      let feet = lampAt(v, w, path, i)
      return feet ? [{ way: w.id, feet, near: apart(path[i], [x, z]) }] : []
    })
  }).sort((a, b) => a.near - b.near)
}

/** The chunks the packs of these ways fall in, so a page far along a lit road
 * can read whether they are down: a fall is kept where its animal lives. */
export let packChunks = (ways: On[]): number[] =>
  [
    ...new Set(ways.flatMap(({ way: { pack } }) =>
      homesOf(pack!.land).filter((h) =>
        h.den == pack!.den && h.atPlace == pack!.place
      ).map(({ home: [x, z] }) => chunkKey(chunkOf(x), chunkOf(z)))
    )),
  ].sort((a, b) =>
    a - b
  )
