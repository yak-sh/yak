// A run a provider's plan limit cut off waits on budget. One that can go on at
// once in another offered account with room does so where it runs
// (@yaks/spawn `moveOn`); one that cannot is given a wake at the moment an
// account has room again, aimed at the session and marked `plan_wait`. Time
// may have made its work stale by then, so nothing resumes it by itself: the
// firing knocks the session's operator (./woken.ts; the session is over, so
// the knock goes to its project's operator), who resumes, rebriefs or stops
// it. Until then the session stays live (./ended.ts) and `session_list` says
// what it waits for and when. A new run of the session, or a stop, takes the
// wake's `at` away, so nothing is knocked for a run already dealt with.

import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { human } from '@yaks/id'
import { line } from '@yaks/query'

type G = Pick<Graph, 'vocab' | 'read' | 'get'>

/** The mark on a wake that a cut-off run waits on budget. */
export const PLAN_WAIT = 'plan_wait'

let comp = (b: Bundle | undefined, name: string): Comp =>
  (b?.[name] ?? {}) as Comp

// One wake per session: a run cut off again waits on the same one.
let wakeOf = (session: Eid): Eid => derivedEid(`session plan wait ${session}`)

/** Whether this graph can keep a run waiting on budget. */
export let waitsOnPlans = (g: Pick<Graph, 'vocab'>): boolean =>
  !!g.vocab.comp(PLAN_WAIT) && !!g.vocab.comp('wake')

/**
 * The wake a run cut off by `account`'s plan limit waits on: at `at`, aimed
 * at the session, its note what the operator is told then.
 *
 * ```ts
 * import { planWait } from '@yaks/session'
 *
 * // await graph.apply([planWait('S1', { at, account, note })])
 * ```
 */
export let planWait = (
  session: Eid,
  o: { at: string; account?: Eid; note: string },
): Bundle => ({
  entity: { eid: wakeOf(session) },
  wake: { at: o.at, target: session, note: o.note },
  [PLAN_WAIT]: o.account ? { account: o.account } : {},
})

/** What takes a session's wait on budget away, where it has one still to
 * fire: written beside a new run of it, or a stop. */
export let unwait = async (g: G, session: Eid): Promise<Bundle[]> => {
  if (!waitsOnPlans(g)) return []
  let [row] = await g.get([wakeOf(session)], ['wake', PLAN_WAIT])
  return row?.[PLAN_WAIT] && comp(row, 'wake').at
    ? [{ entity: { eid: wakeOf(session) }, wake: { at: null } }]
    : []
}

/** When each of these sessions (all, without any) waiting on budget will
 * have room again: its wake still to fire. */
export let planWaits = async (
  g: G,
  sessions?: Eid[],
): Promise<Map<Eid, string>> => {
  if (!waitsOnPlans(g) || sessions?.length === 0) return new Map()
  let rows = await g.read(
    sessions
      ? line`.${PLAN_WAIT} .wake.at .wake.target=${sessions} .fields=wake`
      : line`.${PLAN_WAIT} .wake.at .fields=wake`,
  )
  let wake = (b: Bundle) => comp(b, 'wake')
  return new Map(rows.map((b) => [String(wake(b).target), String(wake(b).at)]))
}

/** One line saying which of these sessions wait on budget, and until when;
 * empty where none does. */
export let planWaitLine = async (g: G, page: Bundle[]): Promise<string> => {
  let waits = await planWaits(g, page.map((b) => b.entity.eid))
  let name = human(g.vocab)
  return page.filter((b) => waits.has(b.entity.eid)).map((b) =>
    `${name(b)} waits on budget: its plan's limit cut it off, and at ` +
    `${waits.get(b.entity.eid)} its operator is knocked to resume, rebrief ` +
    'or stop it.'
  ).join('\n')
}
