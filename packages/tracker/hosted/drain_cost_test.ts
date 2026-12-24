// What a backlog's grouping writes, counted at the storage's driver: a bug's
// rollup is written once for the runs that start together, and no run is owed
// for frames nothing here can resolve.
import { equal, ok, test } from '@yaks/testing'
import { storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { as, type Driver, fn, select } from '@yaks/sql'
import { capture } from '../report.ts'
import { comp } from '../model.ts'
import { options, store, vocab } from './core.ts'

let N = 16
let backlog = async () => {
  let sql = open(':memory:')
  let changes = () =>
    Number(sql.query(select({ cols: [as(fn('total_changes'), 'n')] }))[0].n)
  let rollups = 0, owed = 0
  let counted: Driver = {
    ...sql,
    query: (s) => {
      let was = changes(), rows = sql.query(s)
      let wrote = (table: string) => 'table' in s && s.table == table
      if (wrote('bug')) rollups += changes() - was
      if (s.t == 'insert' && wrote('effect')) owed += changes() - was
      return rows
    },
  }
  let saved = storage(counted, vocab, options)
  saved.install()
  let tracker = store(saved, { sink: () => {} })
  await tracker.ingest(
    Array.from({ length: N }, (_, i) =>
      capture(new TypeError('missing row'), {
        sink: () => {},
        fault: 'one',
        at: new Date(Date.UTC(2026, 11, 1) + i * 1000).toISOString(),
      })).flat(),
  )
  let start = changes()
  rollups = owed = 0
  return {
    tracker,
    sql,
    cost: () => ({ rollups, owed, rows: changes() - start }),
  }
}

let held = await backlog()
test('draining a backlog writes its bug once a batch and owes nothing more', async () => {
  await held.tracker.drain()
  let { rollups, owed, rows } = held.cost()
  let [bug] = await held.tracker.graph.read('.bug *')
  equal(comp(bug, 'bug').hits, N)
  equal(await held.tracker.graph.read('.effect'), [])
  equal(owed, 0)
  ok(rollups <= N / 4, `${rollups} rollups for ${N} occurrences`)
  // The drain's one `effect_hour` row, however many runs it held.
  let times = 4
  ok(rows <= N * 9 + times, `${rows} rows for ${N} occurrences`)
})
