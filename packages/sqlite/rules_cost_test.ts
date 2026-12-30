// A rule asked of a batch costs what the batch touches, whatever the file
// holds. Each rule here runs over the same batch on a file of ten products and
// on one of three hundred, and must take no more SQLite steps on the larger:
// a statement that copies an overlaid table, or walks one, takes more there. Steps are counted by SQLite (`sqlite3_stmt_status`), since
// a wall clock only says how loaded the machine is.
import './sqlitepath.ts'
import { Database } from './legacy.ts'
import { match, reads } from '@yaks/graph'
import type { Bundle } from '@yaks/graph'
import { type Driver, render, type Row, type Stmt } from '@yaks/sql'
import { equal, ok, test } from '@yaks/testing'
import { storage } from './mod.ts'
import { driver } from './ffi/driver.ts'
import { bindings } from './rules.ts'
import { shop } from './testing.ts'
import { sqlitePath } from './sqlitepath.ts'

let counters = Deno.dlopen(sqlitePath, {
  sqlite3_stmt_status: { parameters: ['pointer', 'i32', 'i32'], result: 'i32' },
})
let VM_STEP = 4

// A file of `size` products, each with a title and a body, all made by p0.
let file = (size: number) => {
  let db = new Database(':memory:'), d = driver(db)
  let s = storage(d, shop)
  s.install()
  s.raise()
  s.tx((tx) =>
    tx.patch(Array.from({ length: size }, (_, i) => ({
      entity: { eid: `p${i}` },
      doc: { title: `t${i}`, body: 'b' },
      product: { price: i, maker: 'p0' },
    })))
  )
  s.tx((tx) =>
    tx.patch(Array.from({ length: size }, (_, i) => ({
      entity: { eid: `prior${i}` },
      review: { stars: 3, product: `p${i}` },
    })))
  )
  // A live store keeps statistics, and they steer SQLite's plans.
  d.query({ t: 'analyze' })
  return { db, d }
}

// The bindings `rule` finds over `batch`, the steps its statements took, and
// the most operations one of them compiled to.
let cost = (size: number, rule: string, batch: Bundle[]) => {
  let { db, d } = file(size)
  let steps = 0, ops = 0
  let counted: Driver = {
    ...d,
    query: (s: Stmt): Row[] => {
      let text = render(s)
      if (!text.sql.includes('__touched')) return d.query(s)
      ops = Math.max(
        ops,
        db.prepare(`explain ${text.sql}`).all(...text.params).length,
      )
      let stmt = db.prepare(text.sql)
      try {
        let rows = stmt.all(...text.params) as Row[]
        steps += counters.symbols.sqlite3_stmt_status(
          stmt.unsafeHandle,
          VM_STEP,
          0,
        )
        return rows
      } finally {
        stmt.finalize()
      }
    },
  }
  let m = match(rule)
  try {
    let [found] = bindings(counted, shop, [m], batch, [
      ...new Set(reads(m, shop)),
    ])
    return { found: found.map((b) => b.entities), steps, ops }
  } finally {
    db.close()
  }
}

let cases: [string, Bundle[], (string | null)[][]][] = [
  // a fresh entity, its doc read twice: a title, and a body it lacks
  ['$d .doc.title=wf, !doc.body', [
    { entity: { eid: 'new' }, doc: { title: 'wf' } },
  ], [['new']]],
  // a patch to a committed row, and a gate
  ['.product.price>5, +!shelf', [
    { entity: { eid: 'p7' }, product: { price: 99 } },
  ], [['p7']]],
  // two patterns anchored together, joined by a reference
  ['$p .product; .review, review.product=$p', [
    { entity: { eid: 'r1' }, review: { stars: 3, product: 'p5' } },
  ], [['p5', 'r1']]],
]

test('a rule asked of a batch costs the batch, whatever the file holds', () => {
  for (let [rule, batch, expected] of cases) {
    let small = cost(10, rule, batch), large = cost(300, rule, batch)
    equal([rule, small.found], [rule, expected])
    equal([rule, large.found], [rule, expected])
    // With statistics SQLite may scan a table of ten rather than seek it, so
    // a smaller file can cost more; a larger one never may.
    ok(
      large.steps <= small.steps,
      `${rule}: ${large.steps} steps on the larger file, ${small.steps} on the smaller`,
    )
  }
})

// A batch that mints entities overlays the spine. SQLite reads a small table
// whole rather than seek it, and once walked every batch row for each of that
// table's rows, for each entity the batch touched: a batch of a few dozen
// read a hundred thousand rows of a store whose table held 22.
test('a batch that mints entities costs no more as a small table it left alone grows', () => {
  let fresh = (eids: string[], comps: Bundle) =>
    eids.map((eid) => ({ ...comps, entity: { eid } }))
  let batches: [string, Bundle[]][] = [
    [
      '.product.price>5 .doc !shelf',
      fresh(
        Array.from({ length: 30 }, (_, i) => `r${i}`),
        { entity: { eid: '' }, review: { stars: 1, product: 'p1' } },
      ),
    ],
    [
      '$d .doc.title=wf, !doc.body',
      fresh(
        Array.from({ length: 30 }, (_, i) => `d${i}`),
        { entity: { eid: '' }, doc: { title: 'wf' } },
      ),
    ],
  ]
  for (let [rule, batch] of batches) {
    let small = cost(10, rule, batch), large = cost(40, rule, batch)
    equal([rule, large.found], [rule, small.found])
    ok(
      large.steps <= small.steps,
      `${rule}: ${large.steps} steps on the larger file, ${small.steps} on the smaller`,
    )
  }
})

test('a rule follows its bound keys before testing the joined entity', () => {
  let rule = '$request .product !shelf; $reply .review.product=$request; ' +
    '$answer .product.maker=$reply (.doc|.shelf)'
  let batch: Bundle[] = [
    { entity: { eid: 'reply' }, review: { stars: 5, product: 'p5' } },
  ]
  for (let answer of [false, true]) {
    let small = cost(10, rule, batch), large = cost(300, rule, batch)
    equal(small.found, answer ? [['p5', 'reply', 'answer']] : [])
    equal(large.found, small.found)
    ok(
      large.steps <= small.steps,
      `joined match took ${large.steps} steps on the larger file, ${small.steps} on the smaller`,
    )
    batch.push({
      entity: { eid: 'answer' },
      product: { price: 1, maker: 'reply' },
      doc: { title: 'answer' },
    })
  }
})

test('a rule seeks each owner in a batch that creates entities', () => {
  let rule = '$request .product !shelf; $reply .review.product=$request; ' +
    '$answer .product.maker=$reply (.doc|.shelf)'
  for (let joined of [false, true]) {
    let run = (size: number) =>
      cost(
        40,
        rule,
        Array.from({ length: size }, (_, i): Bundle[] => [
          { entity: { eid: `fresh${i}` }, doc: { title: 'unrelated' } },
          ...joined
            ? [
              { entity: { eid: `fresh${i}` }, product: { price: 2 } },
              {
                entity: { eid: `newReview${i}` },
                review: { product: `fresh${i}` },
              },
            ]
            : [],
        ]).flat(),
      )
    let small = run(16), large = run(128)
    equal([small.found, large.found], [[], []])
    ok(
      large.steps <= 8 * small.steps,
      `128 batch items took ${large.steps} steps, 16 took ${small.steps}, joined=${joined}`,
    )
  }
})

// A rule's second pass checks each pending component it just added. Testing
// that absence once per owner must not walk the whole batch for every test.
test('a rule checks a pending gate by owner across a batch', () => {
  let run = (size: number) =>
    cost(
      10,
      '$p .product; .review.product=$p +!shelf',
      Array.from({ length: size }, (_, i) => ({
        entity: { eid: `review${i}` },
        review: { product: 'p1', stars: 5 },
        ...i ? { shelf: { aisle: 'a' } } : {},
      })),
    )
  let small = run(16), large = run(128)
  equal(small.found, [['p1', 'review0']])
  equal(large.found, small.found)
  ok(
    large.steps <= 8 * small.steps,
    `128 batch items took ${large.steps} steps, 16 took ${small.steps}`,
  )
})

// Workerd refuses a statement past its operation limit, 25,000 when this was
// written. A rule whose patterns
// all read what the batch overlays once compiled to a copy of itself for each
// way of choosing committed or batch rows across them, past that at four.
test('a rule asked of a batch compiles to a statement that grows with its patterns, not their product', () => {
  for (let n of [2, 4, 6]) {
    let rule = [
      '$p .product',
      ...Array(n - 1).fill('.review, review.product=$p'),
    ]
      .join('; ')
    let batch: Bundle[] = [
      { entity: { eid: 'new' }, product: { price: 1, maker: 'p0' } },
      { entity: { eid: 'r' }, review: { stars: 3, product: 'new' } },
    ]
    let { found, ops } = cost(10, rule, batch)
    equal([n, found], [n, [['new', ...Array(n - 1).fill('r')]]])
    ok(ops < 12_500, `${n} patterns: ${ops} operations`)
  }
})

// A match asked with no batch (a builder's selection, a template) has no key
// to start from, so it starts from a component its pattern requires: a
// store's one character sheet was found by reading all 128,774 of its
// entities (bug 6eff296d).
test('a match asked with no batch costs its component, whatever else the file holds', () => {
  let run = (others: number) => {
    let { db, d } = file(10)
    let steps = 0
    let counted: Driver = {
      ...d,
      query: (s: Stmt): Row[] => {
        let text = render(s)
        let stmt = db.prepare(text.sql)
        try {
          let rows = stmt.all(...text.params) as Row[]
          steps += counters.symbols.sqlite3_stmt_status(
            stmt.unsafeHandle,
            VM_STEP,
            0,
          )
          return rows
        } finally {
          stmt.finalize()
        }
      },
    }
    try {
      let s = storage(d, shop)
      s.tx((tx) =>
        tx.patch(Array.from({ length: others }, (_, i) => ({
          entity: { eid: `other${i}` },
          doc: { title: `o${i}` },
        })))
      )
      let m = match('$s .shelf.aisle=$a')
      s.tx((tx) =>
        tx.patch([{ entity: { eid: 'p3' }, shelf: { aisle: 'north' } }])
      )
      let [found] = bindings(counted, shop, [m], [], [
        ...new Set(reads(m, shop)),
      ])
      return { found: found.map((b) => [b.entities, b.vars]), steps }
    } finally {
      db.close()
    }
  }
  let small = run(10), large = run(1000)
  equal(small.found, [[['p3'], { s: 'p3', a: 'north' }]])
  equal(large.found, small.found)
  ok(
    large.steps <= small.steps,
    `${large.steps} steps beside 1,000 other entities, ${small.steps} beside 10`,
  )
})
