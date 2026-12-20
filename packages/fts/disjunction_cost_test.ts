// A word beside a disjunction of substring tests is searched only among the
// owners the disjunction keeps, however many entries hold the word (bug
// af51b685). A typo's `&amp;` split a filter off the disjunction into one bare
// word, which ran over every entry holding its words. The disjunction keeps 28
// owners, more than a few, so a range over their ids would read every row
// between the first and the last. The cost must not depend on the entries.
import '../sqlite/sqlitepath.ts'
import { equal, ok, test } from '@yaks/testing'
import { stepping } from '@yaks/sqlite/testing'
import { type Bundle, graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { compile } from '@yaks/sql'
import { parse } from '@yaks/query'
import { storage } from '../sqlite/mod.ts'
import { adopt, indexed, search } from './mod.ts'

let vocab = loadVocab({
  $defs: {
    entity: { component: true, properties: {} },
    entry: { component: true, search: ['content.body'], properties: {} },
    content: {
      component: true,
      properties: { body: { type: 'string', contains: true } },
    },
    doc: {
      component: true,
      properties: { body: { type: 'string', search: true, contains: true } },
    },
  },
})
let fields = indexed(vocab)

let doc = (eid: string, body: string): Bundle => ({
  entity: { eid },
  doc: { body },
})

// Twenty-six docs hold the first needle, spread across `entries` entries that
// all say `amp task status wip`, the words a bare word split off a filter is
// made of. `hit` holds the first needle and the word `task`; `other` holds the
// second needle. Returns a reader of a query: the eids it answers and the VM
// steps it took.
let world = (entries: number) => {
  let { driver, steps } = stepping()
  let db = { ...driver, file: true }
  let store = storage(db, vocab)
  store.install()
  let every = Math.floor(entries / 26)
  let bundles: Bundle[] = []
  for (let i = 0; i < entries; i++) {
    if (i % every == 0 && i / every < 26) {
      bundles.push(doc(`doc-${i}`, `note ${i} 52444713`))
    }
    bundles.push({
      entity: { eid: `entry-${i}` },
      entry: {},
      content: { body: `amp task status wip ${i}` },
    })
  }
  bundles.push(doc('hit', 'task note 52444713 here'))
  bundles.push(doc('other', 'note e1871a99 here'))
  graph({ storage: store, vocab }).apply(bundles)
  adopt(db, fields)
  return (q: string) => {
    let before = steps()
    let rows = db.query(
      compile(parse(q), vocab, { extend: [search(fields, db)] }),
    )
    return { eids: rows.map((r) => String(r.eid)), cost: steps() - before }
  }
}

let small = world(200), large = world(2_000)
let DISJUNCTION = '(.doc.body~=52444713|.doc.body~=e1871a99)'

// The same answer from both worlds, and a cost that differs only by what the
// 1,800 extra entries cost, which none of these queries needs to read.
let grows = (q: string, want: string[]) => {
  let a = small(q), b = large(q)
  equal(a.eids, want, q)
  equal(b.eids, want, q)
  ok(
    b.cost - a.cost < 2_000,
    `${q}: ${a.cost} VM steps with 200 entries, ${b.cost} with 2,000`,
  )
}

test('a ranked common word beside a disjunction reads the owners it keeps', () => {
  grows(`${DISJUNCTION} task .limit=20`, ['hit'])
})

test('an unranked common word beside a disjunction reads the owners it keeps', () => {
  grows(`${DISJUNCTION} task`, ['hit'])
})

test('a bare word a typo split off a filter reads the owners the disjunction keeps', () => {
  grows(`${DISJUNCTION}&amp;.task.status=wip .limit=20`, [])
})

test('a disjunction that keeps no row answers without reading the entries', () => {
  grows('(.doc.body~=zzzzzzzz|.doc.body~=yyyyyyyy) task .limit=20', [])
})
