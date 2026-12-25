// A run whose service cannot answer for now. Nothing is wrong with the run, so
// it waits, spending no attempt and reporting nothing, until the silence has
// lasted long enough to be an outage somebody should hear of.
import { type Clock, system } from '@yaks/fp'
import type { Handler } from './registry.ts'

/** How long a service may leave a run unanswered before it is reported (ms). */
export let OUTAGE: number = 15 * 60_000

/** `run`, put off for `after` ms (a minute) each time it fails with what
 * `silent` says is a service not answering. Once the run has been owed for
 * {@link OUTAGE}, it fails as any other does: reported, its attempts counted. */
export let patient = (
  run: Handler,
  silent: (error: unknown) => boolean,
  { after = 60_000, clock = system }: { after?: number; clock?: Clock } = {},
): Handler =>
  Object.assign(async (...args: Parameters<Handler>) => {
    try {
      return await run(...args)
    } catch (error) {
      let since = Date.parse(args[0].at ?? '')
      if (!silent(error) || !(clock.now() - since < OUTAGE)) throw error
      throw Object.assign(
        error instanceof Error ? error : new Error(String(error)),
        { retry: { defer: true, after } },
      )
    }
  }, run)
