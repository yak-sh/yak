// Looking at a draft at a season and a place: a private draft link with
// `?season=winter&land=mirewood` moves that page's clock on to the next spell of
// that season the fish run in, and puts the hero on the road behind the herd,
// looking along it, a moment before the herd sets out.
// `spot=shoal` starts at the running shoal instead, `spot=trail` on the tracks
// between the road and the water, and `dry=1` finds a spell
// nothing runs in. `?way=deep-country/salt-road&season=autumn` opens on a
// circuit's way instead: `spot=folk` or `spot=animals` behind those walking it,
// `spot=find` beside what grows there, `spot=lamps` at the head of its lit
// stretch after dark; `lit=1` shows it lit. `?road=ashkeep/frontier_-4_5&hour=0.5`
// opens on the road into the first land from the second, looking in, at that
// share of the day, `back` metres from the road's end. The released game's address never does this.
import { DAY, day, seasonAt, SEASONS, spellAt, spellStart } from './day.ts'
import { FISH_DEPART, REEDMARSH } from './reed-lamps.ts'
import { nodesOf } from './gather.ts'
import { arrivesAt, groundOf, herdOf, wayTo } from './herd.ts'
import { levelOf, type Spot } from './levels.ts'
import { regionOf } from './regions.ts'
import { vale } from './terrain.ts'
import { findsOn, type On, outingAt, pathOf, WAYS } from './trails.ts'
import { free } from './wayside.ts'
import { roadLink } from './ways.ts'

/** The time a visit asks for, in ms, and where its hero stands. */
export type Visit = {
  at: number
  place: { level: string; x: number; z: number }
  /** which way the camera looks */
  yaw: number
  reeds?: 'active' | 'clear' | 'fishers'
  /** the way this page shows lit, whatever has fallen */
  lit?: string
}

// How long after they set out a visit finds them, in seconds.
let GOING = 45
// How far back from a find its visitor stands, in metres, best first.
let BACK = [5, 6, 4, 7, 8, 3]
// Where a visitor stands at a time in seconds, and what they look toward.
let sceneOf = (w: On, spot: string, at: number): [Spot, Spot] | null => {
  let { folk, animals, lit } = w.way
  let out = spot == 'folk' ? folk : spot == 'animals' ? animals : undefined
  if (out) {
    let { path, metres } = outingAt(w, out, at * 1000, 1.45)
    let i = Math.floor(metres)
    // In a storm they may not have left at all.
    return i < 20 ? null : [path[i - 14], path[i - 4]]
  }
  if (spot == 'find') {
    let v = vale(), nodes = findsOn(v, w, at * 1000)
    for (let n of nodes) {
      for (let r of BACK) {
        for (let i = 0; i < 16; i++) {
          let a = i * Math.PI / 8
          let p: Spot = [n.x + Math.cos(a) * r, n.z + Math.sin(a) * r]
          if (free(v, ...p, 0.5)) return [p, [n.x, n.z]]
        }
      }
    }
    return null
  }
  let path = lit ? pathOf(w, lit) : []
  return path.length > 12 ? [path[2], path[12]] : null
}
let onWay = (w: On, ask: URLSearchParams, now: number): Visit | null => {
  let { folk, animals } = w.way, spot = ask.get('spot') ?? 'folk'
  let out = spot == 'folk' ? folk : spot == 'animals' ? animals : undefined
  let hour = out ? out.leaves : spot == 'find' ? 0.5 : 0.93
  let first = now / 1000 + ((hour - day(now / 1000) + 1) % 1) * DAY +
    (out ? GOING : 0)
  let season = ask.get('season')
  // The next day of that season with something to see, within a year or so.
  for (let n = 0; n <= 40; n++) {
    let at = first + n * DAY
    if (season && seasonAt(at).season != season) continue
    let scene = sceneOf(w, spot, at)
    if (!scene) continue
    let [[x, z], [tx, tz]] = scene
    return {
      at: at * 1000,
      place: { level: regionOf(x, z), x, z },
      yaw: Math.atan2(x - tx, z - tz),
      ...ask.get('lit') == '1' && { lit: w.id },
    }
  }
  return null
}

let onRoad = (ask: URLSearchParams, now: number): Visit | null => {
  let [into, from] = ask.get('road')!.split('/')
  let link = levelOf(into) && levelOf(from) ? roadLink(into, from) : undefined
  if (!link) return null
  let { road: { c, from: start } } = link, n = c.xs.length
  let back = Math.min(
    n - 1,
    Math.max(6, Math.round(Number(ask.get('back')) || 25)),
  )
  let at = (m: number): Spot => {
    let i = start == into ? m : n - 1 - m
    return [c.xs[i], c.zs[i]]
  }
  let [x, z] = at(back), [tx, tz] = at(back - 6)
  let hour = Number(ask.get('hour') ?? 0.5) || 0
  return {
    at: now + ((hour - day(now / 1000) + 1) % 1) * DAY * 1000,
    place: { level: regionOf(x, z), x, z },
    yaw: Math.atan2(x - tx, z - tz),
  }
}

/** The visit a page's address asks for, after `now` in ms, or null. */
export let visitOf = (url: URL, now: number): Visit | null => {
  if (!url.pathname.includes('/~')) return null
  let ask = url.searchParams, season = ask.get('season')
  const reeds = ask.get('reeds')
  if (reeds === 'active' || reeds === 'clear' || reeds === 'fishers') {
    const at = now + ((FISH_DEPART - day(now / 1000) + 1) % 1) * DAY * 1000
    if (reeds === 'fishers') {
      nodesOf(REEDMARSH)
      const h = herdOf(REEDMARSH)
      if (!h) return null
      const [x, z] = h.behind, [tx, tz] = h.crossing
      return {
        at: at + 3500,
        reeds,
        place: { level: REEDMARSH, x, z },
        yaw: Math.atan2(x - tx, z - tz),
      }
    }
    return {
      at: at + 24000,
      reeds,
      place: { level: REEDMARSH, x: 381.5, z: 166.5 },
      yaw: 1.57,
    }
  }
  if (ask.get('road')) return onRoad(ask, now)
  let way = WAYS.find((w) => w.id == ask.get('way'))
  if (way) return onWay(way, ask, now)
  let level = ask.get('land') ?? 'mossvale'
  if (!SEASONS.some((s) => s == season) || !levelOf(level)) return null
  nodesOf(level)
  let herd = herdOf(level)
  if (!herd) return null
  let dry = ask.get('dry') == '1', first = spellAt(now / 1000).index + 1
  for (let n = first; n < first + 512; n++) {
    let from = spellStart(n)
    if (seasonAt(from + 1).season != season) continue
    let to = groundOf(level, from + 1)
    if (!to != dry) continue
    let way = ask.get('spot') == 'trail' && to && wayTo(herd, to.node.eid)
    if (way) {
      let { xs, zs } = way, n = xs.length
      let i = Math.floor(herd.lead + (n - herd.lead) * 0.4)
      let j = Math.min(n - 1, i + 8)
      return {
        at: (from + arrivesAt(herd, from + 1)) * 1000,
        place: { level, x: xs[i], z: zs[i] },
        yaw: Math.atan2(xs[i] - xs[j], zs[i] - zs[j]),
      }
    }
    let shoal = ask.get('spot') == 'shoal' && to
    let [x, z] = shoal ? shoal.bank : herd.behind
    let [tx, tz] = shoal ? [shoal.node.x, shoal.node.z] : herd.crossing
    let into = shoal ? arrivesAt(herd, from + 1) + 3 : 20
    return {
      at: (from + into) * 1000,
      place: { level, x, z },
      // At the water it looks from one side, or the herd would fill the view.
      yaw: Math.atan2(x - tx, z - tz) + (shoal ? 1 : 0),
    }
  }
  return null
}
