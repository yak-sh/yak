// A claim outlives its holder's turn: a helper or a fixer that came to rest
// with its task still open keeps it, and keeps its context if it is woken. A
// new run on that task takes the claim then, in one write guarded by the holder
// it read. Releasing it first (`claim: null`) is unguarded, and can drop the
// claim of a holder that is about to go on.

import { line } from '@yaks/query'
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { Bounced } from './bounce.ts'
import { CLAIM } from './comp.ts'
import { handoffClaim } from './lease.ts'
import { entryStatus } from './reach.ts'
import { assignment, underway } from './task-session.ts'
import { parked, requested, waits } from './wake.ts'
import { awaited } from './woken.ts'
import { workingChildren } from './working.ts'

let OVER = ['settled', 'failed', 'stopped']

// Whether a transcript is at work, or is one somebody else goes on with: a
// process still up, an outside harness between turns, a person's or a standing
// conversation. An `exit` says it is over, with a process or without one. One
// the graph does not show has given no sign it is over.
let occupied = async (g: Graph, session: Eid): Promise<boolean> => {
  // The fields alone: a session read whole computes its status and its cost.
  let [s] = await g.rows(
    line`.entity.eid=${session}&.session&.fields=session.ended,session.operator,session.standing`,
  )
  if (!s) return true
  let [row] = await g.get(
    [session],
    ['native', 'process', 'exit'].filter((c) => g.vocab.comp(c)),
  )
  if (row?.exit) return false
  if (row?.process) return true
  if (s['session.ended'] === true) return false
  return !row?.native || !!s['session.operator'] || !!s['session.standing'] ||
    !OVER.includes(await entryStatus(g, session))
}

// Whether a wake still to fire reaches it: one aimed at it (a wait on budget
// too), or at its topic.
let waking = async (g: Graph, session: Eid): Promise<boolean> =>
  !!g.vocab.comp('wake') && (
    (await g.read(
        line`.wake.at&.wake.target=${session}&.limit=1&.fields=entity.eid`,
      )).length > 0 ||
    (await awaited(g)).has(session)
  )

// Whether a run it started with `session_spawn`, which is no child of it, has
// yet to come to rest: that run's report knocks it (./watch.ts `reported`).
let awaiting = async (g: Graph, session: Eid): Promise<boolean> => {
  if (!g.vocab.comp('call')) return false
  for (
    let run of await g.read(
      line`.session.source.entry.session=${session}&!session.ended&.fields=entity.eid`,
    )
  ) if (!await atRest(g, run.entity.eid)) return true
  return false
}

// A settled native session may be parked on a root but unable to work on its
// blocked leaf. Only the leaf can change hands; its own dependencies and
// anything already asking for another turn still keep its claim.
let parkedFor = async (
  g: Graph,
  session: Eid,
  task?: Eid,
): Promise<boolean> => {
  if (task && g.vocab.comp('blocked') && g.vocab.comp('native')) {
    let [work] = await g.get([task], ['blocked'])
    if (work?.blocked) {
      let [row] = await g.get(
        [session],
        ['native', 'process', 'exit'].filter((c) => g.vocab.comp(c)),
      )
      if (
        row?.native && !row.process && !row.exit &&
        await entryStatus(g, session) == 'settled'
      ) {
        return await requested(g, session) || await waits(g, session, task)
      }
    }
  }
  return await parked(g, session)
}

/** Whether `session` has come to rest: no work, requested turn, parking,
 * running helper or spawned run, or scheduled wake. For an explicitly blocked
 * `task` held by a settled native session, only parking on that task counts. */
export let atRest = async (
  g: Graph,
  session: Eid,
  task?: Eid,
): Promise<boolean> =>
  !await occupied(g, session) && !await parkedFor(g, session, task) &&
  !await workingChildren(g, session) && !await waking(g, session) &&
  !await awaiting(g, session)

// A holder started for other work was handed this task while it waits on it
// (./wake.ts `rouse`), and nothing says anyone is working it.
let elsewhere = async (g: Graph, task: Eid, holder: Eid): Promise<string> => {
  let own = await assignment(g, holder)
  return !own || own == task
    ? ''
    : `, a session started for ${own}, not a run of ${task}: ask ${holder} ` +
      'whether it is working it, or to release it'
}

// The task a session was started for, native or outside, so that no run gives
// its own work to a second one.
let startedFor = async (g: Graph, session: Eid): Promise<unknown> =>
  g.vocab.prop('session', 'task') && (await g.rows(
    line`.entity.eid=${session}&.session&.fields=session.task`,
  ))[0]?.['session.task']

/**
 * The write by which a new run `to` takes `task`: its claim, or the guarded
 * handoff of the holder's, which takes a trusted apply. A holder passes it on
 * where it has come to rest ({@link atRest}), or is `by`, the session starting
 * the run, and was not itself started for this task: one handed a dependency
 * while it waits can give it a worker. Any other holder keeps it, and the
 * write bounces; one started for other work is refused here, by that name. A
 * task nobody holds is refused while a session started for it is still at work
 * ({@link underway}).
 *
 * ```ts
 * import { taking } from '@yaks/session'
 *
 * // await graph.apply([run, await taking(graph, task, run.entity.eid)], { trusted: true })
 * ```
 */
export let taking = async (
  g: Graph,
  task: Eid,
  to: Eid,
  by?: Eid,
): Promise<Bundle> => {
  let [row] = await g.get([task], [CLAIM])
  let from = (row?.[CLAIM] as Comp | undefined)?.session as Eid | undefined
  if (!from) {
    let live = await underway(g, task, to)
    if (live) throw new Bounced(task, to, live, 'still being worked on')
  } else if (from != to) {
    if (
      from == by && await startedFor(g, from) != task ||
      await atRest(g, from, task)
    ) {
      return handoffClaim(task, from, to)
    }
    let more = await elsewhere(g, task, from)
    if (more) throw new Bounced(task, to, from, 'already claimed', more)
  }
  return { entity: { eid: task }, [CLAIM]: { session: to } }
}
