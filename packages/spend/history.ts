/** Weekly plan readings and UTC-hour tallies, joined by account. */
import type { Bundle, Comp, Eid } from '@yaks/graph'
import { line, sub } from '@yaks/query'
import type { Spend } from './tally.ts'
import { after, dayOf } from './window.ts'
import { dollars, percent } from './words.ts'

const HOUR = 3_600_000
const HOURS = 7 * 24

export let hourOf = (at: number): number => Math.floor(at / HOUR) * HOUR
let iso = (at: number) => new Date(at).toISOString()

/** Up to 168 UTC hours, including the hour in progress unless an earlier end
 * day was requested. */
export let historySpan = (now: number, since?: string, until?: string) => {
  let end = Math.min(now, until ? Date.parse(after(until)) - 1 : now)
  let start = Math.max(
    hourOf(end) - (HOURS - 1) * HOUR,
    since ? Date.parse(since) : -Infinity,
  )
  return { start, end }
}

export let historyQuery = (start: number, end?: number) =>
  line`.rate_reading.at>=${iso(start)}${
    sub(end == null ? line`` : line` .rate_reading.at<=${iso(end)}`)
  }
  .rate_reading.limit.rate_limit.window=10080 !rate_reading.limit.rate_limit.model
  .fields=rate_reading`

export type Hour = {
  at: number
  point?: { at: string; used: number }
  spend?: { dollars: number; unpriced: number }
}

export type History = { account: Eid; name: string; hours: Hour[] }

let comp = (b: Bundle, name: string) => b[name] as Comp | undefined

/** Last observed meter points per hour, with that account's spend for the
 * hour. A missing reading is not zero. Conflicting readings at exactly the
 * same time display the higher reading; the graph keeps both. */
export let histories = (
  readings: Bundle[],
  limits: Bundle[],
  days: Spend[],
  names: Map<Eid, string>,
  { start, end }: ReturnType<typeof historySpan>,
): History[] => {
  let accounts = new Map(limits.flatMap((b) => {
    let r = comp(b, 'rate_limit')
    return r?.window == 10080 && !r.model && typeof r.account == 'string'
      ? [[b.entity.eid, r.account] as const]
      : []
  }))
  let meters = new Map<Eid, Map<number, NonNullable<Hour['point']>>>()
  for (let b of readings) {
    let r = comp(b, 'rate_reading')
    if (
      typeof r?.limit != 'string' || typeof r.at != 'string' ||
      typeof r.used != 'number'
    ) continue
    let account = accounts.get(r.limit)
    let time = Date.parse(r.at)
    if (!account || !(time >= start && time <= end)) continue
    let points = meters.get(account) ?? new Map()
    meters.set(account, points)
    let hour = hourOf(time)
    let before = points.get(hour)
    if (
      !before || r.at > before.at || r.at == before.at && r.used > before.used
    ) {
      points.set(hour, { at: r.at, used: r.used })
    }
  }
  let tallied = new Map(days.map((d) => [d.day, d.hours]))
  return [...meters].map(([account, points]) => ({
    account,
    name: names.get(account) ?? account,
    hours: Array.from(
      { length: (hourOf(end) - start) / HOUR + 1 },
      (_, i): Hour => {
        let at = start + i * HOUR
        let hours = tallied.get(dayOf(at))
        let [n = 0, missing = 0] = hours?.[account]?.[iso(at).slice(11, 13)] ??
          []
        return {
          at,
          point: points.get(at),
          spend: hours && { dollars: n, unpriced: missing },
        }
      },
    ),
  })).sort((a, b) => a.name.localeCompare(b.name))
}

export let stamp = (at: number | string) =>
  new Date(at).toISOString().slice(0, 16).replace('T', ' ')
export let pointOf = ({ point }: Hour) => point ? percent(point.used) : '—'
export let spendIn = ({ spend }: Hour): string =>
  !spend
    ? '—'
    : !spend.unpriced
    ? dollars(spend.dollars)
    : spend.dollars
    ? `${dollars(spend.dollars)} + unpriced`
    : 'Unpriced'

/** Hours with meter observations or tallied spend, latest first. */
export let observed = (hours: Hour[]): Hour[] =>
  hours.filter(({ point, spend }) => point || spend?.dollars || spend?.unpriced)
    .reverse()

export let historyNote =
  'Meter points are the last observations in each UTC hour. Dollars are tallied model usage, not subscription charges. A dash means no reading or no hourly tally.'
