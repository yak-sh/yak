// A plan wait uses a one-shot wake. A managed run cut off by its plan
// notifies its operator at reset; a session pausing itself resumes at reset.
// Until then the session stays live and the bus leaves its items unsaid.
// Starting a managed run again or stopping a session cancels the wait.

import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { human } from '@yaks/id'
import { type Built, line, sub } from '@yaks/query'

type G = Pick<Graph, 'vocab' | 'read' | 'get'>

/** The predicate shared by intake and its commit-time recheck. A self-wait
 * stays active until the firing actually posts its resume knock. */
export let waitingOnPlan = (sessions?: Eid[]): Built =>
  line`.${PLAN_WAIT} (.wake.at|.${PLAN_WAIT}.resume=true) ${
    sub(sessions ? line`.wake.target=${sessions}` : line`.wake.target`)
  } .fields=wake.at,wake.target,plan_wait.resume`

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
  o: { at: string; account?: Eid; note: string; resume?: boolean },
): Bundle => ({
  entity: { eid: wakeOf(session) },
  wake: { at: o.at, target: session, note: o.note },
  [PLAN_WAIT]: { account: o.account ?? null, resume: o.resume ?? null },
})

/** What takes a session's wait on budget away, where it has one still to
 * fire: written beside a new run of it, or a stop. */
export let unwait = async (g: G, session: Eid): Promise<Bundle[]> => {
  if (!waitsOnPlans(g)) return []
  let [row] = await g.get([wakeOf(session)], ['wake', PLAN_WAIT])
  return row?.[PLAN_WAIT] &&
      (comp(row, 'wake').at || comp(row, PLAN_WAIT).resume)
    ? [{
      entity: { eid: wakeOf(session) },
      wake: { at: null },
      [PLAN_WAIT]: { resume: null },
    }]
    : []
}

/** When each of these sessions (all, without any) waiting on budget will
 * have room again: its wake still to fire. */
export let planWaits = async (
  g: G,
  sessions?: Eid[],
): Promise<Map<Eid, string>> => {
  if (!waitsOnPlans(g) || sessions?.length === 0) return new Map()
  let rows = await g.read(waitingOnPlan(sessions))
  let wake = (b: Bundle) => comp(b, 'wake')
  return new Map(
    rows.map((b) => [String(wake(b).target), String(wake(b).at ?? '')]),
  )
}

/** One line saying which of these sessions wait on budget, and until when;
 * empty where none does. */
export let planWaitLine = async (g: G, page: Bundle[]): Promise<string> => {
  if (!waitsOnPlans(g) || !page.length) return ''
  let waits = new Map(
    (await g.read(waitingOnPlan(page.map((b) => b.entity.eid))))
      .map((b) => [String(comp(b, 'wake').target), b]),
  )
  let name = human(g.vocab)
  return page.filter((b) => waits.has(b.entity.eid)).map((b) => {
    let wait = waits.get(b.entity.eid)
    let at = comp(wait, 'wake').at
    let next = comp(wait, PLAN_WAIT).resume
      ? 'the session resumes'
      : 'its operator is knocked to resume, rebrief or stop it'
    return `${name(b)} waits on budget${
      at ? ` until ${at}, when ${next}` : ' (resume pending)'
    }.`
  }).join('\n')
}
