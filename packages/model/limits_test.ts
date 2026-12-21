// Account meters keep their identity when a provider is renamed.
import { equal, test } from '@yaks/testing'
import { accountEid, limitRows, rateReadings } from './limits.ts'

let account = accountEid('/u/.claude')
let meter = (provider: string, used: number, at: string) => {
  let rows = limitRows([{ provider, account, window: 10080, used }], at)
  return [rows[1], rateReadings(rows)[0]] as const
}

test('a provider rename advances the same account meter without replacing its old point', () => {
  let [before, older] = meter('claude-code', 25, '2026-12-16T23:47:04Z')
  let [after, newer] = meter('claude', 100, '2026-12-21T17:04:40Z')
  equal(before.entity, after.entity)
  equal([older.rate_reading, newer.rate_reading], [
    { limit: after.entity.eid, used: 25, at: '2026-12-16T23:47:04.000Z' },
    { limit: after.entity.eid, used: 100, at: '2026-12-21T17:04:40.000Z' },
  ])
  equal(rateReadings([before]), [older])
})
