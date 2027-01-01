import { fits } from '@yaks/voxel/walker'
import { weatherAt } from './air.ts'
import { BEASTS } from './beasts.ts'
import { leeOf } from './cover.ts'
import { DAY, SEASON_DAYS, seasonAt, SEASONS } from './day.ts'
import { seedDesigns } from './designs_fixture.ts'
import { LODES } from './gather.ts'
import { homesOf } from './homes.ts'
import { SIZE } from './levels.ts'
import type { Way } from './levels/circuits.ts'
import { regionOf } from './regions.ts'
import { footing } from './sim.ts'
import { groundAt, vale } from './terrain.ts'
import { seedThemes } from './themes_fixture.ts'
import {
  animalsNear,
  findsOn,
  folkOn,
  lampsOn,
  litOn,
  outingAt,
  pathOf,
  WAYS,
} from './trails.ts'
import { walk } from './walk.ts'

seedDesigns()
seedThemes()
let v = vale()
let check = (ok: unknown, note: string) => {
  if (!ok) throw new Error(note)
}
// Noon-based times two days into each season.
let year = SEASONS.map((season) => {
  for (let d = 0;; d++) {
    let at = d * DAY
    let { season: is, within } = seasonAt(at)
    if (is == season && within > 2 / SEASON_DAYS) return { season, at }
  }
})

let packOf = ({ land, den, place }: NonNullable<Way['pack']>) =>
  homesOf(land).filter((h) => h.den == den && h.atPlace == place && h.respawn)

for (let w of WAYS) {
  let { way } = w
  Deno.test(`${w.id}: names a real pack, beast, road and finds`, () => {
    check(!way.pack || packOf(way.pack).length, 'No such pack')
    check(!way.pack == !way.lit, 'A pack lights a stretch, and only a pack')
    check(!way.animals || BEASTS[way.animals.beast], 'No such beast')
    check(!way.lit || lampsOn(v, w).length >= 5, 'Few lamps')
    for (let { lode } of Object.values(way.finds ?? {})) {
      check(LODES[lode], `No such find: ${lode}`)
    }
    for (let o of [way.folk, way.animals]) {
      for (
        let leg of [
          ...Object.values(o?.goes ?? {}),
          ...way.lit ? [way.lit] : [],
        ]
      ) {
        let path = pathOf(w, leg)
        check(path.length > 100, `No road: ${leg.from} → ${leg.to}`)
        for (let i = 1; i < path.length; i++) {
          let step = Math.hypot(
            path[i][0] - path[i - 1][0],
            path[i][1] - path[i - 1][1],
          )
          check(step < 4, `A ${step} m gap: ${leg.from} → ${leg.to}`)
        }
      }
    }
  })
  Deno.test(`${w.id}: nobody jumps, whatever the weather, all season`, () => {
    for (let { season, at } of year) {
      for (let o of [way.folk, way.animals]) {
        if (!o) continue
        let was: [number, number] | undefined, went = 0
        for (let t = 0; t < DAY * 5; t += 2) {
          let { path, metres, left } = outingAt(w, o, (at + t) * 1000, 1.45)
          // A company takes up its new season's ground out of anyone's sight.
          if (seasonAt(left).season != season) continue
          let is = path[Math.floor(metres)]
          check(
            !was || Math.hypot(is[0] - was[0], is[1] - was[1]) < 8,
            `${season}: jumped from ${was} to ${is}`,
          )
          went = Math.max(went, metres)
          was = is
        }
        check(went > 50, `${season}: went only ${went} m`)
      }
    }
  })
  if (way.finds) {
    Deno.test(`${w.id}: each season has its own find a hero can walk to`, () => {
      let seen = new Set<string>()
      for (let { season, at } of year) {
        let nodes = findsOn(v, w, at * 1000)
        check(nodes.length >= 3, `${season}: ${nodes.length} finds`)
        seen.add(`${way.finds![season].at}/${nodes[0].lode}`)
        for (let n of nodes) {
          let y = groundAt(v, n.x, n.z)
          check(fits(footing(v), n.x, n.z, y), `${season}: find in something`)
        }
        // The nearest point of any road through that land.
        let [n] = nodes
        let roads = w.circuit.loop.flatMap((s, i) =>
          i
            ? pathOf({ ...w, way: { ...way, branch: undefined } }, {
              from: w.circuit.loop[i - 1].id,
              to: s.id,
            })
            : []
        ).concat(
          w.circuit.branches.flatMap((b) =>
            pathOf({ ...w, way: { ...way, branch: b.id } }, {
              from: b.from,
              to: b.to,
            })
          ),
        )
        let [x, z] = roads.reduce((a, b) =>
          Math.hypot(b[0] - n.x, b[1] - n.z) <
              Math.hypot(a[0] - n.x, a[1] - n.z)
            ? b
            : a
        )
        check(
          Math.hypot(x - n.x, z - n.z) < SIZE / 4,
          `${season}: far off road`,
        )
        check(
          walk(v, [x, groundAt(v, x, z), z], [n.x, groundAt(v, n.x, n.z), n.z])
            .length > 1,
          `${season}: no way from the road`,
        )
      }
      check(seen.size == 4, 'Two seasons are alike')
    })
  }
  if (way.pack) {
    Deno.test(`${w.id}: lit for everyone from the last fall to the first return`, () => {
      let homes = homesOf(way.pack!.land), pack = packOf(way.pack!)
      let now = 1_798_000_000_000, falls = new Map<string, { at: number }[]>()
      check(!litOn(w, homes, falls, now), 'Lit before any fall')
      pack.forEach((h, i) => falls.set(h.eid, [{ at: now + i * 1000 }]))
      let last = now + (pack.length - 1) * 1000
      check(litOn(w, homes, falls, last), 'Dark after the last fall')
      let back = now + pack[0].respawn! * 1000
      // A page that joins late reads the same falls.
      check(litOn(w, homes, new Map(falls), back - 1), 'Dark too soon')
      check(!litOn(w, homes, falls, back), 'Lit after the first is back')
    })
  }
  Deno.test(`${w.id}: two pages see the same people and animals`, () => {
    let other = vale()
    for (let { at } of year) {
      for (let h = 0; h < 1; h += 0.1) {
        let now = (at + h * DAY) * 1000
        let a = folkOn(v, w, now), b = folkOn(other, w, now)
        check(JSON.stringify(a) == JSON.stringify(b), 'Pages disagree')
        let { path, metres } = way.animals
          ? outingAt(w, way.animals, now, 1.4)
          : { path: [], metres: 0 }
        let p = path[Math.floor(metres)]
        if (!p) continue
        let herd = animalsNear(p[0], p[1], 40, now, () => ({
          since: 0,
          at: null,
        }))
          .filter((h) => h.beast == way.animals!.beast)
        check(herd.length >= way.animals!.size, 'Animals missing')
      }
    }
  })
}

for (let w of WAYS.filter((w) => w.way.folk?.cover)) {
  let folk = w.way.folk!
  Deno.test(`${w.id}: they walk to cover before it blows hard, and back`, () => {
    for (let { season, at } of year) {
      let hid = 0, worked = 0
      for (let d = 0; d < 6; d++) {
        let was: ReturnType<typeof folkOn> = []
        for (let t = 0; t < DAY; t += 2) {
          let now = at + d * DAY + t, o = outingAt(w, folk, now * 1000, 1.45)
          let is = folkOn(v, w, now * 1000)
          for (let a of is) {
            let b = was.find((b) => b.id == a.id)
            let step = b ? Math.hypot(a.x - b.x, a.z - b.z) : 0
            check(step < 4, `${season}: ${a.id} jumped ${step} m`)
          }
          was = is
          for (let i = 1; i < is.length; i++) {
            let gap = Math.hypot(is[i].x - is[i - 1].x, is[i].z - is[i - 1].z)
            check(gap > 1, `${season}: two stand ${gap} m apart`)
          }
          if (o.leg.to == folk.storm || o.metres < o.path.length - 1) continue
          let end = o.path.at(-1)!,
            lee = leeOf(regionOf(...end), folk.cover![season])
          // Time to get there after arriving, and to be back before leaving.
          let walk = lee.length / 1.45, since = now - o.left
          let away = (folk.returns - folk.leaves) * DAY
          if (since < o.far / 1.45 + walk || since > away - walk) continue
          let gone = Math.hypot(is[0].x - end[0], is[0].z - end[1])
          if (weatherAt(now, ...end).strength >= 0.65) {
            let [x, z] = lee.at(-1)!
            check(
              Math.hypot(is[0].x - x, is[0].z - z) < 6,
              `${season}: in the open at ${now}`,
            )
            hid++
          } else if (gone < 2) worked++
        }
      }
      check(hid && worked, `${season}: ${hid} under cover, ${worked} at work`)
    }
  })
}
