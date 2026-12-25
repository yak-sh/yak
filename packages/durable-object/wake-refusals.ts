import { OUTAGE } from '@yaks/effects'
import { refusals as refusedFor } from './resets.ts'

/** What a store does with each wake its tick left refused
 * (@yaks/durable-object `refusals`): the runtime failing a firing in its own
 * words, through every resend, is what a deploy moving an object does for a
 * while, the directory's serving copy included, and the tick comes back for
 * the wake a minute on, so it is reported once refused for {@link OUTAGE}. */
export let wakeRefusals = (): {
  fired: (wake: string) => void
  refused: (wake: string, error: unknown, now: number) => unknown
} => {
  let { answered, refused } = refusedFor(OUTAGE, {
    what: (wake) => `wake ${wake}`,
    act: 'its firing',
    next: 'the next tick',
  })
  return { fired: answered, refused }
}
