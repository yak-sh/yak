/**
 * The tally as an effect, for a host that sleeps between requests and so keeps
 * no duty (./service.ts) standing: the module a server imports at
 * `@yaks/spend/effects`. A request marks its day `untallied` (./graph.ts
 * `owing`), and the mark owes the run that tallies that day whole. A store
 * nobody uses owes nothing.
 *
 * A mark stays until its tally is kept, so a run cut off half way leaves its day
 * owed. Its `at` is cleared as the count begins, and a request written during
 * the count sets it again, which keeps the mark and owes another run.
 *
 * @module
 */
import { type Handlers, maintenance } from '@yaks/effects'
import { type Clock, system } from '@yaks/fp'
import type { Eid, Graph } from '@yaks/graph'
import { guarded, token } from '@yaks/graph/guard'
import { recompute } from './counting.ts'
import { lastRequest } from './day.ts'
import type { Options } from './graph.ts'
import { after, dayEid, dayOf, midnight } from './window.ts'

/** How long a day's new requests wait to be tallied together. */
export let WAIT = 60 * 60 * 1000

/** How many days back are filled in: as long as a request keeps where its
 * tokens went (@yaks/session `context_parts`). */
export let BACK = 30

// The day of the last request before this one, when nothing has tallied it:
// requests from before the store tallied are filled in a day a run.
let earlier = async (g: Graph, day: string, now: number) => {
  let from = after(dayOf(now), 1 - BACK)
  if (day <= from) return
  let at = await lastRequest(g, midnight(from), midnight(day))
  if (!at) return
  let eid = dayEid(dayOf(at))
  let [row] = await g.get([eid], ['spend', 'untallied'])
  if (row?.spend || row?.untallied) return
  await g.apply([{ entity: { eid }, untallied: { day: dayOf(at) } }], {
    trusted: true,
  })
}

/** Tally a marked day, if it is due. Answers how long until it is, or nothing
 * once it is tallied. */
export let tallyMarked = async (
  g: Graph,
  eid: Eid,
  now: number,
): Promise<number | undefined> => {
  let [row] = await g.get([eid], ['untallied'])
  if (!row?.untallied) return
  let { day, at } = row.untallied as { day: string; at?: string | null }
  let wait = at ? Date.parse(at) + WAIT - now : 0
  if (wait > 0) return wait
  let entity = { eid }
  await g.apply([{ entity, untallied: { at: null } }], { trusted: true })
  await recompute(g, day)
  await earlier(g, day, now)
  // A request written meanwhile set `at` and owed a run of its own.
  await guarded(g, [{
    entity,
    untallied: null,
    $was: { untallied: { at: token(null) } },
  }], { trusted: true })
}

/** The code behind `tally_days`; none where the duty tallies. */
export let effects = (
  { graph }: { graph: Graph },
  { pooled, clock = system }: Options & { clock?: Clock } = {},
): Handlers =>
  pooled
    ? {
      tally_days: maintenance(async ({ entity }, _tx, _write, attempt) => {
        let wait = await tallyMarked(graph, entity.eid, clock.now())
        if (wait == null) return
        if (!attempt?.defer) throw new Error('tally_days waits only pooled')
        await attempt.defer(wait)
      }),
    }
    : {}
