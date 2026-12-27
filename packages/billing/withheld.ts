// A spent budget, as an embedder hears it: its texts wait for the month to
// turn, which is no failure.
import { Withheld } from '@yaks/embedding'
import { BudgetError, nextMonth } from './meter.ts'

type Runs = {
  run(model: string, input: unknown, options?: unknown): Promise<unknown>
}

/** A door the store lends an embedder, its spent budget said as the
 * embedder's `Withheld`. */
export let withheld = <A extends Runs>(
  door: A,
  now: () => number = Date.now,
): A => ({
  ...door,
  run: async (model: string, input: unknown, options?: unknown) => {
    try {
      return await door.run(model, input, options)
    } catch (error) {
      if (!(error instanceof BudgetError)) throw error
      throw new Withheld(error.message, { until: nextMonth(new Date(now())) })
    }
  },
})
