// The paid tier at its seams (billing.ts, T-33125): the plan derived from one
// subscription, which is the whole of the idempotency and ordering story, so it
// is tested here rather than only through the door, over the provider
// config.ts lends (payments.ts) with the Worker's prices. How the provider
// reads its own wire is its package's (@yaks/stripe plans_test.ts), and its
// webhook signature @yaks/hook's (signed_test.ts).
import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import type { Subscription } from '@yaks/host/payments'
import {
  badTo,
  bought,
  DUE,
  elsewhere,
  freeThrough,
  lost,
  moved,
  planCard,
  planOf,
  stale,
  wanted,
} from '@yaks/billing/billing'
import { plans } from './payments.ts'
import type { Plan } from '@yaks/platform/directory-types'
import { tierOf } from '@yaks/platform/plans'
import { begun } from '@yaks/billing/trial'

// --- the plan, derived --------------------------------------------------

let AT = '2026-09-03T12:00:00.000Z'
let LATER = '2026-09-03T13:00:00.000Z'
let FROM = '2026-08-21T14:13:20.000Z'
let UNTIL = '2026-09-21T14:13:20.000Z'
let PRO = ['price_pro_month', 'price_pro_year']
let ENV = {
  STRIPE_KEY: 'sk',
  STRIPE_PRICE: 'price_plus',
  STRIPE_PRICE_YEAR: 'price_plus_year',
  STRIPE_PRICE_PRO: PRO[0],
  STRIPE_PRICE_PRO_YEAR: PRO[1],
}
let lent = await plans(ENV)
let { standing } = lent

let sub = (over: Partial<Subscription> = {}): Subscription => ({
  id: 'sub_1',
  payer: 'cus_1',
  tier: 'plus',
  status: 'active',
  from: FROM,
  until: UNTIL,
  ending: null,
  method: 'card',
  tags: { space: 'space-eid' },
  ...over,
})
let plan = (over: Partial<Subscription> = {}, at = AT) =>
  planOf(sub(over), at, standing)

test('checkout keeps the plan and cadence requested by current and kept pages', () => {
  for (let name of ['pro', 'organization']) {
    let form = new FormData()
    form.set('plan', name)
    form.set('per', 'year')
    assertEquals(wanted(form), { tier: 'pro', per: 'year' })
    form.delete('per')
    assertEquals(wanted(form), { tier: 'pro', per: 'month' })
  }
  assertEquals(wanted(null), { tier: 'plus', per: 'month' })
})

test('a paying subscription keeps the tier its price buys, and the rest are free', () => {
  for (let status of ['active', 'trialing', 'past_due']) {
    assertEquals(plan({ status, tier: 'pro' }).tier, 'pro')
  }
  for (let status of ['canceled', 'unpaid', 'incomplete', 'paused']) {
    assertEquals(plan({ status }).tier, 'free', status)
  }
  assertEquals(plan(), {
    tier: 'plus',
    customer: 'cus_1',
    subscription: 'sub_1',
    status: 'active',
    from: FROM,
    until: UNTIL,
    ending: null,
    method: 'card',
    at: AT,
  })
})

test('the plan card offers each plan by what is priced', async () => {
  let space = { tier: null, plan: null } as never
  let card = async (env: Record<string, string | undefined>) =>
    planCard(await plans(env), space).sold
  let both = ['month', 'year']
  assertEquals(planCard(lent, space).sold, { plus: both, pro: both })
  assertEquals(await card({ ...ENV, STRIPE_KEY: undefined }), {
    plus: [],
    pro: [],
  })
  assertEquals(
    await card({
      ...ENV,
      STRIPE_PRICE_YEAR: undefined,
      STRIPE_PRICE_PRO_YEAR: undefined,
    }),
    { plus: ['month'], pro: ['month'] },
  )
  assertEquals(planCard(lent, space).tier, 'free')
})

test('the yearly Pro plan may be paid by invoice wherever it is priced', async () => {
  let space = { tier: null, plan: null } as never
  assertEquals(planCard(lent, space).invoice, DUE)
  let unpriced = await plans({ ...ENV, STRIPE_PRICE_PRO_YEAR: undefined })
  assertEquals(planCard(unpriced, space).invoice, undefined)
})

test('an invoice goes to an email address, made out to a name of reasonable length', () => {
  let to = (email: string, name = '') => badTo({ email, name })
  assertEquals(to('clerk@township.test', 'Hollow Township'), null)
  assertEquals(to('clerk@township.test'), null)
  for (let bad of ['', 'clerk', 'clerk@', 'a b@c.d', '@c.d']) {
    assert(to(bad), bad)
  }
  assertEquals(
    to('clerk@township.test', 'x'.repeat(201)),
    'An organization’s name is 200 characters at most',
  )
})

// --- the Plus plan given free --------------------------------------------

let NOW = Date.parse('2026-11-05T15:00:00.000Z')
let COMP = '2026-12-05T15:00:00.000Z'
let paying = plan()

test('a space given the Plus plan free is on it through that day, unless Stripe bills it', () => {
  assertEquals(tierOf('ana', null, COMP, NOW), 'plus')
  assertEquals(tierOf('ana', 'free', COMP, Date.parse(COMP) + 1), 'free')
  assertEquals(tierOf('ana', 'pro', COMP, NOW), 'pro')
  assertEquals(freeThrough({ plan: null, comped: COMP }, 'plus', NOW), COMP)
  assertEquals(
    freeThrough({ plan: null, comped: COMP }, 'plus', Date.parse(COMP)),
    null,
  )
  assertEquals(freeThrough({ plan: paying, comped: COMP }, 'plus', NOW), null)
  assertEquals(freeThrough({ plan: null }, 'plus', NOW), null)
})

test('subscribing during a trial keeps its days left on the Plus plan, never on the Pro plan', () => {
  let trial = begun(NOW)
  let day = 86_400_000
  assertEquals(
    freeThrough({ plan: null, trial }, 'plus', NOW + day),
    trial.through,
  )
  assertEquals(freeThrough({ plan: null, trial }, 'pro', NOW + day), null)
  // a later comped month wins
  let later = new Date(NOW + 60 * day).toISOString()
  assertEquals(
    freeThrough({ plan: null, trial, comped: later }, 'plus', NOW),
    later,
  )
  // paused while away, its days left count from now
  let away = { ...trial, paused: new Date(NOW + 9 * day).toISOString() }
  assertEquals(
    freeThrough({ plan: null, trial: away }, 'plus', NOW + 20 * day),
    new Date(NOW + 41 * day).toISOString(),
  )
  assertEquals(
    freeThrough({ plan: null, trial }, 'plus', NOW + 31 * day),
    null,
  )
})

// --- at-least-once, out of order ----------------------------------------

let row = (over: Partial<Plan> = {}): Plan => ({ ...plan(), ...over })

test('the same event twice writes nothing the second time', () => {
  let now = row()
  let again = plan()
  assert(
    !stale(now, again, standing),
    'a duplicate is not stale, it is simply the same',
  )
  assertEquals(moved(now, again), {}, 'and there is nothing to write')
})

test('deleted before an older updated does not revive the plan', () => {
  // The delete lands first, whatever its clock says...
  let dead = plan({ status: 'canceled', ending: AT })
  assertEquals(dead.tier, 'free')
  // ...and the update that was written earlier but arrived later is refused,
  // by the rule that an ended subscription is never revived — note its `at` is
  // LATER, so a clock comparison alone would have let it through.
  let late = plan({ status: 'active' }, LATER)
  assert(stale(dead, late, standing), 'a cancelled plan does not come back')
})

test('an event older than the row is dropped', () => {
  let now = row({ at: LATER, status: 'active' })
  assert(stale(now, plan({ status: 'past_due' }), standing))
  assert(
    !stale(now, plan({ status: 'past_due' }, LATER), standing),
    'the same moment stands',
  )
})

test('a new subscription after a cancelled one is not refused', () => {
  let dead = plan({ status: 'canceled' })
  let fresh = plan({ id: 'sub_2', status: 'active' }, LATER)
  assert(
    !stale(dead, fresh, standing),
    'a different subscription is a new sentence',
  )
  assertEquals(moved(dead, fresh).tier, 'plus')
})

test('another subscription replaces the plan only when its standing is better', () => {
  for (
    let status of ['canceled', 'unpaid', 'incomplete', 'past_due', 'active']
  ) {
    assert(
      stale(plan(), plan({ id: 'sub_2', status }, LATER), standing),
      status,
    )
  }
  assert(
    !stale(
      plan({ status: 'canceled' }, LATER),
      plan({ id: 'sub_2' }),
      standing,
    ),
  )
  assert(!stale(plan({ status: 'past_due' }), plan({ id: 'sub_2' }), standing))
})

test('a plan held with no subscription yields only to a subscription that holds a plan', () => {
  let NOW = Date.parse(AT)
  let given = row({
    tier: 'pro',
    subscription: '',
    customer: '',
    status: '',
    method: 'invoice',
    until: new Date(NOW + 86_400_000).toISOString(),
    at: AT,
  })
  // A Stripe event never downgrades it to free while its period runs...
  for (let status of ['canceled', 'incomplete', 'unpaid']) {
    assert(stale(given, plan({ status }, LATER), standing, NOW), status)
  }
  // ...and a subscription that starts replaces it.
  assert(!stale(given, plan({ tier: 'pro' }, LATER), standing, NOW))
  // Once its period is over it is a free plan like any other row.
  let over = NOW + 2 * 86_400_000
  assert(!stale(given, plan({ status: 'canceled' }, LATER), standing, over))
  assert(!stale(given, plan({}, LATER), standing, over))
})

test('a first plan is never stale', () => {
  assert(!stale(null, plan(), standing))
  assertEquals(Object.keys(moved(null, plan())).length, 9)
})

test('a plan is bought when a space moves onto a paid plan, and only then', () => {
  let free = plan({ status: 'canceled' })
  assert(bought(null, plan()), 'a first subscription')
  assert(
    bought(free, plan({ id: 'sub_2' }, LATER)),
    'one after a cancelled one',
  )
  assert(!bought(row(), plan({}, LATER)), 'a renewal')
  assert(
    !bought(row(), plan({ tier: 'pro' }, LATER)),
    'a change of plan',
  )
  assert(!bought(row(), free), 'a cancellation')
  assert(!bought(null, plan({ status: 'incomplete' })), 'a charge not yet made')
})

// --- whose purchase ------------------------------------------------------

test('another apex is elsewhere, and ours or none is not', () => {
  assert(elsewhere({ apex: 'yaks.app' }, 'yaks.fyi'))
  assert(!elsewhere({ apex: 'yaks.fyi' }, 'yaks.fyi'))
  assert(!elsewhere({}, 'yaks.fyi'))
})

test('a subscription no space holds is lost in live mode, and in the sandbox only when it names our apex', () => {
  let bought = (apex?: string) =>
    sub({ tags: { space: 'space-eid', ...apex ? { apex } : {} } })
  assert(lost(bought(), true, 'yaks.fyi'))
  assert(lost(bought('yaks.fyi'), false, 'yaks.fyi'))
  // A probe's, bought in the shared sandbox before the apex was stamped.
  assert(!lost(bought(), false, 'yaks.fyi'))
})

test('the plan card says the next charge and which earned months moved it', () => {
  let now = new Date('2026-12-30T00:00:00.000Z')
  let until = '2028-01-18T15:34:57.000Z'
  let plan = { tier: 'plus', subscription: 'sub_1', status: 'active', until }
  let rewards = [
    { until, subscription: 'sub_1' },
    { until: '2026-11-01T00:00:00.000Z', subscription: null },
  ]
  let card = planCard(lent, { tier: 'plus', plan } as never, now, rewards)
  assertEquals([card.charges, card.earned], [until, { months: 2, moved: 1 }])
  let leaving = { ...plan, ending: until }
  assertEquals(
    planCard(lent, { tier: 'plus', plan: leaving } as never, now).charges,
    undefined,
  )
})
