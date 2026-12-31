import { weatherAt, weatherLook } from './air.ts'
import { DAY, day, SEASON_DAYS, seasonAt, SEASONS } from './day.ts'
import { blend } from './regions.ts'
import { seedThemes } from './themes_fixture.ts'

let check = (ok: boolean, why: string) => {
  if (!ok) throw new Error(why)
}
let same = (a: unknown, b: unknown) =>
  check(
    JSON.stringify(a) === JSON.stringify(b),
    `${JSON.stringify(a)} != ${JSON.stringify(b)}`,
  )
let midnight = (days: number) => (days - 0.36) * DAY
let start = midnight(SEASON_DAYS * 4)

Deno.test('weather calendar shares midnight, turns every eight days and wraps', () => {
  same(DAY, 1200)
  for (let i = 0; i <= SEASONS.length; i++) {
    let t = midnight(i * SEASON_DAYS)
    same(seasonAt(t - 0.01).season, SEASONS[(i + 3) % 4])
    same(seasonAt(t).season, SEASONS[i % 4])
    same(seasonAt(t + 0.01).season, SEASONS[i % 4])
    check(day(t - 0.01) > 0.999 && day(t + 0.01) < 0.001, 'not midnight')
  }
  let a = seasonAt(start + 42), b = seasonAt(start + 4 * SEASON_DAYS * DAY + 42)
  same(a.season, b.season)
  check(Math.abs(a.within - b.within) < 1e-10, 'cycle phase drifted')
})

Deno.test('staggered joins and a suspended tab agree at the same shared instant', () => {
  seedThemes()
  let x = 128, z = 128, early = start + 15, late = start + 580
  let awake = (elapsed: number) => weatherAt(early + elapsed, x, z)
  let joinedLater = (elapsed: number) => weatherAt(late + elapsed, x, z)
  let beforeSleep = awake(0)
  let afterSleep = awake(late - early)
  same(afterSleep, joinedLater(0))
  check(
    beforeSleep.strength !== afterSleep.strength ||
      Array.from({ length: 80 }, (_, i) => awake(i * 8).strength).some((n) =>
        n !== beforeSleep.strength
      ),
    'weather never moves',
  )
  same(weatherAt(late, x, z), afterSleep)
})

Deno.test('themed samples pick rain, snow and dust, including winter in Mossvale', () => {
  seedThemes()
  let climates = new Set<string>()
  for (let x = -1800; x <= 1800 && climates.size < 3; x += 128) {
    for (let z = -1800; z <= 1800 && climates.size < 3; z += 128) {
      let site = weatherAt(start, x, z)
      check(site.strength >= 0 && site.strength <= 1, 'invalid strength')
      climates.add(site.kind)
    }
  }
  same([...climates].sort(), ['dust', 'rain', 'snow'])
  same(weatherAt(start, 128, 128).kind, 'rain')
  same(weatherAt(midnight(31), 128, 128).kind, 'snow')
})

Deno.test('region blend is continuous when ownership swaps, but gameplay uses the site', () => {
  seedThemes()
  let found = false
  for (let x = -1800; x <= 1800 && !found; x += 31) {
    for (let z = -1800; z <= 1800 && !found; z += 31) {
      let b = blend(x, z)
      if (!b.b || b.t > 0.65) continue
      for (let k = 0; k < 20 && !found; k++) {
        let t = start + k * 37
        let a = weatherLook(t, x, z, { a: b.a, b: b.b, t: 1 })
        let other = weatherLook(t, x, z, { a: b.b, b: b.a, t: 1 })
        if (JSON.stringify(a) === JSON.stringify(other)) continue
        let local = weatherAt(t, x, z)
        same(local.land, b.a)
        same(local.strength, a[local.kind])
        same(
          weatherLook(t, x, z, { ...b, t: 0.5 }),
          weatherLook(t, x, z, { a: b.b, b: b.a, t: 0.5 }),
        )
        let mix = weatherLook(t, x, z)
        for (let kind of ['rain', 'snow', 'dust'] as const) {
          check(
            Math.abs(mix[kind] - (a[kind] * b.t + other[kind] * (1 - b.t))) <
              1e-10,
            'wrong visual weight',
          )
        }
        found = true
      }
    }
  }
  check(found, 'no contrasting region edge sampled')
})

Deno.test('the visible winter transition is continuous at both ends', () => {
  seedThemes()
  for (let change of [midnight(24), midnight(32)]) {
    let a = weatherLook(change - 0.001, 128, 128)
    let b = weatherLook(change + 0.001, 128, 128)
    check(
      Math.abs(a.snow - b.snow) < 0.001 && Math.abs(a.rain - b.rain) < 0.001,
      'abrupt season crossfade',
    )
  }
})
