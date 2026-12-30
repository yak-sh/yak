// The axe's four moves as they ship, chosen and played: each one's success and
// its miss, and a fight won alone.
import { test } from '@yaks/testing'
import { assert, assertAlmostEquals, assertEquals } from '@std/assert'
import { comp } from './bundle.ts'
import { seedDesigns } from './designs_fixture.ts'
import {
  duel,
  hits,
  install,
  installWolves,
  PACK,
  said,
  wielding,
} from './fight_fixture.ts'
import { barred, offered, type Pair } from './moves.ts'
import type { Event } from './play.ts'
import { formOf } from './skills.ts'

let wield = wielding('axe')
type World = ReturnType<typeof wield>

let FREE: Pair = ['split', 'crook']
let BUTCHER = ['heft', 'butcher']
let CYCLONE = [...BUTCHER, 'cyclone']

/** How far a creature stands from the hero, moved or not. */
let off = (w: World, eid: string) =>
  w.step('a').mobs.find((m) => m.eid == eid)!.near
let healed = (events: Event[]) =>
  events.reduce((n, e) => e.type == 'heal' ? n + e.n : n, 0)
/** A bite, so there is health to give back. */
let hurt = (w: World) => {
  w.step('a')
  w.set('f', { hunt: { player: 'a', bite: w.now() + 50 } })
  assert(w.run('a', 200).some((e) => e.type == 'hurt'))
}

test('Crook and Split are free, deeper skills teach the rest, and the old pair stays', () => {
  seedDesigns()
  assertEquals(offered('axe'), [
    'whirl',
    'rend',
    'crook',
    'split',
    'harvest',
    'scatter',
  ])
  let no = (pair: Pair, ...skills: string[]) => barred('axe', pair, '', skills)
  assertEquals(no(FREE), '')
  assertEquals(no(['rend', 'crook']), '')
  assertEquals(no(['whirl', 'crook']), 'Crook needs Rend or Split beside it.')
  assertEquals(no(['split', 'harvest'], 'heft'), "Needs Butcher's cut first.")
  assertEquals(no(['split', 'harvest'], ...BUTCHER), '')
  assertEquals(
    no(['whirl', 'harvest'], ...BUTCHER),
    'Harvest needs Rend or Split beside it.',
  )
  assertEquals(no(['whirl', 'scatter'], ...BUTCHER), 'Needs Cyclone first.')
  assertEquals(no(['whirl', 'scatter'], ...CYCLONE), '')

  install()
  let sheet = wield({}, ['brawn']).step('a').sheet
  assertEquals(sheet.abilities, ['whirl', 'rend', ''])
  assert(sheet.max > wield({}).step('a').sheet.max)
  for (let id of ['whirl', 'rend']) {
    assertEquals(formOf(id, ['brawn']), formOf(id, []))
  }
})

test('Split bleeds a foe and those beside it; with none in reach, nothing', () => {
  install({ speed: 0.01 })
  let w = wield({ f: [70, 71.8], g: [71.8, 72.5], h: [70, 78] }, [], FREE)
  let e = w.run('a', 5000, { ability: 1 })
  // The cut, and then four beats of bleeding.
  assertEquals(['f', 'g', 'h'].map((m) => hits(e, m).length), [5, 5, 0])

  w = wield({ h: [70, 78] }, [], FREE)
  assertEquals(said(w.run('a', 700, { ability: 1 })), [
    'Split: nothing in reach.',
  ])
})

test('Crook drags in what bleeds, and leaves the rest where it stands', () => {
  install({ speed: 0.01 })
  let w = wield({ f: [70, 71.8], g: [71.8, 72.5], h: [70, 64] }, [], FREE)
  w.run('a', 1000, { ability: 1 })
  // They back off, still bleeding.
  for (let [eid, x] of [['f', 67], ['g', 73]] as const) {
    let p = { ...comp(w.rows.get(eid), 'position'), x, z: 75.5, at: w.now() }
    w.set(eid, { position: p })
  }
  assert(off(w, 'f') > 5 && off(w, 'g') > 5)
  w.run('a', 700, { ability: 2 })
  assert(off(w, 'f') < 2.5 && off(w, 'g') < 2.5)
  assertAlmostEquals(off(w, 'h'), 6, 0.2)

  // Too late: the wounds have closed.
  w = wield({ f: [70, 71.8] }, [], FREE)
  w.run('a', 5500, { ability: 1 })
  w.set('f', {
    position: { ...comp(w.rows.get('f'), 'position'), z: 76, at: w.now() },
  })
  assertEquals(hits(w.run('a', 700, { ability: 2 })).length, 0)
  assertAlmostEquals(off(w, 'f'), 6, 0.2)
})

test('Brawn teaches Crook to ward the hero as the herd arrives', () => {
  install({ speed: 0.01 })
  let warded = (...skills: string[]) => {
    let w = wield({ f: [70, 71.5] }, skills, FREE)
    w.run('a', 700, { ability: 2 })
    w.set('f', { hunt: { player: 'a', bite: w.now() + 50 } })
    return w.run('a', 200).some((e) => e.type == 'ward')
  }
  assert(warded('brawn'))
  assert(!warded())
})

test('Harvest ends the bleeding and heals for each foe; unwounded, only cuts', () => {
  install({ speed: 0.01, dmg: 40 })
  let reap = (split: boolean) => {
    let w = wield({ f: [70, 71.5], g: [71.8, 71.5] }, BUTCHER, [
      'split',
      'harvest',
    ])
    hurt(w)
    if (split) w.run('a', 700, { ability: 1 })
    let e = w.run('a', 700, { ability: 2 })
    let after = w.run('a', 4500)
    return { health: healed(e), cuts: hits(e).length, after: hits(after) }
  }
  let full = reap(true), dry = reap(false)
  assert(full.health > 0, `${full.health}`)
  assertEquals(full.after.length, 0)
  assertEquals([dry.health, dry.cuts], [0, 2])
})

test('Scatter drives the survivors apart; those out of its sweep stay', () => {
  install({ speed: 0.01 })
  let w = wield({ f: [70, 71.8], g: [71.8, 70], h: [70, 64.5] }, CYCLONE, [
    'split',
    'scatter',
  ])
  let e = w.run('a', 700, { ability: 2 })
  assertEquals(['f', 'g', 'h'].map((m) => hits(e, m).length), [1, 1, 0])
  assert(off(w, 'f') > 6 && off(w, 'g') > 6)
  assertAlmostEquals(off(w, 'h'), 5.5, 0.2)
})

test('alone against a pack of its level, a hero with Split and Crook wins', () => {
  installWolves()
  // Open them once two are close, haul back any that bleed out of reach, and
  // roll from bites.
  let left = duel(wield(PACK, [], FREE, 5), (f, due, up) => {
    let near = up.filter((m) => m.near < 3).length
    return due
      ? 0
      : near >= Math.min(2, up.length) && !f.cool.split
      ? 1
      : f.cool.split && up.length > near && !f.cool.crook
      ? 2
      : 0
  })
  assert(left > 0)
})
