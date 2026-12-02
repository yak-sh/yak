// Pending I/O belongs to the request awaiting it, even across nested tallies.
// A completed wait leaves the pending list and adds its time to `waited`, so a
// stalled request names both what it stands on and what used up its time;
// detached work runs outside this scope.
import { AsyncLocalStorage } from 'node:async_hooks'
import { type Clock, system } from '@yaks/fp'
import { answerBy } from '@yaks/workerd/fetch'

export type Wait = { name: string; ms: number }
type Scope = {
  time: Clock
  pending: Map<object, { name: string; at: number }>
  waited: Map<string, number>
}
let here = new AsyncLocalStorage<Scope>()

export let unwatched = <T>(run: () => T): T =>
  here.run(undefined as unknown as Scope, run)

export let waiting = async <T>(
  name: string,
  run: () => Promise<T>,
): Promise<T> => {
  let scope = here.getStore(), key = {}, at = scope?.time.now() ?? 0
  scope?.pending.set(key, { name, at })
  try {
    return await run()
  } finally {
    if (scope?.pending.delete(key)) {
      let { waited, time } = scope
      waited.set(name, (waited.get(name) ?? 0) + time.now() - at)
    }
  }
}

/** Answer with the elapsed time, the pending waits and the completed ones,
 * summed by name, if the handler stalls. */
export let watching = (
  run: (signal: AbortSignal) => Promise<Response>,
  ms: number,
  expired: (elapsed: number, waits: Wait[], waited: Wait[]) => Response,
  time: Clock = system,
): Promise<Response> => {
  let pending: Scope['pending'] = new Map(), waited = new Map<string, number>()
  return here.run(
    { time, pending, waited },
    () =>
      answerBy(run, ms, (elapsed) =>
        expired(
          elapsed,
          [...pending.values()].map((w) => ({
            name: w.name,
            ms: time.now() - w.at,
          })),
          [...waited].map(([name, ms]) => ({ name, ms })),
        ), time),
  )
}

/** Waits as a tag: JSON, or `none`. */
export let tagged = (waits: Wait[], none: string) =>
  waits.length ? JSON.stringify(waits) : none
