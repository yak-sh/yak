import { type Clock, system } from '@yaks/fp'

/** A worker kept its current step through the shutdown grace. The next
 * worker recovers the admitted request from the transcript. */
export class StepHandoff extends Error {
  constructor() {
    super('Worker is handing its session step back')
  }
}

/** How long a step may go on once its worker starts leaving, in ms, where the
 * host allows no other time ({@link draining}). */
export let GRACE = 10_000

/** Stop a step `grace` ms after its worker starts leaving, so a reply on its
 * way can land first. */
export let draining = (
  stop: AbortSignal | undefined,
  step: AbortController,
  clock: Clock = system,
  grace = GRACE,
) => {
  let cancel = () => {}
  let leave = () =>
    cancel = clock.after(grace, () => step.abort(new StepHandoff()))
  stop?.addEventListener('abort', leave, { once: true })
  if (stop?.aborted) leave()
  return () => {
    stop?.removeEventListener('abort', leave)
    cancel()
  }
}
