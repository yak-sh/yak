import { equal, test } from '@yaks/testing'
import { filter, telemetry } from './observability.ts'

let answering = (events: unknown) => () =>
  Promise.resolve(Response.json({ success: true, result: { events } }))
let ask = (events: unknown) =>
  telemetry({
    CF_ACCOUNT: 'a',
    token: 't',
    id: 'q',
    since: 0,
    until: 1,
    limit: 1,
    filters: [filter('$metadata.service', 'yak')],
  }, answering(events))

test('a cut answer counts every match its series saw, not the events it returned', async () => {
  let event = { timestamp: 1 }
  equal(
    (await ask({
      count: 1,
      events: [event],
      series: [{ data: [] }, { data: [{ count: 73 }] }, {
        data: [{ count: 1 }],
      }],
    })).count,
    74,
  )
  equal((await ask({ events: [event] })).count, 1)
})
