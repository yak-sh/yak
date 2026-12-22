// A page of an OR in storage order reads each arm past its cursor, in its
// owners' order, and merges them: it walks every match once, and a page costs
// its rows, never a sort of every owner every arm finds (@yaks/sql `union`).
import { equal, ok, test } from '@yaks/testing'
import './sqlitepath.ts'
import { Database } from './legacy.ts'
import { loadVocab } from '@yaks/vocab'
import { compile, insert, render } from '@yaks/sql'
import { parse } from '@yaks/query'
import { driver } from './ffi/driver.ts'
import { storage } from './mod.ts'
import { sqlitePath } from './sqlitepath.ts'

let status = Deno.dlopen(sqlitePath, {
  sqlite3_stmt_status: {
    parameters: ['pointer', 'i32', 'i32'],
    result: 'i32',
  },
}).symbols.sqlite3_stmt_status
let FULLSCAN = 1
let vocab = loadVocab([{
  $defs: {
    release: { component: true, properties: { by: { type: 'string' } } },
    pointer: { component: true, properties: { by: { type: 'string' } } },
    ghost: { component: true },
    tombstone: { component: true },
  },
}])

// N releases, every third by a person, every fifth a pointer too.
let N = 3_000
let ids = Array.from({ length: N }, (_, i) => i + 1)
let byPerson = (i: number) => i % 3 == 0
let pointed = (i: number) => i % 5 == 0
let db = new Database(':memory:'), d = driver(db)
let store = storage(d, vocab)
store.install()
store.raise()
for (let i = 0; i < N; i += 500) {
  let page = ids.slice(i, i + 500)
  d.query(insert('entity', ...page.map((i) => ({ id: i, eid: `e${i}` }))))
  d.query(insert(
    'release',
    ...page.map((i) => ({ entity: i, by: byPerson(i) ? 'person' : 'space' })),
  ))
  let pointers = page.filter(pointed)
  d.query(insert('pointer', ...pointers.map((i) => ({ entity: i, by: 'x' }))))
}
d.query({ t: 'analyze' })

let OR = '(.release.by=person)|(.pointer)'
let page = (after?: string) => {
  let q = `${OR}&.limit=50${after ? `&.after=${after}` : ''}`
  let s = render(compile(parse(q), vocab, { storageOrder: true }))
  let stmt = db.prepare(s.sql)
  try {
    let rows = stmt.all(...s.params) as { eid: string }[]
    return {
      eids: rows.map((r) => r.eid),
      scanned: status(stmt.unsafeHandle, FULLSCAN, 0),
    }
  } finally {
    stmt.finalize()
  }
}

test('an OR page in storage order walks every match once, in order', () => {
  let walked: string[] = [], after: string | undefined
  do {
    let { eids } = page(after)
    walked.push(...eids)
    after = eids.length == 50 ? eids.at(-1) : undefined
  } while (after)
  equal(
    walked,
    ids.filter((i) => byPerson(i) || pointed(i)).map((i) => `e${i}`),
  )
})

test('an OR page in storage order costs its page past the cursor', () => {
  let { eids, scanned } = page(`e${N / 2}`)
  equal(eids[0], `e${N / 2 + 3}`)
  ok(scanned < 50, `${scanned} rows scanned`)
})

// An arm whose component no write has raised is a selection of no owners, a
// compound whose one column is `id`: its page sorts on that.
test('an OR page in storage order reads past an arm no write has raised', () => {
  let q = '(.release)|(.ghost)&.limit=2&.after=e3'
  let s = render(
    compile(parse(q), vocab, { storageOrder: true, absent: ['ghost'] }),
  )
  equal(db.prepare(s.sql).all(...s.params), [{ eid: 'e4' }, { eid: 'e5' }])
})
