// The bow's four moves as they ship, chosen and played: each one's success
// and its miss, and a fight won alone.
import { test } from '@yaks/testing'
import { assert, assertAlmostEquals, assertEquals } from '@std/assert'
import { rows as beasts } from './beasts_fixture.ts'
import { comp } from './bundle.ts'
import { seedDesigns } from './designs_fixture.ts'
import { hits, install, said, type Spots, world } from './fight_fixture.ts'
import { barred, offered, type Pair } from './moves.ts'
import type { Bundle } from './net.ts'
import { formOf } from './skills.ts'

let row = (eid: string, more: Record<string, unknown>) =>
  ({ entity: { eid }, ...more }) as Bundle

/** A level 5 hero with a bow at [70, 70], facing +z, who knows `skills` and
 * chose `pair`, among creatures of level `lvl`. */
let wield = (foes: Spots, skills: string[] = [], pair?: Pair, lvl = 1) =>
  world({ a: [70, 70] }, foes, [], {
    gear: { main: 'bow1' },
    lvl,
    rows: [
      row('xp', { journal: { quest: 'past', step: 'done', at: 1, xp: 3000 } }),
      ...skills.map((skill, at) => row(skill, { learned: { skill, at } })),
      ...pair
        ? [row('pair', {
          loadout: { weapon: 'bow', first: pair[0], second: pair[1], at: 1 },
        })]
        : [],
    ],
  })
type World = ReturnType<typeof wield>

let put = (w: World, eid: string, x: number, z: number) =>
  w.set(eid, { position: { ...comp(w.rows.get(eid), 'position'), x, z } })
let hunted = (w: World, ...eids: string[]) =>
  eids.forEach((eid) => w.set(eid, { hunt: { player: 'a', bite: 0 } }))
let traps = (w: World) => w.fight('a').anchors as { x: number; z: number }[]
let RAIN = ['steady', 'deadeye', 'rain']

test('Stake and Spring are free, deeper skills teach the rest, and the old pair stays', () => {
  seedDesigns()
  assertEquals(offered('bow'), [
    'volley',
    'pin',
    'spring',
    'stake',
    'bait',
    'tripwire',
  ])
  let no = (pair: Pair, ...skills: string[]) => barred('bow', pair, '', skills)
  assertEquals(no(['stake', 'spring']), '')
  assert(no(['volley', 'spring']).startsWith('Spring needs '))
  assertEquals(no(['bait', 'spring'], 'steady'), 'Needs Deadeye first.')
  assertEquals(no(['bait', 'spring'], 'steady', 'deadeye'), '')
  assertEquals(no(['tripwire', 'spring']), 'Needs Rain of arrows first.')
  assertEquals(no(['tripwire', 'spring'], ...RAIN), '')

  install()
  let sheet = wield({}, RAIN).step('a').sheet
  assertEquals(sheet.abilities, ['volley', 'pin', ''])
  assertEquals(sheet.kit.force, 0.12)
  assertEquals(formOf('pin', ['steady']), formOf('pin', []))
})

test('Spring strikes what is on the stake; sprung too late, it is past', () => {
  install({ speed: 0.01 })
  let sprung = (z: number) => {
    let w = wield({ f: [70, 80], g: [70.5, 71] }, [], ['stake', 'spring'])
    w.run('a', 500, { ability: 1 })
    put(w, 'a', 70, 62)
    put(w, 'f', 70, z)
    let e = w.run('a', 700, { ability: 2 })
    assertEquals(traps(w), [])
    return [hits(e, 'f').length, hits(e, 'g').length]
  }
  assertEquals(sprung(72), [1, 1])
  assertEquals(sprung(65), [0, 1])

  let w = wield({ f: [70, 72] }, [], ['stake', 'spring'])
  assertEquals(said(w.run('a', 700, { ability: 2 })), ['Spring: no trap near.'])
})

test('Steady hand teaches Stake to vault away and leave a second trap', () => {
  install({ speed: 0.01 })
  let staked = (...skills: string[]) => {
    let w = wield({ f: [70, 73] }, skills, ['stake', 'spring'])
    w.run('a', 900, { ability: 1 })
    return { w, z: w.at('a')[1], at: traps(w).map((t) => t.z) }
  }
  let plain = staked()
  assertAlmostEquals(plain.z, 70, 0.1)
  assertEquals(plain.at.length, 1)

  let fence = staked('steady')
  assertAlmostEquals(fence.z, 65, 0.3)
  assertEquals(fence.at.length, 2)
  assertAlmostEquals(fence.at[0], 70, 0.1)
  assertAlmostEquals(fence.at[1], fence.z, 0.3)
  // One Spring bursts both: the foe at the first, another at the second.
  put(fence.w, 'f', 70, 71)
  let e = fence.w.run('a', 700, { ability: 2 })
  assertEquals(hits(e, 'f').length, 1)
  assertEquals(e.filter((x) => x.type == 'burst').length, 2)
})

test('Bait draws the hunt to its stake, but not from out of its reach', () => {
  install({ speed: 4 })
  let drawn = (z: number) => {
    let w = wield({ f: [70, z] }, ['steady', 'deadeye'], ['bait', 'spring'])
    w.run('a', 500, { ability: 1 })
    // Past the creature, so that hunting me leads it away from the bait.
    put(w, 'a', 70, z + 8)
    hunted(w, 'f')
    w.run('a', 1500)
    let near = Math.abs(w.at('f')[1] - 70)
    return [near < 3, hits(w.run('a', 700, { ability: 2 }), 'f').length]
  }
  assertEquals(drawn(76), [true, 1])
  assertEquals(drawn(82), [false, 0])
})

test('Tripwire holds each foe that crosses it, once, and misses one that goes round', () => {
  install({ speed: 4 })
  let w = wield({ f: [70, 75], g: [76, 74] }, RAIN, ['tripwire', 'spring'])
  w.run('a', 500, { ability: 1 })
  put(w, 'a', 70, 60)
  hunted(w, 'f', 'g')
  let held = (eid: string) => w.step('a').mobs.find((m) => m.eid == eid)!.held
  w.run('a', 1500)
  assertEquals([held('f'), held('g')], [true, false])
  assertAlmostEquals(w.at('f')[1], 70, 1.2)
  assertEquals(traps(w).length, 1)
  // The wire took it once: when it is let go, it comes on.
  w.run('a', 2500)
  assertEquals(held('f'), false)
  assert(w.at('f')[1] < 69, `${w.at('f')}`)
})

test('a wire holds a creature another page moves', () => {
  install({ speed: 0.01 })
  let w = world({ a: [71, 70], b: [70, 70] }, { f: [70, 75] }, [], {
    gear: { main: 'bow1' },
    rows: [
      row('xp', { journal: { quest: 'past', step: 'done', at: 1, xp: 3000 } }),
      ...RAIN.map((skill, at) => row(skill, { learned: { skill, at } })),
      row('pair', {
        loadout: {
          weapon: 'bow',
          first: 'tripwire',
          second: 'spring',
          at: 1,
        },
      }),
    ],
  })
  w.step('a')
  w.step('b')
  w.run('b', 500, { ability: 1 })
  put(w, 'f', 70, 70)
  w.step('b')
  let f = w.step('a').mobs.find((m) => m.eid == 'f')!
  assertEquals([f.owner, f.held], ['a', true])
})

test('alone against a pack of its level, a hero with Stake and Spring wins', () => {
  let wolf = (beasts as Bundle[]).find((r) =>
    comp(r, 'beast_design').name == 'Grey wolf'
  )!
  install(comp(wolf, 'combat'))
  // Stake at once, spring when two or the last are on it, and shoot between.
  let w = wield({ f: [70, 78], g: [76, 77], h: [64, 77] }, [], [
    'stake',
    'spring',
  ], 5)
  let f = w.step('a')
  assertEquals([f.sheet.lvl, f.mobs[0].lvl], [5, 5])
  for (let t = 0; t < 60_000 && !f.down; t += 50) {
    let up = f.mobs.filter((m) => !m.down)
    if (!up.length) break
    let on = traps(w)?.[0]
    let caught = on
      ? up.filter((m) => Math.hypot(m.body.x - on.x, m.body.z - on.z) < 3)
      : []
    let act = caught.length >= Math.min(2, up.length) && !f.cool.spring
      ? { ability: 2 }
      : !on && !f.cool.stake
      ? { ability: 1 }
      : { strike: true }
    f = w.step('a', act, 0.05)
    w.wait(50)
  }
  assert(!f.down && f.mobs.every((m) => m.down), `${f.vitals.hp}`)
})
