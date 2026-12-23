// Cloudflare's Durable Object usage by object and day, and account-wide
// usage for the billing month and latest settled hour.
import { type Analytics, type Answer as Asked, ask, said } from './analytics.ts'

/** Raw invocation and SQLite counters. Hibernation events also occur in requests. */
export type Counts = {
  requests: number
  ws_messages: number
  ws_hibernated: number
  rows_read: number
  rows_written: number
}

let none = (): Counts => ({
  requests: 0,
  ws_messages: 0,
  ws_hibernated: 0,
  rows_read: 0,
  rows_written: 0,
})

type Totals = {
  requests: number
  rows_read: number
  rows_written: number
  duration: number
  workers: number
  cpu: number
}

type Usage = { month: string; at: string } & Totals

type SettledHour =
  & { since: string; until: string }
  & Totals
  & Pick<Counts, 'ws_messages' | 'ws_hibernated'>

// The whole month so far, grouped by Durable Object id. Invocation type
// separates hibernated socket messages from ordinary requests; periodic
// metrics carry messages received while the object was active. `limit` is
// the group count, not the request count.
//
// `days` is the requests again, by object and day over the last thirty, for
// the charts: each hour's reading writes a row's whole series from what
// Cloudflare holds, so a late count corrects itself. The newest days come
// first, so a limit reached forgets the oldest.
export let QUERY: string =
  `query Meter($account: string!, $since: string!, $accountSince: string!, $recent: string!, $until: string!, $hourSince: string!, $hourUntil: string!) {
  viewer {
    accounts(filter: {accountTag: $account}) {
      durableObjectsInvocationsAdaptiveGroups(
        limit: 10000
        filter: {datetime_geq: $since, datetime_lt: $until}
      ) {
        dimensions { objectId type }
        sum { requests }
      }
      durableObjectsPeriodicGroups(
        limit: 10000
        filter: {datetime_geq: $since, datetime_lt: $until}
      ) {
        dimensions { objectId }
        sum { rowsRead rowsWritten inboundWebsocketMsgCount }
      }
      days: durableObjectsInvocationsAdaptiveGroups(
        limit: 10000
        orderBy: [date_DESC]
        filter: {datetime_geq: $recent, datetime_lt: $until}
      ) {
        dimensions { objectId date }
        sum { requests }
      }
      accountInvocations: durableObjectsInvocationsAdaptiveGroups(
        limit: 1
        filter: {datetime_geq: $accountSince, datetime_lt: $until}
      ) { sum { requests } }
      accountPeriodic: durableObjectsPeriodicGroups(
        limit: 1
        filter: {datetime_geq: $accountSince, datetime_lt: $until}
      ) { sum { rowsRead rowsWritten duration inboundWebsocketMsgCount } }
      accountWorkers: workersInvocationsAdaptive(
        limit: 1
        filter: {datetime_geq: $accountSince, datetime_lt: $until}
      ) { sum { requests cpuTimeUs } }
      hourInvocations: durableObjectsInvocationsAdaptiveGroups(
        limit: 100
        filter: {datetime_geq: $hourSince, datetime_lt: $hourUntil}
      ) {
        dimensions { type }
        sum { requests }
      }
      hourPeriodic: durableObjectsPeriodicGroups(
        limit: 1
        filter: {datetime_geq: $hourSince, datetime_lt: $hourUntil}
      ) { sum { rowsRead rowsWritten duration inboundWebsocketMsgCount } }
      hourWorkers: workersInvocationsAdaptive(
        limit: 1
        filter: {datetime_geq: $hourSince, datetime_lt: $hourUntil}
      ) { sum { requests cpuTimeUs } }
    }
  }
}`

type Group = {
  dimensions?: { objectId?: string; type?: string; date?: string }
  sum?: {
    requests?: number
    rowsRead?: number
    rowsWritten?: number
    duration?: number
    inboundWebsocketMsgCount?: number
    cpuTimeUs?: number
  }
}
type Data = {
  viewer?: {
    accounts?: {
      durableObjectsInvocationsAdaptiveGroups?: Group[]
      durableObjectsPeriodicGroups?: Group[]
      days?: Group[]
      accountInvocations?: Group[]
      accountPeriodic?: Group[]
      accountWorkers?: Group[]
      hourInvocations?: Group[]
      hourPeriodic?: Group[]
      hourWorkers?: Group[]
    }[]
  }
}
type Answer = Asked<Data>

// The answer as rows, by object id. A group with no id has nobody to charge;
// an id outside this deployment is never matched by its store binding.
export let read = (answer: Answer): Map<string, Counts> => {
  let account = said(answer)?.viewer?.accounts?.[0]
  let by = new Map<string, Counts>()
  let of = (name: string) => {
    let row = by.get(name)
    if (!row) by.set(name, row = none())
    return row
  }
  for (let g of account?.durableObjectsInvocationsAdaptiveGroups ?? []) {
    if (g.dimensions?.objectId) {
      let row = of(g.dimensions.objectId)
      let n = g.sum?.requests ?? 0
      row.requests += n
      if (g.dimensions.type == 'hibernation') {
        row.ws_hibernated += n
        row.ws_messages += n
      }
    }
  }
  for (let g of account?.durableObjectsPeriodicGroups ?? []) {
    if (!g.dimensions?.objectId) continue
    let row = of(g.dimensions.objectId)
    row.ws_messages += g.sum?.inboundWebsocketMsgCount ?? 0
    row.rows_read += g.sum?.rowsRead ?? 0
    row.rows_written += g.sum?.rowsWritten ?? 0
  }
  return by
}

// The answer's requests by object and day.
export let daysOfAnswer = (
  answer: Answer,
): Map<string, Record<string, number>> => {
  let by = new Map<string, Record<string, number>>()
  for (let g of said(answer)?.viewer?.accounts?.[0]?.days ?? []) {
    let { objectId, date } = g.dimensions ?? {}
    if (!objectId || !date) continue
    let days = by.get(objectId) ?? {}
    days[date] = (days[date] ?? 0) + (g.sum?.requests ?? 0)
    by.set(objectId, days)
  }
  return by
}

// Unlike the app meter, the alert covers the whole Cloudflare account: its
// directory object, other Workers and any object not named by this deploy,
// and every Worker's requests and CPU, which is where a spike of visits to a
// published app lands: yak-front answers it from the cache and no store hears.
// The ungrouped aliases are one row each, so the 10,000-app meter limit cannot
// truncate these totals. Active-socket messages live in periodic metrics;
// hibernated-socket messages live in invocations. The monthly allowance warning
// counts both as raw events; the settled hour discounts messages for pricing.
let sum = (groups: Group[], key: keyof NonNullable<Group['sum']>) =>
  groups.reduce((total, group) => total + (group.sum?.[key] ?? 0), 0)

let totals = (
  invocations: Group[],
  periodic: Group[],
  workers: Group[] = [],
) => ({
  requests: sum(invocations, 'requests') +
    sum(periodic, 'inboundWebsocketMsgCount'),
  rows_read: sum(periodic, 'rowsRead'),
  rows_written: sum(periodic, 'rowsWritten'),
  duration: sum(periodic, 'duration'),
  workers: sum(workers, 'requests'),
  cpu: sum(workers, 'cpuTimeUs') / 1000,
})

export let accountOf = (
  answer: Answer,
  at: string,
  month: string,
): Usage | null => {
  let account = answer.data?.viewer?.accounts?.[0]
  if (!account) return null
  if (!account.accountInvocations || !account.accountPeriodic) {
    throw new Error('analytics: account usage is absent')
  }
  return {
    month,
    at,
    ...totals(
      account.accountInvocations,
      account.accountPeriodic,
      account.accountWorkers,
    ),
  }
}

export let interval = (now: Date): { since: string; until: string } => {
  let until = Math.floor((now.getTime() - 10 * 60_000) / 3_600_000) * 3_600_000
  return {
    since: new Date(until - 3_600_000).toISOString(),
    until: new Date(until).toISOString(),
  }
}

export let settled = (answer: Answer, now: Date): SettledHour | null => {
  let account = answer.data?.viewer?.accounts?.[0]
  if (!account) return null
  let { hourInvocations, hourPeriodic, hourWorkers } = account
  if (!hourInvocations || !hourPeriodic || !hourWorkers) {
    throw new Error('analytics: hourly usage is absent')
  }
  let hibernated = sum(
    hourInvocations.filter((g) => g.dimensions?.type == 'hibernation'),
    'requests',
  )
  return {
    ...interval(now),
    ...totals(hourInvocations, hourPeriodic, hourWorkers),
    requests: sum(hourInvocations, 'requests'),
    ws_hibernated: hibernated,
    ws_messages: hibernated + sum(hourPeriodic, 'inboundWebsocketMsgCount'),
  }
}

/** Query the provider for object and account usage over the named windows. */
export let usage = (
  env: Analytics,
  variables: {
    account: string
    since: string
    accountSince: string
    recent: string
    until: string
    hourSince: string
    hourUntil: string
  },
): Promise<Answer> => ask<Data>(env, QUERY, variables)
