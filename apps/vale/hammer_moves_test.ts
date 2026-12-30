// The hammer's four moves as they ship, chosen and played: each one's success
// and its miss, and a fight won alone.
import { test } from '@yaks/testing'
import { assert, assertAlmostEquals, assertEquals } from '@std/assert'
import { rows as beasts } from './beasts_fixture.ts'
import { comp } from './bundle.ts'
import { seedDesigns } from './designs_fixture.ts'
import { hits, install, said, type Spots, world } from './fight_fixture.ts'
import { barred, offered, type Pair } from './moves.ts'
import type { Bundle } from './net.ts'
import type { Event } from './play.ts'
import { formOf } from './skills.ts'

let row = (eid: string, more: Record<string, unknown>) =>
  ({ entity: { eid }, ...more }) as Bundle

/** A level 5 hero with a hammer at [70, 70], who knows `skills` and chose
 * `pair`, among creatures of level `lvl`. */
let wield = (foes: Spots, skills: string[] = [], pair?: Pair, lvl = 1) =>
  world({ a: [70, 70] }, foes, [], {
    gear: { main: 'hammer1' },
    lvl,
    rows: [
      row('xp', { journal: { quest: 'past', step: 'done', at: 1, xp: 3000 } }),
      ...skills.map((skill, at) => row(skill, { learned: { skill, at } })),
      ...pair
        ? [row('pair', {
          loadout: { weapon: 'hammer', first: pair[0], second: pair[1], at: 1 },
        })]
        : [],
    ],
  })
type World = ReturnType<typeof wield>

let saw = (events: Event[], type: Event['type']) =>
  events.some((e) => e.type == type)

/** Brace, with `f`'s bite due `ms` later. */
let brace = (w: World, ms: number) => {
  w.step('a')
  w.set('f', { hunt: { player: 'a', bite: w.now() + ms } })
  return w.run('a', Math.max(500, ms + 100), { ability: 1 })
}
/** Where a creature stands, moved or not. */
let spot = (w: World, eid: string) => {
  let { x, z } = w.step('a').mobs.find((m) => m.eid == eid)!.body
  return [x, z]
}
let MOMENTUM = ['heft', 'aftershock', 'momentum']

test('Brace and Bell are free, deeper skills teach the rest, and the old pair stays', () => {
  seedDesigns()
  assertEquals(offered('hammer'), [
    'quake',
    'crush',
    'bell',
    'brace',
    'hook',
    'rebound',
  ])
  let no = (pair: Pair, ...skills: string[]) =>
    barred('hammer', pair, '', skills)
  assertEquals(no(['brace', 'bell']), '')
  assertEquals(no(['quake', 'bell']), 'Bell needs Brace beside it.')
  assertEquals(no(['quake', 'hook'], 'heft'), 'Needs Aftershock first.')
  assertEquals(no(['quake', 'hook'], 'heft', 'aftershock'), '')
  assertEquals(no(['brace', 'rebound']), 'Needs Momentum first.')
  assertEquals(no(['brace', 'rebound'], ...MOMENTUM), '')
  assertEquals(
    no(['crush', 'rebound'], ...MOMENTUM),
    'Rebound needs Brace beside it.',
  )

  install()
  let sheet = wield({}, MOMENTUM).step('a').sheet
  assertEquals(sheet.abilities, ['quake', 'crush', ''])
  assertEquals(sheet.kit.force, 0.12)
  assertEquals(formOf('crush', ['heft']), formOf('crush', []))
})

test('Bell gives back a bite Brace caught, and only that', () => {
  install({ speed: 0.01 })
  let ring = (due: number) => {
    let w = wield({ f: [70, 71.5], g: [71.8, 70] }, [], ['brace', 'bell'])
    let braced = brace(w, due), rung = w.run('a', 600, { ability: 2 })
    return [
      saw(braced, 'block'),
      saw(braced, 'hurt'),
      hits(rung, 'f').length,
      hits(rung, 'g').length,
    ]
  }
  assertEquals(ring(400), [true, false, 2, 2])
  // Braced too soon: the bite lands, and the bell rings plain.
  assertEquals(ring(900), [false, true, 1, 1])
})

test('Heft teaches Brace to drag in the foes around', () => {
  install({ speed: 0.01 })
  let braced = (...skills: string[]) => {
    let w = wield({ f: [70, 71.5], g: [70, 65], h: [70, 78] }, skills, [
      'brace',
      'bell',
    ])
    let block = saw(brace(w, 100), 'block')
    let [g, h] = [spot(w, 'g')[1], spot(w, 'h')[1]]
    return { w, block, g, h }
  }
  let plain = braced(), drawn = braced('heft')
  assert(plain.block && drawn.block)
  assertAlmostEquals(plain.g, 65, 0.1)
  assert(drawn.g > 68, `${drawn.g}`)
  assertAlmostEquals(drawn.h, 78, 0.1)
  // Now the bell reaches it, and the block's great blow is still to come.
  let rung = drawn.w.run('a', 600, { ability: 2 })
  assertEquals(hits(rung, 'g').length, 2)
  assert(hits(rung).some((e) => e.type == 'hit' && e.great))
  assertEquals(hits(plain.w.run('a', 600, { ability: 2 }), 'g').length, 0)
})

test('Hook drags the one foe it is aimed at; past its reach, nothing', () => {
  install({ speed: 0.01 })
  let skills = ['heft', 'aftershock'], pair: Pair = ['quake', 'hook']
  let w = wield({ f: [70, 76], g: [72, 77] }, skills, pair)
  let e = w.run('a', 700, { ability: 2 })
  assertEquals([hits(e, 'f').length, hits(e, 'g').length], [1, 0])
  assert(spot(w, 'f')[1] < 72)
  assertAlmostEquals(spot(w, 'g')[1], 77, 0.1)

  w = wield({ f: [70, 80] }, skills, pair)
  assertEquals(said(w.run('a', 700, { ability: 2 })), [
    'Hook: nothing in reach.',
  ])
  assertAlmostEquals(spot(w, 'f')[1], 80, 0.1)
})

test('Rebound throws attackers back after a block, and only strikes without', () => {
  install({ speed: 0.01 })
  let thrown = (due: number) => {
    let w = wield({ f: [70, 71.5], g: [71.8, 70] }, MOMENTUM, [
      'brace',
      'rebound',
    ])
    brace(w, due)
    let e = w.run('a', 600, { ability: 2 })
    assert(hits(e, 'f').length && hits(e, 'g').length)
    return [spot(w, 'f')[1] - 70, spot(w, 'g')[0] - 70]
  }
  let [f, g] = thrown(400)
  assert(f > 5 && g > 5, `${f} ${g}`)
  let [a, b] = thrown(900)
  assert(a < 3 && b < 3, `${a} ${b}`)
})

test('alone against a pack of its level, a hero with Brace and Bell wins', () => {
  let wolf = (beasts as Bundle[]).find((r) =>
    comp(r, 'beast_design').name == 'Grey wolf'
  )!
  install(comp(wolf, 'combat'))
  /** Health left, bracing as a bite comes and ringing once one is blocked;
   * plain blows between. */
  let fight = () => {
    let w = wield({ f: [70, 74], g: [74, 70], h: [66, 70] }, [], [
      'brace',
      'bell',
    ], 5)
    let f = w.step('a'), blocked = false
    assertEquals([f.sheet.lvl, f.mobs[0].lvl], [5, 5])
    for (let t = 0; t < 60_000 && !f.down; t += 50) {
      if (f.mobs.every((m) => m.down)) return f.vitals.hp / f.vitals.max
      let due = ['f', 'g', 'h'].map((eid) =>
        Number(comp(w.rows.get(eid), 'hunt').bite ?? 0) - w.now()
      ).some((ms) => ms > 0 && ms <= 400)
      let act = blocked && !f.cool.bell
        ? { ability: 2 }
        : due && !f.cool.brace
        ? { ability: 1 }
        : f.cool.brace
        ? { strike: true }
        : {}
      if (act.ability == 2) blocked = false
      f = w.step('a', act, 0.05)
      if (saw(f.events, 'block')) blocked = true
      w.wait(50)
    }
    return 0
  }
  let left = fight()
  assert(left > 0, `${left}`)
})
