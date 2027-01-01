// How a company out on a circuit's way (trails.ts) keeps out of the worst of
// the weather where it works: it reads the sky, walks along the road to cover
// close by before it blows hard, and walks back after. Where they are depends
// only on the shared clock, so every page agrees and nothing is stored.
import { weatherAt } from './air.ts'
import { DAY, seasonAt } from './day.ts'
import type { Leg, Outing } from './levels/circuits.ts'
import type { Spot } from './levels.ts'
import { memo } from './memos.ts'
import { regionOf, spotOf } from './regions.ts'
import { roadsOf } from './ways.ts'

// How hard it must blow to send them off, how often the sky is read, and how
// long before and after a blow they are under cover, in seconds.
let HARD = 0.6, LOOK = 3, SPARE = 8

let blows = memo<{ hard: boolean }>(1024)
let hardAt = (tick: number, [x, z]: Spot) => {
  let key = `${tick}/${x}/${z}`
  return (blows.get(key) ??
    blows.put(key, { hard: weatherAt(tick * LOOK, x, z).strength >= HARD }))
    .hard
}

/** The road from where a land's roads meet to its nearest point to a place, a
 * point about each metre. */
export let leeOf = (land: string, place: string): Spot[] => {
  let at = spotOf(land, place), best = Infinity, path: Spot[] = []
  if (!at) return path
  for (let { from, c } of roadsOf(land)) {
    let road = Array.from(c.xs, (x, i): Spot => [x, c.zs[i]])
    if (from != land) road.reverse()
    road.forEach(([x, z], i) => {
      let d = Math.hypot(x - at[0], z - at[1])
      if (d < best) [best, path] = [d, road.slice(0, i + 1)]
    })
  }
  return path
}

let lees = memo<{ path: Spot[] }>(32)

/** The walk to cover of one of a company at a time in seconds, and how far
 * along it that one is, in metres; null on the road and at work. */
export let coverAt = (
  o: Outing,
  { leg, path, far, left }: {
    leg: Leg
    path: Spot[]
    far: number
    left: number
  },
  seconds: number,
  pace: number,
): { path: Spot[]; metres: number } | null => {
  let place = o.cover?.[seasonAt(left).season], end = path.at(-1)
  if (!place || !end || leg.to == o.storm || far < path.length - 1) return null
  // Only between reaching the end of the road and setting off home.
  let since = seconds - left, away = ((o.returns - o.leaves + 1) % 1) * DAY
  let spare = Math.min(since - far / pace, away - since)
  if (spare <= 0) return null
  let land = regionOf(...end), key = `${land}/${place}`
  let lee = (lees.get(key) ?? lees.put(key, { path: leeOf(land, place) })).path
  let long = lee.length - 1, reach = long / pace + SPARE, need = 0
  for (
    let n = Math.ceil((seconds - reach) / LOOK);
    n * LOOK <= seconds + reach;
    n++
  ) {
    let off = Math.max(0, Math.abs(n * LOOK - seconds) - SPARE)
    let metres = long - off * pace
    if (metres > need && hardAt(n, end)) need = metres
  }
  let metres = Math.min(need, spare * pace)
  return metres > 0 ? { path: lee, metres } : null
}
