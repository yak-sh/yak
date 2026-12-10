import { provenanceDoc } from '@yaks/provenance/vocab'
import { absent, and, eq, list, or, through } from '@yaks/query/core'
import { as, col, fn, type History, NOW, select, table } from '@yaks/sql'
import { equal, ok, test } from '@yaks/testing'
import { loadVocab, pick } from '@yaks/vocab'
import { branch, moded, storage } from './mod.ts'
import { stepping } from './testing.ts'

// An app's reader sees a session its creator made, and an entry of a session
// it sees: `!session|.created.by=…|(!created.by&!created.via)`, tested of the
// session too through `entry.session`. On a branch, creation stamps keep no
// versions and read as a compound SQLite copies whole on the right of a left
// join: one representation looked up by its eid read 146,144 rows for 3
// (bug d659ede3).
let vocab = loadVocab([pick(provenanceDoc, ['created']), {
  $defs: {
    representation: {
      component: true,
      properties: { address: { type: 'string' } },
    },
    session: { component: true, properties: {} },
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
let N = 2000
let at = '2026-12-10T00:00:00.000Z'
// Each session's creation, and whether the reader `app` sees it.
let sessions = {
  mine: [{ by: 'app', at }, true],
  theirs: [{ by: 'other', at }, false],
  unstamped: [undefined, true],
  browsed: [{ at, via: 'browser' }, false],
} as const
main.tx((tx) =>
  tx.patch([
    ...Array.from({ length: N }, (_, i) => ({
      entity: { eid: `stamp${i}` },
      created: { by: 'app', at },
    })),
    { entity: { eid: 'picture' }, representation: { address: 'sha' } },
    ...Object.entries(sessions).flatMap(([name, [created]]) => [
      { entity: { eid: name }, session: {}, ...created && { created } },
      {
        entity: { eid: `${name}.entry` },
        entry: { session: name },
        created: { by: 'other', at },
      },
    ]),
  ])
)
let side = moded(driver, vocab, { history }, branch(driver, history))

// The screen @yaks/platform's session access gives a reader of the app.
let audience = or(
  absent('session'),
  eq('created.by', list('app')),
  and(absent('created.by'), absent('created.via')),
)
let entity = and(
  audience,
  or(absent('entry.session'), through('entry.session', audience)),
)
let screened = (q: string) => {
  let before = scanned()
  let rows = side.read(q, { visibility: { entity } })
  return {
    rows: rows.map((b) => b.entity.eid).sort(),
    cost: scanned() - before,
  }
}

test('a screened eid on a branch reads no other creation stamp', () => {
  let { rows, cost } = screened('.entity.eid=picture .representation')
  equal(rows, ['picture'])
  ok(cost < N, `${cost} rows scanned for 1`)
})

test('a branch screens sessions and their entries by their creators', () => {
  for (let [name, [, seen]] of Object.entries(sessions)) {
    for (let eid of [name, `${name}.entry`]) {
      let { rows, cost } = screened(`.entity.eid=${eid}`)
      equal(rows, seen ? [eid] : [], eid)
      ok(cost < N, `${eid}: ${cost} rows scanned`)
    }
  }
  equal(
    screened('.session|.entry').rows,
    main.read('.session|.entry', { visibility: { entity } })
      .map((b) => b.entity.eid).sort(),
  )
})
