// The circuits' ways as a page plays and draws them: who is seen, which lamps
// shine, what a rich find pays, and where a draft link opens.
import * as THREE from 'three'
import { placeOf } from './area.ts'
import { comp } from './bundle.ts'
import { DAY, seasonAt, SEASONS, sunAt } from './day.ts'
import { seedDesigns } from './designs_fixture.ts'
import { install, world } from './fight_fixture.ts'
import { homesOf } from './homes.ts'
import { chartLit } from './map-trails.ts'
import type { Bundle, Net } from './net.ts'
import { flat, vale } from './terrain.ts'
import { seedThemes } from './themes_fixture.ts'
import { trailView } from './trail-view.ts'
import {
  findsOn,
  folkNear,
  folkOn,
  lampsOn,
  pathOf,
  richFind,
  wayPrints,
  WAYS,
} from './trails.ts'
import { visitOf } from './visit.ts'
import { type WorkFrame, working } from './work.ts'

seedDesigns()
seedThemes()
install()
// The fight fixture empties every den; the packs need theirs.
seedDesigns()
let v = vale(), now = Date.UTC(2026, 11, 31)
let check = (ok: unknown, note: string) => {
  if (!ok) throw new Error(note)
}
let none: ReadonlySet<string> = new Set()
let open = (w: string, more: string, base = '/vale/~abc/') =>
  visitOf(new URL(`https://try.yaks.app${base}?way=${w}&${more}`), now)

for (let w of WAYS) {
  let { way } = w
  if (way.pack && way.lit) {
    Deno.test(`${w.id}: lamps shine on the page only while it is lit`, () => {
      let scene = new THREE.Scene()
      let view = trailView(scene, v, new THREE.Texture())
      // Noon, when nobody is out with a lamp.
      let noon = Math.ceil(now / 1000 / DAY) * DAY + 0.14 * DAY
      let [[x, , z]] = lampsOn(v, w)
      view.tick(x, z, noon * 1000, none, 1)
      let dark = view.glows().length
      view.tick(x, z, noon * 1000, new Set([w.id]), 1)
      check(view.glows().length > dark, 'No lamp came on')
      view.tick(Infinity, Infinity, noon * 1000, new Set([w.id]), 1)
      check(!view.glows().length, 'Lamps shine with nobody there')
      check(scene.children.every((o) => !o.visible), 'Something is left behind')
    })
    Deno.test(`${w.id}: both ends of the lit road learn of a fall far off`, () => {
      let path = pathOf(w, way.lit!), a = path[3], b = path.at(-4)!
      let pack = homesOf(way.pack!.land).filter((h) =>
        h.den == way.pack!.den && h.atPlace == way.pack!.place && h.respawn
      )
      let fell: Bundle[] = []
      let p = world({ a, b }, {}, [], {
        fallsIn: (chunks) =>
          fell.filter((r) => chunks.includes(Number(comp(r, 'place').chunk))),
      })
      let lit = () => ['a', 'b'].map((who) => !!p.step(who).lit?.has(w.id))
      check(lit().join() == 'false,false', 'Lit before the fall')
      for (let h of pack) {
        fell.push({
          entity: { eid: crypto.randomUUID() },
          slain: {
            creature: h.eid,
            by: 'a',
            beast: h.beast,
            at: p.now(),
            xp: 1,
          },
          place: placeOf(...h.home),
        } as unknown as Bundle)
      }
      check(lit().join() == 'true,true', `The ends see ${lit()}`)
      p.wait(pack[0].respawn! * 1000)
      check(lit().join() == 'false,false', 'Lit after the pack is back')
    })
    Deno.test(`${w.id}: the chart inks a lit road only where it is known`, () => {
      let lit = new Set([w.id])
      check(!chartLit(none, lit).some((l) => l.parts.length), 'Ink in the fog')
      let all = new Set(
        w.circuit.loop.map((s) => s.land).concat(
          w.circuit.branches.flatMap((b) => b.via.map((s) => s.land)),
        ),
      )
      check(chartLit(all, lit)[0]?.parts.length, 'A known lit road is missing')
      check(!chartLit(all, none).length, 'A dark road is inked as lit')
    })
  }
  if (way.finds) {
    Deno.test(`${w.id}: a find on a lit way pays more, once`, () => {
      // A time the weather leaves the finds plain.
      let at = now, [n] = findsOn(v, w, at)
      while (n && richFind(n, none, at)) [n] = findsOn(v, w, at += 60_000)
      let paid = (lit: ReadonlySet<string>) => {
        let kept: Bundle[] = []
        let toil = working(
          {
            hero: 'a',
            mine: () => [],
            gathered: () => [...kept],
            keep: (...rows: Bundle[]) => kept.push(...rows),
          } as unknown as Net,
          () => [n],
          (n, t) => ({ running: richFind(n, lit, t) }),
        )
        let frame = (t: number, go: boolean) =>
          toil.tick(
            flat(5),
            {
              body: { x: n.x, y: 5, z: n.z },
              sheet: { bag: [], worn: {} },
              down: false,
              now: t,
            } as unknown as WorkFrame,
            go,
            false,
          )
        frame(at, true)
        // A find past the hero's skill takes minutes; then wait for a second pay.
        let t = 0
        while (!kept.length && t < 600_000) frame(at + (t += 200), false)
        for (let end = t + 5000; t < end;) frame(at + (t += 200), false)
        check(kept.length == 1, `Paid ${kept.length} times`)
        return Number(comp(kept[0], 'item').n)
      }
      let plain = paid(none), rich = paid(new Set([w.id]))
      check(rich > plain, `Lit pays ${rich}, dark pays ${plain}`)
    })
  }
  Deno.test(`${w.id}: a draft link opens on each scene in each season`, () => {
    let spots = [
      way.folk && 'folk',
      way.animals && 'animals',
      way.finds && 'find',
      way.lit && 'lamps',
    ].filter((s) => !!s)
    for (let season of SEASONS) {
      for (let spot of spots) {
        let seen = open(w.id, `season=${season}&spot=${spot}&lit=1`)
        let what = `${spot} in ${season}`
        if (!seen) throw new Error(`No visit to ${what}`)
        let { x, z } = seen.place
        check(seen.at > now && seen.lit == w.id, `Wrong visit to ${what}`)
        check(seasonAt(seen.at / 1000).season == season, `Not ${what}`)
        if (spot == 'folk') {
          check(folkNear(v, x, z, 40, seen.at).length, `Nobody: ${what}`)
        }
        if (spot == 'animals') {
          check(
            wayPrints(x, z, 42, seen.at).some((t) => t.prints.length > 20),
            `No tracks: ${what}`,
          )
        }
      }
    }
    check(!open(w.id, 'season=winter', '/vale/'), 'The live game moved')
  })
}

Deno.test('people carry a lit lamp after dark and none by day', () => {
  let day = 0, night = 0
  for (let w of WAYS) {
    for (let h = 0; h < 1; h += 0.05) {
      let at = (Math.ceil(now / 1000 / DAY) + h) * DAY * 1000
      let [who] = folkOn(v, w, at), sun = sunAt(at / 1000)
      // Dusk may go either way.
      if (!who || (sun > 0 && sun < 1)) continue
      let view = trailView(new THREE.Scene(), v, new THREE.Texture())
      view.tick(who.x, who.z, at, none, 1)
      check(!!view.glows().length == !sun, `${w.id}: wrong lamp at sun ${sun}`)
      sun ? day++ : night++
    }
  }
  check(day && night, `Saw ${day} by day and ${night} by night`)
})

Deno.test('hares and crabs leave pads, and rams and deer hoofprints', () => {
  let pads = (id: string) => {
    let { place, at } = open(id, 'season=summer&spot=animals')!
    return wayPrints(place.x, place.z, 42, at).find((t) => t.id.startsWith(id))
      ?.pads
  }
  check(pads('salt-cliffs/snow-cut') === true, 'Hares have hooves')
  check(pads('salt-cliffs/tide-road') === true, 'Crabs have hooves')
  check(pads('sailcloth-markets/frost-cut') === false, 'Rams have pads')
  check(pads('ice-caves/deer-pass') === false, 'Deer have pads')
})
