// The outages of outside services, decided from what the tracker keeps: each
// failure is a warning with `unanswered{}`, and the service's `outside{}` row
// says when it last answered. An outage is the failures since that answer, so
// a failure sent twice or an answer that arrives late changes neither.

import type { Bundle, Graph } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { token } from '@yaks/graph/sha256'
import { and, eq, fields, gt, limit, order } from '@yaks/query'
import { comp, type Desk, str } from './model.ts'

let answered = (row: Bundle | undefined) => str(comp(row, 'outside').answered)
let at = (row: Bundle) => str(comp(row, 'error').at)
let gap = (from: string, to: string) => Date.parse(to) - Date.parse(from)

/** How far apart a healthy service's answers are told, as a part of how long
 * its operation may fail. */
export let beat = (reportAfter: number): number => reportAfter / 10

/** Of two rows of one service, the one with the later answer. */
export let newer = (a: Bundle, b: Bundle): Bundle =>
  answered(b) > answered(a) ? b : a

/** The earliest failure of a service after its last answer. */
let first = async (
  g: Pick<Graph, 'read'>,
  eid: string,
  since: string,
): Promise<Bundle | undefined> =>
  (await g.read(and(
    eq('unanswered.outside', eid),
    ...since ? [gt('error.at', since)] : [],
    fields('error.at'),
    order('error.at'),
    limit(1),
  )))[0]

/** Keeps when each service last answered, never moving it back. Many processes
 * hear a healthy service answer, so while no failure has followed the answer
 * kept, one within a {@link beat} of it is not written. */
export let hear = async (
  g: Pick<Graph, 'get' | 'read' | 'apply'>,
  rows: Bundle[],
): Promise<void> => {
  let latest = new Map<string, Bundle>()
  for (let row of rows) {
    let held = latest.get(row.entity.eid)
    latest.set(row.entity.eid, held ? newer(held, row) : row)
  }
  for (let [eid, row] of latest) {
    for (;;) {
      let [held] = await g.get([eid], ['outside'])
      let was = answered(held), now = answered(row)
      if (held?.outside && now <= was) break
      let steady = beat(Number(comp(row, 'outside').report_after))
      if (was && gap(was, now) < steady && !await first(g, eid, was)) break
      try {
        await g.apply([{
          entity: { eid },
          $was: { outside: { answered: token(was || null) } },
          outside: comp(row, 'outside'),
        }], { trusted: true })
        break
      } catch (error) {
        if (!(error instanceof Stale)) throw error
      }
    }
  }
}

/** Which of these failures of one service belong to an outage that has lasted
 * its operation's `report_after`: those since its last answer, once the first
 * and the newest of them are that far apart. An answer can be up to two beats
 * later than the one kept (a process holds its own back a beat, and `hear`
 * another), so the outage counts from no sooner than that. Its start is kept
 * on the service, so later failures join while retention clears its first
 * ones; the write is guarded by the answer it was decided on. */
export let persisting = async (g: Desk, rows: Bundle[]): Promise<Bundle[]> => {
  let eid = str(comp(rows[0], 'unanswered').outside)
  let [held] = await g.get([eid], ['outside'])
  let service = comp(held, 'outside'), last = answered(held)
  let limit = Number(service.report_after)
  let failed = rows.filter((row) => at(row) > last)
  if (!failed.length || str(service.since) > last) return failed
  let start = await first(g, eid, last)
  let newest = failed.map(at).sort().at(-1)!
  let from = Math.max(
    Date.parse(start ? at(start) : newest),
    last ? Date.parse(last) + 2 * beat(limit) : 0,
  )
  if (!start || !(Date.parse(newest) - from >= limit)) return []
  await g.apply([{
    entity: { eid },
    $was: { outside: { answered: token(last || null) } },
    outside: { since: at(start) },
  }], { trusted: true })
  return failed
}
