import { equal, ok, test } from '@yaks/testing'
import { seedDesigns } from './designs_fixture.ts'
import { open, still, world } from './fight_fixture.ts'
import { vocabulary } from './net.ts'
import { destinationOf, resumed } from './teleport.ts'
import { vale } from './terrain.ts'
import { arena } from './trial-arena.ts'
import { practice } from './trial-play.ts'
import { cleared, stamp, TRIALS } from './trials.ts'
import type { Bundle } from './net.ts'
import words from './vocab.json' with { type: 'json' }
import core from '../../packages/kernel/vocab.json' with { type: 'json' }
import provenance from '../../packages/provenance/vocab.json' with {
  type: 'json',
}

let vocab = await vocabulary(
  new URL('https://example.test/'),
  () => Promise.resolve(Response.json([words, core, provenance])),
)

let training = () => {
  seedDesigns()
  let field = world({ a: [70, 70] }, {})
  let hero = { ...field.step('a'), rack: true }
  let now = 100_000
  return {
    hero,
    start: (m: Parameters<typeof practice>[4]) =>
      practice(vocab, () => now, open, hero, m),
    tick: () => now += 50,
    saved: () => field.step('a').sheet,
  }
}

let [hammer, bow] = TRIALS

test('time Brace to a bite, answer with Bell, and leave all rewards and equipment alone', () => {
  let t = training()
  let match = { trial: hammer, round: 'first' } as const
  let run = t.start(match)!
  let events = []
  try {
    let f = run.frame(still, Math.PI, 0)
    let braced = false, blocked = false
    for (let i = 0; i < 100 && !run.result; i++) {
      t.tick()
      let bite = f.mobs.some((m) =>
        m.bite >= .07 && m.bite < .25 && m.near <= m.reach
      )
      f = run.frame(
        { ...still, ability: !braced && bite ? 1 : blocked ? 2 : 0 },
        Math.PI,
        .05,
      )
      events.push(...f.events)
      braced ||= f.events.some((e) => e.type == 'ability' && e.id == 'brace')
      blocked ||= f.events.some((e) => e.type == 'block')
    }
    equal(run.result, 'clear')
    ok(events.some((e) => e.type == 'say' && e.text.startsWith('Brace now')))
    ok(events.some((e) => e.type == 'hit' && e.by == 'bell' && e.counter))
    ok(!events.some((e) => ['xp', 'loot', 'spoil'].includes(e.type)))
    equal(f.drops, [])
    equal(t.saved(), t.hero.sheet)
  } finally {
    run.close()
  }
})

test('the first clear lends only the selected skill; mastery unlocks the mixed pack on another weapon', () => {
  let t = training()
  let first = { trial: hammer, round: 'first' } as const
  let borrow = { trial: hammer, round: 'borrow' } as const
  let mixed = { trial: bow, round: 'rematch' } as const
  equal(t.start(borrow), null)
  let mark = (m: typeof first | typeof borrow) =>
    ({
      entity: { eid: crypto.randomUUID() },
      journal: { quest: stamp(m), step: 'done', xp: 0 },
    }) as Bundle
  t.hero.sheet = { ...t.hero.sheet, trials: cleared([mark(first)]) }
  equal(t.start(mixed), null)
  let loan = t.start(borrow)!
  try {
    equal(loan.frame(still, Math.PI, 0).sheet.learned, [hammer.skill])
    for (let i = 0; i < 25; i++) t.tick()
    equal(loan.frame(still, Math.PI, .05).mobs.length, 3)
  } finally {
    loan.close()
  }
  t.hero.sheet = {
    ...t.hero.sheet,
    trials: cleared([mark(first), mark(borrow)]),
  }
  equal(t.start({ ...mixed, trial: hammer }), null)
  let replay = t.start(mixed)!
  try {
    for (let i = 0; i < 30; i++) t.tick()
    let f = replay.frame(still, Math.PI, .05)
    equal(f.sheet.abilities.slice(0, 2), bow.pair)
    equal(new Set(f.mobs.map((m) => m.beast)).size, 2)
    equal(f.mobs.length, 4)
  } finally {
    replay.close()
  }
  equal(t.saved().learned, [])
})

test('by Mossvale’s fire, no house stands between the hero and the camera', () => {
  seedDesigns()
  let v = vale(0.25)
  let at = resumed(v, { ...destinationOf(v, { level: 'mossvale' }), yaw: 0 })!
  for (let round of ['first', 'borrow', 'rematch'] as const) {
    let { x, z, yaw } = arena(v, at, { trial: hammer, round })!.start
    for (let back = 1; back < 10; back++) {
      equal(
        v.buildings(x - back * Math.sin(yaw), z - back * Math.cos(yaw), 0),
        [],
      )
    }
  }
})
