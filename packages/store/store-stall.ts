// A store's call on a binding that never answered: filed, then the object
// restarted, since nothing in it can end the call.
import { STALLED } from '@yaks/durable-object/resets'
import type { Clock } from '@yaks/fp'
import { reported } from '@yaks/workerd/defects'
import { stalled } from '@yaks/workerd/stalls'
import { STORE_STALL } from './door.ts'

/** What a store object lends its stalls. */
export type StoreStallHost = {
  name: () => string | null
  clock: () => Clock
  /** restarts the object */
  abort: (why: string) => void
}

/** Files a stalled call and restarts the object. Calls that stall together are
 * one stall. `error` is what the call fails with, on file here, so no catch it
 * passes files it again. */
export let storeStall = (
  host: StoreStallHost,
): (call: string, key: unknown, error: Error) => Promise<void> => {
  let stalling: Promise<void> | undefined
  return (call, key, error) => {
    reported(error)
    return stalling ??= (async () => {
      await stalled(
        new Error(`The Store restarted: ${call} did not answer`),
        { fault: STORE_STALL, call, key, tags: { store: host.name() } },
        host.clock(),
      )
      host.abort(STALLED)
    })()
  }
}
