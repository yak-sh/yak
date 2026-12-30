// Ground pulses use current occupants and a game's own effect payload.
import { equal, test } from '@yaks/testing'
import {
  type Anchor,
  anchored,
  anchors,
  areas,
  following,
  lureOf,
  planted,
  pulse,
  received,
  reclaimed,
  within,
} from './areas.ts'

test('ground area hits current occupants, not original targets', () => {
  let a = planted(
    {
      kind: 'area',
      ms: 4000,
      radius: 3,
      effects: [{ kind: 'chill', share: .4 }],
    },
    'caster',
    'mossvale',
    'Blaze',
    { x: 0, y: 0, z: 0 },
    0,
    { power: 20, element: 'fire' },
  )
  equal(a.power, 20)
  equal(a.effects, [{ kind: 'chill', share: .4 }])
  equal(areas([a, {}, null]), [a])
  let occupants = [{ id: 'edge', x: 3, z: 0 }, { id: 'outside', x: 3.1, z: 0 }]
  equal(occupants.filter((m) => within(a, m)).map((m) => m.id), ['edge'])
  occupants[0].x = 4
  occupants[1].x = 2
  equal(occupants.filter((m) => within(a, m)).map((m) => m.id), ['outside'])
  equal(pulse(a, 999), false)
  equal(pulse(a, 2500), true)
  equal(following(a, 2500), 3000)
  equal(pulse({ ...a, next: 3000 }, 2500), false)
  equal(pulse(a, 4001), false)
  // An allied page observes the same pulse even after the caster advances.
  equal(received({ ...a, next: 3000 }, 2500), 2000)
  equal(received({ ...a, next: 3000 }, 2600), 2000)
  equal(received(a, 4500), 0)
})

let stake = (id: string, from: number, more: Partial<Anchor> = {}): Anchor => ({
  id,
  owner: 'ana',
  life: 0,
  level: 'pass',
  kind: 'stake',
  x: 0,
  y: 0,
  z: 0,
  from,
  until: from + 1000,
  ...more,
})
let ana = { owner: 'ana', life: 0, level: 'pass', kind: 'stake' }
let ids = (as: Anchor[]) => as.map((a) => a.id)

test('an owner keeps the newest anchors of a kind, and evicts nobody else', () => {
  let bo = stake('bo', 0, { owner: 'bo' })
  let thread = stake('thread', 0, { kind: 'thread' })
  let held = [bo, thread, stake('a', 1), stake('b', 2)]
  equal(ids(anchored(held, stake('c', 3), 2)), ['bo', 'thread', 'b', 'c'])
  equal(ids(anchored(held, stake('c', 3), 9)), ['bo', 'thread', 'a', 'b', 'c'])
  equal(ids(anchored(held, stake('b', 2), 2)), ['bo', 'thread', 'a', 'b'])
  equal(ids(anchored(held, stake('c', 3), 0)), ['bo', 'thread'])
  equal(ids(anchored(held, stake('c', 3, { life: 1 }), 2)), [
    'bo',
    'thread',
    'c',
  ])
  equal(ids(anchored(held, stake('c', 1001), 3)), ['bo', 'thread', 'b', 'c'])
})

test('only the owner uses its anchors, once, in the same life and level', () => {
  let held = [stake('b', 2), stake('bo', 0, { owner: 'bo' }), stake('a', 1)]
  let first = reclaimed(held, ana, 500)
  equal(ids(first.used), ['a', 'b'])
  equal(ids(first.held), ['bo'])
  equal(reclaimed(first.held, ana, 500), { held: first.held, used: [] })
  for (
    let other of [{ owner: 'cy' }, { life: 1 }, { level: 'cave' }, {
      kind: 'thread',
    }]
  ) equal(reclaimed(held, { ...ana, ...other }, 500), { held, used: [] })
})

test('an anchor stands from its planting until its expiry', () => {
  let held = [stake('a', 100)]
  let used = (now: number) => reclaimed(held, ana, now).used.length
  equal([99, 100, 1099, 1100].map(used), [0, 1, 1, 0])
})

test('the nearest reachable decoy lures, whoever planted it', () => {
  let decoys = [
    stake('far', 0, { x: 4 }),
    stake('tie-b', 0, { x: 2 }),
    stake('tie-a', 0, { x: -2, owner: 'bo' }),
    stake('cave', 0, { level: 'cave' }),
  ]
  let mob = { x: 0, z: 0, level: 'pass' }
  let lured = (radius: number, now = 0, open = (_: Anchor) => true) =>
    lureOf(decoys, mob, radius, now, open)?.id
  equal(lured(5), 'tie-a')
  equal(lured(5, 0, (a) => a.x > 0), 'tie-b')
  equal(lured(1.9), undefined)
  equal(lured(5, 1000), undefined)
})

test('saved anchors decode without the malformed ones', () => {
  let a = stake('a', 0)
  equal(anchors([a, null, {}, { ...a, x: NaN }, { ...a, owner: 1 }]), [a])
  equal(anchors('no'), [])
})
