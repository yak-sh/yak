// The usage watch: what each Worker and each Durable Object on the account did
// in the last hour, beside what it does in an ordinary hour. A rolling
// five-minute read also finds short, expensive storage bursts. Cloudflare
// keeps the numbers and the box's reporter files jumps through its spool, so
// the platform tracker can hear about a jump in its own usage.
//
// A subject's normal is its median hour over the 48 before (an hour it did
// nothing counts as nothing). An hour is past its normal when it is at least
// `RISE` times that normal and past it by the metric's `floor`: about a cent an
// hour at Cloudflare's prices, a few dollars a month if it stays. A bug filed
// is a failure someone has to fix, and an hour past its normal is often work
// that finished, so a jump is an hour past its normal whose run (the hours
// past it in a row, this one the last) says one of two things:
//
// - The rise stays: the run has lasted `STAYS` hours. Work done in under an
//   hour touches at most two hours of the clock, so a third says it did not
//   finish.
// - It is worth a look even once: the run is past its normal by `ONCE` floors
//   in all, a day of the floor. A run that size once a day costs as much in a
//   month as the floor does staying. Counting the run, not its last hour, gives
//   the same answer wherever an hour's end cuts the work.
//
// Request volume alone is traffic, not a failure. Worker CPU is compared with
// its ordinary hourly CPU scaled up by the rise in requests, so more visitors
// doing the same work do not file a bug. Storage and duration keep their raw
// cost comparison, including work that loops without any request traffic.
// Anything else is quiet. yak-trash's daily sweep wrote 74,519 rows in the
// yak/platform object in seven minutes of 2026-10-28's 04:00Z hour, under four
// floors (7 cents), and the next hour was back to normal: work that finished.
// On 2026-10-17 the platform tracker's object wrote 422k then 785k rows in two
// hours, 60 floors, and its reads went from about 1M an hour to 518M and 424M,
// then stayed at 15M or more for ten days (T-132729): a jump from the first
// hour of reads, the second of writes, and each later hour the reads stayed
// past their normal.
import { derivedEid } from '@yaks/graph/identity'

export let HOUR = 3_600_000
export let MINUTE = 60_000
export let BURST = 5 * MINUTE
/** The hours a subject's normal is the median of. */
export let BEFORE = 48
/** How many times its normal an hour must be to be past it. */
export let RISE = 2
/** How many hours running past its normal make a rise that stays. */
export let STAYS = 3
/** How many floors a run of hours must be past its normal by, in all, to be
 * worth a look even if it ends there: a day of the floor. */
export let ONCE = 24

/** A measure of usage: where analytics keeps it, and how much more than
 * normal is worth a look. */
export type Metric = {
  name: string
  /** what the subject did, before its amount */
  did: string
  unit: string
  /** how many of what analytics counts make one `unit`, where they differ */
  per?: number
  floor: number
}

export let METRICS: Record<string, Metric> = {
  rowsRead: { name: 'rowsRead', did: 'read', unit: 'rows', floor: 10e6 },
  rowsWritten: {
    name: 'rowsWritten',
    did: 'wrote',
    unit: 'rows',
    floor: 20_000,
  },
  duration: { name: 'duration', did: 'ran', unit: 'GB-s', floor: 1_000 },
  requests: {
    name: 'requests',
    did: 'answered',
    unit: 'requests',
    floor: 50_000,
  },
  cpuTimeUs: {
    name: 'cpuTimeUs',
    did: 'spent',
    unit: 'CPU seconds',
    per: 1e6,
    floor: 600e6,
  },
}

/** Every Worker's and Durable Object's usage by the hour, from `since` to
 * `until`. The object's invocations by type are read for the last hour only:
 * they say which entry point (fetch, alarm, RPC, socket) did the work. */
export let QUERY =
  `query Usage($account: String!, $since: Time!, $until: Time!, $last: Time!) {
  viewer {
    accounts(filter: {accountTag: $account}) {
      workers: workersInvocationsAdaptive(
        limit: 10000
        filter: {datetime_geq: $since, datetime_lt: $until}
      ) {
        dimensions { scriptName datetimeHour }
        sum { requests cpuTimeUs }
      }
      stored: durableObjectsPeriodicGroups(
        limit: 10000
        filter: {datetime_geq: $since, datetime_lt: $until}
      ) {
        dimensions { namespaceId objectId name datetimeHour }
        sum { rowsRead rowsWritten duration }
      }
      called: durableObjectsInvocationsAdaptiveGroups(
        limit: 10000
        filter: {datetime_geq: $since, datetime_lt: $until}
      ) {
        dimensions { namespaceId objectId datetimeHour }
        sum { requests }
      }
      entries: durableObjectsInvocationsAdaptiveGroups(
        limit: 10000
        filter: {datetime_geq: $last, datetime_lt: $until}
      ) {
        dimensions { scriptName namespaceId objectId name type }
        sum { requests }
      }
    }
  }
}`

export let BURST_QUERY =
  `query Burst($account: String!, $since: Time!, $until: Time!) {
  viewer {
    accounts(filter: {accountTag: $account}) {
      stored: durableObjectsPeriodicGroups(
        limit: 10000
        filter: {datetime_geq: $since, datetime_lt: $until}
      ) {
        dimensions { namespaceId objectId name }
        sum { rowsRead rowsWritten }
      }
    }
  }
}`

type Group = {
  dimensions: Record<string, string | undefined>
  sum: Record<string, number>
}
export type Answer = {
  viewer?: {
    accounts?: {
      workers?: Group[]
      stored?: Group[]
      called?: Group[]
      entries?: Group[]
    }[]
  }
}

/** What the look asks Cloudflare for an hour (ms, on the hour). */
export let variables = (account: string, hour: number) => ({
  account,
  since: new Date(hour - BEFORE * HOUR).toISOString(),
  until: new Date(hour + HOUR).toISOString(),
  last: new Date(hour).toISOString(),
})

export let burstVariables = (account: string, since: number) => ({
  account,
  since: new Date(since).toISOString(),
  until: new Date(since + BURST).toISOString(),
})

/** One subject's hours of one metric. */
export type Series = {
  /** `worker <script>` or `object <namespace> <object>` */
  subject: string
  metric: Metric
  hours: Map<number, number>
}

/** Who a subject is, in words and as tags. */
export type Who = {
  said: string
  tags: Record<string, string>
}

let object = (d: Group['dimensions']) => `object ${d.namespaceId} ${d.objectId}`

let owner = (d: Group['dimensions'], name = d.name): Who => ({
  said: `Durable Object ${d.objectId?.slice(0, 12)}` +
    (name ? ` (named ${name})` : '') + ` in namespace ${d.namespaceId}`,
  tags: {
    namespace: String(d.namespaceId),
    object: String(d.objectId),
    ...name ? { name } : {},
  },
})

/** The answer as series, and who each subject is. */
export let readings = (answer: Answer) => {
  let account = answer.viewer?.accounts?.[0] ?? {}
  let series = new Map<string, Series>()
  let who = new Map<string, Who>()
  let add = (subject: string, group: Group, names: string[]) => {
    let at = Date.parse(group.dimensions.datetimeHour ?? '')
    for (let name of names) {
      let key = `${subject} ${name}`
      let s = series.get(key) ??
        { subject, metric: METRICS[name], hours: new Map() }
      s.hours.set(at, (s.hours.get(at) ?? 0) + (group.sum[name] ?? 0))
      series.set(key, s)
    }
  }
  for (let g of account.workers ?? []) {
    let subject = `worker ${g.dimensions.scriptName}`
    who.set(subject, {
      said: `The ${g.dimensions.scriptName} Worker`,
      tags: { worker: String(g.dimensions.scriptName) },
    })
    add(subject, g, ['requests', 'cpuTimeUs'])
  }
  let identify = (g: Group) => {
    let d = g.dimensions, subject = object(d)
    let name = d.name || who.get(subject)?.tags.name
    who.set(subject, owner(d, name))
    return subject
  }
  for (let g of account.stored ?? []) {
    add(identify(g), g, ['rowsRead', 'rowsWritten', 'duration'])
  }
  for (let g of account.called ?? []) {
    add(identify(g), g, ['requests'])
  }
  // The last hour's entry points, most first, and the object's name.
  let entries = new Map<string, Group[]>()
  for (let g of account.entries ?? []) {
    let subject = object(g.dimensions)
    entries.set(subject, [...entries.get(subject) ?? [], g])
  }
  for (let [subject, groups] of entries) {
    let named = groups.find((g) => g.dimensions.name) ?? groups[0]
    identify(named)
    let known = who.get(subject)!
    let by = new Map<string, number>()
    for (let g of groups) {
      let type = String(g.dimensions.type)
      by.set(type, (by.get(type) ?? 0) + g.sum.requests)
    }
    let mix = [...by].sort((a, b) => b[1] - a[1])
      .map(([type, n]) => `${count(n)} ${type}`).join(', ')
    // An object's invocations can carry different script names. Its storage
    // usage belongs to its namespace regardless of those labels.
    let scripts = [...new Set(groups.map((g) => g.dimensions.scriptName))]
      .filter((name) => name && name != '__unknown__').sort().join(', ')
    who.set(subject, {
      ...known,
      tags: { ...known.tags, ...scripts ? { scripts } : {}, entries: mix },
    })
  }
  return { series: [...series.values()], who }
}

/// median([3, 1, 2]) -> 2
/// median([4, 1, 3, 2]) -> 2.5
/// median([]) -> 0
export let median = (xs: number[]) => {
  let s = [...xs].sort((a, b) => a - b), m = s.length >> 1
  return !s.length ? 0 : s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/// count(264528274) -> '264.5M'
/// count(480_000) -> '480k'
/// count(1340) -> '1,340'
/// count(98) -> '98'
/** An amount as a person reads it. The thousands are grouped by hand: a
 * locale's formatter loads ICU's data the first time a process asks for it,
 * tens of milliseconds for one comma. */
export let count = (n: number) =>
  n >= 1e9
    ? `${+(n / 1e9).toFixed(1)}B`
    : n >= 1e6
    ? `${+(n / 1e6).toFixed(1)}M`
    : n >= 1e5
    ? `${Math.round(n / 1e3)}k`
    : String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, ',')

/** An hour a subject used far more of a metric than it normally does. */
export type Jump = {
  subject: string
  metric: Metric
  hour: number
  value: number
  normal: number
  /** how many hours running, this one the last, it has been past its normal */
  running: number
  /** Earlier hours in this run already account for a report. */
  continuing: boolean
}

let jumpWorth = (metric: Metric, hours: number, over: number) =>
  hours >= STAYS || over >= ONCE * metric.floor

/// let read = (normal: number, ...ran: number[]) => jumps([{ subject: 'worker w', metric: METRICS.rowsRead, hours: new Map([...Array(49 - ran.length).fill(normal), ...ran].map((v, i) => [i * HOUR, v])) }], 48 * HOUR).map((j) => j.running)
/// read(3e6, 47e6) -> []
/// read(3e6, 47e6, 47e6) -> []
/// read(3e6, 47e6, 47e6, 47e6) -> [3]
/// read(3e6, 250e6) -> [1]
/// read(3e6, 125e6, 125e6) -> [2]
/// read(30e6, 47e6, 47e6, 47e6) -> []
/// read(1e3, 5e6, 5e6, 5e6) -> []
/** The jumps of the hour at `hour` (ms, on the hour). */
export let jumps = (series: Series[], hour: number): Jump[] =>
  series.flatMap(({ subject, metric, hours }) => {
    if (metric.name == 'requests') return []
    let at = (i: number) => hours.get(hour - i * HOUR) ?? 0
    let before = (read: (i: number) => number) =>
      median(Array.from({ length: BEFORE }, (_, i) => read(i + 1)))
    let ordinary = before(at)
    let requests = metric.name == 'cpuTimeUs'
      ? series.find((s) => s.subject == subject && s.metric.name == 'requests')
        ?.hours
      : undefined
    let calls = (i: number) => requests?.get(hour - i * HOUR) ?? 0
    let traffic = before(calls)
    let normalAt = (i: number) =>
      metric.name == 'cpuTimeUs' && traffic
        ? ordinary * Math.max(1, calls(i) / traffic)
        : ordinary
    let run: number[] = []
    for (let i = 0; i <= BEFORE; i++) {
      let normal = normalAt(i), value = at(i)
      if (value < RISE * normal || value - normal < metric.floor) break
      run.push(value - normal)
    }
    let over = run.reduce((a, b) => a + b, 0)
    return jumpWorth(metric, run.length, over)
      ? [{
        subject,
        metric,
        hour,
        value: at(0),
        normal: normalAt(0),
        running: run.length,
        continuing: jumpWorth(metric, run.length - 1, over - run[0]),
      }]
      : []
  })

/** A jump, as the error the tracker is handed. */
export class UsageJump extends Error {
  override name = 'UsageJump'
}

let faultOf = (subject: string, metric: Metric) =>
  `usage jump|${subject}|${metric.name}`

// An object that spends a quarter dollar on one kind of rows in five
// minutes is worth reporting immediately. The hourly watch still detects
// smaller sustained increases. Group by identity because a name can change
// within a window.
let burstLimits = { rowsRead: 250e6, rowsWritten: 250_000 }

export let bursts = (answer: Answer, since: number) => {
  let groups = new Map<string, Group>()
  for (let row of answer.viewer?.accounts?.[0]?.stored ?? []) {
    let key = object(row.dimensions)
    let group = groups.get(key)
    groups.set(key, {
      dimensions: row.dimensions.name
        ? row.dimensions
        : group?.dimensions ?? row.dimensions,
      sum: {
        rowsRead: (group?.sum.rowsRead ?? 0) + (row.sum.rowsRead ?? 0),
        rowsWritten: (group?.sum.rowsWritten ?? 0) + (row.sum.rowsWritten ?? 0),
      },
    })
  }
  let at = new Date(since).toISOString()
  let bucket = new Date(Math.floor((since + BURST - 1) / BURST) * BURST)
    .toISOString()
  return [...groups].flatMap(([subject, group]) =>
    Object.entries(burstLimits).flatMap(([name, limit]) => {
      let value = group.sum[name]
      if (value < limit) return []
      let who = owner(group.dimensions), metric = METRICS[name]
      let fault = faultOf(subject, metric)
      return [{
        error: new UsageJump(
          `${who.said} ${metric.did} ${count(value)} ${metric.unit} in the ` +
            `five minutes from ${at} (Cloudflare's analytics).`,
        ),
        context: {
          fault,
          eid: derivedEid(`${fault}|burst|${bucket}`),
          windowStart: at,
          tags: {
            ...who.tags,
            metric: name,
            value: String(value),
            minutes: '5',
          },
        },
      }]
    })
  )
}

/// report({ subject: 'worker w', metric: METRICS.cpuTimeUs, hour: 0, value: 1.3e9, normal: 126.5e6, running: 3, continuing: false }).error.message.split(' in the hour')[0] -> 'worker w spent 1,300 CPU seconds'
/** A jump as the tracker files it: the error, and the context that groups
 * every hour of one subject's metric on one bug, an hour's report landing
 * once however often it is sent. */
export let report = (jump: Jump, who?: Who) => {
  let { subject, metric, hour, value, normal, running } = jump
  let said = (n: number) => count(n / (metric.per ?? 1))
  let fault = faultOf(subject, metric)
  let at = new Date(hour).toISOString()
  let times = normal ? `, ${+(value / normal).toFixed(1)} times` : ''
  let stayed = running > 1
    ? ` It has been past its normal ${running} hours running.`
    : ''
  let entries = who?.tags.entries
    ? ` Its entry points: ${who.tags.entries}.`
    : ''
  return {
    error: new UsageJump(
      `${who?.said ?? subject} ${metric.did} ${said(value)} ${metric.unit} ` +
        `in the hour from ${at}${times} its normal of ${said(normal)} an ` +
        `hour, the median of the ${BEFORE} before (Cloudflare's analytics).` +
        (metric.name == 'cpuTimeUs'
          ? ' Its normal allows for increased request volume.'
          : '') +
        stayed + entries,
    ),
    context: {
      fault,
      eid: derivedEid(`${fault}|${at}`),
      windowStart: at,
      tags: {
        ...who?.tags,
        metric: metric.name,
        hour: at,
        value: String(value),
        normal: String(normal),
        running: String(running),
      },
    },
  }
}
