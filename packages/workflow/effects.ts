// The effects this package contributes: the module a process working the
// effect pool imports at `@yaks/workflow/effects`. `step_run` runs an
// after-commit step a write owed; `step_fire` runs a step whose wake or watch
// fired. Each writes through the door its effect is handed.

import type { Vocab } from '@yaks/vocab'
import type { Handlers } from '@yaks/effects'
import { handlers } from './run.ts'
import { type ReviewDelivery, sendReview } from './review.ts'

export { type ReviewDelivery, sendReview } from './review.ts'

/** What a host lends this package's effects. */
export type Lent = {
  /** deliver a saved lookup's review to its item's Operator conversation */
  deliver?: (review: ReviewDelivery) => Promise<void>
}

/** `step_run` and `step_fire`, asking matches in the host's vocabulary, and
 * `work_review_send` where the host delivers reviews. */
export let effects = (
  host: { vocab: Vocab },
  { deliver }: Lent = {},
): Handlers => ({
  ...handlers(host.vocab),
  ...deliver && host.vocab.comp('work_review_handoff')
    ? { work_review_send: sendReview(deliver) }
    : {},
})
