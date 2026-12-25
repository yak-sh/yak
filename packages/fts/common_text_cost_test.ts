// A ranked word beside a test of common text reads few texts (bug e0e58d70).
// Each word index asked again whether its owners were among a disjunction's,
// and `(.content.body~=effort max|.doc.body~=effort max)` tested a thousand
// texts over for every index; then every text saying "max" was read to learn
// whether it says "effort", though the substring index knows.
import '../sqlite/sqlitepath.ts'
import { equal, ok, test } from '@yaks/testing'
import { Database } from '@yaks/sqlite/testing'
import { type Bundle, graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { compile } from '@yaks/sql'
import { parse } from '@yaks/query'
import { driver } from '../sqlite/ffi/driver.ts'
import { storage } from '../sqlite/mod.ts'
import { adopt, indexed, search } from './mod.ts'

let body = { type: 'string', search: true, contains: true } as const

// Few enough texts that a dozen rows are common.
let FEW = 10

// More docs and contents saying "effort" than its substring index calls few,
// one of each also saying "max", beside `others` more searched components, one
// row each, and `maxes` docs saying "max" alone. Returns a reader of a query:
// its eids and how many texts it tested.
let world = (others: number, maxes = 0) => {
  let names = Array.from({ length: others }, (_, i) => `other${i}`)
  let vocab = loadVocab({
    $defs: {
      entity: { component: true, properties: {} },
      doc: { component: true, properties: { body } },
      content: { component: true, properties: { body } },
      ...Object.fromEntries(names.map((name) => [name, {
        component: true,
        properties: { name: { type: 'string', search: true } },
      }])),
    },
  })
  let fields = indexed(vocab)
  let file = new Database(':memory:')
  let db = { ...driver(file), file: true }
  let store = storage(db, vocab)
  store.install()
  let bundles: Bundle[] = [
    { entity: { eid: 'doc' }, doc: { body: 'effort at max' } },
    { entity: { eid: 'content' }, content: { body: 'effort at max' } },
    ...names.map((name) => ({
      entity: { eid: name },
      [name]: { name: 'max' },
    })),
    ...Array.from({ length: maxes }, (_, i) => ({
      entity: { eid: `max-${i}` },
      doc: { body: `the max ${i}` },
    })),
  ]
  for (let i = 0; i < FEW + 5; i++) {
    bundles.push(
      { entity: { eid: `doc-${i}` }, doc: { body: `an effort ${i}` } },
      { entity: { eid: `content-${i}` }, content: { body: `an effort ${i}` } },
    )
  }
  graph({ storage: store, vocab }).apply(bundles)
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
    return { eids: rows.map((r) => String(r.eid)).sort(), tested }
  }
}

test('a disjunction of common text is read once, however many indexes rank', () => {
  let q = '(.content.body~=effort max|.doc.body~=effort max) .limit=50'
  let one = world(1)(q), many = world(9)(q)
  equal([one.eids, many.eids], [['content', 'doc'], ['content', 'doc']])
  ok(
    many.tested < one.tested + 5,
    `${one.tested} texts tested with one more index, ${many.tested} with nine`,
  )
})

test('a ranked word reads only the texts the substring index finds', () => {
  let { eids, tested } = world(1, 100)('.doc.body~=effort max .limit=1')
  equal(eids, ['doc'])
  ok(tested < 30, `${tested} texts tested among 100 saying the word alone`)
})

// The ranking tests each text its words find once. The page it fills is read by
// its owners, where it once tested every text holding the word again.
test('a page of words inside a disjunction tests each text once', () => {
  let q = '(.doc.body~=the max|.content.body~=effort max) .limit=5'
  let few = world(1, 10)(q), many = world(1, 40)(q)
  equal([few.eids.length, many.eids.length], [5, 5])
  let more = many.tested - few.tested
  ok(more < 40, `${more} more texts tested for 30 more saying the word`)
})
