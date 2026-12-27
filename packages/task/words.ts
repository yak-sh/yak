// What a task's status means once it is read.
//
// The status itself is computed, never stored. ./vocab.json declares it with
// the `status` keyword: a ladder over the marks a task wears, where `cancelled`
// reads cancelled, `completed` (@yaks/kernel's) done, and neither open.
// @yaks/sql and @yaks/match read it from that one declaration, so no code here
// writes the rule out. Order is the rule: a task cancelled after it was
// completed reads `cancelled`, since calling work off is a later fact about it
// than finishing was.
//
// The ladder is extensible because status is: a graph that leases its tasks
// adds a rung where it declares the lease, and @yaks/session reads a held claim
// as `wip`. Somebody working on a task has not finished it, which is why
// `settled` names the two statuses that end one rather than every rung.

import { statusOf as ladder } from '@yaks/match'
import type { Vocab } from '@yaks/vocab'
import { TASK } from './comp.ts'

/**
 * A task's status, read off the bundle through the ladder the vocabulary
 * declares: the first rung it wears, else the status its store read, else
 * `open`. An entity that is not a task has none, and reads `null`.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { loadVocab } from '@yaks/vocab'
 * import { kernelDoc, kernelKeywords } from '@yaks/kernel'
 * import { statusOf, taskDoc } from '@yaks/task'
 *
 * let v = loadVocab([kernelDoc, taskDoc], [kernelKeywords])
 * let task = { entity: { eid: 't1' }, task: {} }
 * assertEquals(statusOf(v, task), 'open')
 * assertEquals(statusOf(v, { ...task, completed: {} }), 'done')
 * assertEquals(statusOf(v, { ...task, completed: {}, cancelled: {} }), 'cancelled')
 * assertEquals(statusOf(v, { entity: { eid: 'x' }, completed: {} }), null)
 * ```
 */
export let statusOf = (
  v: Vocab,
  b: Record<string, unknown>,
): string | null => ladder(v, TASK, b)

/** What {@link statusOf} reads of a task: `task` and the mark on each rung of
 * the ladder the vocabulary declares. A read naming only these answers the
 * status without the rest the task wears. */
export let statusComps = (v: Vocab): string[] => [
  TASK,
  ...(v.comp(TASK)?.ladder?.rungs ?? []).map((r) => r.comp),
]

/** Does this status mean the work is over: finished, or called off? An open
 * task has not settled, and neither has one somebody is on (`wip`). This is
 * what {@link https://jsr.io/@yaks/task/doc/~/openDeps | openDeps} counts by
 * its absence. */
export let settled = (status?: string | null): boolean =>
  status == 'done' || status == 'cancelled'

let STATES: Record<string, string> = {
  open: 'Open',
  wip: 'In progress',
  snoozed: 'Snoozed',
  done: 'Done',
  cancelled: 'Cancelled',
}

/** Where a task stands, as a person reads it: its status, or Blocked while
 * something outside the graph stops unfinished work, or Proposed while it waits
 * to be accepted (./proposal.ts).
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { stateOf } from '@yaks/task'
 *
 * equal(stateOf('wip'), 'In progress')
 * equal(stateOf('open', true), 'Blocked')
 * equal(stateOf('done', true), 'Done')
 * equal(stateOf('open', false, true), 'Proposed')
 * ```
 */
export let stateOf = (
  status?: string | null,
  blocked = false,
  proposed = false,
): string =>
  proposed && (status ?? 'open') == 'open'
    ? 'Proposed'
    : blocked && (status == 'open' || status == 'wip')
    ? 'Blocked'
    : STATES[status ?? 'open'] ?? 'Open'
