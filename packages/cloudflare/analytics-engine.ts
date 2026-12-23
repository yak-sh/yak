// Analytics Engine reads SQL and writes positional data points to a dataset.
import { system } from '@yaks/fp'
import { analytics } from '@yaks/sql/analytics'
import { col, type Expr, fn, type Select } from '@yaks/sql/core'
import { type Analytics, api } from './analytics.ts'
import { failure, resent } from './api.ts'

export type Engine = Analytics & { CF_ACCOUNT?: string }

export type Point = { indexes?: string[]; blobs?: string[]; doubles?: number[] }
export type Dataset = { writeDataPoint(point: Point): void }

/** Write one point if the host has bound a dataset. */
export let write = (
  dataset: Dataset | undefined,
  point: () => Point,
  caught: (error: unknown) => void,
): void => {
  if (!dataset) return
  try {
    dataset.writeDataPoint(point())
  } catch (error) {
    caught(error)
  }
}

/** How long Cloudflare keeps a data point. */
export let KEPT_DAYS: number = 90

/** A sampled count: each row stands for this many original points. */
export let COUNT: Expr = fn('sum', col('_sample_interval'))

/** The one endpoint on the analytics API (@yaks/cloudflare/analytics) that answers SQL. The
 * account is CF_ACCOUNT, which is not a secret. */
export let sqlAt = (env: Engine): string =>
  `${api(env)}/accounts/${env.CF_ACCOUNT}/analytics_engine/sql`

// The SQL API's default format, which is what these queries get back: the
// schema, the rows, and the count. A number wider than a double arrives as a
// string, which is why every number here goes through `num`.
export type Rows = Record<string, unknown>[]
type Said = { data?: Rows }

/**
 * How long a query is waited on before it is asked a second time. The SQL API
 * answers in 0.2 to 1.1 s, and a few queries in a hundred stall for 6 or 10 s
 * while the others asked beside them answer (measured from the box,
 * T-132744): the same query asked again answers in the usual time.
 */
export let HEDGE: number = 1500

/**
 * One query, run. The API takes SQL as the request body and answers JSON. A
 * dataset nobody has written to yet does not exist, and that is an app with no
 * views rather than a failure, so a 404 is an empty answer. A query only
 * reads, so one Cloudflare fails on its own side is sent again
 * (@yaks/cloudflare/api `resent`), and one that stalls is asked again past HEDGE (`hedged`), so
 * neither holds up a page.
 */
export let ran = (env: Engine, query: Select): Promise<Rows> => {
  let sql = analytics(query)
  return hedged(() => asking(env, sql), HEDGE)
}

let asking = async (env: Engine, sql: string): Promise<Rows> => {
  let res = await resent(sqlAt(env), {
    method: 'POST',
    headers: { authorization: `Bearer ${env.CF_ANALYTICS_TOKEN}` },
    body: sql,
  }, { idempotent: true })
  let said = await res.text()
  if (res.status == 404) return []
  if (!res.ok) {
    throw failure(res.status, `analytics ${res.status}: ${said.slice(0, 200)}`)
  }
  return (JSON.parse(said) as Said).data ?? []
}

// A timer as @yaks/testing's `clock` hands one out: run `fn` in `ms`, and the
// way to call it off.
type After = (ms: number, fn: () => void) => () => void

/**
 * `ask`, and once more if it has not answered in `wait` ms (`second`, where
 * the second asking is another way to the same answer): whichever answer
 * comes first is the answer. A failure before the second asking is the
 * answer at once; one after it waits on the second.
 */
export let hedged = <T>(
  ask: () => Promise<T>,
  wait: number,
  after: After = system.after,
  second: () => Promise<T> = ask,
): Promise<T> =>
  new Promise((resolve, reject) => {
    let again: Promise<T> | undefined
    let cancel = after(wait, () => {
      again = second()
      again.then(resolve, () => {})
    })
    ask().then(resolve, (e) => again ? again.then(resolve, reject) : reject(e))
      .finally(cancel)
  })
