import { provenanceDoc } from '@yaks/provenance/vocab'
import { as, col, fn, type History, NOW, select, table } from '@yaks/sql'
import { equal, ok, test } from '@yaks/testing'
import { loadVocab, pick } from '@yaks/vocab'
import { branch, moded, storage } from './mod.ts'
import { stepping } from './testing.ts'

// An app's readers are screened by who created each entity unless it is a
// session, and no entity of youtube-archive is one. The screen still joined
// every creation stamp, and on a branch, where stamps keep no versions and so
// read as a compound SQLite copies whole, a read of 1,115 activities read
// 208,797 rows (bug 03848b85).
let vocab = loadVocab([pick(provenanceDoc, ['created']), {
  $defs: {
    activity: { component: true, properties: { title: { type: 'string' } } },
    refusal: { component: true, properties: { code: { type: 'string' } } },
    session: { component: true, properties: {} },
    session_access: {
      component: true,
      properties: { reader: { type: 'string' } },
    },
    entry: {
      component: true,
      properties: { session: { type: 'string', ref: 'entity' } },
    },
  },
}])
let history: History = {
  clock: {
    t: 'insert',
    into: 'clock',
    cols: ['at'],
    rows: [[NOW]],
    returning: [col('id')],
  },
  tip: select({ cols: [as(fn('max', col('id')), 'id')], from: table('clock') }),
}
let { driver, scanned } = stepping()
driver.query({
  t: 'create table',
  name: 'clock',
  cols: [{ name: 'id', type: 'integer', pk: true }, {
    name: 'at',
    type: 'text',
  }],
})
let main = storage(driver, vocab, { history })
main.install()
let N = 2000, A = 50
let created = { by: 'app', at: '2026-12-05T00:00:00.000Z' }
main.tx((tx) =>
  tx.patch([
    ...Array.from({ length: N }, (_, i) => ({
      entity: { eid: `stamp${i}` },
      created,
    })),
    ...Array.from({ length: A }, (_, i) => ({
      entity: { eid: `activity${i}` },
      activity: { title: `t${i}` },
      created,
    })),
    { entity: { eid: 'refused' }, refusal: { code: 'no' }, created },
  ])
)
let side = moded(driver, vocab, { history }, branch(driver, history))

// The shape of the screen @yaks/member and the app's session access give a
// signed-out reader together.
let entity = [
  '!refusal',
  '((!session&!session_access)|.session_access.reader=app|' +
  '(!session_access&(.created.by=app|(!created.by&!created.via))))',
  '(!entry.session|.entry.session.session_access.reader=app)',
].join('&')

test('a screen no session decides reads no creation stamp', () => {
  for (
    let [q, want] of [['.activity', A], ['.activity.title=t3', 1]] as const
  ) {
    let before = scanned()
    let rows = side.read(q, { visibility: { entity } })
    let cost = scanned() - before
    equal(rows.length, want, q)
    ok(cost < N, `${q}: ${cost} rows scanned for ${want}`)
  }
})

// A page's door screens the platform's rows out of its question, and each
// screened word is a subquery through the same scoped spine (bug 2c2dc9bb).
// A whole screened list reads none either (bug 3c7fc053), nor one a substring
// test narrows (bug 6e51cc96).
test('a screened page on a branch reads no creation stamp', () => {
  for (
    let [q, want] of [
      ['.activity&!refusal&!session .limit=1', 1],
      ['.activity&!refusal&!session', A],
      ['.activity&.activity.title~=t1', 11],
    ] as const
  ) {
    let before = scanned()
    let rows = side.read(q, { visibility: { entity } })
    let cost = scanned() - before
    equal(rows.length, want, q)
    ok(cost < N, `${q}: ${cost} rows scanned for ${want}`)
  }
})

// A getter puts each eid it is asked for to the scope's screen by its id, and
// that screen read every stamp for one entity (bug 45904d14).
test('a screened get on a branch reads no creation stamp', () => {
  let before = scanned()
  let rows = side.get(['activity3'], undefined, { visibility: { entity } })
  let cost = scanned() - before
  equal(rows.map((b) => b.entity.eid), ['activity3'])
  ok(cost < N, `${cost} rows scanned for 1`)
})
