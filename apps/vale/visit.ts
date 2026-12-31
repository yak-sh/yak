// Looking at a draft at a season and a place: a private draft link with
// `?season=winter&land=mirewood` moves that page's clock on to the next spell of
// that season the fish run in, and puts the hero on the road behind the herd,
// looking along it, a moment before the herd sets out.
// `spot=shoal` starts at the running shoal instead, `spot=trail` on the tracks
// between the road and the water, and `dry=1` finds a spell
// nothing runs in. The released game's address never does this.
import { DAY, day, seasonAt, SEASONS, spellAt, spellStart } from './day.ts'
import { FISH_DEPART, REEDMARSH } from './reed-lamps.ts'
import { nodesOf } from './gather.ts'
import { arrivesAt, groundOf, herdOf, wayTo } from './herd.ts'
import { levelOf } from './levels.ts'

/** The time a visit asks for, in ms, and where its hero stands. */
export type Visit = {
  at: number
  place: { level: string; x: number; z: number }
  /** which way the camera looks */
  yaw: number
  reeds?: 'active' | 'clear' | 'fishers'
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
