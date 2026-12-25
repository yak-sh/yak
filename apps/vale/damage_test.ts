// A hero rises at full health when damage is off, ignores a landed bite,
// and can be hurt by the next bite after damage is turned on.
import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { beastId, useDens } from './beasts.ts'
import { type Intent } from './input.ts'
import { type Bundle, type Net } from './net.ts'
import { game } from './play.ts'
import { flat } from './terrain.ts'
import { seedDesigns } from './designs_fixture.ts'

seedDesigns()
// No den, so no land is grown beside the flat field.
useDens([])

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

test('damage off revives and protects until damage is turned on', () => {
  let [x, z] = [128, 128]
  let boar: Bundle = {
    entity: { eid: 'boar' },
    spawned: { beast: beastId('beast:boar'), x, z, roam: 0, lvl: 2 },
    place: { level: 'mossvale' },
  }
  let hero = 'hero'
  let now = 1000
  let rows = new Map<string, Bundle>([
    [hero, {
      entity: { eid: hero },
      player: {},
      damageable: { on: false },
      position: { level: 'mossvale', x, y: 5, z, at: now },
      motion: { yaw: 0, gait: 'down', vy: 0, vx: 0, vz: 0 },
      vitals: { hp: 0, max: 100, lvl: 1 },
    }],
    ['boar', {
      ...boar,
      position: { level: 'mossvale', x, y: 5, z, at: now },
      motion: { yaw: 0, gait: 'idle', vy: 0, vx: 0, vz: 0 },
      hunt: { player: hero, bite: 1200 },
    }],
  ])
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
    spawned: () => [boar],
    spawnFailures: () => [],
    follow: () => {},
    players: () => [],
    settled: () => true,
    keep: () => {},
    move: (bundles: Bundle[]) => {
      for (let b of bundles) {
        rows.set(b.entity.eid, { ...rows.get(b.entity.eid), ...b })
      }
    },
    tick: () => {},
  } as unknown as Net
  let play = game(net)
  let v = flat(5)

  let risen = play.frame(v, still, 0, 0.016)!
  assertEquals(risen.down, false)
  assertEquals(risen.body.gait, 'idle')
  assertEquals(risen.vitals.hp, risen.vitals.max)
  now = 1300
  let guarded = play.frame(v, still, 0, 0.016)!
  assertEquals(guarded.vitals.hp, guarded.vitals.max)
  assertEquals(guarded.events.some((e) => e.type == 'hurt'), false)

  rows.set(hero, { ...rows.get(hero)!, damageable: { on: true } })
  rows.set('boar', {
    ...rows.get('boar')!,
    hunt: { player: hero, bite: 1500 },
  })
  now = 1400
  play.frame(v, still, 0, 0.016)
  now = 1600
  let exposed = play.frame(v, still, 0, 0.016)!
  assert(exposed.vitals.hp < exposed.vitals.max)
  assert(exposed.events.some((e) => e.type == 'hurt'))
})
