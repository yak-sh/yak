import { seedBuildings } from './buildings_fixture.ts'
import { day, seasonAt, SEASONS } from './day.ts'
import { seedDesigns } from './designs_fixture.ts'
import { herdOf, runningIn, stationOf, trailsNear } from './herd.ts'
import { regionOf } from './regions.ts'
import { seedThemes } from './themes_fixture.ts'
import { visitOf } from './visit.ts'

seedThemes()
seedBuildings()
seedDesigns()
let ok = (yes: boolean, why: string) => {
  if (!yes) throw new Error(why)
}
let now = Date.UTC(2026, 11, 31)
let open = (path: string) =>
  visitOf(new URL('https://try.yaks.app' + path), now)

Deno.test('a draft link opens at each season while its fish run', () => {
  for (let land of ['mossvale', 'mirewood']) {
    for (let season of SEASONS) {
      for (let spot of ['', '&spot=shoal', '&spot=trail']) {
        let v = open('/vale/~abc/?season=' + season + '&land=' + land + spot)
        ok(!!v && v.at > now, 'no visit to ' + land + ' in ' + season)
        ok(seasonAt(v!.at / 1000).season == season, 'wrong season')
        ok(!!runningIn(land, v!.at / 1000), 'nothing runs in ' + season)
        ok(regionOf(v!.place.x, v!.place.z) == land, 'outside ' + land)
      }
    }
  }
  let dry = open('/vale/~abc/?season=spring&dry=1')
  ok(!!dry && !runningIn('mossvale', dry.at / 1000), 'a dry spell runs')
})

Deno.test('a visit opens with the herd ahead on the road, and its tracks follow', () => {
  for (let land of ['mossvale', 'mirewood', 'reedmarsh']) {
    let v = open('/vale/~abc/?season=spring&land=' + land)
    ok(!!v, 'no visit to ' + land)
    let { at, yaw, place: { x, z } } = v!, herd = herdOf(land)!
    ok(herd.lead > 10, land + ' has only ' + herd.lead + ' m of open road')
    let [hx, hz] = stationOf(herd, 0, at), d = Math.hypot(hx - x, hz - z)
    ok(d > 4 && d < 20, 'the herd of ' + land + ' is ' + d + ' m off')
    // The camera looks away from where it hangs, at `yaw` round the hero.
    let ahead = -(Math.sin(yaw) * (hx - x) + Math.cos(yaw) * (hz - z)) / d
    ok(ahead > 0.9, 'the herd of ' + land + ' is out of view')
    let seen = trailsNear(x, z, 42, at + 32_000)
      .filter((t) => t.id.startsWith(land + '/')).flatMap((t) => t.prints)
      .filter((p) => Math.hypot(p.x - x, p.z - z) < 30)
    ok(seen.length > 20, land + ' shows ' + seen.length + ' prints')
  }
})

Deno.test('the released game keeps the shared clock', () => {
  ok(open('/vale/?season=winter&land=mossvale') == null, 'the live clock moved')
  ok(open('/vale/~abc/') == null, 'a plain draft link moved')
})

Deno.test('a visit opens on a road, looking in at the land it leads to', () => {
  for (let hour of [0.5, 0.95]) {
    let v = open('/vale/~abc/?road=ashkeep/frontier_-4_5&hour=' + hour)
    ok(!!v, 'no visit to the road')
    let { at, yaw, place: { x, z } } = v!
    ok(Math.abs(day(at / 1000) - hour) < 0.01, 'the wrong hour')
    let d = Math.hypot(-896 - x, 1142 - z)
    ok(d > 15 && d < 40, 'the road opens ' + d + ' m from the keep')
    let ahead = -(Math.sin(yaw) * (-896 - x) + Math.cos(yaw) * (1142 - z)) / d
    ok(ahead > 0.9, 'the keep is out of view')
  }
  ok(open('/vale/~abc/?road=ashkeep/nowhere') == null, 'an unknown road opened')
  ok(open('/vale/?road=ashkeep/frontier_-4_5') == null, 'the live game moved')
})
