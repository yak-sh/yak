// The owners' news of a space's plan (@yaks/mail/owner-news): what was paid or
// refunded on one, and a cancelled or ended plan.
import type { PlanPayment } from '@yaks/host/payments'
import { called, type Named, type News, type Per } from '@yaks/mail/owner-news'
import type { Plan } from '@yaks/platform/directory-types'
import { NAMES, paid as paidTier, planName } from '@yaks/platform/plans'
import { amount } from '@yaks/text/money'

/** A space's plan as the news reads it (@yaks/platform `Plan`). */
export type Planned = Pick<Plan, 'tier' | 'subscription' | 'until' | 'ending'>

let money = (value: number, currency: string): string => {
  if (currency.toLowerCase() == 'usd') return amount(value)
  let format = new Intl.NumberFormat('en-US', { style: 'currency', currency })
  let digits = format.resolvedOptions().maximumFractionDigits ?? 2
  // Stripe still represents these zero-decimal currencies with two places.
  let places = ['isk', 'ugx'].includes(currency.toLowerCase()) ? 2 : digits
  return format.format(value / 10 ** places)
}

/** One invoice paid or refunded, independently of when the plan row moved. */
export let planPaid = (
  slug: string,
  who: Named,
  tier: Plan['tier'],
  per: Per | undefined,
  payment: PlanPayment,
): News => {
  let name = planName(tier)
  let cadence = payment.per ?? per
  let interval = cadence ? ` (billed per ${cadence})` : ''
  let total = money(payment.cents, payment.currency)
  let person = called(who)
  if (payment.refund) {
    let back = money(payment.refund.cents, payment.currency)
    return {
      id: `plan-refund|${payment.refund.id}`,
      subject: `${back} refunded for ${slug}`,
      words:
        `${person} received a ${back} refund on the ${total} invoice for ${name} for ${slug}${interval}.`,
    }
  }
  let action = payment.reason == 'started'
    ? `started ${name} for ${slug}`
    : payment.reason == 'renewed'
    ? `renewed ${name} for ${slug}`
    : payment.reason == 'changed'
    ? `paid for a change to ${name} for ${slug}`
    : `paid an invoice for ${name} for ${slug}`
  let paid = payment.cents == 0
    ? `${total} charged`
    : payment.outside
    ? `${total} paid outside the payment provider`
    : `${total} paid`
  let subject = `${person} ${action}: ${paid}${interval}`
  return {
    id: `plan-payment|${payment.invoice}`,
    subject,
    words: `${subject}.`,
  }
}

/** A paid plan was cancelled or ended. Its subscription tells us when.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { planStopped } from '@yaks/billing/plan-news'
 * let ann = { name: 'Ann', who: 'ann@example.com' }
 * let space = { eid: 's1', slug: 'recipes' }
 * let plus = { tier: 'plus', subscription: 'sub_1', until: '2027-01-01', ending: null } as const
 * equal(planStopped(space, ann, plus, { ...plus, ending: '2099-01-01' })?.words, 'Ann (ann@example.com) cancelled the Plus plan for recipes; it ends 2099-01-01.')
 * equal(planStopped(space, ann, plus, { ...plus, tier: 'free' })?.subject, 'The Plus plan for recipes ended')
 * equal(planStopped(space, ann, plus, plus), null)
 * equal(planStopped(space, ann, null, { ...plus, tier: 'free' }), null)
 * ```
 */
export let planStopped = (
  space: { eid: string; slug: string },
  who: Named,
  was: Planned | null | undefined,
  next: Planned,
): News | null => {
  if (!was || !paidTier(was.tier)) return null
  let { slug } = space
  let news = (kind: string, subject: string, words: string): News => ({
    id: `plan|${space.eid}|${next.subscription}|${kind}|${
      next.ending ?? next.until ?? ''
    }`,
    subject,
    words,
  })
  if (!paidTier(next.tier)) {
    return news(
      'ended',
      `The ${NAMES[was.tier]} plan for ${slug} ended`,
      `The ${NAMES[was.tier]} plan for ${slug} ended; it is on the free plan.`,
    )
  }
  if (next.ending && next.ending != was.ending) {
    return news(
      'cancelled',
      `${called(who)} cancelled ${planName(next.tier)} for ${slug}`,
      `${called(who)} cancelled ${planName(next.tier)} for ${slug}; it ${
        Date.parse(next.ending) > Date.now() ? 'ends' : 'ended'
      } ${next.ending.slice(0, 10)}.`,
    )
  }
  return null
}
