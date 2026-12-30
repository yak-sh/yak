// The daggers' four moves as they ship, chosen and played: each one's success
// and its miss, and a fight won alone.
import { test } from '@yaks/testing'
import { assert, assertAlmostEquals, assertEquals } from '@std/assert'
import { rows as beasts } from './beasts_fixture.ts'
import { comp } from './bundle.ts'
import { seedDesigns } from './designs_fixture.ts'
import { hits, install, said, type Spots, world } from './fight_fixture.ts'
import { barred, offered, type Pair } from './moves.ts'
import type { Intent } from './input.ts'
import type { Bundle } from './net.ts'
import { formOf } from './skills.ts'

let row = (eid: string, more: Record<string, unknown>) =>
  ({ entity: { eid }, ...more }) as Bundle

/** A level 5 hero with a dagger at [70, 70], facing +z, who knows `skills` and
 * chose `pair`, among creatures of level `lvl`. */
let wield = (foes: Spots, skills: string[] = [], pair?: Pair, lvl = 1) =>
  world({ a: [70, 70] }, foes, [], {
    gear: { main: 'dagger1' },
    lvl,
    rows: [
      row('xp', { journal: { quest: 'past', step: 'done', at: 1, xp: 3000 } }),
      ...skills.map((skill, at) => row(skill, { learned: { skill, at } })),
      ...pair
        ? [row('pair', {
          loadout: { weapon: 'dagger', first: pair[0], second: pair[1], at: 1 },
        })]
        : [],
    ],
  })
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
  let wolf = (beasts as Bundle[]).find((r) =>
    comp(r, 'beast_design').name == 'Grey wolf'
  )!
  install(comp(wolf, 'combat'))
  // Slip out as a bite winds up, cut back along the thread from the next, and
  // roll when neither is ready.
  let w = wield({ f: [70, 78], g: [76, 77], h: [64, 77] }, [], [
    'slip',
    'recall',
  ], 5)
  let f = w.step('a')
  assertEquals([f.sheet.lvl, f.mobs[0].lvl], [5, 5])
  let felled = new Set<string>()
  for (let t = 0; t < 60_000 && !f.down && felled.size < 3; t += 50) {
    let up = f.mobs.filter((m) => !m.down)
    let due = up.some((m) => m.bite > 0.15 && m.bite < 0.4 && m.near < 3.5)
    let act: Partial<Intent> = { strike: true }
    if (due && marks(w)?.length && !f.cool.recall) act = { ability: 2 }
    else if (due && !f.cool.slip) act = { ability: 1 }
    else if (due) {
      // Away from them all, the nearest most; up the screen is -z.
      let [x, z] = w.at('a'), dx = 0, dz = 0
      for (let m of up) {
        dx += (x - m.body.x) / m.near ** 2
        dz += (z - m.body.z) / m.near ** 2
      }
      let far = Math.hypot(dx, dz) || 1
      act = { move: [dx / far, -dz / far], faceMove: true, dodge: true }
    }
    f = w.step('a', act, 0.05)
    w.wait(50)
    for (let m of f.mobs) if (m.down) felled.add(m.eid)
  }
  assert(!f.down)
  assertEquals(felled.size, 3)
})
