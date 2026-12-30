// Moves made only of authored effects, played by one or two pages over one
// world: what each does, when it runs out, and which page does it.
import { test } from '@yaks/testing'
import { assert, assertAlmostEquals, assertEquals } from '@std/assert'
import { graph } from '@yaks/graph'
import { admitSchema } from '@yaks/graph/schema'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { type Ability, abilityStats, useAbilities } from './abilities.ts'
import { rows as abilities } from './abilities_fixture.ts'
import { fits } from './ability-design.ts'
import type { Effect } from './ability-effects.ts'
import { useBeasts, useDens } from './beasts.ts'
import { rows as beasts } from './beasts_fixture.ts'
import { comp } from './bundle.ts'
import { seedDesigns } from './designs_fixture.ts'
import { useFigures } from './figure.ts'
import { rows as figures } from './figures_fixture.ts'
import type { Intent } from './input.ts'
import type { Bundle, Net } from './net.ts'
import { type Event, type Frame, game } from './play.ts'
import { flat, type Wall } from './terrain.ts'
import words from './vocab.json' with { type: 'json' }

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

let move = (
  shape: Ability['shape'],
  effects: Effect[],
  more = {},
): Ability => ({
  name: 'Move',
  icon: 'sparkles',
  description: 'A move',
  shape,
  pose: 'swing',
  cool: 1000,
  time: 400,
  effects,
  ...more,
})

// Sword and shield give three slots; each test authors what fills them.
let SLOT = ['cleave', 'lunge', 'block']
let author = (...made: Ability[]) =>
  useAbilities(abilities.map((row) => {
    let a = made[SLOT.indexOf(row.ability_design.kind)]
    let { kind, weapon, slot, offhand } = row.ability_design as Record<
      string,
      unknown
    >
    return a
      ? {
        ...row,
        ability_design: {
          kind,
          ...a,
          ...weapon ? { weapon, slot } : {},
          ...offhand ? { offhand } : {},
        },
      } as Bundle
      : row
  }))

let KIND = 'recipe-beast'
let install = (over = {}) => {
  seedDesigns()
  useDens([])
  useBeasts([...beasts, {
    entity: { eid: KIND },
    beast_design: { name: 'Post' },
    combat: {
      lvl: 1,
      hp: 5000,
      dmg: 3,
      speed: 2,
      reach: 1,
      aggro: 0,
      xp: 1,
      ...over,
    },
  }])
  useFigures([...figures, {
    entity: { eid: 'recipe-figure' },
    figure: { ...figures[0].figure, of: KIND },
  }])
}

type Spots = Record<string, [number, number]>

let open = flat(5)

/** Heroes and creatures by place, on flat ground; a page for each hero. */
let world = (heroes: Spots, foes: Spots, walls: Wall[] = []) => {
  let now = 100_000
  let put = (eid: string, [x, z]: [number, number], more = {}): Bundle => ({
    entity: { eid },
    position: { level: 'mossvale', x, y: 5, z, at: now },
    motion: { yaw: 0, gait: 'idle', vy: 0, vx: 0, vz: 0 },
    ...more,
  })
  let rows = new Map<string, Bundle>([
    ...Object.entries(heroes).map(([eid, at]): [string, Bundle] => [
      eid,
      put(eid, at, { player: {} }),
    ]),
    ...Object.entries(foes).map(([eid, at]): [string, Bundle] => [
      eid,
      put(eid, at),
    ]),
  ])
  let spawned = Object.entries(foes).map(([eid, [x, z]]): Bundle => ({
    entity: { eid },
    spawned: { beast: KIND, lvl: 1, x, z, roam: 0 },
    place: { level: 'mossvale' },
  }))
  let v = walls.length ? flat(5, walls) : open
  let pages = Object.fromEntries(
    Object.keys(heroes).map((hero) => {
      let net = {
        hero,
        client: {
          ent: (eid: string) => rows.get(eid),
          watch: () => ({ value: [] }),
        },
        now: () => now,
        mine: (c: string) =>
          c == 'item'
            ? ['sword1', 'shield1'].map((kind) => ({
              entity: { eid: kind },
              item: { player: hero, kind, n: 1, at: 1 },
            }))
            : c == 'equip'
            ? [['main', 'sword1'], ['off', 'shield1']].map(([slot, item]) => ({
              entity: { eid: slot },
              equip: { player: hero, slot, item, at: 2 },
            }))
            : [],
        who: (eid: string) => ({ name: eid, tint: '', hair: '', skin: '' }),
        falls: () => [],
        spawned: () => spawned,
        spawnFailures: () => [],
        follow: () => {},
        players: () => Object.keys(heroes).map((eid) => rows.get(eid)!),
        settled: () => false,
        keep: () => {},
        tick: () => {},
        // Sent as the wire sends it, so no page shares another's objects.
        move: (bundles: Bundle[]) => {
          for (let b of structuredClone(bundles)) {
            rows.set(b.entity.eid, { ...rows.get(b.entity.eid), ...b })
          }
        },
      } as unknown as Net
      return [hero, game(net)]
    }),
  )
  let step = (who: string, act: Partial<Intent> = {}, dt = 0): Frame =>
    pages[who].frame(v, { ...still, ...act }, 0, dt)!
  return {
    rows,
    step,
    fight: (who: string) => comp(rows.get(who), 'fight'),
    at: (eid: string) => {
      let { x, z } = comp(rows.get(eid), 'position') as { x: number; z: number }
      return [x, z]
    },
    set: (eid: string, more: Record<string, unknown>) =>
      rows.set(eid, { ...rows.get(eid)!, ...more } as Bundle),
    wait: (ms: number) => now += ms,
    now: () => now,
    /** Play on in short frames, gathering what `who` saw happen. */
    run: (who: string, ms: number, act: Partial<Intent> = {}): Event[] => {
      let seen: Event[] = []
      for (let t = 0; t < ms; t += 50) {
        seen.push(...step(who, t ? {} : act, 0.05).events)
        now += 50
      }
      return seen
    },
  }
}

let hits = (events: Event[], eid?: string) =>
  events.filter((e) => e.type == 'hit' && (!eid || e.eid == eid))
let said = (events: Event[]) =>
  events.flatMap((e) => e.type == 'say' ? [e.text] : [])

let trap: Effect = { kind: 'plant', mark: 'trap', ms: 5000 }
let spring = move('path', [
  { kind: 'damage', scale: 1 },
  { kind: 'reclaim', mark: 'trap', radius: 2 },
])
let brace = move('self', [{ kind: 'guard', ms: 600, counter: 2500 }], {
  cool: 1500,
})
let bell = move('ring', [
  { kind: 'damage', scale: 1 },
  { kind: 'bonus', when: 'countered', scale: 3 },
], { far: 3 })

test('the Store admits the new effects and refuses malformed ones', async () => {
  let made = [
    brace,
    bell,
    spring,
    move('self', [{ ...trap, most: 2, lure: 6 } as Effect]),
    move('path', [{ kind: 'dash', metres: 5 }, trap, {
      kind: 'pull',
      metres: 3,
      when: 'bleeding',
    }], { cool: 5000 }),
    move('ally', [{ kind: 'heal', share: .2 }], { cool: 5000 }),
  ]
  let vocab = loadVocab([words])
  let g = graph({ storage: ram(vocab), vocab, plugins: [admitSchema(vocab)] })
  let write = (a: unknown, kind: string) =>
    g.apply([{
      entity: { eid: crypto.randomUUID() },
      ability_design: { kind, ...a as Ability },
    }])
  // The other tests cast every second; a real move waits longer for its power.
  for (let [i, quick] of made.entries()) {
    let a = { ...quick, cool: 8000 }
    assert(fits(a), JSON.stringify(a.effects))
    await write(a, `made${i}`)
  }
  let bad = [
    [{ kind: 'plant', mark: 'cloud', ms: 5000 }],
    [{ kind: 'bonus', when: 'tuesday', scale: 1 }],
    [{ kind: 'pull', metres: 90 }],
    [trap, trap],
  ]
  for (let effects of bad) {
    let refused = false
    try {
      await write({ ...spring, cool: 8000, effects }, 'bad')
    } catch {
      refused = true
    }
    assert(refused, JSON.stringify(effects))
  }
  assertEquals(abilityStats(bell, { blow: 20, max: 100 }), [
    '20 Damage',
    '3 m radius',
    '+60 Damage after a block',
  ])
})

test('a blocked bite charges one cast for all it hits; a miss keeps it, time takes it', () => {
  install()
  author(brace, bell)
  let w = world({ a: [70, 70] }, { f: [70, 71.5], g: [71.5, 70] })
  // Brace, and a bite lands inside the guard, though the frame sees it late.
  let block = () => {
    w.wait(1500)
    w.step('a', { ability: 1 })
    w.set('f', { hunt: { player: 'a', bite: w.now() + 300 } })
    w.step('a')
    w.wait(700)
    return w.step('a').events.some((e) => e.type == 'block')
  }
  let ring = () => {
    let e = w.run('a', 700, { ability: 2 })
    return [hits(e, 'f').length, hits(e, 'g').length]
  }
  assertEquals(ring(), [1, 1])
  assert(block())
  assertEquals(ring(), [2, 2])
  w.wait(1000)
  assertEquals(ring(), [1, 1])

  // Rung with nobody near, it is still there for the next.
  assert(block())
  let [f, g] = [w.rows.get('f')!, w.rows.get('g')!]
  w.set('f', { position: { ...comp(f, 'position'), z: 90 } })
  w.set('g', { position: { ...comp(g, 'position'), z: 90 } })
  assertEquals(hits(w.run('a', 700, { ability: 2 })).length, 0)
  w.set('f', { position: comp(f, 'position') })
  w.set('g', { position: comp(g, 'position') })
  w.wait(320)
  assertEquals(ring(), [2, 2])

  // Left too long, it is gone.
  assert(block())
  w.wait(3000)
  assertEquals(ring(), [1, 1])
})

test('traps strike what stands about them once, are used up, and expire', () => {
  install()
  author(move('self', [{ ...trap, most: 2 } as Effect]), spring)
  let w = world({ a: [70, 70] }, { f: [70, 71] })
  w.run('a', 1100, { ability: 1 })
  w.run('a', 1100, { ability: 1 })
  assertEquals((w.fight('a').anchors as unknown[]).length, 2)
  // From out of a sword's reach, both traps overlapping the one creature.
  w.set('a', { position: { ...comp(w.rows.get('a'), 'position'), z: 60 } })
  assertEquals(hits(w.run('a', 700, { ability: 2 }), 'f').length, 1)
  assertEquals(w.fight('a').anchors, [])
  w.wait(1000)
  assertEquals(said(w.run('a', 100, { ability: 2 })), ['Move: no trap near.'])

  w.run('a', 700, { ability: 1 })
  w.wait(5000)
  assertEquals(hits(w.run('a', 700, { ability: 2 })).length, 0)
})

test('a wall shields a creature from a trap', () => {
  install()
  author(move('self', [trap]), {
    ...spring,
    effects: [
      { kind: 'damage', scale: 1 },
      { kind: 'reclaim', mark: 'trap', radius: 5 },
    ],
  })
  let struck = (walls: Wall[]) => {
    let w = world({ a: [70, 70] }, { f: [70, 74] }, walls)
    w.run('a', 700, { ability: 1 })
    return hits(w.run('a', 700, { ability: 2 })).length
  }
  assertEquals(struck([]), 1)
  assertEquals(struck([{ x: 70, z: 72, r: 0.6, top: 9 }]), 0)
})

test('a slip cuts its way, and the return stops at a wall and cuts no further', () => {
  install()
  let slip = move('path', [
    { kind: 'damage', scale: 1 },
    { kind: 'dash', metres: 6 },
    { kind: 'plant', mark: 'thread', ms: 5000 },
  ])
  let recall = move('path', [
    { kind: 'damage', scale: 1 },
    { kind: 'reclaim', mark: 'thread', return: true },
  ])
  author(slip, recall)
  let w = world({ a: [70, 70] }, { f: [70, 73] })
  assertEquals(hits(w.run('a', 900, { ability: 1 }), 'f').length, 1)
  assertAlmostEquals(w.at('a')[1], 76, 0.3)
  assertEquals(hits(w.run('a', 900, { ability: 2 }), 'f').length, 1)
  assertAlmostEquals(w.at('a')[1], 70, 0.3)

  let shut = world({ a: [70, 70] }, { f: [70, 77] }, [
    { x: 70, z: 73, r: 0.6, top: 9 },
  ])
  assertEquals(hits(shut.run('a', 900, { ability: 1 })).length, 0)
  assert(shut.at('a')[1] < 72.4)
})

test('a decoy draws the hunt until it goes, or its owner falls', () => {
  install()
  author(move('self', [{ ...trap, mark: 'decoy', lure: 8 } as Effect]))
  let start = () => {
    let w = world({ a: [70, 70] }, { f: [70, 74] })
    w.run('a', 500, { ability: 1 })
    // Away from the decoy, on the far side of the creature that hunts me.
    w.set('a', { position: { ...comp(w.rows.get('a'), 'position'), z: 80 } })
    w.set('f', { hunt: { player: 'a', bite: 0 } })
    return w
  }
  let w = start()
  w.run('a', 1000)
  assert(w.at('f')[1] < 73, 'toward the decoy')
  w.wait(5000)
  w.set('f', { hunt: { player: 'a', bite: w.now() } })
  let was = w.at('f')[1]
  w.run('a', 600)
  assert(w.at('f')[1] > was, 'back to the hunt')

  w = start()
  w.set('a', {
    vitals: { hp: 1, max: comp(w.rows.get('a'), 'vitals').max, lvl: 1 },
  })
  w.set('a', { position: { ...comp(w.rows.get('a'), 'position'), z: 75 } })
  w.step('a')
  w.set('f', { hunt: { player: 'a', bite: w.now() + 10 } })
  w.wait(20)
  let f = w.step('a')
  assert(f.down)
  assertEquals(w.fight('a').anchors, [])
})

test('the page that owns a creature moves it, once, across a handoff', () => {
  install({ speed: 0.01 })
  author(move('ring', [{ kind: 'pull', metres: 3 }], { far: 8 }))
  let far = (w: ReturnType<typeof world>, eid: string) =>
    w.set(eid, { position: { ...comp(w.rows.get(eid), 'position'), z: 200 } })
  let z = (w: ReturnType<typeof world>, page: string) =>
    w.step(page).mobs.find((m) => m.eid == 'f')!.body.z
  let pulled = (w: ReturnType<typeof world>) => {
    w.step('a')
    w.step('b')
    w.run('b', 400, { ability: 1 })
  }
  // `a` sorts first, so its page moves the creature; `b` only asks.
  let w = world({ a: [76, 70], b: [70, 70] }, { f: [70, 76] })
  pulled(w)
  assertAlmostEquals(z(w, 'b'), 76, 0.1)
  assertAlmostEquals(z(w, 'a'), 73, 0.1)
  // The creature is put elsewhere and `a` leaves: `b` does not pull it again.
  w.set('f', { position: { ...comp(w.rows.get('f'), 'position'), z: 78 } })
  far(w, 'a')
  z(w, 'b')
  assertAlmostEquals(z(w, 'b'), 78, 0.1)

  // `a` goes before it hears: `b` takes the creature over and does it.
  w = world({ a: [76, 70], b: [70, 70] }, { f: [70, 76] })
  pulled(w)
  w.wait(3600)
  z(w, 'b')
  assertAlmostEquals(z(w, 'b'), 73, 0.1)
})

test('help goes to the ally near, once, on their page; or to myself alone', () => {
  install()
  author(move('ally', [{ kind: 'heal', share: .2 }], { far: 6 }))
  let w = world({ a: [70, 70], b: [72, 70] }, {})
  let max = w.step('b').vitals.max
  w.step('a')
  let low = () => ({ vitals: { hp: 10, max, lvl: 1 } })
  let hp = (eid: string) => comp(w.rows.get(eid), 'vitals').hp
  w.set('a', low())
  w.set('b', low())
  w.step('a', { ability: 1 })
  assertEquals(hp('a'), 10)
  w.step('b')
  w.step('b')
  assertEquals(hp('b'), 10 + Math.round(max * .2))

  // Pointing at my own feet, or with nobody near, it is mine.
  w.wait(1100)
  w.step('a', { ability: 1, point: { x: 70, y: 5, z: 70 } })
  assertEquals(hp('a'), 10 + Math.round(max * .2))
  w.wait(1100)
  w.step('b')
  w.set('b', { position: { ...comp(w.rows.get('b'), 'position'), x: 90 } })
  w.step('a', { ability: 1 })
  assertEquals(hp('a'), 10 + 2 * Math.round(max * .2))
})

test('a bonus asks how the foe stood, and an edit waits for the next cast', () => {
  install()
  let slow = move('ring', [
    { kind: 'debuff', stat: 'speed', share: .2, ms: 4000 },
  ], { far: 3 })
  let reap = move('ring', [
    { kind: 'damage', scale: 1 },
    { kind: 'bonus', when: 'slowed', scale: 1 },
  ], { far: 3 })
  author(slow, reap)
  let w = world({ a: [70, 70] }, { f: [70, 71.5] })
  assertEquals(hits(w.run('a', 700, { ability: 2 })).length, 1)
  w.wait(500)
  w.run('a', 500, { ability: 1 })
  assertEquals(hits(w.run('a', 700, { ability: 2 })).length, 2)

  w.wait(5000)
  w.step('a', { ability: 2 })
  author(slow, { ...reap, effects: [{ kind: 'stun', ms: 500 }] })
  assertEquals(hits(w.run('a', 700)).length, 1)
  w.wait(1000)
  let next = w.run('a', 700, { ability: 2 })
  assertEquals(hits(next).length, 0)
  assert(next.some((e) => e.type == 'held'))
  seedDesigns()
})
