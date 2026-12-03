// A page of a substring test is the newest matches, numbered first, by number,
// then the rest by when they were stored; and it costs its page rather than a
// test of every holder's text (@yaks/sql `halved`).
import { equal, ok, test } from '@yaks/testing'
import './sqlitepath.ts'
import { Database } from './legacy.ts'
import { loadVocab } from '@yaks/vocab'
import { compile, insert, render } from '@yaks/sql'
import { parse } from '@yaks/query'
import { driver } from './native.ts'
import { storage } from './mod.ts'
import { sqlitePath } from './sqlitepath.ts'

let status = Deno.dlopen(sqlitePath, {
  sqlite3_stmt_status: {
    parameters: ['pointer', 'i32', 'i32'],
    result: 'i32',
  },
}).symbols.sqlite3_stmt_status
let vocab = loadVocab([{
  $defs: {
    entity: {
      component: true,
      properties: { num: { type: 'number', stamped: true } },
    },
    note: { component: true, properties: { text: { type: 'string' } } },
    hidden: { component: true },
    tombstone: { component: true },
  },
}])

// N notes among ten times as many entities, every third numbered, each about
// a dragon. The first five are about a wyrm too, the numbered 6 about one on
// sale at 50% off, and 7 about one at 500. The newest numbered is hidden, and
// the one before it deleted.
let N = 2_000
let numbered = (i: number) => i % 3 == 0
let id = (i: number) => i * 10
let notes = Array.from({ length: N }, (_, n) => n + 1)
let text = (i: number) =>
  `Dragon ${i}${i <= 5 ? ' and a wyrm' : ''}${
    i == 6 ? ' at 50% off' : i == 7 ? ' at 500' : ''
  }`
let db = new Database(':memory:'), d = driver(db)
let store = storage(d, vocab)
store.install()
store.raise()
for (let i = 0; i < N; i += 500) {
  let page = notes.slice(i, i + 500)
  d.query(insert(
    'entity',
    ...page.flatMap((i) =>
      Array.from({ length: 10 }, (_, k) => ({
        id: id(i) - k,
        eid: k ? `e${id(i) - k}` : `n${i}`,
        num: !k && numbered(i) ? i : null,
      }))
    ),
  ))
  d.query(insert(
    'note',
    ...page.map((i) => ({ entity: id(i), text: text(i) })),
  ))
}
d.query(insert('hidden', { entity: id(N) }))
d.query(insert('tombstone', { entity: id(N - 3) }))
// Planned with statistics, as a store that has analyzed its tables is.
d.query({ t: 'analyze' })

let page = (q: string, scoped = true) => {
  let visibility = scoped ? { entity: '!hidden' } : undefined
  let s = render(compile(parse(q), vocab, { visibility }))
  let stmt = db.prepare(s.sql)
  try {
    let rows = stmt.all(...s.params) as { eid: string }[]
    return {
      eids: rows.map((r) => r.eid),
      steps: status(stmt.unsafeHandle, 4, 0),
    }
  } finally {
    stmt.finalize()
  }
}
// What a page of `n` holds, from the fixture's own description.
let newest = (holds: (i: number) => boolean, n: number) => {
  let live = notes.filter((i) => holds(i) && i != N && i != N - 3)
  return [
    ...live.filter(numbered).toReversed(),
    ...live.filter((i) => !numbered(i)).toReversed(),
  ].slice(0, n).map((i) => `n${i}`)
}

test('a page of a substring every note holds stops at the page', () => {
  let { eids, steps } = page('.note.text~=dragon .limit=5')
  equal(eids, newest(() => true, 5))
  ok(steps < 2_000, `${steps} VM instructions`)
})

test('a page of a substring a few notes hold takes both halves in order', () => {
  equal(page('.note.text~=WYRM .limit=4').eids, newest((i) => i <= 5, 4))
  equal(page('.note.text~=wyrm .limit=9').eids, newest((i) => i <= 5, 9))
})

test('a substring holding a wildcard matches it literally', () => {
  equal(page('.note.text~="50%" .limit=5').eids, ['n6'])
  equal(page('.note.text~="5_0" .limit=5').eids, [])
})

// A rare partial EID has no usable seek, but its scan need not visit the
// entity rows in number order just to read their text. Only hits need rows.
let idHits = [
  { id: N * 10 + 1, eid: 'abcdef0193ACD337D00000000000000000000000', num: 1 },
  { id: N * 10 + 2, eid: '000000000000000000000000000000193acd337d', num: 2 },
  { id: N * 10 + 3, eid: '93acd337d0000000000000000000000000000002', num: 3 },
  { id: N * 10 + 4, eid: '93acd337d0000000000000000000000000000003', num: 4 },
]

test('a projected partial EID page scans the covering index, not entity rows', () => {
  d.query(insert('entity', ...idHits))
  d.query(insert('hidden', { entity: idHits[2].id }))
  d.query(insert('tombstone', { entity: idHits[3].id }))
  let q = '.entity.eid~=93acd337d .fields=note.text .limit=10'
  // Apply a projection and the ordinary live-row filter, as the box does.
  let plan = d.query({ t: 'explain query plan', of: compile(parse(q), vocab) })
    .map((r) => String(r.detail)).join('\n')
  ok(
    plan.includes('SCAN entity USING COVERING INDEX sqlite_autoindex_entity_1'),
    plan,
  )
  ok(!plan.includes('SCAN entity USING INDEX entity_num'), plan)
  let [older, newer, hidden] = idHits.map((hit) => hit.eid)
  equal(page(q, false).eids, [hidden, newer, older])
  equal(page(q + ' .after=' + newer, false).eids, [older])
  equal(page(q).eids, [newer, older])
})
