// Explicitly placed creatures wander and fight even inside village shelter;
// shelter still keeps the den creatures out.
import { test } from '@yaks/testing'
import { assert, assertEquals, assertNotEquals } from '@std/assert'
import { useBeasts, useDens } from './beasts.ts'
import { comp } from './bundle.ts'
import { rows as beasts } from './beasts_fixture.ts'
import { seedDesigns } from './designs_fixture.ts'
import { figureOf, FIGURES, useFigures } from './figure.ts'
import { rows as figures } from './figures_fixture.ts'
import type { Intent } from './input.ts'
import type { Bundle, Net } from './net.ts'
import { game } from './play.ts'
import { rest, sheltered } from './sim.ts'
import { homeOf, standIn, useSpawnKinds } from './spawn.ts'
import { vale } from './terrain.ts'

let still: Intent = {
  move: [0, 0],
  turn: 0,
  faceMove: false,
  jump: false,
  strike: false,
  ability: 0,
  dodge: false,
  talk: false,
  gather: false,
  drink: false,
  snap: false,
  mic: false,
  orbit: [0, 0],
  look: false,
  zoom: 0,
}

// The reported spawn's home, salt and combat, with a ready figure. Geometry
// does not decide whether the simulation lets it move or acquire a quarry.
let spawn: Bundle = {
  entity: { eid: '798d6a82-9713-4e2b-a395-bd1e994e366c' },
  spawned: { lvl: 1, x: 134, z: 134, roam: 2 },
  place: { level: 'mossvale' },
}
let kind = '87aa79a1-4cf3-48f9-8386-5796abfda2d4'

let install = () => {
  seedDesigns()
  // Only the spawned creature: no den grows the authored land around it.
  useDens([])
  useBeasts([...beasts, {
    entity: { eid: kind },
    beast_design: { name: 'Topspin' },
    combat: {
      lvl: 1,
      hp: 36,
      dmg: 3,
      speed: 2,
      reach: 1,
      aggro: 3,
      xp: 12,
    },
  }])
  useFigures([...figures, {
    entity: { eid: 'figure' },
    figure: { ...figures[0].figure, of: kind },
  }])
  useSpawnKinds([
    {
      entity: { eid: kind },
      built: { current: true, slot: 'kind', build: 'build' },
    },
    {
      entity: { eid: 'build' },
      build: { variant: 'main', for: spawn.entity.eid },
    },
  ])
}

test('a generated spawn wanders, chases and bites within village shelter', () => {
  install()
  try {
    let v = vale(), now = 1000, hero = 'hero'
    assert(sheltered(v, 134, 134))
    let home = homeOf(spawn)!
    // Den wandering retains its shelter boundary.
    assertEquals(rest(v, home.home, home.roam, home.seed, now).speed, 0)
    let rows = new Map<string, Bundle>([[hero, {
      entity: { eid: hero },
      player: {},
      damageable: { on: true },
      position: { level: 'mossvale', x: 142, y: 6.25, z: 134, at: now },
      motion: { yaw: 0, gait: 'idle', vy: 0, vx: 0, vz: 0 },
      vitals: { hp: 100, max: 100, lvl: 1 },
    }]])
    let net = {
      client: {
        ent: (eid: string) => rows.get(eid),
        watch: () => ({ value: [] }),
      },
      hero,
      now: () => now,
      mine: () => [],
      who: () => null,
      falls: () => [],
      spawned: () => [spawn],
      spawnFailures: () => [],
      follow: () => {},
      players: () => [],
      settled: () => true,
      keep: () => {},
      tick: () => {},
      move: (bundles: Bundle[]) => {
        for (let b of bundles) {
          rows.set(b.entity.eid, { ...rows.get(b.entity.eid), ...b })
        }
      },
    } as unknown as Net
    let play = game(net)
    let frame = () => play.frame(v, still, 0, 0.016)!
    let mob = (f: ReturnType<typeof frame>) =>
      f.mobs.find((m) => m.eid == spawn.entity.eid)!
    let first = mob(frame())
    now = 5000
    let next = mob(frame())
    assert(next.body.speed > 0)
    assertNotEquals([first.body.x, first.body.z], [next.body.x, next.body.z])
    // Re-open next to it, while both still stand in shelter.
    rows.set(hero, {
      ...rows.get(hero)!,
      position: {
        level: 'mossvale',
        x: 132,
        y: 6.25,
        z: 134,
        at: now,
      },
    })
    play = game(net)
    let chased = mob(frame())
    assertEquals(comp(rows.get(spawn.entity.eid), 'hunt').player, hero)
    assert(chased.body.speed > 0)
    let hp = frame().vitals.hp
    let hurt = false
    for (let i = 0; i < 400 && !hurt; i++) {
      now += 16
      hurt = frame().vitals.hp < hp
    }
    assert(hurt, 'the spawned creature must land its bite inside shelter')
  } finally {
    seedDesigns()
    useSpawnKinds([])
  }
})

test('a described spawn stands at once in a lent figure and swaps to its own', () => {
  seedDesigns()
  useDens([])
  useSpawnKinds([])
  try {
    // Fresh ids: what a page has lent is kept by eid.
    let eid = 'forming-spawn', made = 'forming-kind'
    let asked = { ...spawn, entity: { eid }, doc: { body: 'a polar bear' } }
    let failures: Bundle[] = [], fallen: Bundle[] = []
    let position = { level: 'mossvale', x: 146, y: 6.25, z: 134, at: 1000 }
    let net = {
      client: {
        ent: (id: string) =>
          id == 'hero'
            ? { entity: { eid: id }, player: {}, position }
            : undefined,
        watch: () => ({ value: [] }),
      },
      hero: 'hero',
      now: () => 1000,
      mine: () => [],
      who: () => null,
      falls: () => fallen,
      spawned: () => [asked],
      spawnFailures: () => failures,
      follow: () => {},
      players: () => [],
      settled: () => true,
      keep: () => {},
      tick: () => {},
      move: () => {},
    } as unknown as Net
    let v = vale(), play = game(net)
    let frame = () => play.frame(v, still, 0, 0.016)!
    let mob = (f: ReturnType<typeof frame>) => f.mobs.find((m) => m.eid == eid)

    let first = frame()
    assertEquals(first.forming.map((m) => [m.eid, m.name]), [
      [eid, 'a polar bear'],
    ])
    assertEquals(mob(first), undefined)
    let worn = figureOf(eid)
    assert(worn)
    assertEquals(worn, FIGURES[standIn('a polar bear', eid)!])

    // Its build failed: it goes, and comes back on a retry.
    failures = [{
      entity: { eid: 'forming-build' },
      failed: { reason: 'no' },
      build: { variant: 'main', for: eid },
    }]
    assertEquals(frame().forming, [])
    failures = []

    // Its kind is known: the same creature, in the same figure, can be fought.
    useBeasts([...beasts, {
      entity: { eid: made },
      beast_design: { name: 'Polar bear' },
      combat: { lvl: 1, hp: 36, dmg: 3, speed: 2, reach: 1, aggro: 3, xp: 12 },
    }])
    useSpawnKinds([
      {
        entity: { eid: made },
        built: { current: true, slot: 'kind', build: 'forming-build' },
      },
      {
        entity: { eid: 'forming-build' },
        build: { variant: 'main', for: eid },
      },
    ])
    let known = frame()
    assertEquals(known.forming, [])
    assertEquals(mob(known)?.beast, made)
    assertEquals(
      [mob(known)!.body.x, mob(known)!.body.z],
      [first.forming[0].body.x, first.forming[0].body.z],
    )
    assertEquals(figureOf(made), worn)

    // Its own figure lands.
    let own = { ...figures[0].figure, of: made }
    useFigures([...figures, { entity: { eid: 'forming-figure' }, figure: own }])
    assertEquals<unknown>(figureOf(made), own)
  } finally {
    seedDesigns()
    useSpawnKinds([])
  }
})
