// A task put forward and not yet taken up: an agent's own idea, wearing
// @yaks/kernel's `proposed` until its `decided` says approved or declined, as
// a design does. It is an open task that no list of open work holds and
// nothing starts by itself. Whoever starts or claims one accepts it by doing
// so (the `proposal_started` rule here, @yaks/session's `proposal_claimed`).

import type { Bundle, Comp } from '@yaks/graph'
import { type Built, line } from '@yaks/query'
import type { Vocab } from '@yaks/vocab'

/** The filter that leaves out proposals nobody has accepted: a list of open
 * work adds it to its query. */
export let ACCEPTED: Built = line`(!proposed|.decided.verdict=approved)`

/** `query` without the proposals nobody has accepted, in a graph whose
 * vocabulary has the marks that say so; unchanged in one that has none. */
export let accepted = (
  vocab: Pick<Vocab, 'comp'>,
  query: string,
): string =>
  vocab.comp('proposed') && vocab.comp('decided')
    ? `${query}&${ACCEPTED}`
    : query

/** The proposals still waiting for a decision. */
export let PROPOSALS: Built = line`.task.status=open&.proposed&!decided`

/**
 * Whether a row is a proposal nobody has accepted.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { isProposal } from '@yaks/task'
 *
 * let idea = { entity: { eid: 't1' }, task: {}, proposed: {} }
 * equal(isProposal(idea), true)
 * equal(isProposal({ ...idea, decided: { verdict: 'approved' } }), false)
 * equal(isProposal({ entity: { eid: 't2' }, task: {} }), false)
 * ```
 */
export let isProposal = (b: Record<string, unknown>): boolean =>
  !!b.proposed &&
  (b.decided as Comp | null | undefined)?.verdict != 'approved'

/** A verdict on a proposed task. Declining also cancels it, and approving one
 * declined before opens it again. `by` names the person whose explicit
 * decision this is; otherwise it is the caller's.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { decide } from '@yaks/task'
 *
 * equal(decide('t1', 'approved'), {
 *   entity: { eid: 't1' },
 *   decided: { verdict: 'approved' },
 *   cancelled: null,
 * })
 * ```
 */
export let decide = (eid: string, verdict: string, by?: string): Bundle => ({
  entity: { eid },
  decided: { verdict },
  cancelled: verdict == 'declined' ? {} : null,
  ...(by ? { $decider: by } : {}),
})
