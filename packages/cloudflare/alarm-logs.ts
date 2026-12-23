/** Match a limit kill to the work that started and did not finish in the
 * killed invocation. Workers Logs holds the marks even when code no longer
 * runs. Analytics remains the authority on whether a kill occurred. */
import {
  type Event as Raw,
  type Filter,
  filter,
  telemetry,
} from './observability.ts'

export let MARK = 'yak alarm work'

export type Mark = {
  message: typeof MARK
  job: string
  mark: string
  phase: 'start' | 'end'
}

/** Run a job between its start and end marks. Each carries `about`, the ids
 * that say what the job ran for. */
export let marked = async <T>(
  job: string,
  run: () => T | Promise<T>,
  log: (mark: Mark) => void = console.log,
  about: Record<string, string> = {},
): Promise<T> => {
  let mark = String(crypto.randomUUID())
  log({ ...about, message: MARK, job, mark, phase: 'start' })
  try {
    return await run()
  } finally {
    log({ ...about, message: MARK, job, mark, phase: 'end' })
  }
}

type Event = Omit<Raw, 'source' | '$metadata' | '$workers'> & {
  source?: Partial<Mark>
  $metadata?: { requestId?: string; traceId?: string }
  $workers?: {
    eventType?: string
    outcome?: string
    durableObjectId?: string
    scriptVersion?: { id?: string }
  }
}

type Query = {
  account: string
  token: string
  script: string
  since: string
  until: string
}
// Only a complete answer attributes a kill: a cut one could miss the mark
// that ended a job.
let events = async (q: Query, filters: Filter[], go: typeof fetch) => {
  let { events, count } = await telemetry({
    CF_ACCOUNT: q.account,
    token: q.token,
    id: 'yak-alarm-kills',
    since: Date.parse(q.since),
    until: Date.parse(q.until),
    limit: 1000,
    datasets: ['cloudflare-workers'],
    filters: [filter('$metadata.service', q.script), ...filters],
  }, go)
  return count > events.length ? [] : events as Event[]
}

type Kill = {
  object: string
  minute: number
  version?: string
  status: string
  jobs: string[]
  trace?: string
}

let jobsOf = (marks: Event[]): string[] => {
  let began = new Map<string, string>(), ended = new Set<string>()
  for (let { source } of marks) {
    if (source?.message != MARK || !source.mark || !source.job) continue
    if (source.phase == 'start') began.set(source.mark, source.job)
    if (source.phase == 'end') ended.add(source.mark)
  }
  return [
    ...new Set([...began].filter(([id]) => !ended.has(id)).map(([, j]) => j)),
  ]
    .sort()
}

/** The job names come from the same runtime request as the kill. A mark
 * from another alarm, including a retry in the same minute, says nothing
 * about this invocation. Detached work can have more than one active job. */
export let alarmKills = async (
  q: Query,
  go: typeof fetch = fetch,
): Promise<Kill[]> => {
  let killed = await events(q, [
    filter('$workers.eventType', 'alarm'),
    filter('$workers.outcome', 'exceeded', 'starts_with'),
  ], go)
  let ids = killed.flatMap((e) => e.$metadata?.requestId ?? [])
  if (!ids.length) return []
  let marks = await events({
    ...q,
    since: new Date(Date.parse(q.since) - 15 * 60_000).toISOString(),
  }, [
    filter('$metadata.requestId', ids.join(','), 'in'),
    filter('$metadata.message', MARK),
  ], go)
  return killed.flatMap((event) => {
    let { durableObjectId: object, outcome: status, scriptVersion } =
      event.$workers ?? {}
    let request = event.$metadata?.requestId
    if (!object || !status || !request) return []
    return [{
      object,
      minute: Math.floor(event.timestamp / 60_000) * 60_000,
      version: scriptVersion?.id,
      status,
      jobs: jobsOf(marks.filter((e) => e.$metadata?.requestId == request)),
      trace: event.$metadata?.traceId,
    }]
  })
}
