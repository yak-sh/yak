// Use past the plan (T-7075) through the directory: a spend past the budget
// is drawn up to the cap the owner set, less the rate it is billed at, and no
// further, only on a paid-up
// subscription, and what was drawn is told to the provider once, in whole
// cents, to bill on the plan's next invoice. api.stripe.com is stood in for.
import { equal, ok, test } from '@yaks/testing'
import { stub } from '@std/testing/mock'
import { platform } from './directory-rows-probe.ts'
import { stamp } from './directory.ts'
import type { Space } from '@yaks/platform/directory-types'
import {
  capped,
  limitOf,
  monthOf,
  overageLeft,
  overageOf,
} from '@yaks/platform/meter'
import { badCap, bill, fill, planCard } from './billing.ts'
import { capNotice } from './usage.ts'
import { plans } from './payments.ts'

let STRIPE = {
  STRIPE_KEY: 'sk_test_probe',
  STRIPE_PRICE: 'price_plus',
  STRIPE_PRICE_PAST: 'price_past',
  STRIPE_METER: 'yaks_past',
}

// Every meter event the provider is told of, as its form fields.
let told = () => {
  let events: Record<string, string>[] = []
  let real = globalThis.fetch
  let stubbed = stub(globalThis, 'fetch', (input, init) => {
    let url = String(input instanceof Request ? input.url : input)
    if (!url.startsWith('https://api.stripe.com')) return real(input, init)
    if (url.endsWith('/v1/billing/meter_events')) {
      events.push(Object.fromEntries(new URLSearchParams(String(init?.body))))
    }
    return Promise.resolve(Response.json({ id: 'evt' }))
  })
  return { events, [Symbol.dispose]: () => stubbed.restore() }
}

test('use past the plan is drawn up to the cap, refused past it, and billed once', async () => {
  await using p = platform('overage fixture', STRIPE)
  let { dir, env } = p
  let eid = crypto.randomUUID()
  await dir.stamp({
    entities: [{
      entity: { eid },
      doc: { title: 'Township' },
      space: { slug: 'township', store: 'township' },
    }],
  })
  let now = new Date()
  let month = monthOf(now)
  let space = async () => (await dir.at(eid))!
  let spend = (models: number, held = false) =>
    stamp(env, {
      entities: [{ entity: { eid }, spend: { month, models, held } }],
    })
  // A budget of $1 and no starter, so the figures are the cap's.
  await stamp(env, {
    entities: [{
      entity: { eid },
      plan: {
        tier: 'plus',
        customer: 'cus_township',
        subscription: 'sub_township',
        status: 'active',
      },
      budget: { dollars: 1 },
      starter: { dollars: 0 },
    }],
  })
  equal([overageOf(await space()), limitOf(await space())], [0, 1])

  // A $5 cap billed at 1.25 cents a meter cent is $4 of the meter.
  await stamp(env, { entities: [{ entity: { eid }, overage: { cap: 5 } }] })
  // $3.5 past the $1 budget is drawn, in the spend's write.
  await spend(4.5)
  let s = await space()
  equal([s.overage!.spent, s.meter!.overage, overageLeft(s)], [
    3.5,
    3.5,
    0.5,
  ])
  // A held call that does not fit what is left is refused.
  let refused = await spend(8, true).then(() => false, () => true)
  ok(refused, 'past budget and cap')

  // The provider hears 350 cents, once, named so a second telling is one.
  {
    using stripe = told()
    equal(await bill(env, [s], now), 1)
    equal(await bill(env, [await space()], now), 0)
    equal(stripe.events.length, 1)
    let [event] = stripe.events
    equal(
      [event.event_name, event['payload[stripe_customer_id]']],
      ['yaks_past', 'cus_township'],
    )
    equal(event['payload[value]'], '350')
  }
  equal((await space()).overage!.billed, 350)

  // Drawn to the cap, and nothing past it.
  await spend(0.5, true)
  await spend(5)
  s = await space()
  equal([s.overage!.spent, overageLeft(s), capped(s)], [4, 0, 'at'])
  ok(capNotice(s, now)!.words.includes('reached the $5.00 monthly cap'))
  {
    using stripe = told()
    await bill(env, [s], now)
    equal(stripe.events.map((e) => e['payload[value]']), ['50'])
  }
})

test('a space whose subscription is not paid up spends nothing past its budget', () => {
  let space = (plan: Space['plan']) =>
    ({
      slug: 'ada',
      tier: 'plus',
      plan,
      billable: plan?.status == 'active' && !!plan.subscription,
      overage: { cap: 50, spent: 0, billed: 0 },
      budget: null,
      starter: 0,
      meter: null,
    }) as unknown as Space
  let june = new Date('2026-12-01T00:00:00Z')
  let paidUp = space({ subscription: 'sub', status: 'active' } as never)
  equal(limitOf(paidUp, june), 48)
  for (
    let plan of [
      { subscription: 'sub', status: 'past_due' },
      { subscription: '', status: '' },
    ]
  ) equal(limitOf(space(plan as never), june), 8, plan.status)
})

test('the plan card offers a cap where use past the plan is billed', async () => {
  let none = {
    tier: 'plus',
    plan: null,
    overage: null,
    budget: null,
    starter: 0,
    meter: null,
  } as unknown as Space
  equal(planCard(await plans({}), none).overage, undefined)
  equal(planCard(await plans(STRIPE), none).overage, {
    cap: 0,
    drawn: 0,
    likely: 0,
    billable: false,
  })
  equal(
    planCard(await plans(STRIPE), { ...none, tier: 'free' }).overage,
    undefined,
  )
})

test('a cap is whole dollars within reason', () => {
  equal([0, 10, 250, 10_000].map(badCap), [null, null, null, null])
  for (let bad of [-10, 2.5, NaN, 10_001]) ok(badCap(bad), String(bad))
})

test('a plan written before it said its period is read from the provider once', async () => {
  await using p = platform('fill fixture', STRIPE)
  let { dir, env } = p
  let eid = crypto.randomUUID()
  await dir.stamp({
    entities: [{
      entity: { eid },
      doc: { title: 'Township' },
      space: { slug: 'township', store: 'township' },
      plan: {
        tier: 'plus',
        customer: 'cus_township',
        subscription: 'sub_township',
        status: 'active',
        at: '2026-12-10T00:00:00.000Z',
      },
    }],
  })
  let asked: string[] = []
  let real = globalThis.fetch
  using _ = stub(globalThis, 'fetch', (input, init) => {
    let at = new URL(String(input instanceof Request ? input.url : input))
    if (at.hostname != 'api.stripe.com') return real(input, init)
    asked.push(at.pathname)
    return Promise.resolve(Response.json({
      id: 'sub_township',
      customer: 'cus_township',
      status: 'active',
      metadata: {},
      current_period_start: 1796860800,
      current_period_end: 1799539200,
    }))
  })
  equal(await fill(env), 1)
  let plan = (await dir.at(eid))!.plan!
  equal([plan.from, plan.method, plan.at, plan.tier], [
    '2026-12-10T00:00:00.000Z',
    'card',
    '2026-12-10T00:00:00.000Z',
    'plus',
  ])
  equal(await fill(env), 0)
  equal(asked, ['/v1/subscriptions/sub_township'])
})
