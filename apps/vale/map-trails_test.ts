import { weatherAt } from './air.ts'
import { seedBuildings } from './buildings_fixture.ts'
import { exploration } from './explore.ts'
import { destination, fireChoices, fireNear } from './fires.ts'
import { DROWNED_BELLS } from './levels/drowned-bells.ts'
import { chartReturnFires, chartTrails, trailWeather } from './map-trails.ts'
import { chartKnows, chartMayShow, veil } from './mapfog.ts'
import { REED_GATE } from './reed-lamps.ts'
import { hearthOf, vale } from './terrain.ts'
import { seedThemes } from './themes_fixture.ts'
import { chartShelter, marksOf } from './wayside.ts'

const check = (ok: unknown, message: string) => {
  if (!ok) throw Error(message)
}
seedThemes()
seedBuildings()

Deno.test('old hero visits recover the road, not an undiscovered destination', () => {
  // Discoveries are kept in this browser's storage, so each run is a new hero.
  const hero = crypto.randomUUID()
  const camp = (level: string) => {
    const [x, z] = hearthOf(level)!
    return {
      entity: { eid: level },
      explored: { player: hero, x: Math.floor(x / 20), z: Math.floor(z / 20) },
    }
  }
  let old = [camp('mossvale')]
  const visits = exploration({
    hero,
    client: { ent: () => undefined },
    mine: (kind) => kind == 'explored' ? old : [],
    keep: () => {
      throw Error('reading a chart attempted a save')
    },
    settled: () => true,
  })
  const first = visits.known()
  check(
    first.has('mossvale') && !first.has('reedmarsh'),
    'old Mossvale visit lost or over-revealed',
  )
  check(chartTrails(first).length == 0, 'undiscovered destination shown')
  old = [...old, camp('reedmarsh')]
  const both = visits.known()
  const [road] = chartTrails(both)
  check(road?.parts.some((p) => p.length > 10), 'restored visits left no road')
  check(
    road.parts.flat().every(([x, z]) => chartKnows(both, x, z)),
    'road ink in unknown country',
  )
  const unknown = [10000, 10000, 320] as const
  check(
    !chartMayShow([...unknown], both),
    'distant pan admitted a tile request',
  )
  check(
    veil([...unknown], both, 8).every((n, i) => i % 4 != 3 || n == 255),
    'unknown view has a gap in fog',
  )
})

Deno.test('return fires and shelters come from the itinerary and do not grant travel', () => {
  const known = new Set(['mossvale', 'reedmarsh'])
  const moss = hearthOf('mossvale')!
  const from = fireNear(...moss)!
  check(chartReturnFires(known).size == 2, 'missing itinerary return fires')
  check(
    fireChoices(from, new Set(['mossvale'])).length == 0,
    'undiscovered fire in choices',
  )
  check(
    fireChoices(from, known).join() == 'reedmarsh',
    'incorrect fire choices',
  )
  check(
    destination(...moss, known, 'reedmarsh')?.level == 'reedmarsh',
    'eligible fire refused',
  )
  check(
    !destination(...REED_GATE, known, 'mossvale'),
    'chart enabled travel away from a fire',
  )
  const world = vale()
  let count = 0
  for (const stop of DROWNED_BELLS.loop) {
    const at = chartShelter(world, stop.land, () => true)
    if (!at) continue
    count++
    check(
      marksOf(world, stop.land).some((m) =>
        m.at[0] == at[0] && m.at[2] == at[1]
      ),
      'shelter without scenery',
    )
    check(!chartShelter(world, stop.land, () => false), 'hidden shelter shown')
  }
  check(count > 0, 'no actual shelters charted')
})

Deno.test('a post-storm revisit changes the condition, not the discovered road or veil', () => {
  const at = REED_GATE
  const known = new Set(['mossvale', 'reedmarsh'])
  const road = JSON.stringify(chartTrails(known))
  const before = veil([300, 60, 240], known, 16).join(',')
  let paired = false
  for (let s = 90; s < 96000; s += 5) {
    if (!trailWeather(s * 1000, at).startsWith('trail clearing')) continue
    const ago = [45, 90].find((ago) =>
      weatherAt(s - ago, ...at).strength >= 0.6
    )!
    check(
      trailWeather((s - ago) * 1000, at).endsWith(' on the trail'),
      'storm missing',
    )
    paired = true
    break
  }
  check(paired, 'no post-storm fixture found')
  check(
    JSON.stringify(chartTrails(known)) == road,
    'road changed with the clock',
  )
  check(
    veil([300, 60, 240], known, 16).join(',') == before,
    'fog changed with the clock',
  )
})
