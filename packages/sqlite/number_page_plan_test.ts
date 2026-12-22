// A page of recent documents must not sort their entire numbered history.
import { equal, ok, test } from '@yaks/testing'
import './sqlitepath.ts'
import { Database } from './legacy.ts'
import { loadVocab } from '@yaks/vocab'
import { ID_URI, idKeywords } from '@yaks/id'
import { compile, type Extension, insert, render } from '@yaks/sql'
import { raw } from '../sql/ast.ts'
import { search } from '../fts/compile.ts'
import { semantic } from '../embedding/compile.ts'
import { parse } from '@yaks/query'
import { edgeDoc, traverse } from '@yaks/edge'
import { storage } from './mod.ts'
import { census } from './population.ts'
import { stepping } from './testing.ts'
import { archetypeDoc, archetypes } from '@yaks/archetype'
import { type Bundle, graph } from '@yaks/graph'
import { driver } from './ffi/driver.ts'
import { sqlitePath } from './sqlitepath.ts'

let status = Deno.dlopen(sqlitePath, {
  sqlite3_stmt_status: { parameters: ['pointer', 'i32', 'i32'], result: 'i32' },
})
let vocab = loadVocab([edgeDoc, {
  $defs: {
    entity: {
      component: true,
      properties: { num: { type: 'number', stamped: true } },
    },
    doc: { component: true, properties: { title: { type: 'string' } } },
    hidden: { component: true },
    tombstone: { component: true },
  },
}])
let fixture = (
  n: number,
  recent: boolean,
  bare = 0,
  numbered = n,
  bareNumbered = true,
) => {
  let db = new Database(':memory:'), d = driver(db)
  let store = storage(d, vocab)
  store.install()
  store.raise()
  // The highest numbers were imported first: numbering is not insertion order.
  d.query(insert(
    'entity',
    ...Array.from({ length: 100 }, (_, i) => ({
      id: i + 1,
      eid: `recent-${i}`,
      num: 100_000 - i,
    })),
  ))
  for (let i = 0; i < n; i += 500) {
    let rows = Array.from({ length: Math.min(500, n - i) }, (_, j) => ({
      id: i + j + 101,
      eid: `old-${i + j}`,
      num: i + j < numbered ? i + j : null,
    }))
    d.query(insert('entity', ...rows))
    d.query(insert('doc', ...rows.map((r) => ({ entity: r.id, title: r.eid }))))
  }
  if (recent) {
    d.query(insert(
      'doc',
      ...Array.from({ length: 100 }, (_, i) => ({
        entity: i + 1,
        title: `recent-${i}`,
      })),
    ))
  }
  // Newer entities that are no doc at all, as most of a directory is not mail.
  for (let i = 0; i < bare; i += 500) {
    d.query(insert(
      'entity',
      ...Array.from({ length: Math.min(500, bare - i) }, (_, j) => ({
        id: n + i + j + 101,
        eid: `bare-${i + j}`,
        num: bareNumbered ? 200_000 + i + j : null,
      })),
    ))
  }
  d.query(insert('hidden', { entity: 1 }))
  d.query(insert('tombstone', { entity: 2 }))
  return { db, d, n, recent }
}
let dense = [fixture(100, true), fixture(10_000, true)]
let sparse = fixture(1000, false)
let listing = fixture(100, false, 20_000)
let directory = fixture(631, false, 1200, 104)
let behind = fixture(10_000, false, 1000)
let unnumbered = fixture(10_000, false, 1000, 2000)
let few = fixture(300, false, 50_000, 300, false)
let page = (
  f: ReturnType<typeof fixture>,
  hidden = false,
  hooks: Extension[] = [],
  order = ' .order=-entity.num',
  limit = 13,
) => {
  let q = render(
    compile(
      parse(`.doc${order} .limit=${limit}`),
      vocab,
      {
        census: census(f.d),
        extend: [traverse(vocab), ...hooks],
        visibility: hidden ? { entity: '!hidden' } : undefined,
      },
    ),
  )
  let stmt = f.db.prepare(q.sql)
  try {
    let rows = stmt.all(...q.params) as { eid: string }[]
    return {
      ids: rows.map((r) => r.eid),
      steps: status.symbols.sqlite3_stmt_status(stmt.unsafeHandle, 4, 0),
    }
  } finally {
    stmt.finalize()
  }
}

let observedDense = dense.map((f) => ({ n: f.n, got: page(f) }))
let observedHidden = page(dense[1], true)
let observedSparse = page(sparse)
let observedListing = page(listing, false, [], '', 20_000)
let observedDirectory = page(directory, false, [], '', 250)
let observedIdleHook = page(dense[1], false, [{
  name: 'idle-ranker',
  compile: {},
  order: () => null,
}])
let observedRealHooks = page(dense[1], false, [
  search([]),
  semantic(storage(dense[1].d, vocab).statements, { model: 'test' }),
])
let observedClaimedHook = page(dense[1], false, [{
  name: 'custom-num',
  compile: {},
  order: (field) => field == 'entity.num' ? raw('0 + 0') : null,
}])

test('a numbered recent component page costs its prefix, not its history', () => {
  for (let { n, got } of observedDense) {
    equal(
      got.ids,
      [0, ...Array.from({ length: 12 }, (_, i) => i + 2)]
        .map((i) => `recent-${i}`),
    )
    ok(got.steps < 6000, `${n} historical docs: ${got.steps} VM steps`)
  }
})

test('a page in the default order is the same bounded numbered page', () => {
  for (let f of [...dense, sparse]) {
    let got = page(f, false, [], '')
    equal(got.ids, page(f).ids)
    if (f.recent) ok(got.steps < 6000, `${f.n} historical docs: ${got.steps}`)
  }
})

test('a numbered prefix preserves visibility and tombstones', () => {
  let got = observedHidden
  equal(got.ids, Array.from({ length: 13 }, (_, i) => `recent-${i + 2}`))
  ok(got.steps < 10_000, `${got.steps} VM steps`)
})

test('a numbered page falls back when its recent prefix has too few matches', () => {
  equal(
    observedSparse.ids,
    Array.from({ length: 13 }, (_, i) => `old-${999 - i}`),
  )
})

test('a page far larger than its recent prefix reads the component, not the newest entities', () => {
  equal(observedListing.ids.length, 100)
  equal(observedListing.ids[0], 'old-99')
  ok(observedListing.steps < 10_000, `${observedListing.steps} VM steps`)
})

test('a first page of few owners reads them even when recent entities have other components', () => {
  equal(observedDirectory.ids, [
    ...Array.from({ length: 104 }, (_, i) => `old-${103 - i}`),
    ...Array.from({ length: 146 }, (_, i) => `old-${630 - i}`),
  ])
  ok(observedDirectory.steps < 18_000, `${observedDirectory.steps} VM steps`)
})

// Owners dense among the entities but not among the newest: the platform's
// `updated`, a quarter of its entities, filled too little of the prefix, and
// its page sorted every owner (bug afdb0b0d).
test('a page of dense owners behind the newest entities walks to its page', () => {
  let got = page(behind, false, [], '', 250)
  equal(got.ids, Array.from({ length: 250 }, (_, i) => `old-${9999 - i}`))
  ok(got.steps < 30_000, `${got.steps} VM steps`)
})

// The oldest first reads the same index from its other end: the platform's
// 250 oldest `created` sorted all 921,119 of its owners (bug 9b5413f0).
test('a page of the oldest owners walks the number index from its start', () => {
  let got = page(behind, false, [], ' .order=entity.num .fields=doc.title', 250)
  equal(got.ids, Array.from({ length: 250 }, (_, i) => `old-${i}`))
  ok(got.steps < 30_000, `${got.steps} VM steps`)
})

// Ascending, the entities with no number stand first in the index as one
// tie, which the page breaks newest first: the platform's 250 oldest
// `created` read 757,166 rows to sort that tie (bug 32cc435e).
test('a page of the oldest owners reads the unnumbered newest first', () => {
  let got = page(unnumbered, false, [], ' .order=entity.num', 250)
  equal(got.ids, Array.from({ length: 250 }, (_, i) => `old-${9999 - i}`))
  ok(got.steps < 30_000, `${got.steps} VM steps`)
  got = page(unnumbered, false, [], ' .order[last]=entity.num', 250)
  equal(got.ids, Array.from({ length: 250 }, (_, i) => `old-${i}`))
  ok(got.steps < 30_000, `${got.steps} VM steps`)
})

// The prefix's first entities ascending are every one without a number.
test('a page of the oldest of few owners reads them, not a prefix', () => {
  let got = page(few, false, [], ' .order=entity.num')
  equal(got.ids, Array.from({ length: 13 }, (_, i) => `old-${i}`))
  ok(got.steps < 10_000, `${got.steps} VM steps`)
})

test('unclaimed search order hooks keep a physical numbered page bounded', () => {
  for (let got of [observedIdleHook, observedRealHooks]) {
    equal(got.ids, observedDense[1].got.ids)
    ok(got.steps < 6000, `${got.steps} VM steps`)
  }
})
test('an extension claiming number order retains its own ranking', () => {
  equal(observedClaimedHook.ids, observedDense[1].got.ids)
  ok(
    observedClaimedHook.steps > 6000,
    'claimed order must retain original path',
  )
})

// A component its store's newest entities do not wear, read where the
// catalog names its shapes: on the platform, `__number_prefix` found none of
// it and sorted its whole history, 735,051 rows for 12.
test("a numbered page of a component no recent entity wears reads each shape's newest", () => {
  let shaped = loadVocab([archetypeDoc, {
    $defs: {
      entity: {
        component: true,
        properties: { num: { type: 'number', stamped: true } },
      },
      doc: { component: true, properties: { title: { type: 'string' } } },
      old: { component: true, properties: { x: { type: 'number' } } },
      noise: { component: true, properties: { y: { type: 'number' } } },
    },
  }])
  let { driver, steps } = stepping()
  let s = storage(driver, shaped, { number: true })
  s.install()
  let g = graph({ storage: s, vocab: shaped, plugins: [archetypes()] })
  let batch = (n: number, f: (i: number) => Bundle) =>
    g.apply(Array.from({ length: n }, (_, i) => f(i)))
  batch(600, (i) => ({
    entity: { eid: `old-${i}` },
    old: { x: i },
    ...i % 2 ? { doc: {} } : {},
  }))
  batch(1200, (i) => ({ entity: { eid: `noise-${i}` }, noise: { y: i } }))
  g.apply([{ entity: { eid: 'old-599' }, $delete: true }])
  let before = steps()
  let got = s.rows('.old .limit=12').map((r) => r.eid)
  let spent = steps() - before
  equal(got, Array.from({ length: 12 }, (_, i) => `old-${598 - i}`))
  ok(spent < 5000, `${spent} VM steps`)
})

// The Operator's held series (@yaks/id `held`): its 1,000 newest owners of a
// component, each with its number and letter. Projected as the page was
// selected, or past a quarter of the prefix, the page sorted every belief its
// store held (bug 945f4afd).
test("a projected page of a crowded component reads each shape's newest", () => {
  let lettered = loadVocab([{
    $vocabulary: { 'https://yak.sh/vocab/core': true, [ID_URI]: true },
    $defs: {
      entity: {
        component: true,
        properties: {
          num: { type: 'number', stamped: true },
          prefix: { type: 'string' },
        },
      },
      belief: {
        component: true,
        prefix: 'I',
        properties: { about: { type: 'string' } },
      },
      noise: {
        component: true,
        prefix: 'N',
        properties: { y: { type: 'number' } },
      },
    },
  }], [idKeywords])
  let { driver, steps } = stepping()
  let s = storage(driver, lettered, { number: true })
  s.install()
  let g = graph({ storage: s, vocab: lettered })
  for (let comp of ['belief', 'noise']) {
    g.apply(Array.from({ length: 1100 }, (_, i) => ({
      entity: { eid: `${comp}-${i}` },
      [comp]: comp == 'belief' ? { about: 'x' } : { y: i },
    })))
  }
  // 300 is past a quarter of the prefix, which no longer bounds the shapes.
  for (
    let [limit, fields] of [[100, '&.fields=entity.num,entity.prefix'], [
      300,
      '',
    ]] as const
  ) {
    let before = steps()
    let rows = s.rows(`.belief${fields}&.limit=${limit}`)
    let spent = steps() - before
    equal(
      rows.map((r) => r.eid),
      Array.from({ length: limit }, (_, i) => `belief-${1099 - i}`),
    )
    if (fields) {
      equal([rows[0]['entity.num'], rows[0]['entity.prefix']], [1100, 'I'])
    }
    ok(spent < limit * 50, `${limit}: ${spent} VM steps`)
  }
})

// The oldest first, read off each shape's number index from its start.
test("a page of a component's oldest owners reads each shape's oldest", () => {
  let numbered = loadVocab([archetypeDoc, {
    $vocabulary: { 'https://yak.sh/vocab/core': true, [ID_URI]: true },
    $defs: {
      entity: {
        component: true,
        properties: {
          num: { type: 'number', stamped: true },
          prefix: { type: 'string' },
        },
      },
      old: {
        component: true,
        prefix: 'O',
        properties: { x: { type: 'number' } },
      },
      doc: { component: true, properties: { title: { type: 'string' } } },
    },
  }], [idKeywords])
  let { driver, steps } = stepping()
  let s = storage(driver, numbered, { number: true })
  s.install()
  let g = graph({ storage: s, vocab: numbered, plugins: [archetypes()] })
  g.apply(Array.from({ length: 1200 }, (_, i) => ({
    entity: { eid: `old-${i}` },
    old: { x: i },
    ...i % 2 ? { doc: {} } : {},
  })))
  g.apply([{ entity: { eid: 'old-0' }, $delete: true }])
  let before = steps()
  let got = s.rows('.old .order=entity.num .limit=12').map((r) => r.eid)
  let spent = steps() - before
  equal(got, Array.from({ length: 12 }, (_, i) => `old-${i + 1}`))
  ok(spent < 5000, `${spent} VM steps`)
  // Documents with no number stand first, newest first (bug 32cc435e).
  g.apply(Array.from({ length: 3000 }, (_, i) => ({
    entity: { eid: `bare-${i}` },
    doc: { title: `${i}` },
  })))
  before = steps()
  got = s.rows('.doc .order=entity.num .limit=12').map((r) => r.eid)
  spent = steps() - before
  equal(got, Array.from({ length: 12 }, (_, i) => `bare-${2999 - i}`))
  ok(spent < 5000, `${spent} VM steps`)
})
