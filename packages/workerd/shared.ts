// The Worker's binding of @yaks/fp's shared reads: work under way is shared
// within the current invocation, and what outlives it is a value.
import {
  type Kept,
  refreshing as refreshed,
  sharing as shared,
  singleFlight,
} from '@yaks/fp'
import { background, caught, invocationKey } from './defects.ts'

/** Share a read under way within the current invocation. */
export let inFlight: ReturnType<typeof singleFlight> = singleFlight(
  invocationKey,
  background,
)

/** Keep completed values across invocations and pending reads within one
 * (@yaks/fp `sharing`). */
export let sharing = <K, T>(
  kept: Kept<K, T>,
  key: K,
  read: () => Promise<T>,
  limit?: number,
): Promise<T> =>
  shared(kept, key, read, { limit, scope: invocationKey, hold: background })

/** Keep a rarely changing answer as {@link sharing} does, and once `kept`
 * lets it go, answer the one before while a read refreshes it behind
 * (@yaks/fp `refreshing`). A refresh that fails reports as `request`. */
export let refreshing = <K, T>(
  kept: Kept<K, T>,
  last: Kept<K, T>,
  key: K,
  read: () => Promise<T>,
  request: string,
): Promise<T> =>
  refreshed(kept, last, key, read, {
    scope: invocationKey,
    hold: background,
    failed: (error) => caught(error, { request }),
  })
