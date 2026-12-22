// A budget wait persists across sleeping host incarnations without losing work.
import { clock, equal, test } from '@yaks/testing'
import { Withheld } from './embedder.ts'
import { fields } from './fields.ts'
import { left, watch } from './owed.ts'
import { type Outage, OVERDUE } from './outage.ts'
import { RETRY, sleeper } from './sleeper.ts'
import { embedder, shelf, shop } from './testing.ts'

let db = shelf(), text = fields(shop)
await watch(db, text)

test('a spent budget parks owed vectors until renewal, even across a restart', async () => {
  let time = clock(), renewal = 2 * OVERDUE
  let outage: Outage | null = null, asks = 0
  let reports: unknown[] = [], alarms: number[] = []
  let open = () =>
    sleeper({
      texts: () => ({ statements: db, fields: text }),
      model: () => ({
        ...embedder,
        embed: (text) => {
          asks++
          if (time.now() < renewal) {
            throw new Withheld('the budget is spent', { until: renewal })
          }
          return embedder.embed(text)
        },
      }),
      arm: (at) => {
        alarms.push(at)
        return Promise.resolve()
      },
      outage: { get: () => outage, set: (o) => outage = o },
      clock: time,
      log: () => {},
      report: (error) => reports.push(error),
    })
  let first = open()
  first.run()
  await first.work()
  equal([first.owes(), left(db), alarms], [true, 4, [renewal]])
  let before = asks
  await time.advance(RETRY)
  first.run()
  equal(first.work(), null)
  await time.advance(OVERDUE)
  let reopened = open()
  reopened.run()
  equal([asks, reopened.work(), reopened.retry()], [before, null, renewal])
  await time.advance(renewal - time.now())
  reopened.run()
  await reopened.work()
  equal([asks - before, reopened.owes(), reopened.retry(), reports], [
    4,
    false,
    null,
    [],
  ])
})
