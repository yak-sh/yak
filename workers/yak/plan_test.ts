// The platform gives a space a plan for a period, with no subscription
// (D-517), and records what it paid outside the payment provider, through
// /api/plan.
import { equal, test } from '@yaks/testing'
import { fresh, seed } from './probe.ts'
import { stamp } from './directory.ts'
import type { Env } from './env.ts'
import { PRO_GRANT, STARTER } from '@yaks/platform/plans'

let env!: Env
let k = await fresh({}, (e) => env = e)
let them = await seed(k, [
  { slug: 'plan-site', apps: [] },
  { slug: 'plan-bare', apps: [] },
])
let eid = them.eids['plan-site']
let DAY = 86_400_000
let day = (offset: number) =>
  new Date(Date.now() + offset * DAY).toISOString().slice(0, 10)
let iso = (d: string) => `${d}T00:00:00.000Z`
let [from, until, next] = [day(-1), day(364), day(729)]
let post = (fields: Record<string, string>, cookie = k.owner.cookie) =>
  k.at(k.host, '/api/plan', {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ space: 'plan-site', ...fields }).toString(),
  })
let read = async () =>
  (await k.at(k.host, '/api/plan?space=plan-site', {
    headers: { cookie: k.owner.cookie },
  })).json()
let held = (from: string, until: string) => ({
  tier: 'pro',
  per: 'year',
  from: iso(from),
  until: iso(until),
  method: 'invoice',
  subscribed: false,
})

test('only a platform owner gives a plan, for a paid tier and a period that ends after it begins', async () => {
  let pro = { tier: 'pro', from, until }
  equal((await post(pro, them.cookie)).status, 403)
  equal((await post({ ...pro, tier: 'free' })).status, 400)
  equal((await post({ ...pro, until: from })).status, 400)
  equal((await read()).plan, null)
})

test('a space given the Pro plan for a year reads Pro at once, with its grant', async () => {
  let starter = async () => (await k.dir.at(eid))!.starter ?? STARTER
  let before = await starter()
  let given = await post({ tier: 'pro', from, until })
  equal(given.status, 200)
  let shown = {
    space: 'plan-site',
    tier: 'pro',
    plan: held(from, until),
    paying: false,
    payments: [],
  }
  equal(await given.json(), shown)
  equal(await read(), shown)
  equal((await k.dir.at(eid))!.tier, 'pro')
  equal(await starter(), before + PRO_GRANT)
})

test('recording a check turns the read to paying, and it is listed for the period', async () => {
  let pay = (fields: Record<string, string>) =>
    post({ paid: '4190', method: 'check', reference: '1042', ...fields })
  equal((await pay({})).status, 200)
  let now = await read()
  equal(now.paying, true)
  equal(now.payments.length, 1)
  let { at: _, by, ...check } = now.payments[0]
  equal(check, {
    cents: 419000,
    currency: 'usd',
    method: 'check',
    reference: '1042',
    from: iso(from),
    until: iso(until),
  })
  equal(by, k.owner.person)
  equal((await pay({ method: 'card' })).status, 400)
  equal((await pay({ paid: 'lots' })).status, 400)
  equal((await read()).payments.length, 1)
})

test('a space with no plan has nothing to pay for', async () => {
  let none = await k.at(k.host, '/api/plan', {
    method: 'POST',
    headers: {
      cookie: k.owner.cookie,
      'content-type': 'application/x-www-form-urlencoded',
    },
    body: new URLSearchParams({
      space: 'plan-bare',
      paid: '100',
      method: 'cash',
    }).toString(),
  })
  equal(none.status, 409)
  equal((await none.json()).error.code, 'no_plan')
})

test('giving the next period moves it, and a plan a subscription holds is not replaced', async () => {
  try {
    let renewed = await post({ tier: 'pro', from: until, until: next })
    let moved = await renewed.json()
    equal(moved.plan, held(until, next))
    // The check paid the period that covers today, not the one just given:
    // the space is still paying, and the new period lists no payment.
    equal([moved.paying, moved.payments], [true, []])
    await stamp(env, {
      entities: [{
        entity: { eid },
        plan: { tier: 'pro', status: 'active', subscription: 'sub_church' },
      }],
    })
    let refused = await post({ tier: 'plus', from, until })
    equal(refused.status, 409)
    equal((await refused.json()).error.code, 'subscribed')
    let subscribed = await read()
    equal(subscribed.plan, { ...held(until, next), subscribed: true })
    equal(subscribed.paying, true)
  } finally {
    await k.stop()
  }
})
