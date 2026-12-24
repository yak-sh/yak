/**
 * What yaks.app's owners hear of people: someone signing up, someone
 * inviting a friend, an invitation accepted, and someone paying, with how
 * much: a plan started, renewed, moved, cancelled or ended, a domain, a sale
 * or a subscription in any space's store, a gift, and money refunded. Each is one short Update
 * for every owner of the `yak` space (./names.ts `PLATFORM_SPACE`), which
 * reaches their phone the way they chose for every other Update
 * (@yaks/operator/operator-alerts). Nothing here is told of a bot account
 * (./bots.ts `testIs`, `isFleetAddress`): a test sign-up or invite is
 * nobody's news.
 *
 * Jeff, 2026-12-13: "Also, I should get notified when someone joins or
 * someone invites a friend"; then, "Or pays"
 *
 * This is the pure part: who counts, and the words. The Worker reads the
 * rows and tells (workers/yak owner-news.ts).
 *
 * @module
 */
import { isFleetAddress, testIs } from './bots.ts'
import { cameSays } from './funnel.ts'
import { amount, perUnit } from '@yaks/text/money'
import type { PlanPayment } from '@yaks/host/payments'
import { NAMES, paid as paidTier, planName } from './plans.ts'
import type { Plan } from './directory-types.ts'

type Per = 'month' | 'year'

/** A person as the news names them: what they are called, and their
 * address or number. */
export type Named = { name?: string | null; who: string }

/** One piece of news: what names it, so telling it twice tells it once, a
 * subject line and its words. */
export type News = { id: string; subject: string; words: string }

/** A person's row as the news reads it: what says whether they are anybody's
 * and what they are called. */
export type Row = Parameters<typeof testIs>[0] & {
  entity: { eid: string }
  doc?: { title?: string | null } | null
}

/**
 * Whether news of these people is anybody's: each is a person, and none of
 * them a bot account, the platform's admin and the demo account among them.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { anybodys } from './owner-news.ts'
 * let ann = { email: { address: 'ann@example.com' } }
 * equal(anybodys([ann]), true)
 * equal(anybodys([ann, { email: { address: 'probe-1@bot.yak.sh' } }]), false)
 * equal(anybodys([{ email: { address: 'admin@bot.yak.sh' } }]), false)
 * equal(anybodys([{ newcomer: { client: 'agent' } }]), false)
 * equal(anybodys([ann, undefined]), false)
 * ```
 */
export let anybodys = (
  rows: (Parameters<typeof testIs>[0] | undefined)[],
): boolean =>
  rows.every((r) =>
    !!r && !testIs(r) && !isFleetAddress(r.email?.address ?? '')
  )

/** What a person's row calls them. */
export let namedOf = (r: Row): Named => ({
  name: r.doc?.title ?? null,
  who: r.email?.address ?? r.phone?.number ?? r.doc?.title ?? 'Someone',
})

/// called({ name: 'Ann', who: 'ann@example.com' }) -> 'Ann (ann@example.com)'
/// called({ name: 'ann@example.com', who: 'ann@example.com' }) -> 'ann@example.com'
/// called({ name: 'ann', who: 'ann@example.com' }) -> 'ann@example.com'
/// called({ who: '+12695550142' }) -> '+12695550142'
/** A person by name, with the address that says which one: the address
 * alone where the name says nothing more, as the front of it does. */
export let called = ({ name, who }: Named): string =>
  name && name != who && name != who.split('@')[0] ? `${name} (${who})` : who

/**
 * Someone signed up, and where they came from: their door and whatever
 * brought them, their inviter among it.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { joined } from './owner-news.ts'
 * equal(
 *   joined('p1', { name: 'Bo', who: 'bo@example.com' }, {
 *     door: 'invitation',
 *     invited: 'ann@example.com',
 *   }),
 *   {
 *     id: 'joined|p1',
 *     subject: 'Bo (bo@example.com) joined yaks.app',
 *     words: 'Bo (bo@example.com) signed up: invitation, invited by ann@example.com.',
 *   },
 * )
 * ```
 */
export let joined = (
  person: string,
  who: Named,
  came: Parameters<typeof cameSays>[0] | null,
): News => ({
  id: `joined|${person}`,
  subject: `${called(who)} joined yaks.app`,
  words: `${called(who)} signed up${came ? `: ${cameSays(came)}` : ''}.`,
})

/**
 * Someone invited a friend: who, whom, and by what door.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { invited } from './owner-news.ts'
 * equal(
 *   invited('i1', { name: 'Ann', who: 'ann@example.com' }, 'bo@example.com', 'to Recipes by letter'),
 *   {
 *     id: 'invited|i1',
 *     subject: 'Ann (ann@example.com) invited bo@example.com',
 *     words: 'Ann (ann@example.com) invited bo@example.com to Recipes by letter.',
 *   },
 * )
 * ```
 */
export let invited = (
  id: string,
  by: Named,
  whom: string,
  door: string,
): News => ({
  id: `invited|${id}`,
  subject: `${called(by)} invited ${whom}`,
  words: `${called(by)} invited ${whom} ${door}.`,
})

/**
 * Someone accepted a friend's invitation.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { accepted } from './owner-news.ts'
 * equal(
 *   accepted('i1', { who: 'bo@example.com' }, { name: 'Ann', who: 'ann@example.com' }, 'to Recipes'),
 *   {
 *     id: 'accepted|i1',
 *     subject: "bo@example.com accepted Ann (ann@example.com)'s invitation",
 *     words: "bo@example.com accepted Ann (ann@example.com)'s invitation to Recipes.",
 *   },
 * )
 * ```
 */
export let accepted = (
  id: string,
  who: Named,
  by: Named,
  what: string,
): News => ({
  id: `accepted|${id}`,
  subject: `${called(who)} accepted ${called(by)}'s invitation`,
  words: `${called(who)} accepted ${called(by)}'s invitation ${what}.`,
})

/** An amount paid, and how often where it is paid again. */
let spent = (cents: number, per?: Per | null) =>
  per ? perUnit(amount(cents), per) : amount(cents)

/**
 * Someone paid: who, how much, and for what, which reads after the amount
 * ("for a domain in recipes", "to PrintBound in printbound"). `per` says
 * how often it is paid again, for a subscription.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { paid } from './owner-news.ts'
 * equal(
 *   paid('sale|cs_1', { who: 'bo@example.com' }, 2400, 'to PrintBound in printbound: Storybook × 1'),
 *   {
 *     id: 'paid|sale|cs_1',
 *     subject: 'bo@example.com paid $24',
 *     words: 'bo@example.com paid $24 to PrintBound in printbound: Storybook × 1.',
 *   },
 * )
 * equal(paid('in_1', { who: 'bo@example.com' }, 500, 'to Recipes in ann', 'month').subject, 'bo@example.com paid $5 per month')
 * ```
 */
export let paid = (
  id: string,
  who: Named,
  cents: number,
  what: string,
  per?: Per | null,
): News => ({
  id: `paid|${id}`,
  subject: `${called(who)} paid ${spent(cents, per)}`,
  words: `${called(who)} paid ${spent(cents, per)} ${what}.`,
})

/** An app, and the space it is in, by the names a person reads. */
export type Where = { app: string; space: string }

/**
 * Money given back: how much, to whom, and from what.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { refunded } from './owner-news.ts'
 * equal(
 *   refunded('pi_1|2400', { who: 'bo@example.com' }, 2400, { app: 'PrintBound', space: 'printbound' }),
 *   {
 *     id: 'refunded|pi_1|2400',
 *     subject: 'PrintBound refunded $24 to bo@example.com',
 *     words: 'PrintBound in printbound refunded $24 to bo@example.com.',
 *   },
 * )
 * ```
 */
export let refunded = (
  id: string,
  whom: Named,
  cents: number,
  { app, space }: Where,
): News => ({
  id: `refunded|${id}`,
  subject: `${app} refunded ${amount(cents)} to ${called(whom)}`,
  words: `${app} in ${space} refunded ${amount(cents)} to ${called(whom)}.`,
})

/**
 * A subscription a buyer took out in an app, cancelled: it stops `ending`.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { cancelled } from './owner-news.ts'
 * equal(
 *   cancelled('sub_1', { who: 'bo@example.com' }, { app: 'Recipes', space: 'ann' }, '2027-01-05T00:00:00Z'),
 *   {
 *     id: 'cancelled|sub_1|2027-01-05T00:00:00Z',
 *     subject: 'bo@example.com cancelled a subscription to Recipes',
 *     words: 'bo@example.com cancelled a subscription to Recipes in ann; it ends 2027-01-05.',
 *   },
 * )
 * ```
 */
export let cancelled = (
  subscription: string,
  who: Named,
  { app, space }: Where,
  ending: string,
): News => ({
  id: `cancelled|${subscription}|${ending}`,
  subject: `${called(who)} cancelled a subscription to ${app}`,
  words: `${called(who)} cancelled a subscription to ${app} in ${space}; it ${
    Date.parse(ending) > Date.now() ? 'ends' : 'ended'
  } ${ending.slice(0, 10)}.`,
})

/** A space's plan as the news reads it (./directory-types.ts `Plan`). */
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
 * import { planStopped } from './owner-news.ts'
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
