// Intake keeps every immutable reporter bundle once. Grouping adds its receipt
// to that same occurrence; retention can later move it into recoverable trash.

import type { Bundle, Comp, Graph } from '@yaks/graph'
import { Refused } from '@yaks/graph/errors'
import { PROVENANCE } from '@yaks/graph/provenance'
import type { Crumb } from './model.ts'
import { CRUMBS } from './report.ts'
import { hear } from './upstream.ts'

// Only app occurrences belong to an app's Operator. The platform copy and
// companion rows travel the same queue.
export let appReports = (rows: Bundle[]): Bundle[] =>
  rows.filter((row) => {
    let during = row.during as Comp | undefined
    let tags = (row.error as Comp | undefined)?.tags as Comp | undefined
    return row.error && during?.space && during.app && !row.probe &&
      tags?.account != 'test'
  })

export type Record = {
  rows: Bundle[]
  ack: () => void | Promise<void>
  /** A durable local receipt, retained until remote delivery is acknowledged. */
  admitted?: boolean
  admit?: () => void | Promise<void>
  /** Sets the record aside, kept but no longer offered, once the graph
   * refuses it for good: retrying a refusal can never succeed. */
  refuse?: () => void | Promise<void>
}
export type Source = () => AsyncIterable<Record>

// The Workers a failure crossed (@yaks/workerd/defects `filed`), by category.
let hop = (crumb: Crumb) => crumb.category == 'worker'

/** `held`'s trail with what `more` adds to it, or nothing where it adds none.
 * A page's trail, once kept, stays; each Worker the failure crossed joins. */
export let trails = (held: Comp, more: Comp): Comp | undefined => {
  let had = (held.items ?? []) as Crumb[]
  let paged = had.some((c) => !hop(c))
  let known = new Set(had.map((c) => JSON.stringify([c.at, c.message])))
  let fresh = ((more.items ?? []) as Crumb[]).filter((c) =>
    hop(c) ? !known.has(JSON.stringify([c.at, c.message])) : !paged
  )
  return fresh.length
    ? {
      items: [...had, ...fresh]
        .sort((a, b) => String(a.at).localeCompare(String(b.at)))
        .slice(-CRUMBS),
    }
    : undefined
}

export let ingest = async (
  g: Graph,
  rows: Bundle[],
): Promise<void> => {
  // A service's last answer first: it decides what its failures here mean.
  await hear(g, rows.filter((row) => row.outside))
  let unique = [
    ...new Map(
      rows.filter((row) => !row.outside).map((row) => [row.entity.eid, row]),
    ).values(),
  ]
  if (!unique.length) return
  // References can mint bare entity spines before a queued record arrives.
  // A redelivery must preserve grouping's receipt, including one in trash.
  let held = new Map(
    (await g.get(unique.map((row) => row.entity.eid)))
      .map((row) => [row.entity.eid, row]),
  )
  let fresh = unique.flatMap((row) => {
    let was = held.get(row.entity.eid)
    let adding = kept(was) ? trailOf(row) : row
    // Whichever arrived first, the occurrence or a trail for it (./report
    // `trail`), the other adds to it.
    if (was?.breadcrumbs && adding?.breadcrumbs) {
      let { breadcrumbs, ...rest } = adding
      let both = trails(was.breadcrumbs as Comp, breadcrumbs as Comp)
      adding = both ? { ...rest, breadcrumbs: both } : rest
    }
    return adding && Object.keys(adding).some((name) => name != 'entity')
      ? [adding]
      : []
  })
  if (fresh.length) await g.apply(fresh, { trusted: true })
}

// Whether an occurrence is on file: anything beyond its spine, the stamps a
// write leaves and a trail.
let SPINE = new Set(['entity', 'breadcrumbs', ...PROVENANCE])
let kept = (row?: Bundle) =>
  !!row && Object.keys(row).some((name) => !SPINE.has(name))

// What a row adds to an occurrence already on file: its trail alone.
let trailOf = (row: Bundle): Bundle | undefined =>
  row.breadcrumbs
    ? { entity: row.entity, breadcrumbs: row.breadcrumbs }
    : undefined

/** Passes over a source, each failure contained to its own record, then throws
 * what failed. A record the graph refuses is set aside (`refuse`); one that
 * failed otherwise (a locked database) stays and is offered again next pass.
 * Nothing behind a failing record waits for it. */
export let each = async (
  source: Source,
  stop: AbortSignal | undefined,
  work: (record: Record) => Promise<void>,
): Promise<void> => {
  let failed: unknown[] = []
  for await (let record of source()) {
    if (stop?.aborted) break
    try {
      await work(record)
    } catch (error) {
      failed.push(error)
      if (error instanceof Refused) await record.refuse?.()
    }
  }
  if (failed.length == 1) throw failed[0]
  if (failed.length) throw new AggregateError(failed, `${failed.length} failed`)
}

/** Every complete record, admitted then acknowledged. A `stop` that aborts
 * ends it between records: the one in hand is committed and acknowledged, and
 * the rest stay in the source for the next intake. */
export let intake = (
  g: Graph,
  source: Source,
  stop?: AbortSignal,
): Promise<void> =>
  each(source, stop, async (record) => {
    await ingest(g, record.rows)
    await record.ack()
  })

export {
  reserveTrace,
  TRACE_CEILING,
  TRACE_MAX_BUNDLES,
  TRACE_RESERVATION_WRITES,
  TRACE_ROW_BOUND,
  traceBatch,
  traceBudget,
} from './trace-intake.ts'
export type {
  TraceBatch,
  TraceBudget,
  TraceReservation,
} from './trace-intake.ts'
