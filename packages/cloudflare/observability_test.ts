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

let HOUR = 3_600_000
let now = () => Promise.resolve()

// Workers Logs as Cloudflare runs it: one event an hour, and a 504 for any
// window wider than `widest`, or for the first `down` sends with `status`.
let logs = ({ widest = Infinity, down = 0, status = 502 } = {}) => {
  let windows: number[] = []
  let go = (_url: string | URL | Request, init?: RequestInit) => {
    let { timeframe: { from, to }, limit } = JSON.parse(String(init?.body))
    windows.push((to - from) / HOUR)
    if (down-- > 0) return Promise.resolve(new Response(null, { status }))
    if (to - from > widest) {
      return Promise.resolve(new Response(null, { status: 504 }))
    }
    let hours = Array.from(
      { length: Math.floor((to - from) / HOUR) },
      (_, i) => ({ timestamp: to - (i + 1) * HOUR }),
    )
    return Promise.resolve(Response.json({
      success: true,
      result: {
        events: {
          events: hours.slice(0, limit),
          series: [{ data: [{ count: hours.length }] }],
        },
      },
    }))
  }
  return { windows, go: go as typeof fetch }
}
let read = (hours: number, cloudflare: ReturnType<typeof logs>) =>
  telemetry(
    { ...query, since: 0, until: hours * HOUR, limit: 3 },
    cloudflare.go,
    now,
  ).then(
    (r) => [r.count, r.events.map((e) => e.timestamp / HOUR)],
    (e: Error) => `${e.name}: ${e.message}`,
  )

test('a query Cloudflare failed on its own side is sent again', async () => {
  let cloudflare = logs({ down: 2 })
  equal(await read(4, cloudflare), [4, [3, 2, 1]])
  equal(cloudflare.windows, [4, 4, 4])
})

test('a window Cloudflare runs out of time on is read in halves, newest first', async () => {
  let cloudflare = logs({ widest: 24 * HOUR })
  equal(await read(48, cloudflare), [48, [47, 46, 45]])
  equal(cloudflare.windows, [48, 24, 24])
  cloudflare = logs({ widest: 12 * HOUR })
  equal(await read(48, cloudflare), [48, [47, 46, 45]])
  equal(cloudflare.windows, [48, 24, 12, 12, 24, 12, 12])
})

test("an hour Cloudflare still runs out of time on is Cloudflare's failure", async () => {
  equal(
    await read(1, logs({ down: 9, status: 504 })),
    'Unavailable: Workers Logs answered 504',
  )
})
