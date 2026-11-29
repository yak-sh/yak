import { type Answer, BURST, HOUR, type Metric, MINUTE } from './usage.ts'

export type ObjectId = { namespace: string; object: string }
export type ReadActivity = (
  id: ObjectId,
  since: number,
  until: number,
) => Promise<Answer | undefined>

/** Read each object once per look, even when several metrics crossed a floor. */
export let activityFor = (read: ReadActivity, since: number, until: number) => {
  let sampled = new Map<string, ReturnType<ReadActivity>>()
  return (id: ObjectId) => {
    let key = `${id.namespace} ${id.object}`
    let sample = sampled.get(key)
    if (!sample) sampled.set(key, sample = read(id, since, until))
    return sample
  }
}

// One storage group per minute, and one invocation group per minute and
// entry type. Keep the whole interval so a missing invocation group can
// count as zero.
export let ACTIVITY =
  `query UsageActivity($account: String!, $namespace: String!, $object: String!, $since: Time!, $until: Time!) {
  viewer {
    accounts(filter: {accountTag: $account}) {
      stored: durableObjectsPeriodicGroups(limit: 60, filter: {
        namespaceId: $namespace, objectId: $object, datetime_geq: $since, datetime_lt: $until
      }) { dimensions { datetimeMinute } sum { rowsRead rowsWritten duration } }
      entries: durableObjectsInvocationsAdaptiveGroups(limit: 1000, filter: {
        namespaceId: $namespace, objectId: $object, datetime_geq: $since, datetime_lt: $until
      }) { dimensions { datetimeMinute type } sum { requests } }
    }
  }
}`

type Minute = { spent: number; alarms: number; requests: number }

let minutes = (
  answer: Answer | undefined,
  name: string,
): Map<number, Minute> => {
  let sample = answer?.viewer?.accounts?.[0]
  let result = new Map<number, Minute>()
  if (!sample?.stored || !sample.entries || sample.entries.length >= 1000) {
    return result
  }
  let at = (time: string | undefined) => {
    let key = Date.parse(time ?? '')
    let minute = result.get(key) ?? { spent: 0, alarms: 0, requests: 0 }
    result.set(key, minute)
    return minute
  }
  for (let row of sample.stored) {
    at(row.dimensions.datetimeMinute).spent += row.sum[name] ?? 0
  }
  for (let row of sample.entries) {
    let minute = at(row.dimensions.datetimeMinute)
    if (row.dimensions.type == 'alarm') minute.alarms += row.sum.requests
    else minute.requests += row.sum.requests
  }
  return result
}

let sustained = (
  run: Minute[],
  floor: number,
  meets: (minute: Minute) => boolean,
) =>
  run.every((minute) =>
    minute.spent >= floor * MINUTE / HOUR && meets(minute)
  ) &&
  run.reduce((total, minute) => total + minute.spent, 0) >= floor

/** Look for five consecutive costly minutes. An alarm storm can appear
 * alongside live traffic, so count alarms separately from incoming work. */
export let runaway = (
  answer: Answer | undefined,
  metric: Metric,
  since: number,
  until: number,
  costly: boolean,
): string | undefined => {
  let seen = minutes(answer, metric.name)
  for (let end = since + BURST; end <= until; end += MINUTE) {
    let run = Array.from(
      { length: BURST / MINUTE },
      (_, i) => seen.get(end - BURST + i * MINUTE),
    )
    if (!run.every((minute) => minute != null)) continue
    if (
      sustained(
        run,
        metric.floor,
        (m) => m.alarms >= Math.max(60, 10 * m.requests),
      )
    ) {
      return 'costly alarm loop'
    }
    if (costly && sustained(run, metric.floor, (m) => m.requests == 0)) {
      return 'sustained usage without incoming requests'
    }
  }
}
