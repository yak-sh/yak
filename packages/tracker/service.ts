import { clock } from '@yaks/process/clock'
import { freshFetch } from '@yaks/process/http'
// Local admission and remote delivery share a durable outbox, not a clock.
// Only admission plus successful forwarding may acknowledge an error record.

import type { Bundle, Graph } from '@yaks/graph'
import { each, intake, type Record, type Source } from './intake.ts'
export { intake, type Record, type Source } from './intake.ts'
import { sleep } from '@yaks/effects'
import { files, type Kept, type Standing, standingIn } from './file.ts'
import { caught, type Context, spool } from './report.ts'
import { delivery, type Remote, Unavailable } from './remote.ts'
import { faultOf } from './fault.ts'
import { reconcile } from './reconcile.ts'
import type { Clock } from '@yaks/fp'
import {
  type Direction,
  type Notice,
  syncing,
  syncNotice,
} from './sync_health.ts'

export type Options = {
  source?: Source
  spool?: string
  every?: number
  report?: (error: unknown, context?: Partial<Context>) => void
  remote?: Remote
  fetch?: typeof fetch
  /** what time it is and how a wait is set for the syncs' passes
   * (./outage.ts), so a test can hold the clock */
  clock?: Clock
  /** Independent local notice path; never forwarded into the failing outbox. */
  notice?: Notice
  /** a sync the platform tracker could not answer, and its answering again
   * (default: `console.warn`) */
  log?: (line: string) => void
  reconcileEvery?: number
  /** where the reconciliation's tag is kept across restarts (default: beside
   * the spool) */
  standing?: Kept
}

// How long a kept tag spares a starting service the read of every bug. That
// read also finds a mark whose local group was admitted after it, which the
// tag alone would pass over, so a start a day after the last one does it again.
let WHOLE = 24 * 60 * 60_000

let errors = (record: Record) =>
  record.rows.filter((row) => row.error || row.request || row.outside)
// Whether a record is the platform tracker's too.
let owed = (rows: Bundle[]) => rows.some((row) => row.error || row.outside)
// What a record's failure is grouped by; outside calls are counted together.
let faultIn = (rows: Bundle[]) => {
  let row = rows.find((row) => row.error)
  return row ? faultOf(row) : ''
}
// The records of one fault a walk of the spool holds. The rest wait for the
// next walk, so a flood is never read into memory whole.
let TURNS = 1000
// Records in order, each batch within the signed intake's 100 bundles.
let batches = (records: Record[]): Record[][] => {
  let out: Record[][] = [], room = 0
  for (let record of records) {
    let size = errors(record).length
    if (size > room) {
      out.push([])
      room = 100
    }
    out.at(-1)!.push(record)
    room -= size
  }
  return out
}

export let service = async (
  host: {
    graph: Graph
    config?: { tracker?: { spool: string } }
  },
  options: Options = {},
  signal: AbortSignal = AbortSignal.abort(),
): Promise<void> => {
  let dir = options.spool ?? host.config?.tracker?.spool
  let source = options.source ?? (dir ? files(dir).source : undefined)
  if (!source) return
  let send = options.remote
    ? delivery(options.remote, options.fetch ?? freshFetch())
    : undefined
  // An already aborted signal requests one complete pass. A live service stops
  // between records, finishing the record in hand before releasing its lease.
  let stop = signal.aborted ? undefined : signal
  let local = async function* () {
    for await (let record of source()) {
      if (stop?.aborted) return
      if (send && owed(record.rows)) {
        if (record.admitted) continue
        yield { ...record, ack: record.admit ?? (() => {}) }
      } else if (record.admitted) await record.ack()
      else yield record
    }
  }
  let forward = async (signal: AbortSignal) => {
    if (!send) return
    let failures: unknown[] = []
    let more = true
    while (more && !failures.length && !signal.aborted) {
      more = false
      // The nth record of each fault goes before any fault's next one, so a
      // flood of one failure holds no other back while the tracker takes few.
      let turns: Record[][] = []
      let met = new Map<string, number>()
      await each(source, signal, async (record) => {
        let rows = errors(record)
        if (!owed(rows)) return
        let fault = faultIn(rows)
        let turn = met.get(fault) ?? 0
        if (turn == TURNS) {
          more = true
          return
        }
        let admitted = record.admitted ?? (record.admit ? false : undefined)
        if (admitted === undefined) {
          let known = new Set(
            (await host.graph.get(record.rows.map((row) => row.entity.eid)))
              .filter((row) =>
                Object.keys(row).some((name) => name != 'entity')
              )
              .map((row) => row.entity.eid),
          )
          admitted = record.rows.every((row) => known.has(row.entity.eid))
        }
        if (!admitted) return
        if (rows.length > 100) {
          throw Error('Tracker record exceeds remote intake bound')
        }
        met.set(fault, turn + 1)
        ;(turns[turn] ??= []).push(record)
      }).catch((error) => failures.push(error))
      // The signed intake admits up to 100 bundles. A spool receipt is not
      // acknowledged until every bundle in its batch reached that door.
      for (let batch of batches(turns.flat())) {
        if (signal.aborted) break
        try {
          await send(batch.flatMap(errors))
          for (let record of batch) await record.ack()
        } catch (error) {
          failures.push(error)
          // The tracker could not answer: the rest waits for the next pass,
          // which ends a pass within a request's minute while it is down.
          if (error instanceof Unavailable) break
        }
      }
    }
    if (!failures.length) return
    // Batches the tracker could not answer for now are one outage, not a bug.
    let bug = failures.find((error) => !(error instanceof Unavailable))
    if (failures.length == 1 || !bug) throw failures.at(-1)
    throw new AggregateError(failures, 'Tracker delivery batches failed', {
      cause: bug,
    })
  }
  let every = options.every ?? 1000
  let reconcileEvery = options.reconcileEvery ?? 30_000
  let notices = options.notice ? undefined : syncNotice(host.graph, clock)
  let health = (direction: Direction, every: number) =>
    syncing(direction, options.notice ?? notices!, {
      every,
      clock: options.clock,
      signal: stop,
      log: options.log,
    })
  let outward = health('delivery', every)
  let inward = health('standing', reconcileEvery)
  // The tag of the remote standing the last reconciliation applied in full,
  // taken up from the process before this one: reading every bug at each
  // restart was most of what the platform's tracker read (T-11430).
  let kept = options.standing ?? (dir ? standingIn(dir) : undefined)
  let seen: Standing | undefined
  let now = () => (options.clock ?? clock).now()

  // A failed intake pass is reported, each record's failure for itself, so a
  // refused capture files under its refusal and a locked database under its
  // lock, never together under a count. A sync's failure is its watch's to
  // tell (./sync_health.ts), so a failed retry never reports into its own
  // outbox.
  let unadmitted = async (failure: unknown) => {
    let each = failure instanceof AggregateError ? failure.errors : [failure]
    for (let error of each) {
      try {
        if (options.report) {
          options.report(error, { tags: { handler: 'tracker_intake' } })
        } else if (dir) {
          await caught(error, {
            sink: spool(files(dir).append),
            tags: { handler: 'tracker_intake' },
          })
        } else console.error(error)
      } catch { /* keep the spool */ }
    }
  }
  let run = async (
    pass: () => Promise<void>,
    tell: (error: unknown) => Promise<void> = async () => {},
    wait = every,
  ) => {
    do {
      try {
        await pass()
      } catch (error) {
        if (stop?.aborted && error === stop.reason) return
        await tell(error)
        if (signal.aborted) throw error
      }
      if (signal.aborted) return
      await sleep(wait, signal)
    } while (!signal.aborted)
  }
  let standing = () =>
    inward(async (signal) => {
      let { url } = options.remote!
      if (!seen) {
        let held = await kept?.read() ?? {}
        seen = held.url == url && now() - (held.whole ?? 0) < WHOLE ? held : {}
      }
      let { tag } = seen, started = now()
      await reconcile(host.graph, options.remote!, options.fetch, signal, seen)
      if (seen.tag == tag) return
      if (!tag) seen.whole = started
      seen.url = url
      await kept?.write(seen)
    })
  // Intake, delivery, then the standing sync. One pass (an aborted signal)
  // runs each in turn, so delivery sends what intake just admitted; a live
  // service runs them side by side, so neither remote refusal nor a minute of
  // connection retries can delay a later local record. Either way each runs
  // whatever another's failure, which is told for itself. The retained
  // immutable eids make every loop replayable.
  let loops = [
    () => run(() => intake(host.graph, local, stop), unadmitted),
    ...send
      ? [
        () => run(() => outward(forward)),
        () => run(standing, undefined, reconcileEvery),
      ]
      : [],
  ]
  try {
    let results: PromiseSettledResult<void>[] = []
    if (signal.aborted) {
      for (let loop of loops) {
        results.push(...await Promise.allSettled([loop()]))
      }
    } else results = await Promise.allSettled(loops.map((loop) => loop()))
    let failures = results.flatMap((result) =>
      result.status == 'rejected' ? [result.reason] : []
    )
    if (failures.length == 1) throw failures[0]
    if (failures.length) {
      throw new AggregateError(failures, 'Tracker service passes failed')
    }
  } finally {
    outward.close()
    inward.close()
    await notices?.close()
  }
}
