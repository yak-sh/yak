// A person's conversations in a space's store, made another's: someone who
// spoke before they signed in keeps what they said.
import type { Comp } from '@yaks/graph'
import { handover, naming } from '@yaks/provenance/handover'
import { rootOf } from './operator-root.ts'
import type { OperatorStore as Store } from './operator-store.ts'

/** Everything in a space's Operator store that named `from` names `to`
 * (handover.ts), so their conversation, requests, asks, wake-ups, drafts and
 * Updates are `to`'s: @yaks/directory/newcomer `keep`, into an account they already had.
 * Their conversation stays where it is and is said to be `to`'s one. */
export let handOver = async (
  store: Store,
  space: string,
  from: string,
  to: string,
): Promise<void> => {
  let root = rootOf(space, from)
  let moved = handover(await store.g.read(naming(from)), from, to).map((b) =>
    b.entity.eid != root ? b : b.operator_session
      ? {
        ...b,
        operator_session: {
          ...b.operator_session as Comp,
          conversation: true,
        },
      }
      : b.works_for
      ? { ...b, main_conversation: {} }
      : b
  )
  if (moved.length) await store.g.apply(moved, { trusted: true })
}
