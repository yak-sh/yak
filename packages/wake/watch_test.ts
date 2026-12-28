// A wake that watches a query fires only when its rows changed: each look is
// a tick, and a tick that finds nothing new moves the wake on unfired.

import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { HOUR, store, T0, woken } from './testing.ts'
import { tick } from './tick.ts'
import { bounded, look, ROWS, SOON, stir } from './watch.ts'
import { parse, windowOf } from '@yaks/query'
import { CallError } from '@yaks/tools/errors'

let iso = (t: number) => new Date(t).toISOString()
let g = woken(store())
await g.apply([{ entity: { eid: 'fern' }, plant: { name: 'fern' } }])
let { seen } = await look({}, await g.read('.plant'))
await g.apply([{
  entity: { eid: 'w' },
  wake: { at: iso(T0), every: '1h' },
  watch: { query: '.plant', seen },
}])

// Each step: a write (or none), then a tick an hour on.
let steps: [string, Bundle[]][] = [
  ['nothing new', []],
  ['a plant arrives', [{ entity: { eid: 'ivy' }, plant: { name: 'ivy' } }]],
  ['nothing new again', []],
  ['a plant changes', [{ entity: { eid: 'fern' }, plant: { name: 'Fern' } }]],
  ['a plant leaves', [{ entity: { eid: 'ivy' }, $delete: true }]],
]
let seenAt: [string, boolean, string, string][] = []
for (let [i, [name, write]] of steps.entries()) {
  if (write.length) await g.apply(write)
  let { fired } = await tick(g, T0 + i * HOUR)
  let [w] = await g.get(['w'])
  let changes = String((w.watch as { changes?: string }).changes ?? '')
  seenAt.push([
    name,
    fired.length == 1,
    changes.split('\n')[0],
    (w.wake as { at: string }).at,
  ])
}

test('a watching wake fires only for a change, and says what changed', () => {
  let at = (h: number) => iso(T0 + h * HOUR)
  equal(seenAt, [
    ['nothing new', false, '', at(1)],
    ['a plant arrives', true, 'What changed (1 new):', at(2)],
    ['nothing new again', false, 'What changed (1 new):', at(3)],
    ['a plant changes', true, 'What changed (1 changed):', at(4)],
    ['a plant leaves', true, 'What changed (1 gone):', at(5)],
  ])
})

test('a report separates who changed a row from the evidence, without guessing at absent stamps', async () => {
  let row = {
    entity: { eid: 'fern' },
    plant: { name: 'Fern' },
    created: { by: 'ada' },
    updated: { by: 'bob' },
  }
  let before = await look({}, [{ ...row, plant: { name: 'fern' } }])
  let { seen, changes } = await look(before.seen, [row])
  equal(changes.includes('"createdBy":"ada","lastChangedBy":"bob"'), true)
  equal(
    (await look(seen, [])).changes.includes('"lastChangedBy":"unknown"'),
    true,
  )
})

test('a host reads what a wake watches its own way', async () => {
  let h = woken(store())
  await h.apply([{
    entity: { eid: 'w' },
    wake: { at: iso(T0) },
    watch: { query: '.elsewhere' },
  }])
  let asked: string[] = []
  let { fired } = await tick(h, T0, {
    watching: (_, w) => (asked.push(w.query), [{ entity: { eid: 'far' } }]),
  })
  equal([asked.map((q) => windowOf(parse(q)).limit), fired.length], [[ROWS], 1])
})

test('a commit stirs a resting watch to look a beat later, once a burst', async () => {
  let h = woken(store())
  await h.apply([
    {
      entity: { eid: 'mine' },
      wake: {},
      watch: { query: '.plant', local: true },
    },
    { entity: { eid: 'far' }, wake: {}, watch: { query: '.plant' } },
  ])
  let at = async () =>
    (await h.get(['mine', 'far'])).map((b) =>
      (b.wake as { at?: string }).at ?? null
    )
  let near = (w: Bundle) => !(w.watch as { local?: boolean } | undefined)?.local
  let first = await stir(h, T0, { which: near })
  let again = await stir(h, T0 + 1000, { which: near })
  equal([first, again, await at()], [
    T0 + SOON,
    T0 + SOON,
    [null, iso(T0 + SOON)],
  ])
  // It looks, finds nothing new, and rests again with no `at`.
  await tick(h, T0 + SOON)
  equal(await at(), [null, null])
})

test('a look refused for its own sake fires once with why, and an outage stays due', async () => {
  let h = woken(store())
  await h.apply([
    {
      entity: { eid: 'gone' },
      wake: { at: iso(T0) },
      watch: { query: '.in=a/b' },
    },
    {
      entity: { eid: 'down' },
      wake: { at: iso(T0) },
      watch: { query: '.in=a/c' },
    },
  ])
  let { fired, refused } = await tick(h, T0, {
    watching: (_, w) => {
      throw w.query.startsWith('.in=a/b')
        ? new CallError('missing', 'no app a/b')
        : new CallError('unavailable', 'try later')
    },
  })
  let [gone, down] = await h.get(['gone', 'down'])
  equal([
    fired.map((b) => b.entity.eid),
    refused.map((r) => r.wake.entity.eid),
    (gone.watch as { changes?: string }).changes,
    (gone.wake as { at?: string }).at ?? null,
    (down.wake as { at?: string }).at,
  ], [
    ['gone'],
    ['down'],
    'The watched query was refused: no app a/b',
    null,
    iso(T0),
  ])
})

test('a look refused again for the same reason fires nothing, however often a commit stirs it', async () => {
  let h = woken(store())
  await h.apply([{
    entity: { eid: 'w' },
    wake: {},
    watch: { query: '.in=a/b' },
  }])
  // Each step: whether the app answers, then a stir and the look after it.
  let fired: boolean[] = []
  let t = T0
  for (let there of [false, false, false, true, true, false]) {
    await stir(h, t)
    t += SOON
    let ticked = await tick(h, t, {
      watching: () => {
        if (!there) throw new CallError('missing', 'no app a/b')
        return [{ entity: { eid: 'p' } }]
      },
    })
    fired.push(ticked.fired.length == 1)
  }
  equal(fired, [true, false, false, true, false, true])
})

test('a watch reads its query at most ROWS rows, keeping a smaller limit', () => {
  let limitOf = (query: string) =>
    windowOf(parse(bounded({ query }).query)).limit
  equal(
    [
      limitOf('.plant'),
      limitOf('.plant&.limit=5'),
      limitOf('.plant&.limit=5000'),
    ],
    [ROWS, 5, ROWS],
  )
})
