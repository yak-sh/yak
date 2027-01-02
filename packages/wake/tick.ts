// Firing a wake is a write on the wake's own entity. The graph's rules decide
// what follows it, so no registry of handlers is needed and a schedule names no
// code. Each wake is written in its own transaction: one rejection leaves that
// occurrence due without rolling back the others. The precondition makes two
// processes reading the same occurrence compete at the graph's transaction
// boundary instead of both firing it, and the one that loses reads the wake
// again rather than calling the other's write a failure.

import type { Bundle, Graph } from '@yaks/graph'
import { line, parse, sub, whole } from '@yaks/query'
import { Stale } from '@yaks/graph/errors'
import { token } from '@yaks/graph/sha256'
import { statusOf } from '@yaks/tools/errors'
import { WAKE } from './comp.ts'
import { due, lapsed, next, owed, ring, wakeOf } from './due.ts'
import { cadence, matches } from './while.ts'
import { bounded, look, type Watching, watchOf } from './watch.ts'

/** The part of the graph API a driver needs, also satisfied by a client for a
 * remote graph over HTTP. */
export type Driver = Pick<Graph, 'read' | 'apply'>

// How many times a wake another writer keeps moving is read before it is
// left due and refused.
let TRIES = 3

// A look its reader refused for the query's own sake (an app that is gone, a
// reader with no right to it: 400 to 404) is refused again however often it
// is asked, so it is answered as a look: the wake fires once, saying why, and
// keeps the reason (`watch.refused`), so each later look refused for it moves
// on without firing, however often a commit stirs it. A race, a pace or an
// outage (409, 429, 5xx) leaves it due, to be read again.
let answered = async (read: () => Bundle[] | Promise<Bundle[]>) => {
  try {
    return { rows: await read() }
  } catch (error) {
    let status = statusOf(error)
    if (status < 400 || status > 404) throw error
    return {
      refused: `The watched query was refused: ${(error as Error).message}`,
    }
  }
}

/** A committed firing and a rejected attempt are separate outcomes. Effect
 * failures are reported through the graph's error reporter instead: their
 * writes have already committed. */
export type Ticked = {
  /** the applied wake bundles, including what the graph's rules produced */
  fired: Bundle[]
  /** the wakes left due, with the reason each transaction was rejected */
  refused: { wake: Bundle; error: unknown }[]
}

/** How `tick` reads what a wake watches (./watch.ts). */
export type TickOpts = {
  /** the rows a watched query answers for a wake; the graph's by default */
  watching?: Watching
  /** Records made in the same transaction as a firing. */
  records?: (
    wake: Bundle,
    at: string,
    changes?: string,
    refused?: boolean,
  ) => Bundle[]
}

/**
 * Bring back the snoozes whose time has passed (`snoozed` off, `resurfaced`
 * on), then fire the due wakes, one transaction per wake, each with a
 * precondition on what it read. A wake that watches a query (`watch`) is read again first and
 * fires only when its rows changed, with `watch.changes` saying how; a look
 * that finds nothing new moves `at` on without firing. A look the reader
 * refuses for the query's own sake fires once, `watch.changes` saying why,
 * and not again while later looks are refused for the same reason. `now` is
 * in epoch milliseconds and becomes both `fired.at` and
 * the graph's `#Now` resource. Missed occurrences collapse into one firing, and
 * each is the store's own write (`trusted`), whoever set the wake, and
 * the recurrence advances past now — at the cadence of the first `while`
 * condition that holds at `now`, else its own `every`, else not at all.
 *
 * ```ts
 * import { tick } from '@yaks/wake'
 *
 * // let { fired, refused } = await tick(graph, Date.now())
 * ```
 */
export let tick = async (
  graph: Driver,
  now: number = Date.now(),
  opts: TickOpts = {},
): Promise<Ticked> => {
  let watching = opts.watching ??
    ((_: Bundle, w: { query: string }) => graph.read(whole(w.query)))
  let result: Ticked = { fired: [], refused: [] }
  let at = new Date(now).toISOString()
  let holds = matches(graph, now)
  let chosen: (
    | { wake: Bundle; every: string | null | undefined }
    | { wake: Bundle; error: unknown }
  )[] = []
  // A snooze that ran out comes back, each in its own write. One snoozed
  // again meanwhile keeps its new time.
  for (let back of await lapsed(graph, now)) {
    try {
      await graph.apply([back], { now: at, trusted: true })
    } catch (error) {
      if (!(error instanceof Stale)) {
        result.refused.push({ wake: back, error })
      }
    }
  }
  for (let wake of await due(graph, now)) {
    try {
      let w = wakeOf(wake) ?? {}
      let every = (await cadence(graph, w, now, holds)) ?? w.every
      chosen.push({ wake, every })
    } catch (error) {
      chosen.push({ wake, error })
    }
  }
  // A wake another writer moved since it was read is read again: still due,
  // it fires from what it holds now; no longer due, that writer's instant
  // stands. Only a wake that keeps moving under every read is refused.
  let fire = async (wake: Bundle, every: string | null | undefined) => {
    for (let tries = 1;; tries++) {
      try {
        return await once(wake, every)
      } catch (error) {
        if (!(error instanceof Stale) || tries == TRIES) throw error
      }
      let [fresh] = await graph.read(
        line`.entity.eid=${wake.entity.eid}&${sub(owed)}`,
        { now },
      )
      if (!fresh) return []
      wake = fresh
      every = (await cadence(graph, wakeOf(wake) ?? {}, now, holds)) ??
        wakeOf(wake)?.every
    }
  }
  let once = async (wake: Bundle, every: string | null | undefined) => {
    let w = wakeOf(wake) ?? {}
    let watch = watchOf(wake)
    let read = watch && await answered(() => watching(wake, bounded(watch)))
    let was = watch?.refused ?? null
    let looked = read &&
      ('refused' in read
        ? {
          seen: watch?.seen ?? {},
          changes: read.refused == was ? '' : read.refused,
          refused: read.refused,
        }
        : { ...await look(watch?.seen ?? {}, read.rows), refused: null })
    let firing = looked && !looked.changes
      ? {
        entity: wake.entity,
        [WAKE]: { at: next({ ...w, every }, now) },
        ...looked.refused != was ? { watch: { refused: looked.refused } } : {},
      }
      : { ...ring(wake, now, {}, every), ...looked ? { watch: looked } : {} }
    let records = looked && !looked.changes ? [] : opts.records?.(
      wake,
      at,
      looked ? looked.changes : undefined,
      !!read && 'refused' in read,
    ) ?? []
    let $was = {
      wake: {
        at: token(w.at),
        every: token(w.every),
        while: token(w.while),
        until_done: token(w.until_done),
      },
    }
    let applied = await graph.apply([{ ...firing, $was }, ...records], {
      now: at,
      trusted: true,
      ...w.until_done
        ? {
          below: {
            query: parse(line`.entity.eid=${w.until_done}&.completed`),
            count: 1,
          },
        }
        : {},
    })
    // Check again inside the retirement write. An unsettled task, or a wake
    // that another writer moved, must not be retired by a stale read.
    if (!applied.length && w.until_done) {
      await graph.apply([{
        entity: wake.entity,
        wake: { at: null, every: null, while: null },
        $was,
      }], {
        now: at,
        trusted: true,
        below: {
          query: parse(line`.entity.eid=${w.until_done}&!completed`),
          count: 1,
        },
      })
    }
    if (looked && !looked.changes) return []
    return applied.filter((b) => b.entity.eid == wake.entity.eid)
  }
  for (let choice of chosen) {
    let { wake } = choice
    if ('error' in choice) {
      result.refused.push({ wake, error: choice.error })
      continue
    }
    try {
      result.fired.push(...await fire(wake, choice.every))
    } catch (error) {
      result.refused.push({ wake, error })
    }
  }
  return result
}
