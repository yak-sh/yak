// The platform's own schedules: the rows the directory is born holding. There
// is no heartbeat over any of it: every store arms its Durable Object alarm for
// the earliest wake it owes and fires them itself (graph.ts `tick`). Firing is
// a write, and what a schedule asks for is a run that write owes, declared by
// the package whose work it is and matched on `sweep.kind` (@yaks/effects). So
// a deploy that takes the object away loses no work: the run is a row.
//
// Seeds are insert-once: a restart must not rewind `at`, erase `fired`, or
// undo a schedule someone deliberately paused. A new recurring seed starts
// at its first calendar instant at or after the moment it was discovered.
import { looped, opaque } from '@yaks/durable-object/resets'
import type { Bundle, Graph } from '@yaks/graph'
import { OUTAGE } from '@yaks/effects'
import { Stale, unheard } from '@yaks/graph/errors'
import { next, span } from '@yaks/wake'
import { BucketUnavailable } from '@yaks/blob'
import { Unavailable } from '@yaks/cloudflare/api'
import { refusals as refusedFor } from '@yaks/durable-object/resets'
import type { Wake as Schedule } from '@yaks/wake'

/** A directory schedule row, with the tags its job matches. */
export type Wake = Bundle & { wake: Schedule }

export { sweepDoc } from '@yaks/directory/sweep-vocab'

// A missing row as it is first written: at its first instant, unless it says
// its own, and only if nobody wrote it first.
let sown = (row: Wake, now: number): Bundle => {
  let every = row.wake.every
  let at = row.wake.at !== undefined
    ? row.wake.at
    : every
    ? next(every, span(every) == null ? now - 1 : now)
    : null
  return { ...row, $was: { entity: { num: null } }, wake: { ...row.wake, at } }
}

/** Seed missing schedule rows without resetting a wake already held: one
 * read and one write for all of them, and a row at a time only when another
 * writer seeded one first. */
export let seeded = async (
  graph: Pick<Graph, 'get' | 'apply'>,
  rows: Wake[],
  now: number,
): Promise<void> => {
  let held = new Set(
    (await graph.get(rows.map((row) => row.entity.eid)))
      .filter((b) => !b.tombstone).map((b) => b.entity.eid),
  )
  let missing = rows.filter((row) => !held.has(row.entity.eid))
    .map((row) => sown(row, now))
  if (!missing.length) return
  try {
    await graph.apply(missing)
  } catch (error) {
    if (!(error instanceof Stale)) throw error
    // A concurrent heartbeat seeded a row first. Its occurrence wins, and
    // each other row is still seeded.
    for (let row of missing) {
      try {
        await graph.apply([row])
      } catch (error) {
        if (!(error instanceof Stale)) throw error
      }
    }
  }
}

/** Whether a job's failure is a service that could not answer for now, which
 * its next run asks again, rather than a fault to report at once. The runtime
 * failing inside itself, or refusing a call as too deep, is one. */
export let waits = (error: unknown): boolean =>
  error instanceof Unavailable || error instanceof BucketUnavailable ||
  unheard(error) || opaque(error) || looped(error)

/** What a store does with each wake its tick left refused
 * (@yaks/durable-object `refusals`): the runtime failing a firing in its own
 * words, through every resend, is what a deploy moving an object does for a
 * while, the directory's serving copy included, and the tick comes back for
 * the wake a minute on, so it is reported once refused for {@link OUTAGE}. */
export let refusals = () => {
  let { answered, refused } = refusedFor(OUTAGE, {
    what: (wake) => `wake ${wake}`,
    act: 'its firing',
    next: 'the next tick',
  })
  return { fired: answered, refused }
}
