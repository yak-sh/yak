// What a Google Cloud billing account spent, read from the cost export Google
// writes to BigQuery: each day's cost by service, and how much of it credit
// paid. `exported` is the one call at the provider's boundary; `creditUse`
// sums its rows. BigQuery answers only SQL, so its one fixed query is kept
// here, and nothing from a caller is written into it but the table's checked
// name.

import {
  asking,
  type Heard,
  reached,
  READ,
  refusedBy,
} from '@yaks/model/asking'
import { ModelError } from '@yaks/model'
import { authorizing } from './auth.ts'

/** One service's day: what it cost, and how much of that credit paid. */
export type Charge = {
  day: string
  service: string
  cost: number
  credit: number
}

/** What a credit paid since it began. */
export type CreditUse = {
  /** the last day the export holds, which may still be filling */
  through: string
  /** dollars of credit used */
  used: number
  /** dollars of credit a day, over the two weeks before `through` */
  rate: number
  /** each service's cost, the most first */
  services: { name: string; dollars: number }[]
}

let TABLE = /^[a-z0-9-]+\.\w+\.\w+$/
let DAY = 86_400_000
let WEEKS = 14

let query = (table: string) =>
  `select cast(date(usage_start_time) as string), service.description,
  sum(cost), sum(ifnull((select -sum(c.amount) from unnest(credits) c
    where c.type = 'PROMOTION'), 0))
from \`${table}\` where date(usage_start_time) >= @since group by 1, 2`

/** Every service's days since `since`, from the export at
 * `project.dataset.table`, read with a service account's JSON key. The account
 * needs to run queries in the key's project and read the table. */
export let exported = async (
  key: string,
  table: string,
  since: string,
  send: typeof fetch = fetch,
  heard?: Heard,
): Promise<Charge[]> => {
  if (!TABLE.test(table)) throw new Error(`No BigQuery table ${table}`)
  let { project, bearer } = await authorizing(
    send,
    () => key,
    Date.now,
    heard,
  )()
  let url =
    `https://bigquery.googleapis.com/bigquery/v2/projects/${project}/queries`
  let answer = await asking({
    service: 'bigquery',
    name: 'billing export',
    ...READ,
    attemptTimeout: 40_000,
  }, async (signal) => {
    let response = await reached(send, url, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${bearer}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        query: query(table),
        useLegacySql: false,
        timeoutMs: 30_000,
        parameterMode: 'NAMED',
        queryParameters: [{
          name: 'since',
          parameterType: { type: 'DATE' },
          parameterValue: { value: since },
        }],
      }),
      redirect: 'manual',
      signal,
    }, 'BigQuery')
    let body = await response.json().catch(() => null) as {
      error?: { message?: string }
      jobComplete?: boolean
      pageToken?: string
      rows?: { f: { v: string | null }[] }[]
    } | null
    if (!response.ok) {
      throw refusedBy(
        response.status,
        `BigQuery returned ${response.status}: ${body?.error?.message ?? ''}`,
      )
    }
    if (!body?.jobComplete) {
      throw new ModelError('transport', 'BigQuery did not finish in time')
    }
    // Part of the rows would read as less spent than was.
    if (body.pageToken) throw new Error('The billing export answered in pages')
    return body
  }, heard)
  return (answer.rows ?? []).map(({ f: [day, service, cost, credit] }) => ({
    day: String(day.v),
    service: String(service.v),
    cost: Number(cost.v),
    credit: Number(credit.v),
  }))
}

let cents = (n: number) => Math.round(n * 100) / 100
let sum = (rows: Charge[], of: 'cost' | 'credit') =>
  rows.reduce((total, row) => total + row[of], 0)

/** What the charges come to, or nothing where the export is empty. The last
 * day may still be filling, so the rate leaves it out.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { creditUse } from '@yaks/vertex-ai/billing'
 * let on = (day: string, service: string, cost: number, credit = cost) => ({
 *   day, service, cost, credit,
 * })
 * equal(
 *   creditUse([
 *     on('2026-12-01', 'Compute Engine', 10),
 *     on('2026-12-01', 'Vertex AI', 4, 2),
 *     on('2026-12-02', 'Compute Engine', 20),
 *     on('2026-12-03', 'Compute Engine', 1),
 *   ]),
 *   {
 *     through: '2026-12-03',
 *     used: 33,
 *     rate: 16,
 *     services: [
 *       { name: 'Compute Engine', dollars: 31 },
 *       { name: 'Vertex AI', dollars: 4 },
 *     ],
 *   },
 * )
 * equal(creditUse([]), undefined)
 * ```
 */
export let creditUse = (charges: Charge[]): CreditUse | undefined => {
  let days = charges.map((c) => c.day).sort()
  let through = days.at(-1)
  if (!through) return undefined
  let end = Date.parse(through)
  let start = Math.max(Date.parse(days[0]), end - WEEKS * DAY)
  let recent = charges.filter((c) =>
    Date.parse(c.day) >= start && c.day < through
  )
  let services = Map.groupBy(charges, (c) => c.service)
  return {
    through,
    used: cents(sum(charges, 'credit')),
    rate: end > start
      ? cents(sum(recent, 'credit') / ((end - start) / DAY))
      : 0,
    services: [...services]
      .map(([name, rows]) => ({ name, dollars: cents(sum(rows, 'cost')) }))
      .filter((s) => s.dollars > 0)
      .sort((a, b) => b.dollars - a.dollars),
  }
}
