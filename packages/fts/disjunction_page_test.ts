// A page of a disjunction of substring tests, each holding in more texts than
// its index can list as few, walks the rows in order and stops at the page, as
// one such test does (bug af51b685). Gathered as candidates first, every owner
// of every arm was read and tested before the page was cut:
// `(.doc.body~=yak|.doc.body~=graph)&.limit=20` read the box's every body,
// 1 GB in 11 s, where `.doc.body~=graph&.limit=20` answered in 91 ms.
import '../sqlite/sqlitepath.ts'
import { equal, ok, test } from '@yaks/testing'
import { Database, stepping } from '@yaks/sqlite/testing'
import { type Bundle, graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { compile, insert } from '@yaks/sql'
import { parse } from '@yaks/query'
import { driver } from '../sqlite/ffi/driver.ts'
import { storage } from '../sqlite/mod.ts'
import { adopt, indexed, search } from './mod.ts'

let vocab = loadVocab({
  $defs: {
    entity: { component: true, properties: {} },
    doc: {
      component: true,
      properties: {
        title: { type: 'string' },
        body: { type: 'string', search: true, contains: true },
      },
    },
  },
})
let fields = indexed(vocab)

// Few enough texts that a few dozen rows are common.
let FEW = 10

// `n` docs, each holding both needles. Returns a reader of a query: how many
// rows it answers and the VM steps it took.
let world = (n: number) => {
  let { driver, steps } = stepping()
  let db = { ...driver, file: true }
  let store = storage(db, vocab)
  store.install()
  let bundles: Bundle[] = []
  for (let i = 0; i < n; i++) {
    bundles.push({
      entity: { eid: `doc-${i}` },
      doc: { body: `the yak and the graph ${i}` },
    })
  }
  graph({ storage: store, vocab }).apply(bundles)
  adopt(db, fields)
  return (q: string) => {
    let before = steps()
    let rows = db.query(
      compile(parse(q), vocab, {
        extend: [search(fields, db, undefined, FEW)],
      }),
    )
    return { n: rows.length, cost: steps() - before }
  }
}

test('a page of broad substring alternatives grows no faster than one', () => {
  let small = world(30), large = world(300)
  let growth = (q: string) => {
    let a = small(q), b = large(q)
    equal([a.n, b.n], [20, 20], q)
    return b.cost - a.cost
  }
  let one = growth('.doc.body~=graph&.limit=20&.fields=doc.title')
  let either = growth(
    '(.doc.body~=yak|.doc.body~=graph)&.limit=20&.fields=doc.title',
  )
  ok(
    either < 2 * one,
    `one test grew ${one} VM steps with the docs, the disjunction ${either}`,
  )
})

// A store that numbers its entities answers a page newest number first, so the
// page above is two walks, the numbered docs and the rest. Every other doc
// here has a number. Returns a reader of a query: its eids and how many texts
// it tested.
let numbered = (n: number) => {
  let vocab = loadVocab({
    $defs: {
      entity: {
        component: true,
        properties: { num: { type: 'number', stamped: true } },
      },
      doc: {
        component: true,
        properties: { body: { type: 'string', search: true, contains: true } },
      },
    },
  })
  let fields = indexed(vocab)
  let file = new Database(':memory:')
  let db = { ...driver(file), file: true }
  let store = storage(db, vocab)
  store.install()
  store.raise()
  let ids = Array.from({ length: n }, (_, i) => i + 1)
  db.query(insert(
    'entity',
    ...ids.map((id) => ({ id, eid: `doc-${id}`, num: id % 2 ? null : id })),
  ))
  db.query(insert(
    'doc',
    ...ids.map((id) => ({ entity: id, body: `the yak and the graph ${id}` })),
  ))
  adopt(db, fields)
  let tested = 0
  file.function('like', (pattern: string, value: string, _escape: string) => {
    tested++
    return Number(value.toLowerCase().includes(pattern.slice(1, -1)))
  })
  return (q: string) => {
    tested = 0
    let rows = db.query(
      compile(parse(q), vocab, {
        extend: [search(fields, db, undefined, FEW)],
      }),
    )
    return { eids: rows.map((r) => String(r.eid)), tested }
  }
}
let page = numbered(500)

test('a page of broad substring alternatives tests about a page of texts', () => {
  let one = page('.doc.body~=graph&.limit=20')
  let either = page('(.doc.body~=yak|.doc.body~=graph)&.limit=20')
  equal(either.eids, one.eids)
  ok(
    either.tested < 200,
    `${either.tested} texts tested, ${one.tested} for one needle`,
  )
})

// A word beside the disjunction is ranked in every index. Transcript entries
// hold it by the thousand and one of them is a doc, so the entries' index is
// asked for that one, never for each entry holding the word (bug 5ac5ff71).
let entries = (n: number) => {
  let vocab = loadVocab({
    $defs: {
      entity: { component: true, properties: {} },
      entry: { component: true, search: ['content.body'], properties: {} },
      content: { component: true, properties: { body: { type: 'string' } } },
      doc: {
        component: true,
        properties: { body: { type: 'string', search: true, contains: true } },
      },
    },
  })
  let fields = indexed(vocab)
  let { driver, steps } = stepping()
  let db = { ...driver, file: true }
  let store = storage(db, vocab)
  store.install()
  graph({ storage: store, vocab }).apply([
    ...Array.from({ length: FEW + 5 }, (_, i) => ({
      entity: { eid: `doc-${i}` },
      doc: { body: `the yak and the graph ${i}` },
    })),
    ...Array.from({ length: n }, (_, i) => ({
      entity: { eid: `entry-${i}` },
      entry: {},
      content: { body: `a memory ${i}` },
    })),
    {
      entity: { eid: 'both' },
      entry: {},
      content: { body: 'a memory' },
      doc: { body: 'the yak' },
    },
  ])
  adopt(db, fields)
  db.query({ t: 'analyze' })
  return (q: string) => {
    let before = steps()
    let rows = db.query(
      compile(parse(q), vocab, {
        extend: [search(fields, db, undefined, FEW)],
      }),
    )
    return { eids: rows.map((r) => String(r.eid)), cost: steps() - before }
  }
}
let few = entries(50), many = entries(500)

test('a word beside broad substring alternatives ranks only the owners an index can hold', () => {
  let q = '(.doc.body~=yak|.doc.body~=graph) memory&.limit=1'
  let a = few(q), b = many(q)
  equal([a.eids, b.eids], [['both'], ['both']])
  ok(
    b.cost - a.cost < 20_000,
    `${a.cost} VM steps beside 5,000 entries, ${b.cost} beside 10,000`,
  )
})
