// Choosing the two main moves: what a weapon offers, what a move waits on, and
// a pair kept by its weapon through swaps, a reload and a respec.
import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { type Ability, useAbilities } from './abilities.ts'
import { rows as abilities } from './abilities_fixture.ts'
import type { Effect } from './ability-effects.ts'
import { seedDesigns } from './designs_fixture.ts'
import { withDom } from './dom_fixture.ts'
import { kitOf } from './gear.ts'
import type { Intent } from './input.ts'
import { barred, movesOf, offered } from './moves.ts'
import type { Bundle, Net } from './net.ts'
import { pack } from './pack.ts'
import { game } from './play.ts'
import { flat, hearthOf } from './terrain.ts'

let move = (
  kind: string,
  name: string,
  shape: Ability['shape'],
  effects: Effect[],
  more = {},
) => ({
  entity: { eid: kind },
  ability_design: {
    kind,
    name,
    icon: 'sparkles',
    description: 'A move',
    weapon: 'sword',
    shape,
    pose: 'swing',
    cool: 9000,
    time: 400,
    effects,
    ...more,
  },
} as unknown as Bundle)

// Every weapon's first pair, and a sword offering four more: one sets a trap,
// one needs it, one needs a counter, and one a skill teaches.
let author = () => {
  seedDesigns()
  useAbilities([
    ...abilities.filter((row) =>
      'slot' in row.ability_design || 'offhand' in row.ability_design
    ).map((row) =>
      row.ability_design.kind == 'block'
        ? {
          ...row,
          ability_design: {
            ...row.ability_design,
            effects: [{ kind: 'guard', ms: 600, counter: 2000 }],
          },
        } as unknown as Bundle
        : row as Bundle
    ),
    move('stake', 'Stake', 'self', [{ kind: 'plant', mark: 'trap', ms: 5000 }]),
    move('spring', 'Spring', 'path', [
      { kind: 'damage', scale: 1 },
      { kind: 'reclaim', mark: 'trap', radius: 2 },
    ]),
    move('riposte', 'Riposte', 'ring', [
      { kind: 'damage', scale: 1 },
      { kind: 'bonus', when: 'countered', scale: 1 },
    ], { far: 2 }),
    move('taught', 'Taught', 'self', [{ kind: 'heal', share: 0.1 }], {
      skill: 'heft',
    }),
  ])
}

test('a weapon offers its first pair, then free moves, then taught ones', () => {
  author()
  assertEquals(offered('sword'), [
    'cleave',
    'lunge',
    'riposte',
    'spring',
    'stake',
    'taught',
  ])
  assertEquals(offered('bow'), ['volley', 'pin'])
})

test('a finisher needs the move that sets it up, from either hand', () => {
  author()
  assertEquals(
    barred('sword', ['cleave', 'spring'], '', []),
    'Spring needs Stake beside it.',
  )
  assertEquals(barred('sword', ['stake', 'spring'], '', []), '')
  assertEquals(
    barred('sword', ['cleave', 'riposte'], '', []),
    'Riposte needs a move that readies a counter beside it.',
  )
  assertEquals(barred('sword', ['cleave', 'riposte'], 'block', []), '')
  assertEquals(
    barred('sword', ['cleave', 'taught'], '', []),
    'Needs Heft first.',
  )
  assertEquals(barred('sword', ['cleave', 'taught'], '', ['heft']), '')
})

test('the newest pair for the weapon counts while it can be used', () => {
  author()
  let h = (kind: string) => ({ eid: kind, kind, n: 1 })
  let rows = [
    { weapon: 'sword', pair: ['cleave', 'riposte'], at: 3 },
    { weapon: 'sword', pair: ['lunge', 'stake'], at: 1 },
    { weapon: 'bow', pair: ['pin', 'volley'], at: 2 },
  ] as Parameters<typeof movesOf>[1]
  let shield = { main: h('sword1'), off: h('shield1') }
  assertEquals(movesOf(shield, rows, []), ['cleave', 'riposte', 'block'])
  assertEquals(movesOf({ main: h('sword1') }, rows, []), [
    'cleave',
    'lunge',
    '',
  ])
  assertEquals(movesOf({ main: h('bow1') }, rows, []), ['pin', 'volley', ''])
  assertEquals(movesOf({}, rows, []), ['haymaker', '', ''])
})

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

// One hero over rows that outlive the page, so `page()` again is a reload.
let hero = (at: [number, number]) => {
  let now = 100_000
  let kept: Bundle[] = [
    ...['sword1', 'bow1'].map((kind) => ({
      entity: { eid: kind },
      item: { owner: 'me', kind, n: 1, at: 1 },
    })),
    {
      entity: { eid: 'e' },
      equip: { player: 'me', slot: 'main', item: 'sword1', at: 1 },
    },
  ] as unknown as Bundle[]
  let body: Bundle = {
    entity: { eid: 'me' },
    player: {},
    position: { level: 'mossvale', x: at[0], y: 5, z: at[1], at: now },
    motion: { yaw: 0, gait: 'idle', vy: 0, vx: 0, vz: 0 },
  } as unknown as Bundle
  let cache = new Map<string, Bundle[]>()
  let net = {
    hero: 'me',
    client: {
      ent: (eid: string) => eid == 'me' ? body : undefined,
      watch: () => ({ value: [] }),
    },
    now: () => now,
    mine: (c: string) => {
      // As the store's watches do, the same rows until one of theirs changes.
      let rows = kept.filter((b) => c in b), had = cache.get(c)
      if (had?.length == rows.length) return had
      cache.set(c, rows)
      return rows
    },
    who: () => ({ name: 'Wren', tint: '', hair: '', skin: '' }),
    falls: () => [],
    spawned: () => [],
    spawnFailures: () => [],
    follow: () => {},
    players: () => [body],
    settled: () => false,
    keep: (b: Bundle) => kept.push(b),
    tick: () => {},
    move: (bundles: Bundle[]) => {
      for (let b of structuredClone(bundles)) {
        if (b.entity.eid == 'me') body = { ...body, ...b }
      }
    },
  } as unknown as Net
  let ground = flat(5)
  let page = () => {
    let g = game(net)
    let step = (act: Partial<Intent> = {}) =>
      g.frame(ground, { ...still, ...act }, 0, 0)!
    step()
    return { ...g, step, bar: () => step().sheet.abilities }
  }
  return { page, wait: (ms: number) => now += ms }
}

test('a pair stays with its weapon through swaps, a reload and a respec', () => {
  author()
  let h = hero(hearthOf('mossvale')!), g = h.page()
  assert(g.step().rack)
  let choose = (slot: number, id: string) => {
    h.wait(10)
    g.choose(slot, id)
    return g.bar()
  }
  assertEquals(choose(2, 'spring'), ['cleave', 'lunge', ''])
  assertEquals(choose(2, 'taught'), ['cleave', 'lunge', ''])
  assertEquals(choose(1, 'stake'), ['stake', 'lunge', ''])
  assertEquals(choose(2, 'spring'), ['stake', 'spring', ''])
  // Taking the stake away would leave Spring with nothing to use.
  assertEquals(choose(1, 'cleave'), ['stake', 'spring', ''])
  assertEquals(choose(1, 'spring'), ['spring', 'stake', ''])

  h.wait(10)
  g.wear('main', 'bow1')
  assertEquals(g.bar(), ['volley', 'pin', ''])
  h.wait(10)
  g.wear('main', 'sword1')
  assertEquals(g.bar(), ['spring', 'stake', ''])
  assertEquals(h.page().bar(), ['spring', 'stake', ''])

  h.wait(10)
  g.learn('heft')
  assertEquals(choose(1, 'taught'), ['taught', 'stake', ''])
  h.wait(10)
  g.respec()
  assertEquals(g.bar(), ['cleave', 'lunge', ''])
  h.wait(10)
  g.learn('heft')
  assertEquals(g.bar(), ['taught', 'stake', ''])
  seedDesigns()
})

test('a move put away and brought back is still cooling', () => {
  author()
  let h = hero(hearthOf('mossvale')!), g = h.page()
  g.choose(1, 'stake')
  g.step({ ability: 1 })
  assertEquals(g.step().cool.stake, 9000)
  h.wait(1000)
  g.choose(1, 'cleave')
  assertEquals(g.step().cool.stake, undefined)
  h.wait(1000)
  g.choose(1, 'stake')
  assertEquals(g.step().cool.stake, 7000)
  seedDesigns()
})

test('away from a fire the pair stays as it is', () => {
  author()
  let [x, z] = hearthOf('mossvale')!
  let g = hero([x + 60, z]).page()
  assertEquals(g.step().rack, false)
  g.choose(1, 'stake')
  assertEquals(g.bar(), ['cleave', 'lunge', ''])
  seedDesigns()
})

test('the weapon in hand shows its moves, what each waits on, and by the fire a choice', () =>
  withDom((_, body) => {
    author()
    let actions: unknown[] = []
    let sword = { eid: 'sword', kind: 'sword1', n: 1 }
    let sheet = {
      worn: { main: sword },
      bag: [sword],
      lvl: 1,
      learned: [],
      loadouts: [],
      kit: kitOf({ main: sword }),
      name: 'Wren',
      xp: 0,
      max: 100,
      firsts: [],
      abilities: ['cleave', 'lunge', ''],
      points: 0,
      quests: [],
      unpinned: new Set<string>(),
    }
    let view = pack({ body, open: true, show() {}, close() {}, toggle() {} }, {
      wear() {},
      take() {},
      choose: (...args) => actions.push(args),
    })
    let tile = (id: string) => body.querySelector(`.Tile[data-move=${id}]`)!
    let words = (id: string) =>
      [...tile(id).querySelectorAll('.Tile_Sub-negative')].map((n) =>
        n.textContent
      )
    let buttons = (
      id: string,
    ) => [...tile(id).querySelectorAll<HTMLElement>('[data-do=choose]')]
    view.show({ sheet, rack: true })
    body.querySelector<HTMLElement>('[data-pick="worn:main"]')!.click()
    view.show({ sheet, rack: true })
    assertEquals(words('spring'), ['Spring needs Stake beside it.'])
    assertEquals(words('taught'), ['Needs Heft first.'])
    assertEquals([buttons('spring'), buttons('taught')], [[], []])
    assertEquals(tile('cleave').querySelector('.Keycap')?.textContent, '1')
    assertEquals(buttons('stake').length, 2)
    buttons('stake')[1].click()
    assertEquals(actions, [[2, 'stake']])
    // Away from the fire the same moves show, with nothing to choose.
    view.show({ sheet, rack: false })
    assertEquals(words('taught'), ['Needs Heft first.'])
    assertEquals(body.querySelector('[data-do=choose]'), null)
    seedDesigns()
  }))
