// The sword's four moves as they ship, chosen and played: each one's success
// and its miss, and a fight won alone.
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
  wielding,
} from './fight_fixture.ts'
import { barred, offered, type Pair } from './moves.ts'
import type { Event } from './play.ts'
import { formOf } from './skills.ts'

let wield = wielding('sword')
type World = ReturnType<typeof wield>

let FREE: Pair = ['escort', 'intercept']
let CHARGE = ['keen', 'sweep', 'charge']
let saw = (events: Event[], type: Event['type']) =>
  events.some((e) => e.type == type)
let put = (w: World, eid: string, x: number, z: number) =>
  w.set(eid, { position: { ...comp(w.rows.get(eid), 'position'), x, z } })
let marks = (w: World) =>
  w.fight('a').anchors as { kind: string; x: number; z: number }[]
/** Slot `ability`, with `f`'s bite on `player` due `ms` later. */
let meet = (w: World, ability: number, ms: number, player = 'a') => {
  w.step('a')
  w.set('f', { hunt: { player, bite: w.now() + ms } })
  return w.run('a', ms + 150, { ability })
}

test('Escort and Intercept are free, deeper skills teach the rest, and the old pair stays', () => {
  seedDesigns()
  assertEquals(offered('sword'), [
    'cleave',
    'lunge',
    'escort',
    'intercept',
    'reprisal',
    'standard',
  ])
  let no = (pair: Pair, ...skills: string[]) =>
    barred('sword', pair, '', skills)
  assertEquals(no(FREE), '')
  // Escort runs to a friend, or ahead, so it needs no banner beside it.
  assertEquals(no(['cleave', 'escort']), '')
  assertEquals(no(['escort', 'standard'], 'keen'), 'Needs Wide sweep first.')
  assertEquals(no(['escort', 'standard'], 'keen', 'sweep'), '')
  assertEquals(no(['intercept', 'reprisal'], 'keen'), 'Needs Charge first.')
  assertEquals(no(['intercept', 'reprisal'], ...CHARGE), '')
  assertEquals(
    no(['lunge', 'reprisal'], ...CHARGE),
    'Reprisal needs Intercept beside it.',
  )

  install()
  let sheet = wield({}, ['keen']).step('a').sheet
  assertEquals(sheet.abilities, ['cleave', 'lunge', ''])
  assertEquals(sheet.kit.force, 0.12)
  for (let id of ['cleave', 'lunge']) {
    assertEquals(formOf(id, ['keen']), formOf(id, []))
  }
})

test('Escort runs to a friend and wards them; one too far off, it runs ahead', () => {
  install()
  let escort = (x: number) => {
    let w = wield({}, [], FREE, 1, { a: [70, 70], b: [x, 70] })
    w.step('b')
    let e = w.run('a', 900, { ability: 1 })
    w.run('b', 100)
    return { at: w.at('a'), mine: e, aid: w.fight('a').aid as unknown[] }
  }
  let near = escort(77)
  assertAlmostEquals(near.at[0], 76, 0.3)
  assertAlmostEquals(near.at[1], 70, 0.3)
  assertEquals(near.aid.length, 1)
  let far = escort(90)
  assertAlmostEquals(far.at[0], 70, 0.3)
  assertAlmostEquals(far.at[1], 79, 0.3)
  assertEquals(far.aid.length, 0)
})

test('Escort alone wards the hero', () => {
  install({ speed: 0.01 })
  let w = wield({ f: [70, 78] }, [], FREE)
  w.run('a', 700, { ability: 1 })
  w.set('f', { hunt: { player: 'a', bite: w.now() + 50 } })
  assert(saw(w.run('a', 200), 'ward'))
})

test('Intercept turns a bite from me; too soon, it lands', () => {
  install({ speed: 0.01 })
  let met = (ms: number) => {
    let e = meet(wield({ f: [70, 71.5] }, [], FREE), 2, ms)
    return [saw(e, 'block'), saw(e, 'hurt')]
  }
  assertEquals(met(300), [true, false])
  assertEquals(met(700), [false, true])
})

test('Intercept turns a bite from a friend beside me, and not from one further off', () => {
  install({ speed: 0.01 })
  let met = (x: number) => {
    let w = wield({ f: [x, 71.5] }, [], FREE, 1, { a: [70, 70], b: [x, 70] })
    w.step('b')
    w.step('a')
    w.set('f', { hunt: { player: 'b', bite: w.now() + 300 } })
    w.step('a', { ability: 2 })
    let e = w.run('b', 500)
    return [saw(e, 'block'), saw(e, 'hurt')]
  }
  assertEquals(met(72), [true, false])
  assertEquals(met(75), [false, true])
})

test('Intercept beside a friend still guards me', () => {
  install({ speed: 0.01 })
  let w = wield({ f: [70, 71.5] }, [], FREE, 1, { a: [70, 70], b: [72, 70] })
  w.step('b')
  assert(saw(meet(w, 2, 300), 'block'))
})

test('Keen edge teaches Intercept to plant a banner Escort runs back to', () => {
  install()
  let back = (...skills: string[]) => {
    let w = wield({}, skills, FREE)
    w.run('a', 500, { ability: 2 })
    let left = marks(w).map((m) => m.kind)
    put(w, 'a', 70, 77)
    w.run('a', 900, { ability: 1 })
    // Running to it leaves it standing.
    assertEquals(marks(w).map((m) => m.kind), left)
    return w.at('a')[1]
  }
  assertAlmostEquals(back('keen'), 70, 0.3)
  assertAlmostEquals(back(), 86, 0.3)
})

test('Standard strengthens whoever stands by the banner, until it falls', () => {
  install()
  let w = wield({}, ['keen', 'sweep'], ['escort', 'standard'])
  let strong = () =>
    (w.fight('a').statuses as { kind: string; stat?: string }[])
      .some((s) => s.kind == 'buff' && s.stat == 'damage')
  w.run('a', 2500, { ability: 2 })
  assertEquals(marks(w).map((m) => m.kind), ['banner'])
  assert(strong())
  put(w, 'a', 70, 78)
  w.run('a', 2500)
  assert(!strong(), 'away from it')
  w.run('a', 2500, { ability: 1 })
  assertAlmostEquals(w.at('a')[1], 70, 0.3)
  assert(strong(), 'back at it')
  w.wait(12_000)
  w.run('a', 200)
  assertEquals(marks(w), [])
  assert(!strong(), 'fallen')
})

test('Reprisal lunges with a blocked blow behind it, and plainly without', () => {
  install({ speed: 0.01 })
  let struck = (ms: number) => {
    let w = wield({ f: [70, 71.5], g: [70, 76] }, CHARGE, [
      'intercept',
      'reprisal',
    ])
    meet(w, 1, ms)
    // The biter is out of the way, so the lunge is at the one beyond.
    put(w, 'f', 70, 60)
    let e = w.run('a', 900, { ability: 2 })
    assert(w.at('a')[1] > 73, `${w.at('a')}`)
    return hits(e, 'g').length
  }
  assertEquals(struck(300), 2)
  assertEquals(struck(700), 1)
})

test('alone against a pack of its level, a hero with Escort and Intercept wins', () => {
  installWolves()
  // As a bite comes, intercept it, or else run out with Escort, or else roll.
  let left = duel(
    wield(PACK, [], FREE, 5),
    (f, due) => !due ? 0 : !f.cool.intercept ? 2 : !f.cool.escort ? 1 : 0,
  )
  assert(left > 0)
})
