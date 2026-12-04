// A browse read as @yaks/ux's `Answered`, for `Answer` to draw: its rows,
// ready as the read says, and refused with the server's reason and the query
// it refused. `retryOf` asks a refused subscription again on the same
// identity, so its answer replaces the refusal.
import type { Answered } from '@yaks/ux'
import { retrySubscription, type SubscriptionRead } from '../live.ts'

// Why the server refused a subscription, and what it refused.
export let refusalOf = (read?: SubscriptionRead): string | undefined => {
  let s = read?.state
  return s?.status == 'failed' ? `${s.reason} [${s.reference}]` : undefined
}

export let answeredOf = <T>(
  rows: T[],
  read: { ready: boolean; subscription?: SubscriptionRead },
): Answered<T> => {
  let refused = refusalOf(read.subscription)
  return refused === undefined
    ? { rows, ready: read.ready }
    : { rows, ready: false, refused }
}

export let retryOf = (read?: SubscriptionRead) =>
  read?.sub ? () => retrySubscription(read.sub) : undefined
