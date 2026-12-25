// What the runtime killed for its limits with nobody there to see it: a
// Durable Object's alarm, or a message on one of its hibernated sockets
// (M-37965). A kill runs none of our code, so the object cannot say so, and
// its alarm's retry cannot tell a kill from a move or a deploy's restart. A
// fetch's kill is reported by the caller its words reach (door.ts,
// @yaks/durable-object `killed`). For these two the only record is
// Cloudflare's own: the outcome of every invocation, by the object's name,
// minute and version, in the same analytics the meter reads (usage.ts).
// Workers Logs can add the jobs still active in the killed invocation.
//
// Analytics never says so of an isolate past its memory: it counts what was
// running as `scriptThrewException` (T-9210). Workers Logs keeps the runtime's
// words, so those deaths are read there, whatever each object was running.
//
// The directory's kill sweep (./effects.ts `report_kills`) reads the minutes since
// the last run finished and reports each kill it finds, once.
import { type Analytics, ask, said } from '@yaks/cloudflare/analytics'
import { alarmKills } from '@yaks/cloudflare/alarm-logs'
import { filter, telemetry } from '@yaks/cloudflare/observability'
import { objectHosts, objectScript } from './object-hosts.ts'
import { normalize } from '@yaks/tracker/report'
import { defect, masked } from '@yaks/workerd/defects'
import { sleep } from '@yaks/fp'

/** What the sweep reads Cloudflare with. */
export type Env = Analytics & {
  CF_ACCOUNT?: string
  CF_ALARM_LOGS_TOKEN?: string
  WORKER_NAME?: string
}

/** How often the sweep runs, and so how late a kill is heard. */
export let EVERY = '5m'
let STEP = 5 * 60_000
// How far behind now analytics has finished counting a minute.
let LAG = 5 * 60_000
// The furthest back a run reads after the sweep stood still.
let DAY = 86_400_000

export let QUERY =
  `query Kills($account: string!, $script: string!, $since: string!, $until: string!) {
  viewer {
    accounts(filter: {accountTag: $account}) {
      durableObjectsInvocationsAdaptiveGroups(
        limit: 1000
        filter: {
          datetime_geq: $since
          datetime_lt: $until
          scriptName: $script
          status_like: "exceeded%"
          type_in: ["alarm", "hibernation"]
        }
        orderBy: [datetimeMinute_ASC]
      ) {
        dimensions { datetimeMinute name objectId scriptVersion status type }
        sum { requests }
      }
    }
  }
}`

export type Kill = {
  dimensions: {
    datetimeMinute: string
    name?: string | null
    objectId: string
    scriptVersion?: string | null
    status: string
    type: string
  }
  sum: { requests: number }
}
type Data = {
  viewer?: {
    accounts?: { durableObjectsInvocationsAdaptiveGroups?: Kill[] }[]
  }
}

let minute = (ms: number) => new Date(ms - ms % 60_000).toISOString()

/**
 * The minutes a run reads: on from where the last one finished, up to the
 * minute analytics has finished counting, and never more than a day back.
 * The first run reads one step's worth. Nothing new to read is null.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let now = Date.parse('2026-10-13T15:12:30Z')
 * assertEquals(span(null, now), {
 *   since: '2026-10-13T15:02:00.000Z',
 *   until: '2026-10-13T15:07:00.000Z',
 * })
 * assertEquals(span('2026-10-13T15:01:00.000Z', now)?.since, '2026-10-13T15:01:00.000Z')
 * assertEquals(span('2026-10-01T00:00:00.000Z', now)?.since, '2026-10-12T15:07:00.000Z')
 * assertEquals(span('2026-10-13T15:07:00.000Z', now), null)
 * ```
 */
export let span = (
  through: string | null | undefined,
  now: number,
): { since: string; until: string } | null => {
  let until = Date.parse(minute(now - LAG))
  let since = Math.max(
    through ? Date.parse(through) : until - STEP,
    until - DAY,
  )
  return since < until
    ? {
      since: new Date(since).toISOString(),
      until: new Date(until).toISOString(),
    }
    : null
}

let WHAT: Record<string, string> = {
  alarm: 'alarm',
  hibernation: 'socket message',
}

let reported = (
  report: typeof defect,
  d: Kill['dimensions'],
  count: number,
  jobs = '',
  trace?: string,
) => {
  let work = jobs ? `alarm (${jobs})` : WHAT[d.type] ?? d.type
  let error = new Error(`a Durable Object's ${work} was killed: ${d.status}`)
  // The runtime did not supply a stack for this invocation.
  delete error.stack
  report(
    error,
    {
      request: jobs ? `alarm ${jobs}` : d.type,
      ...jobs ? { jobs } : {},
      ...trace ? { trace } : {},
      store: d.name || d.objectId,
      at: d.datetimeMinute,
      count: String(count),
    },
    d.scriptVersion ? { commit: d.scriptVersion } : {},
  )
}

let note = (
  report: typeof defect,
  { dimensions: d, sum }: Kill,
  logs: Awaited<ReturnType<typeof alarmKills>>,
) => {
  let kept = d.type == 'alarm'
    ? logs.filter((log) =>
      log.object == d.objectId && log.minute == Date.parse(d.datetimeMinute) &&
      log.version == (d.scriptVersion || undefined) && log.status == d.status &&
      log.jobs.length
    )
    : []
  if (kept.length > sum.requests) kept = []
  for (let log of kept) reported(report, d, 1, log.jobs.join(', '), log.trace)
  if (kept.length < sum.requests) {
    reported(report, d, sum.requests - kept.length)
  }
}

type Death = {
  object: string
  script: string
  work: string
  at: string
  version?: string
  trace?: string
}

let MEMORY = 'exceeded its memory limit'
// The runtime's words, which key the bug as a kill met live does.
let RESET = "Durable Object's isolate exceeded its memory limit and was reset."

let kernelOf = (script: string) => script.replace(/-(store|builder)/, '')

// The kernel and the Workers its objects run in, from any one's name.
let scriptsOf = (script: string): string[] => {
  let kernel = kernelOf(script)
  return [
    kernel,
    ...(Object.keys(objectHosts) as (keyof typeof objectHosts)[])
      .map((kind) => objectScript(kernel, kind)),
  ]
}

/** The objects whose isolate ran out of memory in a window, once a minute
 * each, however many of its requests logged the reset. */
export let memoryDeaths = async (
  { account, script, token, since, until }: {
    account: string
    script: string
    token: string
    since: string
    until: string
  },
  go: typeof fetch = fetch,
): Promise<Death[]> => {
  let { events } = await telemetry({
    CF_ACCOUNT: account,
    token,
    id: 'yak-memory-deaths',
    since: Date.parse(since),
    until: Date.parse(until),
    limit: 1000,
    datasets: ['cloudflare-workers'],
    filters: [
      filter('$metadata.service', scriptsOf(script).join(','), 'in'),
      filter('$metadata.error', MEMORY, 'includes'),
    ],
  }, go)
  let deaths = new Map<string, Death>()
  for (let { timestamp, $metadata: m = {}, $workers: w = {} } of events) {
    if (typeof w.durableObjectId != 'string') continue
    let at = minute(timestamp)
    deaths.set(`${w.durableObjectId} ${at}`, {
      object: w.durableObjectId,
      script: String(w.scriptName),
      work: String(m.trigger ?? w.eventType),
      at,
      version: (w.scriptVersion as { id?: string } | undefined)?.id,
      trace: m.traceId as string | undefined,
    })
  }
  return [...deaths.values()]
}

// An alarm's trigger is the time it was set for, which would make each death
// a bug of its own. The error says the death in words of its own: a report in
// the runtime's is tagged with what this isolate runs (defects.ts `captured`),
// which is the sweep, not what died.
let mourned = (report: typeof defect, d: Death) => {
  let work = /^[A-Z]+ \//.test(d.work) ? masked(d.work) : 'outside a request'
  let error = new Error(`a Durable Object ran out of memory: ${d.script}`)
  delete error.stack
  report(error, {
    request: d.work,
    store: d.object,
    script: d.script,
    at: d.at,
    ...d.trace ? { trace: d.trace } : {},
  }, {
    fault: `reset:${normalize(RESET)} in ${d.script} ${work}`,
    at: d.at,
    ...d.version ? { commit: d.version } : {},
  })
}

/** Read the kills since `through` and report each, to the tracker unless a
 * `report` is given. Answers how far it read, for the next run to read on
 * from, or null when it read nothing. */
export let swept = async (
  env: Env,
  through: string | null | undefined,
  now: number,
  report: typeof defect = defect,
  wait: (ms: number) => Promise<void> = sleep,
  read: typeof ask<Data> = ask,
  observe = alarmKills,
  mourn = memoryDeaths,
): Promise<string | null> => {
  let window = span(through, now)
  if (!window || !env.CF_ANALYTICS_TOKEN) return null
  let account = env.CF_ACCOUNT ?? ''
  // The Worker the stores run in, whichever Worker the sweep runs in.
  let script = objectScript(kernelOf(env.WORKER_NAME ?? 'yak'), 'Store')
  let answer = await read(env, QUERY, { account, script, ...window }, wait)
  let kills = said(answer)?.viewer?.accounts?.[0]
    ?.durableObjectsInvocationsAdaptiveGroups ?? []
  let token = env.CF_ALARM_LOGS_TOKEN
  let logs = token && account &&
      kills.some(({ dimensions }) => dimensions.type == 'alarm')
    ? await observe({ account, script, token, ...window }).catch((error) => {
      report(error, { request: 'alarm kill attribution' })
      return []
    })
    : []
  // Read before anything is reported: a read that fails is a run made again.
  let deaths = token && account
    ? await mourn({ account, script, token, ...window })
    : []
  for (let kill of kills) note(report, kill, logs)
  for (let death of deaths) mourned(report, death)
  return window.until
}
