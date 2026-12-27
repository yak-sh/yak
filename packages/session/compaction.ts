// How native sessions kept their context: per session, the fullest one
// request left it, the summaries written for it, the `drop` calls it made and
// the lines marked droppable and archived. Sessions are chosen by when they
// started, so a period's figures compare with another's; an imported
// transcript (`session.transcript`) is not a native session and is left out.
// The reader needs only the graph's read/get doors, on a box or an app store.

import type { Bundle, Comp, Graph } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import { and, eq, ge, list, lt, or, present, want } from '@yaks/query'
import { cacheTime } from './cache.ts'
import { counted } from './meter.ts'

export type CompactionOpts = { from?: string; until?: string; session?: string }

export type CompactionSession = {
  session: string
  at: string | null
  asks: number
  peak_context_tokens: number | null
  summaries: number
  drop_calls: number
  droppable: number
  archived: number
}

export type CompactionTotals = {
  sessions: number
  asks: number
  summaries: number
  summarized_sessions: number
  drop_calls: number
  dropping_sessions: number
  droppable: number
  archived: number
  peak_context_tokens: number | null
  median_peak_context_tokens: number | null
}

export type CompactionReport = {
  from: string | null
  until: string | null
  total: CompactionTotals
  sessions: CompactionSession[]
}

let comp = (b: Bundle | undefined, name: string): Comp =>
  b?.[name] as Comp ?? {}
let str = (v: unknown): string => typeof v == 'string' ? v : ''
let sum = (rows: CompactionSession[], key: keyof CompactionSession) =>
  rows.reduce((n, r) => n + Number(r[key] ?? 0), 0)

let median = (ns: number[]): number | null => {
  if (!ns.length) return null
  let s = ns.toSorted((a, b) => a - b), mid = s.length >> 1
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

let totals = (rows: CompactionSession[]): CompactionTotals => {
  let peaks = rows.flatMap((r) => r.peak_context_tokens ?? [])
  return {
    sessions: rows.length,
    asks: sum(rows, 'asks'),
    summaries: sum(rows, 'summaries'),
    summarized_sessions: rows.filter((r) => r.summaries > 0).length,
    drop_calls: sum(rows, 'drop_calls'),
    dropping_sessions: rows.filter((r) => r.drop_calls > 0).length,
    droppable: sum(rows, 'droppable'),
    archived: sum(rows, 'archived'),
    peak_context_tokens: peaks.length ? Math.max(...peaks) : null,
    median_peak_context_tokens: median(peaks),
  }
}

let bounds = (opts: CompactionOpts) => {
  let from = cacheTime(opts.from)
  let until = cacheTime(opts.until)
  if (from && until && from >= until) {
    throw new Refused('compaction from must precede until')
  }
  return { from, until }
}

/** Pure reduction of native session rows and the lines that count: asks,
 * checkpoints, `drop` calls, and lines marked droppable or archived. A line
 * of a session not among `sessions` is ignored. */
export let compactionOf = (
  sessions: Bundle[],
  lines: Bundle[],
  opts: CompactionOpts = {},
): CompactionReport => {
  let { from, until } = bounds(opts)
  let rows = new Map<string, CompactionSession>()
  for (let s of sessions) {
    if (comp(s, 'session').transcript) continue
    let at = str(comp(s, 'created').at)
    rows.set(s.entity.eid, {
      session: s.entity.eid,
      at: Number.isFinite(Date.parse(at)) ? new Date(at).toISOString() : null,
      asks: 0,
      peak_context_tokens: null,
      summaries: 0,
      drop_calls: 0,
      droppable: 0,
      archived: 0,
    })
  }
  let seen = new Set<string>()
  for (let b of lines) {
    let row = rows.get(str(comp(b, 'entry').session))
    if (!row || seen.has(b.entity.eid)) continue
    seen.add(b.entity.eid)
    if (b.ask) {
      row.asks++
      let held = counted(b)
      if (held > 0) {
        row.peak_context_tokens = Math.max(row.peak_context_tokens ?? 0, held)
      }
    }
    if (b.checkpoint) row.summaries++
    if (comp(b, 'call').name == 'drop') row.drop_calls++
    if (b.droppable) row.droppable++
    if (b.archived) row.archived++
  }
  let all = [...rows.values()].sort((a, b) =>
    (a.at ?? '').localeCompare(b.at ?? '') ||
    a.session.localeCompare(b.session)
  )
  return {
    from: from ?? null,
    until: until ?? null,
    total: totals(all),
    sessions: all,
  }
}

/** Sessions started in range, then only the lines that count, a few sessions
 * at a time: a long transcript's other lines are never read. */
export let compactionRead = async (
  g: Pick<Graph, 'read' | 'get' | 'vocab'>,
  opts: CompactionOpts = {},
): Promise<CompactionReport> => {
  let { from, until } = bounds(opts)
  let sessions = await g.read(and(
    present('session'),
    ...from ? [ge('created.at', from)] : [],
    ...until ? [lt('created.at', until)] : [],
    ...opts.session ? [eq('entity.eid', opts.session)] : [],
    want('session'),
    want('created'),
  ))
  let native = sessions.filter((s) => !comp(s, 'session').transcript)
  let marks = ['checkpoint', 'droppable', 'archived']
    .filter((c) => g.vocab.comp(c))
  let lines: Bundle[] = []
  for (let i = 0; i < native.length; i += 50) {
    let ids = native.slice(i, i + 50).map((s) => s.entity.eid)
    lines.push(
      ...await g.read(and(
        eq('entry.session', list(...ids)),
        or(
          present('ask'),
          eq('call.name', 'drop'),
          ...marks.map((c) => present(c)),
        ),
        ...['entry', 'ask', 'usage', 'call', ...marks].map(want),
      )),
    )
  }
  return compactionOf(native, lines, opts)
}
