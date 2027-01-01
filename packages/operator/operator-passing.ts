/**
 * Which failures of the platform's own stores pass, so a turn that met one
 * before its model was asked is taken again instead of ending failed.
 *
 * @module
 */
import { overloaded } from '@yaks/durable-object/resets'
import { ModelError } from '@yaks/model'

/** How long a turn waits after a store did not answer in time (ms). The store
 * has been silent for its whole deadline by then, so asking again at once adds
 * to what holds it up. Over the eight tries of `session_run` (@yaks/session)
 * these waits outlast an outage of five minutes, and a store that never
 * answers still ends the turn. */
export let SILENT_WAIT = 45_000

/** `error` as a failure to take the step again after, or nothing where it
 * stands: a store too busy to take the call, or one that did not answer in
 * time (@yaks/store/door `StoreTimeout`). `random` spreads the turns that met
 * the same outage.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let slow = Object.assign(new Error('slow'), { name: 'StoreTimeout' })
 * equal(passing(slow, () => 0)?.retry, { after: SILENT_WAIT })
 * equal(passing(new Error('two tools of one name')), undefined)
 * ```
 */
export let passing = (
  error: unknown,
  random: () => number = Math.random,
): ModelError | undefined => {
  let wait = overloaded(error)
    ? 1000
    : error instanceof Error && error.name == 'StoreTimeout'
    ? SILENT_WAIT
    : undefined
  return wait == null ? undefined : new ModelError(
    'platform_overload',
    (error as Error).message,
    { after: wait + random() * 1000 },
  )
}
