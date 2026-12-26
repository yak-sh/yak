// The directory adds a space's spends in the transaction that receives them.
import type { Bundle } from '@yaks/graph'
import type { Space } from '@yaks/platform/directory-types'
import { monthOf } from './meter.ts'
import type { SpendWrite } from './model-spend.ts'
import type { Spend } from '@yaks/platform/plans'

/** What a space spent, sent for the directory to add to its month. */
let spending = async (
  write: SpendWrite,
  space: Pick<Space, 'eid'>,
  spend: Partial<Record<Spend, number>> & { source?: string },
  now: Date,
) => await write({ entities: [spendRow(space, spend, now)] })

let spendRow = (
  space: Pick<Space, 'eid'>,
  spend: Partial<Record<Spend, number>> & { source?: string },
  now: Date,
): Bundle => ({
  entity: { eid: space.eid },
  spend: { month: monthOf(now), ...spend },
})

/** One received or sent letter, ready for a directory write. */
export let mailSpend = (
  space: Pick<Space, 'eid'>,
  now: Date = new Date(),
): Bundle => spendRow(space, { emails: 1 }, now)

/** One letter, on the space's month: the count, one higher. */
export let counted = (
  write: SpendWrite,
  space: Pick<Space, 'eid'>,
  now: Date = new Date(),
): Promise<Bundle[]> => write({ entities: [mailSpend(space, now)] })

// ---- the bytes --------------------------------------------------------------
//
// What an app's store holds is its own to say: Cloudflare's storage analytics
// have no per-object figure, and the store is the one place the number exists.
// It says it when a committed write moved it (@yaks/directory/weigh), so a store
// nobody writes to is never asked and never tells. Not a month's figure: the
// sweep leaves it where the store put it and adds up a space's from it.

/** An app's stored bytes, as its own store just measured them. */
export let weighed = async (
  write: SpendWrite,
  app: string,
  bytes: number,
): Promise<Bundle[]> =>
  await write({ entities: [{ entity: { eid: app }, meter: { bytes } }] })

// ---- the workbench (T-34264) ------------------------------------------------
//
// Container seconds are counted where they happen. The unit is one second
// of container wall time (what Cloudflare bills on), measured
// from a call's first sandbox command to the moment it lets the container go
// (sandbox.ts `Spend`), rounded up.
//
// Two ceilings hold it: the per-build budget the tools refuse at (sandbox.ts
// `BUDGET`), and the month's @yaks/platform/plans `SECONDS`, which bounds the lone
// calls that belong to no build (tools.ts `bench` asks before each).

/** Add model dollars and container seconds to the space's month. */
export let countedSpend = async (
  write: SpendWrite,
  space: Pick<Space, 'eid'>,
  cost: number,
  seconds: number,
  now: Date = new Date(),
  source?: string,
): Promise<void> => {
  if (cost <= 0 && seconds <= 0) return
  await spending(
    write,
    space,
    { models: cost, seconds, ...source ? { source } : {} },
    now,
  )
}

/** The dollars an app's voices received, weighed at a lease's renewal
 * (@yaks/serving/app-rtc), on the space's month. */
export let countedRealtime = async (
  write: SpendWrite,
  space: Pick<Space, 'eid'>,
  cost: number,
  now: Date = new Date(),
): Promise<void> => {
  if (cost <= 0) return
  await spending(write, space, { realtime: cost }, now)
}

/** The dollars an app's texts cost (@yaks/phone/app-texts), on the space's month. */
export let countedTexts = async (
  write: SpendWrite,
  space: Pick<Space, 'eid'>,
  cost: number,
  now: Date = new Date(),
): Promise<void> => {
  if (cost <= 0) return
  await spending(write, space, { texts: cost }, now)
}
