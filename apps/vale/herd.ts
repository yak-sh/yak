// The herds that roam the lands, and the fishing grounds they lead to. A land
// with a road and shoals has one herd: each spell of the day (day.ts) it leaves
// the road for the shoal that is running, drinks there and comes back, and its
// tracks stay on the ground behind it. Which shoal runs follows the season and
// the weather that fell on it. All of it is worked out from the shared clock, so
// every page has the same herd in the same place, and none of it is stored.
//
// Only a creature somebody has fought or moved has rows, as any other has
// (play.ts): its `hunt.since` says when its fight began, and its home is where
// the herd was then until the fight ends.
import { hashOf, uuidOf } from '@yaks/game'
import { weatherAt } from './air.ts'
import { beastId } from './beasts.ts'
import { PLANS } from './buildings.ts'
import { SEASON_DAYS, seasonAt, SPELL, spellAt, spellStart } from './day.ts'
import { isA } from './features.ts'
import { LODES, type Node } from './gather.ts'
import type { Home } from './homes.ts'
import { levelOf } from './levels.ts'
import { memo, memos } from './memos.ts'
import { halfOf } from './props.ts'
import { levelsNear, originOf, regionOf } from './regions.ts'
import {
  builtNear,
  rise,
  SHORE,
  type Spot,
  steep,
  vale,
  villagesNear,
  wallsNear,
  WATER,
} from './terrain.ts'
import { roadsOf } from './ways.ts'

/** A shoal as the herds know it: how deep the water about it is, in metres, and
 * where on the bank it is fished from. */
export type Shoal = {
  node: Node
  deep: number
  bank: Spot
  /** the last steps to the bank, from where the herd stops */
  last?: Way
}

/** Shoals, shallowest first, and which of them the fish keep to in each
 * season. */
export type Waters = {
  shoals: Shoal[]
  shallow: Shoal
  deep: Shoal
  warm: Shoal
}

let AROUND = Array.from({ length: 16 }, (_, i) => i / 16 * Math.PI * 2)
let far = ([ax, az]: Spot, [bx, bz]: Spot) => Math.hypot(ax - bx, az - bz)

let shoalOf = (node: Node): Shoal => {
  let { x, z } = node
  let low = rise(x, z), bank: Spot = [x, z], best = Infinity
  for (let a of AROUND) {
    for (let r of [1.4, 2, 2.6, 5, 8, 12]) {
      let at: Spot = [x + Math.cos(a) * r, z + Math.sin(a) * r]
      let h = rise(...at)
      low = Math.min(low, h)
      // The nearest footing that is out of the water, or as good as.
      let cost = r + Math.max(0, WATER + 0.1 - h) * 8
      if (r < 3 && cost < best) [best, bank] = [cost, at]
    }
  }
  return { node, deep: WATER - low, bank }
}

// Which shoals the fish keep to, of those given.
let chosen = (land: string, all: Shoal[]): Waters => {
  let shoals = all.toSorted((a, b) =>
    a.deep - b.deep || (a.node.eid < b.node.eid ? -1 : 1)
  )
  let shallow = shoals[0], deep = shoals.at(-1)!
  // A warm spring rises at an oasis, or else under a shoal that is neither.
  let [ox, oz] = originOf(land)
  let springs = Object.values(levelOf(land)!.places)
    .filter((p) => isA(p.kind, 'oasis'))
    .map((p): Spot => [ox + p.at[0], oz + p.at[1]])
  let warmth = ({ node: n }: Shoal) =>
    springs.some((s) => far(s, [n.x, n.z]) < 30) ? 1 : 0
  let rest = shoals.filter((s) => s != shallow && s != deep)
  let warm =
    (rest.length ? rest : [shallow]).toSorted((a, b) =>
      warmth(b) - warmth(a) ||
      hashOf(`warm/${a.node.eid}`) - hashOf(`warm/${b.node.eid}`)
    )[0]
  return { shoals, shallow, deep, warm }
}

// A land's shoals, once they have been looked for (gather.ts), and a key that
// changes when they do.
let fishOf = (land: string) => {
  let nodes = (memos.forage.get(land) ?? []).filter((n) =>
    LODES[n.lode]?.trade == 'fish'
  )
  return { nodes, key: nodes.map((n) => n.eid).join() }
}

// What takes a while is written in small steps, so a page can spread it over
// its frames; this takes them all at once.
let finish = <T>(steps: Generator<void, T>): T => {
  for (;;) {
    let step = steps.next()
    if (step.done) return step.value
  }
}

// How long after first light the summer fish stay in the shallows, in seconds.
let DAWN = 200
// A spring run follows rain: how hard it must fall on a shoal, from 0 to 1, as
// a spell begins or in the moments before, in seconds.
let WET = 0.6
let JUST = [0, 45, 90]

let led = memo<{ of: Herd; to: Shoal | null }>(128)
let ledTo = (herd: Herd, seconds: number): Shoal | null => {
  let { index, quarter } = spellAt(seconds), of = herd.grounds
  let key = `${herd.land}/${index}`, got = led.get(key)
  if (got?.of == herd) return got.to
  let from = spellStart(index), { season } = seasonAt(from + 1)
  let to: Shoal | null = null
  if (season == 'autumn') to = of.deep
  else if (season == 'winter') to = of.warm
  else if (season == 'summer') to = quarter == 1 ? of.shallow : null
  else {
    let most = WET
    for (let s of of.shoals) {
      for (let ago of JUST) {
        let w = weatherAt(from - ago, s.node.x, s.node.z)
        if (w.kind != 'dust' && w.strength > most) [most, to] = [w.strength, s]
      }
    }
  }
  led.put(key, { of: herd, to })
  return to
}

/** The shoal a land's herd makes for in a spell, or null when no fish run, or
 * before the page has worked the herd out. */
export let groundOf = (land: string, seconds: number): Shoal | null => {
  let herd = held(land)
  return herd && ledTo(herd, seconds)
}

/** The shoal the fish are gathered at in a land just now. */
export let runningIn = (land: string, seconds: number): Shoal | null => {
  let to = groundOf(land, seconds)
  return to && seasonAt(seconds).season == 'summer' &&
      spellAt(seconds).into > DAWN
    ? null
    : to
}

/** How a shoal is at a time in ms: whether the fish run there, and whether it
 * lies over a warm spring. */
export let shoalAt = (n: Node, now: number) => {
  let land = regionOf(n.x, n.z)
  return {
    running: runningIn(land, now / 1000)?.node.eid == n.eid,
    warm: held(land)?.grounds.warm.node.eid == n.eid,
  }
}

/** A way over the ground, a point each metre. */
export type Way = { xs: number[]; zs: number[] }

/** A land's herd: what it is, where on the road it gathers, and its way to each
 * shoal it can walk to. */
export type Herd = {
  land: string
  beast: string
  size: number
  crossing: Spot
  /** how far along the road it walks before it turns off, in metres, and a
   * place on the road behind it, from where it is seen to go */
  lead: number
  behind: Spot
  ways: Map<string, Way>
  /** the shoals it can walk to, and which of them the fish keep to */
  grounds: Waters
}

let STEP = 5, SIDE = 256, OUT = 20
let dry = (x: number, z: number) =>
  rise(x, z) > SHORE + 0.1 && steep(rise, x, z) < 1.1 &&
  !villagesNear(x, z, 44).length &&
  builtNear(x, z, 16).every((p) => {
    let [w, d] = halfOf(p.kind, p.turn)
    return Math.abs(p.x - x) > w + 2 || Math.abs(p.z - z) > d + 2
  })

// Corners cut twice, then a point a metre.
let eased = (at: Spot[]): Way => {
  for (let n = 0; n < 2; n++) {
    at = [
      at[0],
      ...at.slice(1).flatMap(([x, z], i): Spot[] => {
        let [px, pz] = at[i]
        return [
          [px * 0.75 + x * 0.25, pz * 0.75 + z * 0.25],
          [px * 0.25 + x * 0.75, pz * 0.25 + z * 0.75],
        ]
      }),
      at.at(-1)!,
    ]
  }
  let xs = [at[0][0]], zs = [at[0][1]], over = 0
  for (let i = 1; i < at.length; i++) {
    let [ax, az] = at[i - 1], [bx, bz] = at[i]
    let long = far(at[i - 1], at[i])
    let d = 1 - over
    for (; d <= long; d++) {
      xs.push(ax + (bx - ax) * d / long)
      zs.push(az + (bz - az) * d / long)
    }
    over = long - (d - 1)
  }
  return { xs, zs }
}

// The shortest dry way between two places of a land, over a coarse grid.
let walked = function* (
  ok: (i: number, k: number) => boolean,
  from: Spot,
  to: Spot,
  [ox, oz]: Spot,
): Generator<void, Way | null> {
  let wide = Math.ceil((SIDE + OUT * 2) / STEP)
  let cell = ([x, z]: Spot): Spot => [
    Math.round((x - ox + OUT) / STEP),
    Math.round((z - oz + OUT) / STEP),
  ]
  let spot = (i: number, k: number): Spot => [
    ox - OUT + i * STEP,
    oz - OUT + k * STEP,
  ]
  let [ti, tk] = cell(to), goal: Spot | null = null, best = Infinity
  for (let i = ti - 3; i <= ti + 3; i++) {
    for (let k = tk - 3; k <= tk + 3; k++) {
      let d = far(spot(i, k), to)
      if (d < best && d > 3 && ok(i, k)) [best, goal] = [d, [i, k]]
    }
  }
  if (!goal) return null
  let [gi, gk] = goal, [si, sk] = cell(from)
  let id = (i: number, k: number) => i * wide + k
  let cost = new Map([[id(si, sk), 0]]), came = new Map<number, number>()
  let done = new Set<number>()
  let open: [number, number, number][] = [[0, si, sk]]
  while (open.length && done.size < 1800) {
    yield
    let at = 0
    for (let n = 1; n < open.length; n++) if (open[n][0] < open[at][0]) at = n
    let [, i, k] = open.splice(at, 1)[0], me = id(i, k)
    if (done.has(me)) continue
    done.add(me)
    if (i == gi && k == gk) {
      let back: Spot[] = []
      for (let n: number | undefined = me; n != null; n = came.get(n)) {
        back.push(spot(Math.floor(n / wide), n % wide))
      }
      return eased([from, ...back.reverse().slice(1)])
    }
    for (let di = -1; di <= 1; di++) {
      for (let dk = -1; dk <= 1; dk++) {
        let ni = i + di, nk = k + dk, n = id(ni, nk)
        if (ni < 0 || nk < 0 || ni >= wide || nk >= wide || done.has(n)) {
          continue
        }
        if (!ok(ni, nk) || di && dk && (!ok(ni, k) || !ok(i, nk))) continue
        let c = cost.get(me)! + Math.hypot(di, dk)
        if (c >= (cost.get(n) ?? Infinity)) continue
        cost.set(n, c)
        came.set(n, me)
        open.push([c + Math.hypot(gi - ni, gk - nk), ni, nk])
      }
    }
  }
  return null
}

let kindOf = (land: string, [x, z]: Spot): [string, number] => {
  // What falls there in high summer says what country it is.
  let { kind } = weatherAt(spellStart((SEASON_DAYS * 1.5) * 4), x, z)
  return kind == 'dust'
    ? ['beast:strider', 5]
    : kind == 'snow'
    ? ['beast:mammoth', 3]
    : hashOf(`herd/${land}`) % 3 == 0
    ? ['beast:aurochs', 4]
    : ['beast:deer', 5]
}

// How far (x, z) is from the nearest trunk or rock, in metres.
let room = (x: number, z: number) =>
  Math.min(
    ...wallsNear(vale(), x, z).map((w) => Math.hypot(w.x - x, w.z - z) - w.r),
  )

// The same way led round the trunks and rocks on it, so a hero can walk where
// the tracks go. Only the metres about each one move, by the least that clears
// it: the cheapest run of steps aside, none more than a metre from the last.
let SIDEWAYS = Array.from({ length: 13 }, (_, i) => i - 6)
let clearing = function* ({ xs, zs }: Way): Generator<void, Way> {
  let n = xs.length, near = new Set<number>()
  for (let i = 1; i < n - 1; i++) {
    yield
    if (room(xs[i], zs[i]) >= 1.1) continue
    for (let j = i - 8; j <= i + 8; j++) if (j > 0 && j < n - 1) near.add(j)
  }
  if (!near.size) return { xs, zs }
  let aside = (i: number, o: number): Spot => {
    let a = Math.max(0, i - 2), b = Math.min(n - 1, i + 2)
    let dx = xs[b] - xs[a], dz = zs[b] - zs[a], d = Math.hypot(dx, dz) || 1
    return [xs[i] - dz / d * o, zs[i] + dx / d * o]
  }
  let cost = SIDEWAYS.map((o) => o ? Infinity : 0), from: number[][] = [[]]
  for (let i = 1; i < n; i++) {
    yield
    let next: number[] = [], came: number[] = []
    for (let [k, o] of SIDEWAYS.entries()) {
      let best = Infinity, by = k
      for (let p = Math.max(0, k - 1); p <= Math.min(12, k + 1); p++) {
        let c = cost[p] + (p == k ? 0 : 0.5)
        if (c < best) [best, by] = [c, p]
      }
      if (best < Infinity && near.has(i)) {
        let [x, z] = aside(i, o), r = room(x, z)
        best += Math.abs(o) * 0.1 + (r < 0.7 ? 100 : r < 1.1 ? 4 : 0) +
          (o && !dry(x, z) ? 100 : 0)
      } else if (o) best = Infinity
      next.push(best)
      came.push(by)
    }
    cost = next
    from.push(came)
  }
  let out: Way = { xs: [...xs], zs: [...zs] }
  for (let i = n - 1, k = 6; i > 0; k = from[i--][k]) {
    ;[out.xs[i], out.zs[i]] = aside(i, SIDEWAYS[k])
  }
  return out
}

let clearedWays = new WeakMap<Way, Way>()
/** The way a herd takes to a shoal it can walk to, round what stands on it:
 * worked out the first time the herd goes there. */
export let wayTo = (herd: Herd, shoal: string): Way | undefined => {
  let way = herd.ways.get(shoal)
  if (!way) return undefined
  let got = clearedWays.get(way)
  if (!got) clearedWays.set(way, got = finish(clearing(way)))
  return got
}

// Where a hero can stand on the way to the water: clear of trunks, and no
// deeper than they can wade. How high it is there, or null.
type Stand = (x: number, z: number) => { high: number; room: number } | null
let standing = (): Stand => {
  let seen = new Map<string, ReturnType<Stand>>()
  return (x, z) => {
    let key = x + ' ' + z, got = seen.get(key)
    if (got === undefined) {
      let high = rise(x, z), r = high > WATER - 0.5 ? room(x, z) : 0
      seen.set(key, got = r >= 0.8 ? { high, room: r } : null)
    }
    return got
  }
}

// A way ended where a herd can stand, and the shoal with the last steps a hero
// takes from there to a bank in reach of it; null when there are none.
let landing = function* (
  way: Way,
  shoal: Shoal,
  stand: Stand,
): Generator<void, { way: Way; shoal: Shoal } | null> {
  let n = way.xs.length - 1, stop = n
  while (stop > n - 16 && stop > 0 && room(way.xs[stop], way.zs[stop]) < 1.1) {
    stop--
  }
  if (stop <= Math.max(0, n - 16)) return null
  let cut = { xs: way.xs.slice(0, stop + 1), zs: way.zs.slice(0, stop + 1) }
  let from: Spot = [way.xs[stop], way.zs[stop]]
  let mid: Spot = [shoal.node.x, shoal.node.z]
  let round = AROUND.flatMap((a) =>
    [2.6, 2.1].map((r): Spot => [
      mid[0] + Math.cos(a) * r,
      mid[1] + Math.sin(a) * r,
    ])
  )
  let banks: Spot[] = []
  for (let at of round) {
    yield
    if (stand(...at)) banks.push(at)
  }
  if (!banks.length) return null
  let id = ([x, z]: Spot) => x + ' ' + z
  let first: Spot = [Math.round(from[0]), Math.round(from[1])]
  let cost = new Map([[id(first), 0]]), came = new Map<string, Spot>()
  let done = new Set<string>()
  let open: { at: Spot; by: number }[] = [{ at: first, by: 0 }]
  while (open.length && done.size < 1500) {
    yield
    let k = 0
    for (let m = 1; m < open.length; m++) if (open[m].by < open[k].by) k = m
    let { at } = open.splice(k, 1)[0], me = id(at)
    if (done.has(me)) continue
    done.add(me)
    let bank = banks.find((p) => far(p, at) < 1.3)
    if (bank) {
      let back: Spot[] = [bank]
      for (let p: Spot | undefined = at; p; p = came.get(id(p))) back.push(p)
      back.reverse()
      back[0] = from
      return { way: cut, shoal: { ...shoal, bank, last: eased(back) } }
    }
    let here = stand(...at)?.high ?? rise(...at)
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        let to: Spot = [at[0] + dx, at[1] + dz], key = id(to)
        if (done.has(key) || far(to, mid) > 26) continue
        let s = stand(...to)
        if (!s || s.high - here > 0.9) continue
        if (dx && dz && (!stand(to[0], at[1]) || !stand(at[0], to[1]))) continue
        let c = cost.get(me)! + Math.hypot(dx, dz) + (s.room < 1.2 ? 2 : 0)
        if (c >= (cost.get(key) ?? Infinity)) continue
        cost.set(key, c)
        came.set(key, at)
        open.push({ at: to, by: c + Math.max(0, far(to, mid) - 3.9) })
      }
    }
  }
  return null
}

// How long a way a herd takes, in metres: far enough to be a walk.
let NEAR = 30, LONG = 190

// The open road a herd comes along to where it turns off, at point `i`, nearest
// first: its tracks begin there, where nothing hides them. The side it need not
// double back from is taken unless the other is a good deal longer.
let ALONG = 24, BEHIND = 11
type Turn = { at: Spot; road: ReturnType<typeof roadsOf>[number]; i: number }
let roadside = function* (
  land: string,
  { at, road: { c: { xs, zs }, river }, i }: Turn,
  to: Spot,
): Generator<void, Spot[]> {
  let best: Spot[] = [], most = -Infinity
  for (let by of [-1, 1]) {
    let run: Spot[] = []
    for (let j = i + by; run.length < ALONG + BEHIND; j += by) {
      yield
      if (j < 0 || j >= xs.length || river[j] > 0.05) break
      let p: Spot = [xs[j], zs[j]]
      if (regionOf(...p) != land || !dry(...p)) break
      run.push(p)
    }
    let [x, z] = run.at(-1) ?? at
    let onward = (at[0] - x) * (to[0] - at[0]) + (at[1] - z) * (to[1] - at[1])
    let score = run.length + (onward > 0 ? 12 : 0)
    if (score > most) [most, best] = [score, run]
  }
  return best
}

/** A land's herd worked out from its shoals, a small step at a time. */
export let laying = function* (
  land: string,
  nodes: Node[],
): Generator<void, Herd | null> {
  let every: Shoal[] = []
  for (let node of nodes) {
    every.push(shoalOf(node))
    yield
  }
  if (!every.length) return null
  let of = chosen(land, every)
  let origin = originOf(land), cells = new Map<string, boolean>()
  let ok = (i: number, k: number) => {
    let key = `${i} ${k}`, got = cells.get(key)
    if (got == null) {
      let x = origin[0] - OUT + i * STEP, z = origin[1] - OUT + k * STEP
      cells.set(key, got = dry(x, z))
    }
    return got
  }
  let ends = [...new Set([of.shallow, of.deep, of.warm])]
  let spots: (Turn & { score: number })[] = []
  for (let road of roadsOf(land)) {
    let { c, river } = road
    for (let i = 4; i < c.xs.length - 4; i += 8) {
      let at: Spot = [c.xs[i], c.zs[i]]
      yield
      if (river[i] > 0.05 || regionOf(...at) != land) continue
      let score = ends.reduce(
        (n, s) => n + (far(at, s.bank) - 75) ** 2,
        0,
      )
      spots.push({ at, road, i, score })
    }
  }
  spots.sort((a, b) => a.score - b.score)
  let best: Herd | null = null, tried: Spot[] = [], stand = standing()
  let turn = spots[0]
  for (let spot of spots) {
    let { at } = spot
    if (tried.length == 3) break
    if (tried.some((t) => far(t, at) < 40) || !dry(...at)) continue
    tried.push(at)
    let ways = new Map<string, Way>(), reached: Shoal[] = []
    for (let s of of.shoals) {
      let way = yield* walked(ok, at, s.bank, origin)
      let end = way && (yield* landing(way, s, stand))
      if (end && end.way.xs.length > NEAR && end.way.xs.length < LONG) {
        ways.set(s.node.eid, end.way)
        reached.push(end.shoal)
      }
    }
    let [name, size] = kindOf(land, at), beast = beastId(name)
    if (beast && ways.size > (best?.ways.size ?? 0)) {
      let grounds = chosen(land, reached)
      best = {
        land,
        beast,
        size,
        crossing: at,
        lead: 0,
        behind: at,
        ways,
        grounds,
      }
      turn = spot
    }
    if (ends.every((s) => ways.has(s.node.eid))) break
  }
  if (!best) return null
  let run = yield* roadside(land, turn, best.grounds.shallow.bank)
  let lead = Math.min(ALONG, run.length)
  let first = run.slice(0, lead).reverse()
  best.lead = lead
  best.crossing = first[0] ?? turn.at
  best.behind = run.at(-1) ?? turn.at
  for (let [eid, { xs, zs }] of [...best.ways]) {
    let way = {
      xs: [...first.map((p) => p[0]), ...xs],
      zs: [...first.map((p) => p[1]), ...zs],
    }
    best.ways.set(eid, way)
    clearedWays.set(way, yield* clearing(way))
  }
  return best
}

let herds = memo<{ key: string; plans: typeof PLANS; herd: Herd | null }>(64)
let heldHerd = (land: string) => {
  let got = herds.get(land)
  return got && got.plans == PLANS && got.key == fishOf(land).key
    ? got
    : undefined
}

// A land's herd, if this page has worked it out.
let held = (land: string): Herd | null => heldHerd(land)?.herd ?? null

// Read the route already prepared by nearby herding; never start land work.
export let readyHerd = held

/** A land's herd, worked out at once if it has not been. */
export let herdOf = (land: string): Herd | null => {
  let { nodes, key } = fishOf(land)
  if (!key) return null
  let got = heldHerd(land)
  if (got) return got.herd
  let herd = finish(laying(land, nodes))
  herds.put(land, { key, plans: PLANS, herd })
  return herd
}

type Work = {
  key: string
  plans: typeof PLANS
  steps: ReturnType<typeof laying>
}
let works = memo<Work>(8)
// Work on a land's herd for about `ms`, going on from where the last frame
// stopped.
let work = (land: string, ms: number): void => {
  let { nodes, key } = fishOf(land), got = works.get(land)
  if (got?.key != key || got.plans != PLANS) {
    got = { key, plans: PLANS, steps: laying(land, nodes) }
    works.put(land, got)
  }
  let until = performance.now() + ms
  do {
    let step = got.steps.next()
    if (!step.done) continue
    herds.put(land, { key, plans: got.plans, herd: step.value })
    works.drop((id) => id == land)
    return
  } while (performance.now() < until)
}

// A herd's pace, in metres a second, how long it stands on the road as a spell
// begins and by when it is back there, in seconds.
let PACE = 1.4, SETS = 25, BACK = SPELL - 12
// How far apart they walk, in seconds and metres.
let LAG = 1.1, WIDE = 2.4

/** The way a herd takes this spell, how much of it, and whether to a shoal. */
let errand = (herd: Herd, seconds: number) => {
  let to = ledTo(herd, seconds)
  let way = to && wayTo(herd, to.node.eid)
  if (way) return { way, long: way.xs.length - 1, to }
  // Nothing runs: it grazes a little way off the road and comes back.
  let [first] = herd.ways.keys(), some = wayTo(herd, first)!
  return {
    way: some,
    long: Math.min(herd.lead + 24, some.xs.length - 1),
    to: null,
  }
}

let taking = (long: number) => Math.min(long / PACE, (BACK - SETS - 20) / 2)
/** How far into its spell, in seconds, a herd gets where it is going. */
export let arrivesAt = (herd: Herd, seconds: number): number =>
  SETS + taking(errand(herd, seconds).long)

let gone = (into: number, long: number) => {
  let time = taking(long)
  return long * Math.max(
    0,
    Math.min(1, (into - SETS) / time, (BACK - into) / time),
  )
}

let on = ({ xs, zs }: Way, d: number): Spot => {
  let i = Math.min(xs.length - 2, Math.max(0, Math.floor(d))), u = d - i
  return [xs[i] + (xs[i + 1] - xs[i]) * u, zs[i] + (zs[i + 1] - zs[i]) * u]
}

/** Where the `i`th animal of a herd is at a time in ms. */
export let stationOf = (herd: Herd, i: number, now: number): Spot => {
  let seconds = now / 1000, { into } = spellAt(seconds)
  let { way, long } = errand(herd, seconds)
  let [x, z] = on(way, gone(Math.max(0, into - i * LAG), long))
  if (!i) return [x, z]
  let a = i * 2.4 + hashOf(herd.land) % 6
  return [x + Math.cos(a) * WIDE, z + Math.sin(a) * WIDE]
}

// How much of a frame goes on working a herd out, in ms.
let SLICE = 1.5

/** What the rows say of an animal: when its fight began, or 0, and where it is
 * if anyone moved it. */
export type Said = { since: number; at: { x: number; z: number } | null }

// Back to the herd along its way, for one a fight took off it.
export let rejoin = (way: Way, at: Spot, to: Spot): Spot => {
  if (far(at, to) < 12) return to
  let near = (p: Spot) => {
    let best = 0, d = Infinity
    for (let i = 0; i < way.xs.length; i++) {
      let n = far(p, [way.xs[i], way.zs[i]])
      if (n < d) [d, best] = [n, i]
    }
    return [best, d]
  }
  let [i, off] = near(at), [j] = near(to)
  return on(way, off > 6 ? i : i + Math.sign(j - i) * 6)
}

/** The herd animals within `r` metres of (x, z) at a time in ms, as homes that
 * move: one in a fight keeps the home it had when that began, and one coming
 * back from a fight is led along the herd's way. A land's herd is worked out
 * only when `fresh` allows it, one a call. */
export let herding = (
  x: number,
  z: number,
  r: number,
  now: number,
  said: (eid: string) => Said,
  fresh = true,
): Home[] =>
  levelsNear(x, z, r + 48).flatMap((land) => {
    if (!fishOf(land).key) return []
    if (!heldHerd(land)) {
      if (!fresh) return []
      fresh = false
      work(land, SLICE)
    }
    let herd = held(land)
    if (!herd) return []
    return idsOf(herd).flatMap((eid, i): Home[] => {
      let { since, at } = said(eid)
      let home = stationOf(herd, i, since || now), was: Spot = home
      let by = !since && at ? at : undefined
      if (by) {
        was = home = rejoin(errand(herd, now / 1000).way, [by.x, by.z], home)
      } else if (!since) {
        was = stationOf(herd, i, now - 250)
      }
      if (
        far(home, [x, z]) >= r && !(at && far([at.x, at.z], [x, z]) < r)
      ) return []
      return [{
        eid,
        beast: herd.beast,
        level: land,
        home,
        roam: 1.2,
        seed: hashOf(eid),
        respawn: 180,
        herd: true,
        was,
        ...by && { by },
      }]
    })
  })

let ids = new Map<string, string[]>()
/** The animals of a herd by eid, the same in every season. */
export let idsOf = ({ land, size }: Herd): string[] => {
  let key = `${land}/${size}`, got = ids.get(key)
  if (!got) {
    got = Array.from({ length: size }, (_, i) => uuidOf(`herd/${land}/${i}`))
    ids.set(key, got)
  }
  return got
}

/** A footprint: where it is, and which way it points, as a yaw. */
export type Print = { x: number; z: number; yaw: number }
/** The tracks of one herd: named for its way, with how fresh they are, and
 * whether its feet are round pads rather than hooves. */
export type Trail = {
  id: string
  prints: Print[]
  fresh: number
  pads?: boolean
}

let trod = memo<Print[]>(16)
/** The prints, two abreast, along a line of points a metre apart. They are kept
 * by `key`, and `line` is asked only when they are not. */
export let pressed = (
  key: string,
  line: () => [number[], number[]],
): Print[] => {
  let got = trod.get(key)
  if (got) return got
  let [xs, zs] = line()
  let out = xs.slice(0, -1).flatMap((x, i): Print[] => {
    let yaw = Math.atan2(xs[i + 1] - x, zs[i + 1] - zs[i])
    let aside = (i & 1 ? 0.3 : -0.3) + (i % 4 < 2 ? 0.75 : -0.75) +
      hashOf(`${key}${i}`) % 100 / 250
    return [aside, aside - (i % 4 < 2 ? 1.5 : -1.5)].map((s, j) => ({
      x: x + Math.cos(yaw) * s + Math.sin(yaw) * j * 0.45,
      z: zs[i] - Math.sin(yaw) * s + Math.cos(yaw) * j * 0.45,
      yaw: yaw + (s % 0.2),
    }))
  })
  return trod.put(key, out)
}

// All the way to the bank the shoal is fished from.
let printed = (key: string, way: Way, { last, bank }: Shoal): Print[] =>
  pressed(key, () => [
    [...way.xs, ...last?.xs.slice(1) ?? [], bank[0]],
    [...way.zs, ...last?.zs.slice(1) ?? [], bank[1]],
  ])

/** The tracks on the ground near (x, z) at a time in ms, as far as the herd has
 * walked toward a shoal the fish run at. Only herds already worked out. */
export let trailsNear = (
  x: number,
  z: number,
  r: number,
  now: number,
): Trail[] =>
  levelsNear(x, z, r + 48).flatMap((land) => {
    let herd = held(land)
    let seconds = now / 1000
    if (!herd || !runningIn(land, seconds)) return []
    let { way, long, to } = errand(herd, seconds)
    if (!to) return []
    let { into } = spellAt(seconds)
    let half = SETS + taking(long)
    let done = into > half ? Infinity : gone(into, long)
    let id = `${land}/${to.node.eid}/${herd.crossing.join()}`
    return [{
      id,
      prints: printed(id, way, to).slice(0, Math.floor(done) * 2),
      fresh: Math.min(1, (SPELL - into) / 20),
    }]
  })
