// What yaks.app's Workers did, as Workers Logs kept it: the invocations, spans
// and console lines of one request's trace, or of a window. A fixer reads its
// bug's evidence here with the box's read-only Observability token. Only named
// fields are shown, each with the credentials an address carries out of sight
// (@yaks/tracker/report `redacted`): no headers, addresses or places.
import { CallError } from '@yaks/tools/errors'
import { redacted } from '@yaks/tracker/report'
import {
  type Event,
  type Filter,
  filter,
  type Telemetry,
  telemetry,
} from '@yaks/cloudflare/observability'

/** Workers Logs keeps a week. */
export let KEPT = 7 * 24 * 3_600_000
let HOUR = 3_600_000
// How far around a ray's own events its trace is read.
let AROUND = 15 * 60_000
/** The most events Workers Logs answers one query: it refuses 2,001 with a
 * 400. A trace or a minute of every Store runs to hundreds. */
export let MOST = 2000

export type Ask = {
  ray?: string
  trace?: string
  service?: string
  match?: string
  errors?: boolean
  since?: string
  until?: string
  limit?: number
}

type Read = Omit<Telemetry, 'CF_ACCOUNT' | 'WORKERS_API' | 'token'>

let hex = (name: string, value: string | undefined, size: number) => {
  if (value != undefined && !new RegExp(`^[0-9a-f]{${size}}$`).test(value)) {
    throw new CallError(name, `${name} is ${size} hex digits`)
  }
  return value
}
let instant = (name: string, value: string | undefined, fallback: number) => {
  if (value == undefined) return fallback
  let at = Date.parse(value)
  if (!Number.isFinite(at)) {
    throw new CallError(
      name,
      `${name} is a timestamp, such as 2026-12-07T21:35:39Z`,
    )
  }
  return at
}

/** The query an ask makes. A ray or trace reaches back the whole week unless
 * a window is named; a window alone defaults to the last hour. A ray is read
 * first for its traces (`traced`), then each trace whole. */
export let reading = (ask: Ask, now: number): Read => {
  let ray = hex('ray', ask.ray, 16), trace = hex('trace', ask.trace, 32)
  let limit = ask.limit ?? 50
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MOST) {
    throw new CallError('limit', `limit is 1..${MOST}`)
  }
  let until = instant('until', ask.until, now)
  let since = instant(
    'since',
    ask.since,
    until - (ray || trace ? KEPT : HOUR),
  )
  if (since >= until) throw new CallError('since', 'since is before until')
  let filters: Filter[] = [
    ...ray ? [filter('$metadata.rayId', ray)] : [],
    ...trace ? [filter('$metadata.traceId', trace)] : [],
    ...ask.service ? [filter('$metadata.service', ask.service)] : [],
    ...ask.match ? [filter('$metadata.message', ask.match, 'includes')] : [],
    ...ask.errors ? [filter('$metadata.level', 'error')] : [],
  ]
  if (!filters.length && until - since > 6 * HOUR) {
    throw new CallError(
      'since',
      'Name a ray, trace, service, match or errors for a window over six hours',
    )
  }
  return { id: 'yak-admin-logs', since, until, limit, filters }
}

/** The traces a ray's events belong to, to read each whole. */
export let traced = (events: Event[]): string[] => [
  ...new Set(events.flatMap((e) => {
    let id = e.$metadata?.traceId
    return typeof id == 'string' ? [id] : []
  })),
]

type Row = Record<string, unknown>
let object = (v: unknown): Row =>
  v && typeof v == 'object' && !Array.isArray(v) ? v as Row : {}
let at = (v: unknown, ...path: string[]): unknown =>
  path.reduce((o, k) => object(o)[k], v)
let text = (v: unknown) =>
  typeof v == 'string' ? v : typeof v == 'number' ? String(v) : ''
let shown = (v: unknown, size = 400) => {
  let s = redacted(text(v)).replace(/\s+/g, ' ').trim()
  return s.length > size ? s.slice(0, size - 1) + '…' : s
}
let short = (v: unknown, size: number) => text(v).slice(0, size)

// A console line's own fields: what code logged beside its message. A field
// holding a list or a record is shown as its JSON: a heavy frame's
// `statements` (workers/yak/build.ts `#measured`) were dropped, so the shapes
// that read a reset Builder's rows never reached the reader (bug 39d70e26).
// Each string in it is cut on its own: cut as one text, a long first statement
// hid the others and what every one of them read.
let nested = (v: unknown) =>
  shown(
    JSON.stringify(v, (_, x) => typeof x == 'string' ? shown(x, 4_000) : x),
    16_000,
  )
let logged = (source: unknown) =>
  Object.entries(object(source)).flatMap(([k, v]) =>
    k == 'level' || k == 'message' || v == null
      ? []
      : typeof v == 'object'
      ? [`${k}=${nested(v)}`]
      : [`${k}=${shown(String(v), 200)}`]
  )

/** One event as a line: when, which Worker, what kind and how it ended, its
 * redacted message, and the ids that join it to others. */
export let eventLine = (e: Event): string => {
  let m = e.$metadata ?? {}, w = e.$workers ?? {}, s = e.source
  let type = text(m.type)
  let kind = type == 'cf-worker-event'
    ? 'invocation'
    : type == 'span'
    ? 'span'
    : 'log'
  let what = kind == 'invocation'
    ? [
      text(w.eventType),
      text(w.entrypoint),
      ...[at(w, 'event', 'rpcMethods')].flat().map(text),
      text(w.outcome),
    ].filter(Boolean).join(' ')
    : ''
  let status = at(w, 'event', 'response', 'status') ??
    at(s, 'http', 'response', 'status_code')
  let ms = w.wallTimeMs ?? at(s, 'durationMS')
  let cpu = w.cpuTimeMs ?? at(s, 'cpu_time_ms')
  let url = kind == 'span' ? at(s, 'url', 'full') : undefined
  let error = text(m.error) && m.error != m.message
    ? `error=${shown(m.error)}`
    : ''
  let ids = [
    ['ray', m.rayId ?? at(s, 'cloudflare', 'ray_id')],
    ['request', m.requestId],
    ['trace', m.traceId],
    ['span', m.spanId],
    ['parent', m.parentSpanId],
    ['object', short(w.durableObjectId, 12)],
    [
      'version',
      short(at(w, 'scriptVersion', 'id') ?? at(s, 'faas', 'version'), 8),
    ],
  ].flatMap(([k, v]) => text(v) ? [`${k}=${text(v)}`] : [])
  return [
    new Date(e.timestamp).toISOString(),
    text(m.service) || '?',
    kind,
    text(m.level),
    what,
    text(status),
    text(ms) && `${text(ms)}ms`,
    text(cpu) && `cpu ${text(cpu)}ms`,
    shown(m.message),
    url && url != m.message ? shown(url) : '',
    error,
    ...kind == 'log' ? logged(s) : [],
    ...ids,
  ].filter(Boolean).join('  ')
}

/** The events oldest first, one line each, after a line saying how many of
 * how many matched, and what to narrow when the limit cut them. */
export let logLines = (
  events: Event[],
  count: number,
  read: Pick<Read, 'since' | 'until'>,
): string[] => {
  let window = `${new Date(read.since).toISOString()} to ${
    new Date(read.until).toISOString()
  }`
  let head = count > events.length
    ? `the newest ${events.length} of ${count} events, ${window}: narrow the window or the filters, or raise limit`
    : `${events.length} events, ${window}`
  return [
    head,
    ...[...events].sort((a, b) => a.timestamp - b.timestamp).map(eventLine),
  ]
}

/** Read what an ask names. A ray answers the whole of each trace it belongs
 * to: the invocations its request made and the spans and lines under them. */
export let observe = async (
  ask: Ask,
  door: { CF_ACCOUNT: string; token: string; now: number },
  go: typeof fetch = fetch,
): Promise<string[]> => {
  let read = reading(ask, door.now)
  let account = { CF_ACCOUNT: door.CF_ACCOUNT, token: door.token }
  let found = await telemetry({ ...account, ...read }, go)
  let traces = ask.ray ? traced(found.events) : []
  if (!traces.length) return logLines(found.events, found.count, read)
  let times = found.events.map((e) => e.timestamp)
  let whole: Read = {
    ...read,
    limit: ask.limit ?? 200,
    since: Math.max(read.since, Math.min(...times) - AROUND),
    until: Math.min(read.until, Math.max(...times) + AROUND),
    filters: [
      filter(
        '$metadata.traceId',
        traces.join(','),
        traces.length > 1 ? 'in' : 'eq',
      ),
      ...read.filters.filter((f) => f.key != '$metadata.rayId'),
    ],
  }
  let trace = await telemetry({ ...account, ...whole }, go)
  return logLines(trace.events, trace.count, whole)
}
