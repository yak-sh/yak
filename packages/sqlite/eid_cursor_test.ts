// Identity pages take the shorter road to their owners, as the store's counted
// populations size them: a walk of the entity's EID index when the component
// is dense, its own rows when it is sparse or when the store keeps no counts.
import { equal, ok, test } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { storage } from './mod.ts'
import { stepping } from './testing.ts'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { archetypeDoc } from '@yaks/archetype'
import type { ReadOpts } from '@yaks/graph'

let vocab = loadVocab([kernelDoc, archetypeDoc, {
  $defs: {
    session: { component: true, type: 'object', properties: {} },
    hidden: { component: true, type: 'object', properties: {} },
  },
}], [kernelKeywords])

let eid = (i: number) =>
  `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`
// A store of `n` entities, every `every`th wearing session and every other
// session hidden too, and what a query costs it in VM steps.
let fixture = (
  n: number,
  every: number,
  counts: 'eager' | 'lazy' = 'eager',
) => {
  let { driver, steps } = stepping()
  let store = storage(driver, vocab, { counts })
  store.install()
  store.tx((tx) =>
    tx.patch(
      Array.from({ length: n }, (_, i) => ({
        entity: { eid: eid(i) },
        ...i % every ? {} : { session: {} },
        ...i % every == 0 && (i / every) % 2 ? { hidden: {} } : {},
      })),
    )
  )
  let page = (q: string, opts?: ReadOpts) =>
    store.rows(`.session ${q} .fields=entity.eid`, opts)
  let cost = (q: string, opts?: ReadOpts) => {
    let before = steps()
    let rows = page(q, opts)
    return { eids: rows.map((r) => r.eid), steps: steps() - before }
  }
  return { page, cost, store }
}

let dense = fixture(500, 1)
let first = dense.cost(`.order=entity.eid .limit=2 .after=${eid(400)}`)

test('EID cursor pages over a dense component walk its owners without sorting them', () => {
  equal(first.eids, [eid(401), eid(402)])
  ok(
    first.steps < 1000,
    `${first.steps} VM instructions for two EID cursor rows`,
  )
})
let eids = (f: typeof dense, q: string) => f.page(q).map((r) => r.eid)
let visible = eids(
  dense,
  `!hidden .order=entity.eid .limit=2 .after=${eid(400)}`,
)
let reverse = eids(dense, `.order=-entity.eid .limit=2 .after=${eid(400)}`)
let uncounted = fixture(500, 1, 'lazy')
let driven = [
  `.order=entity.eid .limit=2 .after=${eid(400)}`,
  `!hidden .order=entity.eid .limit=2 .after=${eid(400)}`,
  `.order=-entity.eid .limit=2 .after=${eid(400)}`,
].map((q) => eids(uncounted, q))

test('EID cursor pages retain absence and reverse ordering, on either road', () => {
  equal(visible, [eid(402), eid(404)])
  equal(reverse, [eid(399), eid(398)])
  equal(driven, [first.eids, visible, reverse])
})

// 40 sessions among 2,000 entities: a page that never fills walked the whole
// index, and a sparse page reads its 40 owners instead.
let sparse = fixture(2000, 50)
let all = sparse.cost('.order=entity.eid .limit=100')
let after = sparse.cost(`.order=entity.eid .limit=3 .after=${eid(950)}`)

test('EID cursor pages over a sparse component read its owners, not every entity', () => {
  equal(all.eids.length, 40)
  equal(after.eids, [eid(1000), eid(1050), eid(1100)])
  ok(all.steps < 2500, `${all.steps} VM instructions for 40 sparse owners`)
  ok(after.steps < 1500, `${after.steps} VM instructions for a sparse page`)
})
let sparseVisible = eids(
  sparse,
  `!hidden .order=entity.eid .limit=2 .after=${eid(950)}`,
)
let sparseReverse = eids(
  sparse,
  `.order=-entity.eid .limit=2 .after=${eid(1000)}`,
)

test('sparse EID cursor pages retain absence and reverse ordering', () => {
  equal(sparseVisible, [eid(1000), eid(1100)])
  equal(sparseReverse, [eid(950), eid(900)])
})

// The box's receipt policy scopes every read, including its cursor's anchor.
// A hidden, deleted or missing anchor starts at the first visible row.
let scoped: ReadOpts = { visibility: { entity: '!hidden' } }
dense.store.tx((tx) => tx.remove([{ eid: eid(300) }]))
let scopedPages: [string, string, string[]][] = [
  ['first', '.order=entity.eid', [eid(0), eid(2)]],
  ['forward', `.order=entity.eid .after=${eid(400)}`, [eid(402), eid(404)]],
  ['reverse', `.order=-entity.eid .after=${eid(400)}`, [eid(398), eid(396)]],
  ['hidden anchor', `.order=entity.eid .after=${eid(401)}`, [eid(0), eid(2)]],
  ['deleted anchor', `.order=entity.eid .after=${eid(300)}`, [eid(0), eid(2)]],
  ['missing anchor', `.order=entity.eid .after=${eid(600)}`, [eid(0), eid(2)]],
  [
    'missing anchor in reverse',
    `.order=-entity.eid .after=${eid(600)}`,
    [eid(498), eid(496)],
  ],
]
for (let [name, q, expected] of scopedPages) {
  let read = dense.cost(`${q} .limit=2`, scoped)
  test(`scoped EID pages seek the index: ${name}`, () => {
    equal(read.eids, expected)
    ok(
      read.steps < 3000,
      `${read.steps} VM instructions for two scoped EID rows`,
    )
  })
}
