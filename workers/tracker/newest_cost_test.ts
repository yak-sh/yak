import { whole } from '@yaks/query'
import { equal, ok, test } from '@yaks/testing'
import { storage } from '@yaks/sqlite'
import { stepping } from '../../packages/sqlite/testing.ts'
import { options, store, vocab } from './core.ts'

// The newest errors, whatever their level, are a read of the tracker's front:
// its cost is the page's, however many errors the tracker keeps.
let newest = async (errors: number) => {
  let meter = stepping(), saved = storage(meter.driver, vocab, options)
  saved.install()
  let tracker = store(saved, { sink: () => {} })
  let at = (i: number) => new Date(Date.UTC(2026, 11, 1) + i).toISOString()
  saved.tx((tx) =>
    tx.patch(Array.from({ length: errors }, (_, i) => ({
      entity: { eid: `error${i}` },
      error: { at: at(i), level: i % 3 ? 'error' : 'warning' },
    })))
  )
  let q = whole('.error .order=-error.at .limit=1 .fields=error.at,error.level')
  await tracker.graph.rows(q)
  let start = meter.steps(), rows = await tracker.graph.rows(q)
  return { rows, last: at(errors - 1), steps: meter.steps() - start }
}

test('the newest error is read without reading the rest', async () => {
  let few = await newest(8), many = await newest(2048)
  for (let { rows, last } of [few, many]) {
    equal(rows.map((r) => r['error.at']), [last])
  }
  ok(many.steps <= few.steps * 1.5, `${few.steps} then ${many.steps} VM steps`)
})
