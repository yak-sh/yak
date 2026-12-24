// Waiting for a session's run to end, and how it ended: what `session_wait`
// answers, and a spawn asked to wait (@yaks/spawn).
//
// Waiting is polling: the graph is asked again after each committed change
// until the run is over (./over.ts). A timeout is not a kill: a run still
// going when the wait gives up is reported so and left alone.
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import { importing } from '@yaks/fp/imports'
import { human } from '@yaks/id'
import { EXIT } from '@yaks/process/vocab'
import { CallError } from '@yaks/tools/errors'
import { PLAN_SPENT } from './accounts.ts'
import { SESSION } from './comp.ts'
import { reportOf } from './finished.ts'
import { ENDED, over } from './over.ts'
import { entryStatus, receiptOf } from './reach.ts'
import { changes } from './wait.ts'
import { parkedLine } from './wake.ts'
import { sessionFor } from './who.ts'

/** How a host's calls wait on a session. */
export type Waiting = {
  /** how often a wait re-reads the graph (ms, default 1000) */
  poll?: number
  /** how long a wait runs before it reports "still going" (default `30m`) */
  timeout?: string
  /** false where a call can't hold its request open: a wait answers at once
   * with where the run stands */
  holds?: boolean
}

let str = (v: unknown): string => v == null ? '' : String(v)
let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined
let one = async (g: Graph, eid: string): Promise<Bundle | undefined> =>
  (await g.get([eid]))[0]

/**
 * A duration written the way a person writes one: `45m`, `2h`, or bare
 * seconds.
 *
 * ```ts
 * import { every } from '@yaks/session/outcome'
 *
 * every('45m', 0) // 2700000
 * every('', 1000) // 1000
 * ```
 */
export let every = (said: unknown, dflt: number): number => {
  let raw = str(said).trim()
  if (!raw) return dflt
  let scale = ({ s: 1, m: 60, h: 3600 } as Record<string, number>)[
    raw.slice(-1)
  ] ?? 1
  let n = Number(raw.replace(/[smh]$/, ''))
  if (!Number.isFinite(n) || n < 0) {
    throw new CallError(
      'duration',
      `not a duration: ${raw} — say 45m, 2h, or seconds`,
    )
  }
  return Math.round(n * scale * 1000)
}

// Before final import receipts existed, an ended run's log was removed only
// after import. Those historical transcripts remain waitable after cleanup.
let cleaned = async (graph: Graph, row: Bundle, status: string) => {
  if (!row.process || !row.exit || !ENDED.has(status)) return false
  let file = comp(row, SESSION)?.transcript
  if (!file) return false
  let [source] = await graph.get([String(file)], ['file'])
  let path = comp(source, 'file')?.path
  if (typeof path != 'string' || !path.endsWith('.out')) return false
  let disk: typeof import('@yaks/file/io') = await importing(
    import.meta.resolve('@yaks/file/io'),
  )
  try {
    await disk.stat(path)
    return false
  } catch (error) {
    if (error instanceof disk.errors.NotFound) return true
    throw error
  }
}

// How a run ended, in a form a person reads: where it stands, the exit code
// it ended on, and its own account of itself.
let ending = async (
  graph: Graph,
  row: Bundle,
  status: string,
): Promise<string> => {
  let code = comp(row, EXIT)?.code
  let stands = await parkedLine(graph, row.entity.eid, row) ?? status
  let head = `${human(graph.vocab)(row)} — ${stands}` +
    (code == null ? '' : `, exited ${code}`)
  let receipt = status == 'failed' && await receiptOf(graph, row.entity.eid)
  let end = receipt && await one(graph, receipt.entity.eid)
  let why = end && comp(end, 'failed')?.reason == PLAN_SPENT &&
    comp(end, 'content')?.body
  let brief = await reportOf(graph, row)
  return [head, why, brief != why && brief].filter(Boolean).join('\n')
}

// Re-read only when the committed revision changes, until the run is over,
// the patience runs out, or the process answering it starts to stop, which
// answers now rather than holding that stop: the caller asks again, of
// whichever process answers next.
/**
 * How `session`'s run ended, once it has, or that it is still running after
 * `timeout` (what a caller typed, else the host's own).
 */
export let watched = async (
  graph: Graph,
  session: string,
  timed: unknown,
  waiting: Waiting & { stopping?: AbortSignal } = {},
): Promise<string> => {
  let holds = waiting.holds !== false
  let timeout = holds ? every(timed, every(waiting.timeout, 30 * 60_000)) : 0
  for await (
    let done of changes(graph, {
      every: Number(waiting.poll ?? 1000),
      timeout,
      signal: waiting.stopping,
    })
  ) {
    let row = (await one(graph, session))!
    let status = await entryStatus(graph, session)
    if (
      await over(graph, row, status) || await cleaned(graph, row, status)
    ) {
      return await ending(graph, row, status)
    }
    let still = `${human(graph.vocab)(row)} — ${status}, still running`
    if (waiting.stopping?.aborted) {
      return `${still}; this server is stopping, so wait again`
    }
    if (done && !holds) return `${still}; ask again later`
    if (done) {
      return `${still} after ${Math.round(timeout / 1000)}s`
    }
  }
  throw new Error('wait ended without a final read')
}

// The session this call names, refused where the id is something else: a wait
// on a task is a wait that would never end.
export let sessionAt = async (call: Bundle, graph: Graph): Promise<Bundle> => {
  let said = str(argsOf(call).session)
  let row = await sessionFor(graph, said)
  if (!row) throw new CallError('session', `not a session: ${said}`)
  return row
}
