/** A host's request traces: each request it runs is counted by the rows its
 * statements read and write, and the selected ones (asked for, sampled, or
 * over the line) leave as trace rows once they finish. The host gives the
 * statements' counts to `counted` and runs each request through `run`. */
import { AsyncLocalStorage } from 'node:async_hooks'
import { during, type Event, outcome, peek, record } from '@yaks/trace'
import type { TraceRow } from './model.ts'
import {
  type RequestState,
  sampleRequest,
  selectedRequest,
  selectRequest,
} from './request.ts'

/** What one request's statements did: how many, the rows they read and
 * wrote, and the largest over 512 rows, by its value-free SQL shape. */
export type Rows = {
  statements: number
  rowsRead: number
  rowsWritten: number
  largest?: { rowsRead: number; rowsWritten: number; sql: string }
}

export type Scope = { space?: string | null; app?: string | null }

export type Traces = {
  /** Where the host counts each statement it drains. */
  owner: object
  /** The package the root span names. */
  package: string
  now: () => number
  /** Tracing off: every request just runs. */
  off?: boolean
  /** Sends a finished request's rows, off its answer's path; absent, only an
   * explicit capture (`peek`) records. */
  deliver?: (rows: TraceRow[]) => void
  /** Who a delivered trace is about; a request with no space is not sent. */
  scope: (request?: Request) => Scope
  /** Hears a requested trace that was selected, with its spans. */
  requested?: (name: string, spans: Event[], rowsRead: number) => void
}

export type Steering = { next: number; rate: number }

export type RequestTraces = {
  counted(rowsRead?: number, rowsWritten?: number, shape?: () => string): void
  /** Runs one request. A `control` request (the one steering the traces) is
   * traced only when a capture watches it. */
  run<T>(
    name: string,
    run: () => T | Promise<T>,
    request?: Request,
    control?: boolean,
  ): Promise<T>
  /** Traces the next `next` requests and samples the rest at `rate`, for this
   * incarnation. Answers what is set, or why it refused. */
  steer(asked: { next?: unknown; rate?: unknown }): Steering | string
}

export let requestTraces = (traces: Traces): RequestTraces => {
  let next = 0, rate = 0
  let quota: RequestState = new Map()
  let rows = new AsyncLocalStorage<Rows>()
  let { owner, now } = traces

  let run = async <T>(
    name: string,
    work: () => T | Promise<T>,
    request?: Request,
    control = false,
  ): Promise<T> => {
    if (traces.off || !traces.deliver && !peek(owner) && !peek()) return work()
    let requested = !control && next > 0
    if (requested) next--
    let random = rate ? Math.random() : 0
    let sample = { requested, rate, random }
    let detailed = peek(owner) || peek() || !control && selectedRequest({
          ...sample,
          rowsRead: 0,
          rowsWritten: 0,
        })
    if (control && !detailed) return work()
    let start = performance.now()
    let origin = now() - start
    let resolve = async () => {
      try {
        return { ok: true as const, value: await work() }
      } catch (error) {
        return { ok: false as const, error }
      }
    }
    let activity = {
      kind: 'request' as const,
      name,
      package: traces.package,
    }
    let meter: Rows = { statements: 0, rowsRead: 0, rowsWritten: 0 }
    let captured = detailed
      ? await record(
        owner,
        () => during(peek(owner)!.begin(activity), resolve),
        { history: false },
      )
      : { result: await rows.run(meter, resolve), spans: [] as Event[] }
    if (!detailed && !selectedRequest(meter)) {
      if (!captured.result.ok) throw captured.result.error
      return captured.result.value
    }
    if (!detailed) {
      let time = performance.now()
      let { largest, ...counts } = meter
      captured.spans.push({
        ...activity,
        id: 'request',
        stage: 'end',
        start,
        time,
        duration: time - start,
        counts,
      })
      if (largest) {
        let { sql, ...counts } = largest
        captured.spans.push({
          id: 'sql',
          parent: 'request',
          kind: 'sql',
          name: 'largest statement',
          stage: 'end',
          time,
          sql,
          counts: { ...counts, statements: 1 },
        })
      }
    }
    let root = captured.spans[0]
    if (root) {
      let result = captured.result
      let status = result.ok && result.value instanceof Response
        ? result.value.status
        : undefined
      captured.spans[0] = {
        ...root,
        outcome: !result.ok
          ? outcome(result.error)
          : status != null && status >= 500
          ? 'error'
          : status != null && status >= 400
          ? 'refused'
          : root.outcome,
      }
    }
    let rowsRead = root?.counts?.rowsRead ?? 0
    let rowsWritten = root?.counts?.rowsWritten ?? 0
    let selected = !control && traces.deliver && root
      ? selectRequest({
        op: root.kind,
        name: root.name,
        now: now(),
        rowsRead,
        rowsWritten,
        ...sample,
      }, quota)
      : undefined
    if (selected) quota = selected.state
    if (selected?.reason && traces.deliver) {
      if (requested) traces.requested?.(name, captured.spans, rowsRead)
      // A trace is a report, so storage gone under the run costs the sample,
      // never the run's own answer or error.
      let { space, app } = traces.scope(request)
      if (space) {
        let sampled = sampleRequest(captured.spans, {
          origin,
          eid: crypto.randomUUID(),
          during: { space, ...app ? { app } : {} },
          rowsRead,
          rowsWritten,
          requested: true,
          repeats: selected.repeats,
        })
        if (sampled) traces.deliver(sampled)
      }
    }
    if (!captured.result.ok) throw captured.result.error
    return captured.result.value
  }

  return {
    counted(rowsRead, rowsWritten, shape) {
      let counted = rows.getStore()
      if (!counted) return
      counted.statements++
      counted.rowsRead += rowsRead ?? 0
      counted.rowsWritten += rowsWritten ?? 0
      let most = Math.max(rowsRead ?? 0, rowsWritten ?? 0)
      let largest = counted.largest
      if (
        shape &&
        most > Math.max(512, largest?.rowsRead ?? 0, largest?.rowsWritten ?? 0)
      ) {
        counted.largest = {
          rowsRead: rowsRead ?? 0,
          rowsWritten: rowsWritten ?? 0,
          sql: shape(),
        }
      }
    },
    run,
    steer(asked) {
      let n = asked.next, r = asked.rate
      if (
        typeof n != 'number' || !Number.isSafeInteger(n) || n < 0 || n > 100 ||
        r != null && (typeof r != 'number' || !Number.isFinite(r) || r < 0 ||
            r > 1)
      ) return 'next must be 0..100 and rate must be 0..1'
      next = n
      if (r != null) rate = r as number
      return { next, rate }
    },
  }
}
