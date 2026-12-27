// The Operator's monthly pace: how much of a space's model budget its automation
// may have drawn by now in the UTC month, so work runs at pace and the share
// left to people is never spent by it. The core is pure: the caller supplies
// what the space has spent and what open holds draw (@yaks/billing/meter
// `budget`, the holds of space-held or model-spend). `paceOf` reads a space.
// `Metered.tier` must be the effective tier from space-row `meteredOf`, which
// already accounts for active plans, trials and comps.
import type { Metered } from '@yaks/platform/directory-types'
import { monthlyBudget } from '@yaks/platform/plans'
import { monthOf } from '@yaks/model/space-spending'
import { elapsed } from '@yaks/model/elapsed'
import { budget } from './meter.ts'

const MINUTE = 60_000

/** The share of the included budget left alone for people, never paced out. */
export const RESERVE = 0.25

/** The owner's cut taken off the pace, as a share of it, or `off` for none. */
export type Reduction = number | 'off'

export type Pace = {
  /** the month's included dollars (see includedOf) */
  included: number
  /** what the space has spent this month, overage included */
  spent: number
  /** what open holds draw this month */
  held: number
  reduction?: Reduction
  reserve?: number
  /** the UTC month as epoch ms: its first instant, and the first of the next */
  start: number
  end: number
}

/** Whether a quote fits the pace now; where it does not, the first time it
 * could fit this month if nothing else is spent, or null if it cannot. */
export type Quote = { fits: boolean; at: number | null }

const share = (p: Pace): number =>
  p.reduction == 'off'
    ? 0
    : (1 - (p.reserve ?? RESERVE)) * (1 - Math.max(0, p.reduction ?? 0))

/**
 * What the pace lets the Operator have drawn by `now`.
 *
 * ```ts
 * import { allowance } from './pace.ts'
 * import { equal } from '@yaks/testing'
 *
 * let p = { included: 100, spent: 0, held: 0, start: 0, end: 6_000_000 }
 * equal(allowance(p, 0), 0)
 * equal(allowance(p, 3_000_000), 37.5)
 * equal(allowance(p, 6_000_000), 75)
 * ```
 */
export let allowance = (p: Pace, now: number): number =>
  (p.included * share(p) * elapsed((p.end - p.start) / MINUTE, p.end, now)) /
  100

/**
 * Whether `dollars` fits the pace at `now` after what is spent and held. A
 * pace that is off or has nothing included fits nothing. Otherwise the first
 * instant it fits is where the pace, rising evenly through the month, first
 * covers the spend, held or not; null when the month's whole pace cannot.
 *
 * ```ts
 * import { quote } from './pace.ts'
 * import { equal } from '@yaks/testing'
 *
 * let p = { included: 100, spent: 20, held: 0, start: 0, end: 6_000_000 }
 * let mid = 3_000_000
 * equal(quote(p, 17.5, mid), { fits: true, at: mid })
 * equal(quote(p, 18, mid), { fits: false, at: 3_040_000 })
 * equal(quote(p, 56, mid), { fits: false, at: null })
 * equal(quote({ ...p, reduction: 'off' }, 1, mid), { fits: false, at: null })
 * ```
 */
export let quote = (p: Pace, dollars: number, now: number): Quote => {
  let full = p.included * share(p)
  if (full <= 0 || now >= p.end) return { fits: false, at: null }
  let need = p.spent + p.held + dollars
  if (allowance(p, now) >= need) return { fits: true, at: now }
  if (full <= need) return { fits: false, at: null }
  let at = Math.ceil(p.start + (need * (p.end - p.start)) / full)
  return at < p.end ? { fits: false, at } : { fits: false, at: null }
}

/** The UTC calendar month `now` is in, as epoch ms: its first instant and the
 * first instant of the next month. */
export let monthSpan = (now: Date): { start: number; end: number } => ({
  start: Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
  end: Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1),
})

/**
 * The dollars a space's models and voice may spend this month on its plan, its
 * own budget or its trial, before any starter, grant or use past the plan. A
 * newcomer's one-build credit is excluded. A comp's effective tier is supplied
 * by `Metered.tier`, just as an active plan's tier is.
 */
export let includedOf = (
  space: Pick<
    Metered,
    'budget' | 'trialing' | 'newcomer' | 'tier' | 'freeMonthly'
  >,
  now: Date = new Date(),
): number =>
  space.newcomer ? 0 : space.budget ??
    (space.trialing
      ? 0
      : monthlyBudget(space.tier, monthOf(now), space.freeMonthly))

/** A space's pace this month: what it spent is read by the meter, and the
 * caller passes what its open holds draw. */
export let paceOf = (
  space: Metered,
  now: Date = new Date(),
  held = 0,
  reduction?: Reduction,
): Pace => ({
  included: includedOf(space, now),
  spent: budget(space, now).spent,
  held,
  reduction,
  ...monthSpan(now),
})
