/** Workers Observability's telemetry query: the events a set of filters picks
 * in a window, as Workers Logs keeps them (seven days). The token needs
 * Workers Observability read on the account and nothing more. */
import { sleep } from '@yaks/fp'
import { type Account, accountUrl, failure, resent } from './api.ts'

export type Filter = {
  key: string
  operation: string
  value: string | number
  type: 'string' | 'number'
}

/** One filter on an event's field, `eq` unless another operation is named
 * (`includes`, `starts_with`, `in` with comma-separated values, `gte`). A
 * number is compared as one. */
export let filter = (
  key: string,
  value: string | number,
  operation = 'eq',
): Filter => ({
  key,
  operation,
  value,
  type: typeof value == 'number' ? 'number' : 'string',
})

/** An event as the query answers it: an invocation, a span, or a console
 * line. `$metadata` holds the ids and message every kind carries. */
export type Event = {
  timestamp: number
  source?: unknown
  dataset?: string
  $metadata?: Record<string, unknown>
  $workers?: Record<string, unknown>
}

export type Telemetry = Account & {
  token: string
  /** Names the query in Cloudflare's own query history. */
  id: string
  since: number
  until: number
  filters: Filter[]
  limit: number
  /** `cloudflare-workers` keeps only invocations and console lines; without
   * it, spans of outbound calls come back too. */
  datasets?: string[]
}

let HOUR = 3_600_000

/** Two answers for the halves of one window as one: the newest events of
 * both, up to the limit, and every match either counted. */
let joined = (
  limit: number,
  newer: { events: Event[]; count: number },
  older: { events: Event[]; count: number },
) => ({
  events: [...newer.events, ...older.events].slice(0, limit),
  count: newer.count + older.count,
})

/** The events the filters pick, newest first, with how many matched in all,
 * which is more than the events when the limit cut them. The answer's own
 * `count` is the events it returned; its series counts every match. The
 * query only reads, so one Cloudflare fails on its own side is sent again
 * (api.ts `resent`), except a 504: Cloudflare gives a query a few seconds,
 * and a scan over a wide window (a `match` over two days of every Worker)
 * runs out of them every time it is sent. That window is read as two
 * halves, each halved again while it still runs out, down to an hour. */
export let telemetry = async (
  q: Telemetry,
  go: typeof fetch = fetch,
  wait: (ms: number) => Promise<void> = sleep,
): Promise<{ events: Event[]; count: number }> => {
  let response = await resent(
    accountUrl(q, '/workers/observability/telemetry/query'),
    {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + q.token,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        queryId: q.id,
        view: 'events',
        limit: q.limit,
        timeframe: { from: q.since, to: q.until },
        parameters: {
          ...q.datasets ? { datasets: q.datasets } : {},
          filters: q.filters,
          filterCombination: 'and',
        },
      }),
    },
    { idempotent: true, timeout: 8000, answers: [504], fetch: go },
    wait,
  )
  if (response.status == 504 && q.until - q.since > HOUR) {
    await response.body?.cancel()
    let middle = q.since + Math.floor((q.until - q.since) / 2)
    let newer = await telemetry({ ...q, since: middle }, go, wait)
    let older = await telemetry({ ...q, until: middle }, go, wait)
    return joined(q.limit, newer, {
      ...older,
      events: older.events.filter((e) => e.timestamp < middle),
    })
  }
  if (!response.ok) {
    await response.body?.cancel()
    throw failure(response.status, `Workers Logs answered ${response.status}`)
  }
  let answer = await response.json() as {
    success?: boolean
    result?: {
      events?: {
        events?: Event[]
        series?: { data?: { count?: number }[] }[]
      }
    }
  }
  let result = answer.result?.events
  if (!answer.success || !result) {
    throw Error('Workers Logs answered no events')
  }
  let events = result.events ?? []
  let matched = (result.series ?? []).flatMap((s) => s.data ?? [])
    .reduce((n, d) => n + (d.count ?? 0), 0)
  return { events, count: Math.max(matched, events.length) }
}
