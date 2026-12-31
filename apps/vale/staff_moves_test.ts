// The staff's four moves as they ship, chosen and played: each one's success
// and its miss, and a fight won alone.
import { test } from '@yaks/testing'
import { assert, assertAlmostEquals, assertEquals } from '@std/assert'
import { type Anchor, type Area } from './areas.ts'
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

let wield = wielding('staff')
type World = ReturnType<typeof wield>

let FREE: Pair = ['grove', 'cinder']
let AEGIS = ['kindness', 'aegis']
let FLOW = ['focus', 'inferno', 'flow']

let groves = (w: World) => (w.fight('a').anchors ?? []) as Anchor[]
let grounds = (w: World) => (w.fight('a').areas ?? []) as Area[]
let healed = (events: Event[]) => events.filter((e) => e.type == 'heal').length
let walk = (w: World, x: number, z: number) => {
  for (let t = 0; t < 200; t++) {
    let [hx, hz] = w.at('a'), dx = x - hx, dz = z - hz
    let d = Math.hypot(dx, dz)
    if (d < 0.4) return
    // Up the screen is -z.
    w.step('a', { move: [dx / d, -dz / d] }, 0.05)
    w.wait(50)
  }
}
let bite = (w: World, who = 'a') => {
  w.set('f', { hunt: { player: who, bite: w.now() + 50 } })
  return w.run(who, 200)
}

test('Grove and Cinder are free, deeper skills teach the rest, and the old pair stays', () => {
  seedDesigns()
  assertEquals(offered('staff'), [
    'blaze',
    'ward',
    'cinder',
    'grove',
    'shelter',
    'transplant',
  ])
  let no = (pair: Pair, ...skills: string[]) =>
    barred('staff', pair, '', skills)
  assertEquals(no(FREE), '')
  assertEquals(no(['blaze', 'grove']), '')
  assertEquals(no(['blaze', 'cinder']), 'Cinder needs Grove beside it.')
  assertEquals(no(['grove', 'shelter'], 'kindness'), 'Needs Aegis first.')
  assertEquals(no(['grove', 'shelter'], ...AEGIS), '')
  assertEquals(
    no(['ward', 'shelter'], ...AEGIS),
    'Shelter needs Grove beside it.',
  )
  assertEquals(no(['grove', 'transplant'], 'focus'), 'Needs Flow first.')
  assertEquals(no(['grove', 'transplant'], ...FLOW), '')
  assertEquals(
    no(['blaze', 'transplant'], ...FLOW),
    'Transplant needs Grove beside it.',
  )

  install()
  assertEquals(wield({}, ['focus']).step('a').sheet.abilities, [
    'blaze',
    'ward',
    '',
  ])
  for (let id of ['blaze', 'ward']) {
    assertEquals(formOf(id, ['focus']), formOf(id, []))
  }
})

test('Grove heals a hero and a friend inside it, and nobody outside', () => {
  install({ speed: 0.01, dmg: 40 })
  let w = wield({ f: [71, 71] }, [], FREE, 1, { a: [70, 70], b: [72, 70] })
  let inside = (who: string) => {
    w.step(who)
    assert(bite(w, who).some((e) => e.type == 'hurt'))
  }
  inside('a')
  inside('b')
  w.run('a', 1200, { ability: 1 })
  assert(healed(w.run('b', 1200)) > 0)
  assert(healed(w.run('a', 1200)) > 0)

  w = wield({ f: [70, 71.5] }, [], FREE, 1)
  w.run('a', 700, { ability: 1 })
  bite(w)
  walk(w, 70, 62)
  let at = w.at('a')
  assert(Math.hypot(at[0] - 70, at[1] - 70) > 4)
  assertEquals(healed(w.run('a', 1500)), 0)
})

test('Cinder burns what stands in the grove and uses it up; without one, nothing', () => {
  install({ speed: 0.01 })
  let w = wield({ f: [70, 72], g: [72, 70], h: [70, 78] }, [], FREE)
  w.run('a', 700, { ability: 1 })
  assertEquals([groves(w).length, grounds(w).length], [1, 1])
  let e = w.run('a', 700, { ability: 2 })
  assertEquals(['f', 'g', 'h'].map((m) => hits(e, m).length), [1, 1, 0])
  assertEquals([groves(w).length, grounds(w).length], [0, 0])

  w = wield({ f: [70, 72] }, [], FREE)
  e = w.run('a', 700, { ability: 2 })
  assertEquals(said(e), ['Cinder: no grove near.'])
  assertEquals(hits(e).length, 0)
})

test('Transplant brings the grove and roots foes there; those left behind walk free', () => {
  install({ speed: 0.01 })
  let w = wield({ f: [70, 61], g: [70, 72] }, FLOW, ['grove', 'transplant'])
  w.run('a', 700, { ability: 1 })
  let [was] = groves(w), [ground] = grounds(w)
  walk(w, 70, 63)
  let e = w.run('a', 700, { ability: 2 })
  let [x, z] = w.at('a'), [now] = groves(w), [moved] = grounds(w)
  for (let g of [now, moved]) {
    assertAlmostEquals(g.x, x, 0.2)
    assertAlmostEquals(g.z, z, 0.2)
  }
  // The same grove, with only the time it had left.
  assertEquals([now.id, now.until], [was.id, was.until])
  assertEquals([moved.id, moved.until], [ground.id, ground.until])
  let held = (id: string) => w.step('a').mobs.find((m) => m.eid == id)!.held
  assertEquals([!!held('f'), !!held('g')], [true, false], JSON.stringify(e))

  w = wield({}, FLOW, ['grove', 'transplant'])
  assertEquals(said(w.run('a', 700, { ability: 2 })), [
    'Transplant: no grove near.',
  ])
})

test('Shelter turns the grove into a ward for the hero or a friend; without one, none', () => {
  install({ speed: 0.01 })
  let pair: Pair = ['grove', 'shelter']
  let warded = (e: Event[]) => e.some((e) => e.type == 'ward')
  let w = wield({ f: [70, 71.5] }, AEGIS, pair)
  w.run('a', 700, { ability: 1 })
  w.run('a', 700, { ability: 2 })
  assertEquals([groves(w).length, grounds(w).length], [0, 0])
  assert(warded(bite(w)))

  w = wield({ f: [70, 71.5] }, AEGIS, pair)
  assertEquals(said(w.run('a', 700, { ability: 2 })), [
    'Shelter: no grove near.',
  ])
  assert(!warded(bite(w)))

  w = wield({ f: [71, 71] }, AEGIS, pair, 1, { a: [70, 70], b: [72, 70] })
  w.step('b')
  w.run('a', 700, { ability: 1 })
  w.run('a', 700, { ability: 2 })
  w.run('b', 100)
  assert(warded(bite(w, 'b')))
})

test('Focus teaches Grove to slow the foes inside it', () => {
  install({ speed: 0.01 })
  let slowed = (...skills: string[]) => {
    let w = wield({ f: [70, 72], h: [70, 78] }, skills, FREE)
    w.run('a', 1500, { ability: 1 })
    return ['f', 'h'].map((id) =>
      w.step('a').mobs.find((m) => m.eid == id)!.statuses
        .some((s) => s.kind == 'debuff' && s.stat == 'speed')
    )
  }
  assertEquals(slowed('focus'), [true, false])
  assertEquals(slowed(), [false, false])
})

test('alone against a pack of its level, a hero with Grove and Cinder wins', () => {
  installWolves()
  // Grow it as they close, and burn it once two stand in it.
  let left = duel(wield(PACK, [], FREE, 5), (f, due, up) => {
    let near = up.filter((m) => m.near < 3.5).length
    return due
      ? 0
      : near && !f.cool.grove
      ? 1
      : near >= Math.min(2, up.length) && f.cool.grove && !f.cool.cinder
      ? 2
      : 0
  })
  assert(left > 0)
})
