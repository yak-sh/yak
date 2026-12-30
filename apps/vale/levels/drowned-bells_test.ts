import { seedBuildings } from '../buildings_fixture.ts'
import { DROWNED_BELLS_CELLS, frontierId } from '../frontier.ts'
import { ACROSS, SIZE } from '../levels.ts'
import { regionOf } from '../regions.ts'
import { groundAt, hearthOf, vale, WATER } from '../terrain.ts'
import { seedThemes } from '../themes_fixture.ts'
import { resumed } from '../teleport.ts'
import { near, roadLink } from '../ways.ts'
import {
  bellsCue,
  bellsFire,
  bellsLeg,
  bellsPlace,
  type BellsStop,
  DROWNED_BELLS,
} from './drowned-bells.ts'

declare function test(name: string, run: () => void): void
let check = (ok: unknown, note: string) => {
  if (!ok) throw new Error(note)
}
let { loop, branches, cues, fireReturns, landmark, reward } = DROWNED_BELLS
let at = (id: string) => {
  let stop = loop.find((s) => s.id == id)
  if (!stop) throw new Error(`Unknown stop: ${id}`)
  return stop
}
let legs = (stops: readonly BellsStop[]) => {
  for (let i = 1; i < stops.length; i++) {
    let from = stops[i - 1], to = stops[i], label = `${from.land} → ${to.land}`
    let leg = bellsLeg(from, to), back = bellsLeg(to, from)
    if (!leg || !back) throw new Error(`Missing road: ${label}`)
    let { road, exit, entry } = leg
    check(
      road === back.road && exit === back.entry,
      `Not a two-way road: ${label}`,
    )
    check(
      exit.level == from.land && exit.to == to.land && entry.level == to.land &&
        entry.to == from.land,
      `Wrong sign: ${label}`,
    )
    check(ACROSS[exit.side] == entry.side, `Wrong side: ${label}`)
    let { xs, zs } = road.c
    check(
      xs.length > 1 && xs.length == zs.length && xs.length == road.bed.length,
      `Missing road course: ${label}`,
    )
    for (let j = 0; j < xs.length; j++) {
      check(
        Number.isFinite(xs[j]) && Number.isFinite(zs[j]) && road.bed[j] > WATER,
        `Unusable road sample: ${label} at ${j}`,
      )
      if (j) {
        check(
          Math.hypot(xs[j] - xs[j - 1], zs[j] - zs[j - 1]) <= 1.6 &&
            Math.abs(road.bed[j] - road.bed[j - 1]) <= 0.46,
          `Broken road course: ${label} at ${j}`,
        )
      }
    }
    let ends = [regionOf(xs[0], zs[0]), regionOf(xs.at(-1)!, zs.at(-1)!)]
    check(
      ends[0] == road.from && ends[1] == road.to,
      `Road misses a destination: ${label} (${ends})`,
    )
  }
}

seedThemes()

test('every stop resolves to its existing land and place', () => {
  check(SIZE == 256, 'Cell size changed')
  let stops = [...loop, ...branches.flatMap((b) => b.via)]
  check(
    new Set(stops.map((s) => s.id)).size == stops.length,
    'Duplicate stop ID',
  )
  for (let stop of stops) {
    let site = bellsPlace(stop)
    if (!site) {
      throw new Error(`Missing ${stop.kind} at ${stop.land}/${stop.place}`)
    }
    check(
      regionOf(...site.at) == stop.land,
      `Stop is in another land: ${stop.id}`,
    )
  }
  let frontier = loop.filter((s) => s.land.startsWith('frontier_')).map((s) =>
    s.land
  )
  check(
    frontier.length == 15 &&
      frontier.every((id, i) => id == frontierId(...DROWNED_BELLS_CELLS[i])),
    'Frontier circuit changed',
  )
  check(
    at(landmark.stop).land == 'sunkenkirk' &&
      at(reward.at) == at(landmark.stop) &&
      at(reward.redeemAt).land == 'mossvale',
    'Landmark or reward reference changed',
  )
})

test('the full round trip and shortcut follow existing roads in both directions', () => {
  check(loop[0].land == loop.at(-1)?.land, 'Loop does not return home')
  legs(loop)
  for (let b of branches) {
    let [from, to] = [at(b.from), at(b.to)]
    let detour = [from, ...b.via, to]
    check(
      loop.indexOf(to) - loop.indexOf(from) > detour.length - 1,
      'Branch is not a shortcut',
    )
    legs(detour)
  }
  check(
    !roadLink('mossvale', 'sunkenkirk') && !roadLink('mossvale', 'mossvale'),
    'Invented a road',
  )
})

test('fire returns use actual discovered fires and do not unlock new ones', () => {
  seedBuildings()
  let v = vale()
  for (let link of fireReturns) {
    let from = at(link.from), to = at(link.to)
    let result = bellsFire(from, to, new Set([to.land]))
    let hearth = hearthOf(to.land)
    check(
      result?.level == to.land && result.at === hearth,
      `Fire link fails: ${link.from}`,
    )
    check(bellsFire(from, to, new Set()) == null, 'Undiscovered fire is usable')
    for (let point of [hearthOf(from.land), hearth]) {
      if (!point) throw new Error('Missing return hearth')
      check(
        resumed(v, { x: point[0], z: point[1], yaw: 0 }),
        'Fire hearth has no safe footing',
      )
    }
  }
  check(
    bellsFire(at('bell-arch'), at('mossvale-back'), new Set(['mossvale'])) ==
      null,
    'Kirk should not allow a fire return',
  )
})

test('the near arch cue stands beside the existing road beyond the saddle', () => {
  seedBuildings()
  let cue = bellsCue(cues[0])
  if (!cue) throw new Error('Near arch has no road anchor')
  let [x, z] = cue.at
  check(
    near(cue.road.c, x, z, 4) && regionOf(x, z) == 'reedmarsh',
    'Arch is not beside the far side of the east road',
  )
  check(
    Math.hypot(x - 128, z - 128) < SIZE && groundAt(vale(), x, z) > WATER,
    'Near arch anchor is too far or underwater',
  )
})
