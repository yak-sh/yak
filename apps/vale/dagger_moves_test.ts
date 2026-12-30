// The daggers' four moves as they ship, chosen and played: each one's success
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
  said,
  wielding,
} from './fight_fixture.ts'
import { barred, offered, type Pair } from './moves.ts'
import { formOf } from './skills.ts'

let wield = wielding('dagger')
type World = ReturnType<typeof wield>

let put = (w: World, eid: string, x: number, z: number) =>
  w.set(eid, { position: { ...comp(w.rows.get(eid), 'position'), x, z } })
let hunted = (w: World, ...eids: string[]) =>
  eids.forEach((eid) => w.set(eid, { hunt: { player: 'a', bite: 0 } }))
let marks = (w: World) =>
  w.fight('a').anchors as { kind: string; x: number; z: number }[]

test('Slip and Recall are free, deeper skills teach the rest, and the old pair stays', () => {
  seedDesigns()
  assertEquals(offered('dagger'), [
    'flurry',
    'shadowstep',
    'recall',
    'slip',
    'fade',
    'seam',
  ])
  let no = (pair: Pair, ...skills: string[]) =>
    barred('dagger', pair, '', skills)
  assertEquals(no(['slip', 'recall']), '')
  assert(no(['flurry', 'recall']).startsWith('Recall needs Slip'))
  assertEquals(no(['slip', 'seam'], 'keen'), 'Needs Thousand cuts first.')
  assertEquals(no(['slip', 'seam'], 'keen', 'cuts'), '')
  assert(no(['fade', 'seam'], 'nimble', 'cuts').startsWith('Seam needs Slip'))
  // Fade leaves the decoy it trades places with, so it goes beside anything.
  assertEquals(no(['flurry', 'fade'], 'fleet'), 'Needs Nimble first.')
  assertEquals(no(['flurry', 'fade'], 'fleet', 'nimble'), '')

  install()
  let sheet = wield({}, ['fleet', 'keen']).step('a').sheet
  assertEquals(sheet.abilities, ['flurry', 'shadowstep', ''])
  assertEquals([sheet.kit.speed, sheet.kit.force], [0.08, 0.12])
  assertEquals(formOf('flurry', ['fleet']), formOf('flurry', []))
  assertEquals(formOf('shadowstep', ['fleet']), formOf('shadowstep', []))
})

test('Slip cuts through, and Recall cuts back what is on the thread, not beside it', () => {
  install({ speed: 0.01 })
  let recalled = (x: number) => {
    let w = wield({ f: [70, 73] }, [], ['slip', 'recall'])
    assertEquals(hits(w.run('a', 900, { ability: 1 }), 'f').length, 1)
    assertAlmostEquals(w.at('a')[1], 76, 0.3)
    assertEquals(marks(w).map((m) => m.kind), ['thread'])
    put(w, 'f', x, 73)
    let e = w.run('a', 900, { ability: 2 })
    assertAlmostEquals(w.at('a')[1], 70, 0.3)
    assertEquals(marks(w), [])
    return hits(e, 'f').length
  }
  assertEquals(recalled(70), 1)
  assertEquals(recalled(75), 0)

  let w = wield({ f: [70, 73] }, [], ['slip', 'recall'])
  assertEquals(said(w.run('a', 700, { ability: 2 })), [
    'Recall: no thread near.',
  ])
})

test('Slip and Recall say where they run, so their trail can be drawn', () => {
  install({ speed: 0.01 })
  let w = wield({}, [], ['slip', 'recall'])
  let route = (ability: number) => {
    let cast = w.run('a', 900, { ability }).find((e) => e.type == 'ability')
    assert(cast?.type == 'ability' && cast.from && cast.to)
    return [cast.from[2], cast.to[2]]
  }
  let [from, to] = route(1)
  assertAlmostEquals(from, 70, 0.3)
  assertAlmostEquals(to, 76, 0.3)
  let [back, home] = route(2)
  assertAlmostEquals(back, 76, 0.3)
  assertAlmostEquals(home, 70, 0.3)
})

test('Fleet teaches Slip to leave a skin that draws the pack onto the thread', () => {
  install({ speed: 4 })
  let shed = (...skills: string[]) => {
    let w = wield({ f: [70, 73] }, skills, ['slip', 'recall'])
    hunted(w, 'f')
    w.run('a', 900, { ability: 1 })
    put(w, 'a', 70, 84)
    put(w, 'f', 70, 74)
    hunted(w, 'f')
    w.run('a', 1200)
    return w
  }
  assert(shed().at('f')[1] > 75, 'after the hero')
  let w = shed('fleet')
  assert(w.at('f')[1] < 73, 'at the skin')
  assertEquals(hits(w.run('a', 1200, { ability: 2 }), 'f').length, 1)
  // Recall used the skin up, so nothing is left to draw the pack.
  assertEquals(marks(w), [])
})

test('Fade leaves a decoy, then trades places with it; too late, it only leaves another', () => {
  install({ speed: 0.01 })
  let faded = (ms: number) => {
    let w = wield({}, ['fleet', 'nimble'], ['fade', 'flurry'])
    w.run('a', 500, { ability: 1 })
    assertEquals(w.at('a'), [70, 70])
    assertEquals(marks(w).map((m) => m.kind), ['decoy'])
    put(w, 'a', 70, 78)
    w.wait(ms)
    w.run('a', 900, { ability: 1 })
    return [w.at('a')[1], ...marks(w).map((m) => m.z)]
  }
  let [me, decoy, ...more] = faded(5000)
  assertAlmostEquals(me, 70, 0.3)
  assertAlmostEquals(decoy, 78, 0.3)
  assertEquals(more, [])
  let late = faded(13_000)
  assertAlmostEquals(late[0], 78, 0.3)
  assertAlmostEquals(late[1], 78, 0.3)
})

test('a faded decoy draws the hunt from the hero', () => {
  install({ speed: 4 })
  let w = wield({ f: [70, 76] }, ['fleet', 'nimble'], ['fade', 'flurry'])
  w.run('a', 500, { ability: 1 })
  put(w, 'a', 70, 84)
  put(w, 'f', 70, 76)
  hunted(w, 'f')
  w.run('a', 1200)
  assert(w.at('f')[1] < 74, `${w.at('f')}`)
})

test('Seam opens every foe across the thread from where the hero stands, and no other', () => {
  install({ speed: 0.01 })
  let w = wield(
    { f: [70, 72], g: [70, 74], h: [75, 73] },
    ['keen', 'cuts'],
    ['slip', 'seam'],
  )
  w.run('a', 900, { ability: 1 })
  let z = w.at('a')[1]
  let e = w.run('a', 2500, { ability: 2 })
  // The cut, and then the bleeding.
  for (let eid of ['f', 'g']) assert(hits(e, eid).length > 1, eid)
  assertEquals(hits(e, 'h').length, 0)
  assertAlmostEquals(w.at('a')[1], z, 0.3)
  assertEquals(marks(w), [])
})

test('alone against a pack of its level, a hero with Slip and Recall wins', () => {
  installWolves()
  // Slip out as a bite winds up, cut back along the thread from the next, and
  // roll when neither is ready.
  let w = wield(PACK, [], ['slip', 'recall'], 5)
  let left = duel(
    w,
    (f, due) =>
      !due ? 0 : marks(w)?.length && !f.cool.recall ? 2 : !f.cool.slip ? 1 : 0,
  )
  assert(left > 0)
})
