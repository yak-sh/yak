/** Money a space paid for its plan outside the payment provider (D-517): a
 * check, a bank transfer or cash against a paper invoice. Each is one
 * `plan_payment` row for the plan period it pays, and whether a space is
 * paying is computed from its plan and those rows, never stored. */
import type { Bundle } from '@yaks/graph'
import type { Plan } from './directory-types.ts'
import { billable } from './meter.ts'
import { paid, planTier } from './plans.ts'

/** How money arrives outside the payment provider. */
export let METHODS = ['check', 'transfer', 'cash'] as const
export type Method = typeof METHODS[number]

/** One payment received, as its `plan_payment` row holds it. */
export type Payment = {
  cents: number
  currency: string
  /** when it was received */
  at: string
  method: Method
  /** a check number or the like */
  reference: string | null
  /** the plan period it pays */
  from: string
  until: string
  /** who recorded it */
  by: string | null
}

type Period = { from?: string | null; until?: string | null }
type Held =
  & Partial<Pick<Plan, 'tier' | 'subscription' | 'status'>>
  & Period

let within = ({ from, until }: Period, now: number) =>
  !!from && !!until && Date.parse(from) <= now && now < Date.parse(until)

/** Whether a space is paying now: its plan gives a paid tier, and either
 * its subscription is paid up (./meter.ts `billable`) or a payment's period
 * covers now. A comp or a trial writes no plan and is never paying, and a
 * period given but not yet paid holds its tier without paying.
 *
 * ```ts
 * import { paying } from '@yaks/platform/plan-payment'
 * import { equal } from '@yaks/testing'
 *
 * let from = '2026-12-21T00:00:00.000Z', until = '2027-12-21T00:00:00.000Z'
 * let held = { tier: 'pro', from, until } as const
 * let check = { from, until }
 * let at = Date.parse
 * // a comp: no plan row
 * equal(paying(null, [], at('2027-01-12')), false)
 * // a held period nobody has paid for yet
 * equal(paying(held, [], at('2027-01-12')), false)
 * // the check came
 * equal(paying(held, [check], at('2027-01-12')), true)
 * // the period ran out
 * equal(paying(held, [check], at('2027-12-21')), false)
 * // the next period was given, and only the last one was paid
 * equal(paying({ ...held, from: until, until: '2028-12-21' }, [check], at('2028-01-01')), false)
 * // a subscription paid up, and one that is not
 * let sub = { tier: 'plus', subscription: 'sub_1', status: 'active' } as const
 * equal(paying(sub, [], at('2027-01-12')), true)
 * equal(paying({ ...sub, status: 'past_due' }, [], at('2027-01-12')), false)
 * equal(paying({ ...sub, tier: 'free' }, [check], at('2027-01-12')), false)
 * ```
 */
export let paying = (
  plan: Held | null | undefined,
  payments: readonly Period[],
  now: number = Date.now(),
): boolean =>
  paid(planTier(plan, now)) &&
  (billable(plan ?? undefined) || payments.some((p) => within(p, now)))

/** The payments made for the plan's current period: those whose own period
 * overlaps it. */
export let periodPayments = <P extends Period>(
  plan: Period | null | undefined,
  payments: readonly P[],
): P[] =>
  plan?.from && plan.until
    ? payments.filter((p) =>
      !!p.from && !!p.until && p.from < plan.until! && p.until > plan.from!
    )
    : []

/** What the platform owner said of a payment: the dollars received, how,
 * its reference and the day it came (today when empty). */
export type Paid = {
  dollars: string
  method: string
  reference?: string
  at?: string
}

/** The write that records a payment against the plan's current period, on
 * the entity `eid`, or why it is refused. A space with no plan, or one whose
 * plan names no period, has nothing to pay for.
 *
 * ```ts
 * import { paidPlan } from '@yaks/platform/plan-payment'
 * import { equal } from '@yaks/testing'
 *
 * let from = '2026-12-21T00:00:00.000Z', until = '2027-12-21T00:00:00.000Z'
 * let space = { eid: 's', plan: { from, until } }
 * let check = { dollars: '4190', method: 'check', reference: '1042', at: '2027-01-12' }
 * let now = new Date('2027-01-13T09:00:00.000Z')
 * let out = paidPlan(space, check, 'jeff', 'p', now)
 * equal('bundle' in out && out.bundle, {
 *   entity: { eid: 'p' },
 *   plan_payment: {
 *     space: 's',
 *     cents: 419000,
 *     currency: 'usd',
 *     at: '2027-01-12T00:00:00.000Z',
 *     method: 'check',
 *     reference: '1042',
 *     from,
 *     until,
 *     by: 'jeff',
 *   },
 * })
 * let code = (said: object, plan: object | null = space.plan) => {
 *   let out = paidPlan({ eid: 's', plan }, { ...check, ...said }, 'jeff', 'p', now)
 *   return 'refused' in out ? out.refused.code : out.bundle.plan_payment
 * }
 * equal(code({}, null), 'no_plan')
 * equal(code({}, { until }), 'no_plan')
 * equal(code({ dollars: 'lots' }), 'bad_amount')
 * equal(code({ dollars: '0' }), 'bad_amount')
 * equal(code({ method: 'card' }), 'bad_method')
 * equal(code({ at: 'soon' }), 'bad_at')
 * equal(code({ dollars: '12.5', at: '', reference: '' }), {
 *   space: 's', cents: 1250, currency: 'usd', at: now.toISOString(),
 *   method: 'check', reference: null, from, until, by: 'jeff',
 * })
 * ```
 */
export let paidPlan = (
  space: { eid: string; plan: Period | null | undefined },
  { dollars, method, reference, at }: Paid,
  by: string,
  eid: string,
  now: Date = new Date(),
):
  | { bundle: Bundle & { plan_payment: Payment & { space: string } } }
  | { refused: { code: string; message: string } } => {
  let refused = (code: string, message: string) => ({
    refused: { code, message },
  })
  let { from, until } = space.plan ?? {}
  if (!from || !until) {
    return refused(
      'no_plan',
      'this space holds no plan with a period; give it one first',
    )
  }
  let cents = /^\d+(\.\d{1,2})?$/.test(dollars)
    ? Math.round(Number(dollars) * 100)
    : 0
  if (!cents) {
    return refused('bad_amount', 'say the dollars received, like 4190')
  }
  if (!METHODS.includes(method as Method)) {
    return refused('bad_method', 'choose check, transfer or cash')
  }
  let came = at ? Date.parse(at) : now.getTime()
  if (Number.isNaN(came)) {
    return refused('bad_at', 'give the day it came, like 2027-01-12')
  }
  return {
    bundle: {
      entity: { eid },
      plan_payment: {
        space: space.eid,
        cents,
        currency: 'usd',
        at: new Date(came).toISOString(),
        method: method as Method,
        reference: reference?.trim() || null,
        from,
        until,
        by,
      },
    },
  }
}
