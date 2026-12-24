/** A plan the platform gives a space for a period, with no subscription
 * (D-517): an organization that pays a paper invoice by check. It holds its
 * tier from the day given through `until` and reads as the free plan after
 * (./plans.ts `planTier`); giving the next period is the renewal. */
import type { Bundle } from '@yaks/graph'
import { token } from '@yaks/graph/guard'
import type { Plan, Space } from '@yaks/platform/directory-types'
import { paid, type Tier } from '@yaks/platform/plans'
import { paying, type Payment, periodPayments } from './plan-payment.ts'

type At = Pick<Space, 'eid' | 'plan'>

/** What the platform owner said: a paid tier and the period's two days. */
export type Giving = { tier: string; from: string; until: string }

export type Refusal = { code: string; message: string }

/** A space's plan as `yak admin plan` reads it: the tier it is on now, and
 * the `plan` row's period and how it is paid. `subscribed` says a provider's
 * subscription stands behind it; a plan given here has none. `payments` are
 * those received outside the provider for the plan's current period, and
 * `paying` is whether the space pays for its plan now (./plan-payment.ts). */
export type SpacePlan = {
  space: string
  tier: Tier | null
  plan:
    | Pick<Plan, 'tier' | 'per' | 'from' | 'until' | 'method'> & {
      subscribed: boolean
    }
    | null
  paying: boolean
  payments: Payment[]
}

export let planShown = (
  { slug, tier, plan }: Pick<Space, 'slug' | 'tier' | 'plan'>,
  payments: readonly Payment[] = [],
  now: number = Date.now(),
): SpacePlan => ({
  space: slug,
  tier,
  plan: plan && {
    tier: plan.tier,
    per: plan.per ?? null,
    from: plan.from ?? null,
    until: plan.until,
    method: plan.method ?? null,
    subscribed: !!plan.subscription,
  },
  paying: paying(plan, payments, now),
  payments: periodPayments(plan, payments),
})

let DAY = 86_400_000

/** The write that gives `space` a plan for a period, or why it is refused.
 * `per` is read from the period's length: half a year or more is a year. A
 * plan whose subscription still holds a paid tier is never replaced, and
 * `$was` refuses the write when the plan moved since `space` was read.
 *
 * ```ts
 * import { givenPlan } from '@yaks/billing/plan-given'
 * import { equal } from '@yaks/testing'
 *
 * let space = { eid: 'a', plan: null }
 * let now = new Date('2026-12-22T10:00:00.000Z')
 * let year = { tier: 'pro', from: '2026-12-21', until: '2027-12-21' }
 * let given = givenPlan(space, year, now)
 * equal('bundle' in given && given.bundle.plan, {
 *   tier: 'pro',
 *   per: 'year',
 *   subscription: null,
 *   status: null,
 *   from: '2026-12-21T00:00:00.000Z',
 *   until: '2027-12-21T00:00:00.000Z',
 *   ending: null,
 *   method: 'invoice',
 *   at: '2026-12-22T10:00:00.000Z',
 * })
 * let code = (said: typeof year, plan: unknown = null) => {
 *   let out = givenPlan({ eid: 'a', plan: plan as null }, said, now)
 *   return 'refused' in out ? out.refused.code : out.bundle.plan.per
 * }
 * equal(code({ ...year, until: '2027-01-21' }), 'month')
 * equal(code({ ...year, tier: 'free' }), 'bad_tier')
 * equal(code({ ...year, from: 'soon' }), 'bad_period')
 * equal(code({ ...year, until: '2026-12-21' }), 'bad_period')
 * equal(code(year, { tier: 'pro', subscription: 'sub_1' }), 'subscribed')
 * equal(code(year, { tier: 'free', subscription: 'sub_1' }), 'year')
 * ```
 */
export let givenPlan = (
  space: At,
  { tier, from, until }: Giving,
  now: Date = new Date(),
):
  | { bundle: Bundle & { plan: Record<string, unknown> } }
  | { refused: Refusal } => {
  let refused = (code: string, message: string) => ({
    refused: { code, message },
  })
  if (tier != 'plus' && tier != 'pro') {
    return refused('bad_tier', 'choose plus or pro')
  }
  let [start, end] = [Date.parse(from), Date.parse(until)]
  if (Number.isNaN(start) || Number.isNaN(end)) {
    return refused(
      'bad_period',
      'give the period as two days, like 2026-12-21 2027-12-21',
    )
  }
  if (start >= end) {
    return refused('bad_period', 'the period ends after it begins')
  }
  if (space.plan?.subscription && paid(space.plan.tier)) {
    return refused(
      'subscribed',
      'a subscription holds this space’s plan; a plan is given once it ends',
    )
  }
  return {
    bundle: {
      entity: { eid: space.eid },
      plan: {
        tier,
        per: end - start >= 183 * DAY ? 'year' : 'month',
        subscription: null,
        status: null,
        from: new Date(start).toISOString(),
        until: new Date(end).toISOString(),
        ending: null,
        method: 'invoice',
        at: now.toISOString(),
      },
      $was: { plan: { at: token(space.plan?.at || null) } },
    },
  }
}
