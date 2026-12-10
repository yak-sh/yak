import { equal, test } from '@yaks/testing'
import { filter, telemetry } from './observability.ts'

let query = {
  CF_ACCOUNT: 'a',
  token: 't',
  id: 'q',
  since: 0,
  until: 1,
  limit: 1,
  filters: [filter('$metadata.service', 'yak')],
}

let answering = (events: unknown) => () =>
  Promise.resolve(Response.json({ success: true, result: { events } }))
let ask = (events: unknown) => telemetry(query, answering(events))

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

// Cloudflare answers 504 when a scan runs out of its own time; the next send
// usually finishes it.
let timingOut = (times: number) => {
  let sent = 0
  return () =>
    Promise.resolve(
      sent++ < times
        ? new Response(null, { status: 504 })
        : Response.json({ success: true, result: { events: { events: [] } } }),
    )
}
let now = () => Promise.resolve()

test("a query Cloudflare timed out on is sent again, and its lasting failure is Cloudflare's", async () => {
  equal((await telemetry(query, timingOut(2), now)).count, 0)
  equal(
    await telemetry(query, timingOut(9), now).catch((e: Error) =>
      `${e.name}: ${e.message}`
    ),
    'Unavailable: Workers Logs answered 504',
  )
})
