// A page of a disjunction of substring tests, each holding in more texts than
// its index can list as few, walks the rows in order and stops at the page, as
// one such test does (bug af51b685). Gathered as candidates first, every owner
// of every arm was read and tested before the page was cut:
// `(.doc.body~=yak|.doc.body~=graph)&.limit=20` read the box's every body,
// 1 GB in 11 s, where `.doc.body~=graph&.limit=20` answered in 91 ms.
import '../sqlite/sqlitepath.ts'
import { equal, ok, test } from '@yaks/testing'
import { stepping } from '@yaks/sqlite/testing'
import { type Bundle, graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { compile } from '@yaks/sql'
import { parse } from '@yaks/query'
import { storage } from '../sqlite/mod.ts'
import { adopt, indexed, search } from './mod.ts'
import { FEW_TEXTS } from './compile.ts'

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
      compile(parse(q), vocab, { extend: [search(fields, db)] }),
    )
    return { n: rows.length, cost: steps() - before }
  }
}

test('a page of broad substring alternatives grows no faster than one', () => {
  let small = world(FEW_TEXTS + 500), large = world(2 * (FEW_TEXTS + 500))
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
