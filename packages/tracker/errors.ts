// yaks.app's errors as its trackers hold them, the platform's and every
// space's: their unresolved bugs, newest first, and how long the bugs
// resolved in a window took to fix. One report for every door that reads it:
// admin_errors on the box, and the platform admin's Operator on yaks.app.
import type { Bundle } from '@yaks/graph'
import { CallError } from '@yaks/tools/errors'
import { whom } from './brief.ts'
import { fixes, fixtime, opened, span } from './fixtime.ts'
import { explained } from './resolution.ts'
import { type Options, read } from './routes.ts'
import { everywhere } from './everywhere.ts'
import { request } from './remote.ts'

type Row = Record<string, unknown>
let object = (v: unknown): Row =>
  v && typeof v == 'object' && !Array.isArray(v) ? v as Row : {}
let text = (v: unknown): string =>
  typeof v == 'string' ? v : v == null ? '' : JSON.stringify(v)
let line = (v: unknown) => text(v).replace(/\s+/g, ' ').trim()
let time = (v: unknown): number => {
  let n = typeof v == 'number' ? v : Date.parse(text(v))
  return Number.isFinite(n) ? n : 0
}
let iso = (n: number) => n ? new Date(n).toISOString() : '?'

let UNITS: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86_400 }
// A duration, as --since takes it: 10m, 6h, 2d, or bare seconds.
let DURATION = /^(\d+)(s|m|h|d)?$/
// A time, as --since takes it: a date, then a time and a zone when given. A
// space may stand for the T between them.
let TIME =
  /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})?)?$/
// A time with no zone is UTC.
let utc = (value: string) => {
  let t = value.replace(' ', 'T')
  return t.includes('T') && !/(Z|[+-]\d{2}:\d{2})$/.test(t) ? `${t}Z` : t
}

/** Seconds in a window said as 10m, 6h or 2d. */
export let duration = (since: string): number => {
  let match = DURATION.exec(since)
  let seconds = match ? Number(match[1]) * UNITS[match[2] || 's'] : 0
  if (!Number.isSafeInteger(seconds) || seconds <= 0) {
    throw new CallError(
      'since',
      '--since needs a positive duration (for example 10m)',
    )
  }
  return seconds
}

/** When a window ending at `end` (epoch ms) starts, as --since says it: a
 * duration back from `end`, or a time. `admin errors` and `admin logs` both read
 * --since this way. */
export let windowStart = (since: string, end: number): number => {
  let at = DURATION.test(since) ? end - duration(since) * 1000 : timeOf(since)
  if (Number.isNaN(new Date(at).getTime())) {
    throw new CallError(
      'since',
      `--since takes a duration, such as 10m, or a time, such as 2026-12-22T17:22:08Z; not ${since}`,
    )
  }
  if (at >= end) {
    throw new CallError(
      'since',
      `--since must be before ${new Date(end).toISOString()}`,
    )
  }
  return at
}

/** A time as --since and --until take it, in epoch ms; NaN for anything else. */
export let timeOf = (value: string): number =>
  TIME.test(value) ? Date.parse(utc(value)) : NaN

/** A report's window: where it starts, and how the report says it. */
export type Window = { from: string; when: string }

/** The window a report covers, ending at `end`: `since` back (see
 * windowStart), or a week. */
export let windowOf = (since: string | undefined, end: number): Window => {
  if (since == undefined) {
    return {
      from: new Date(end - 7 * 86_400_000).toISOString(),
      when: 'in the last 7d',
    }
  }
  let from = new Date(windowStart(since, end)).toISOString()
  let shown = /^\d+$/.test(since) ? `${since}s` : since
  return {
    from,
    when: DURATION.test(since) ? `in the last ${shown}` : `since ${from}`,
  }
}

// Every bug a query matches in the tracker `scope` names, a page of 100 at a
// time.
let pages = async (
  options: Options,
  go: typeof fetch,
  query: string,
  scope: string,
): Promise<Bundle[]> => {
  let rows: Bundle[] = [], after = ''
  for (;;) {
    let params = new URLSearchParams({
      scope,
      query: query + (after ? ` .after=${after}` : ''),
      limit: '100',
    })
    let got = await read(options, 'bugs', params, undefined, go)
    if (!got.ok) throw new CallError('tracker', got.error)
    if (!Array.isArray(got.value)) throw Error('tracker answered no bug rows')
    let body = got.value as Bundle[]
    rows.push(...body)
    if (body.length < 100) return rows
    let cursor = body.at(-1)?.entity?.eid
    if (!cursor || cursor == after) throw Error('tracker repeated a bug page')
    after = cursor
  }
}

// The tracker a bug is in: the platform's, or the space's it names.
let space = (row: Bundle) => text(row.$scope) || 'platform'
let named = (row: Bundle) =>
  `${row.entity.eid}${row.$scope ? ` in space ${row.$scope}` : ''} ${
    line(object(row.doc).title).slice(0, 80)
  }`

// How the outside services yaks.app calls fared since `from`, those that failed
// most first: what the tracker counted, whether or not it lasted into a bug.
let services = async (
  options: Options,
  go: typeof fetch,
  from: string,
): Promise<string[]> => {
  let ask = async (q: string): Promise<Bundle[]> => {
    let params = new URLSearchParams({ scope: 'platform', q })
    let res = await request(options.remote ?? {}, 'query', params, {}, go)
    if (res.ok) return await res.json()
    await res.body?.cancel()
    throw new Error(`Remote tracker refused the read (${res.status})`)
  }
  let [heard, failed] = await Promise.all([
    ask('.outside .limit=1000'),
    ask(
      `.unanswered&.error.at>=${from} .fields=error,unanswered .order=-error.at .limit=1000`,
    ),
  ])
  let rows = heard.map((row) => {
    let { service, operation, scope, answered } = object(row.outside)
    let mine = failed.filter((f) =>
      object(f.unanswered).outside == row.entity.eid
    ).map((f) => object(f.error))
    let tags = object(mine[0]?.tags)
    return {
      count: mine.reduce((n, e) => n + Number(e.hits ?? 1), 0),
      said: [
        [service, operation, scope].filter(Boolean).join(' '),
        `last failed ${iso(time(mine[0]?.at))}`,
        ...tags.status == null ? [] : [`status ${text(tags.status)}`],
        ...tags.upstream_request
          ? [`request ${text(tags.upstream_request)}`]
          : [],
        `last answered ${iso(time(answered))}`,
      ],
    }
  }).filter((row) => row.count).toSorted((a, b) => b.count - a.count)
  return [
    `Outside services: ${heard.length} operations heard from, ${rows.length} with failures counted since ${from}${
      failed.length == 1000 ? ', from the newest 1000 reports' : ''
    }`,
    ...rows.map(({ count, said }) =>
      `  ${[count, ...said].map(line).join('  ')}`
    ),
  ]
}

/** The report's lines. The optional window matches unresolved bugs by their
 * latest occurrence and times the fixes resolved within it; without one,
 * fixes over the last week. Hits and first seen cover the whole group,
 * including older samples. `resolved` adds each fix beside the bug it closed,
 * as its resolver explained it. */
export let errors = async (
  since: string | undefined,
  options: Options,
  { fetch: go = fetch, resolved = false, end = Date.now() }: {
    fetch?: typeof fetch
    resolved?: boolean
    end?: number
  } = {},
): Promise<string[]> => {
  let window = '', seen = ''
  let { from, when } = windowOf(since, end)
  if (since != undefined) {
    window = ` .bug.last>=${from} .bug.last<=${new Date(end).toISOString()}`
    seen = ` last seen ${when}`
  }
  let fared = services(options, go, from).catch((error) => [
    `Not read: outside services: ${(error as Error).message}`,
  ])
  let [open, closed] = await Promise.all(
    [
      `!resolved !archived${window} .order=-bug.last`,
      `.resolved .resolved.at>=${from}`,
    ]
      .map((query) =>
        everywhere(options, (scope) => pages(options, go, query, scope), go)
      ),
  )
  let rows = open.rows.toSorted((a, b) =>
    time(object(b.bug).last) - time(object(a.bug).last)
  )
  let fixed = closed.rows
  let { count, median, worst } = fixes(fixed)
  let report = [
    `Tracker: ${rows.length} unresolved bugs from yaks.app, its spaces and the box (not resolved or archived)${seen}, newest first; counts and first seen cover each bug's lifetime. SPACE is the tracker that holds it, the scope bug_show and bug_resolve take`,
    'COUNT  FIRST SEEN  LAST SEEN  BUG  SPACE  REACHED  PLACE  MESSAGE',
    ...rows.map((row) => {
      let bug = object(row.bug)
      return [
        bug.hits,
        iso(time(bug.first)),
        iso(time(bug.last)),
        row.entity.eid,
        space(row),
        whom(
          Number(bug.people ?? 0),
          typeof bug.account == 'string' ? bug.account : null,
        ),
        bug.spot || '-',
        text(object(row.doc).title),
      ].map(line).join('  ')
    }),
    `${
      rows.reduce((n, row) => n + Number(object(row.bug).hits || 0), 0)
    } occurrences, ${rows.length} bugs`,
    worst
      ? `Time to fix, resolved ${when}: ${count} bug${
        count == 1 ? '' : 's'
      }, median ${span(median!)}, worst ${span(worst.ms)} (${named(worst.of)})`
      : `Time to fix: no bug resolved ${when}`,
  ]
  // Each fix beside the bug it closed, newest first, as its resolver
  // explained it; those resolved before explanations were kept are counted.
  let resolvedAt = (b: Bundle) => text(object(b.resolved).at)
  let bare = 0
  for (
    let row of resolved
      ? fixed.toSorted((a, b) => resolvedAt(b).localeCompare(resolvedAt(a)))
      : []
  ) {
    let ms = fixtime(row), lines = explained(row)
    if (!lines.length) {
      bare++
      continue
    }
    report.push(
      `Resolved${ms == undefined ? '' : ` in ${span(ms)}`}: ${named(row)}`,
      ...lines.map(([label, said]) => `  ${label}: ${line(said)}`),
    )
  }
  if (bare) {
    report.push(
      `${bare} bug${
        bare == 1 ? '' : 's'
      } resolved with no explanation recorded`,
    )
  }
  for (let why of new Set([...open.unread, ...closed.unread])) {
    report.push(`Not read: ${why}`)
  }
  let oldest = rows.reduce<Bundle | undefined>(
    (a, b) => !a || opened(b) < opened(a) ? b : a,
    undefined,
  )
  if (oldest) {
    report.push(
      `Open longest: ${span(end - opened(oldest))} (${named(oldest)})`,
    )
  }
  report.push(...await fared)
  return report
}
