import type {
  Changed,
  PlanPayment,
  Plans,
  Subscription,
} from '@yaks/host/payments'
import type { Space } from '@yaks/platform/directory-types'
import { equal, test } from '@yaks/testing'
import type { Billing, BillingDirectory } from './billing-host.ts'
import { apply } from './plan-billing.ts'

let at = '2026-12-18T15:35:03.000Z'
let delivered = '2026-12-18T15:36:08.000Z'
let space = { eid: 's', plan: null } as Space
let sub: Subscription = {
  id: 'sub',
  payer: 'cus',
  status: 'trialing',
  method: 'card',
  tier: 'plus',
  from: null,
  until: null,
  ending: null,
  tags: { person: 'ada', space: 's' },
}
let event: Changed = {
  about: 'subscription',
  live: true,
  at: delivered,
  tags: {},
  subscription: () => Promise.resolve(sub),
}
let invoice: PlanPayment = {
  invoice: 'in',
  cents: 12000,
  currency: 'usd',
  tier: 'plus',
  at,
}
let paidEvent = (
  payment: PlanPayment,
  options: Partial<Changed> = {},
): Changed => ({
  ...event,
  payment: { kind: 'paid', read: () => Promise.resolve(payment) },
  ...options,
})

let collect = async (event: Changed, owners: string[], test = false) => {
  let steps: unknown[] = []
  let dir = {
    at: () => Promise.resolve(space),
    owners: () => Promise.resolve(owners),
    emailAt: () => Promise.resolve(null),
    stepper: () => Promise.resolve({ who: null, campaign: '', test }),
    stamp: () => Promise.resolve(),
    granting: () => Promise.resolve([]),
  } as unknown as BillingDirectory
  let plans = { standing: () => 'paying', on: () => false } as unknown as Plans
  let host = {
    directory: () => dir,
    plans: () => Promise.resolve(plans),
    step: (name, _, about) => steps.push([name, about]),
    told: () => {},
  } satisfies Partial<Billing>
  await apply(host as unknown as Billing, event)
  return steps.filter((step) =>
    Array.isArray(step) && step[0] == 'plan_payment'
  )
}

test('a live payment follows its actual invoice date and identifies the checkout payer, not all owners', async () => {
  equal(await collect(paidEvent(invoice), ['other', 'ada']), [
    ['plan_payment', { person: 'ada', who: null, test: false, at }],
  ])
  equal(
    await collect(paidEvent({ ...invoice, at: undefined }), ['only'], true),
    [
      ['plan_payment', {
        person: 'only',
        who: null,
        test: true,
        at: delivered,
      }],
    ],
  )
})

test('only a positive verified live plan payment counts, and an ambiguous payer does not', async () => {
  equal(await collect(event, ['ada']), [])
  equal(await collect(paidEvent({ ...invoice, cents: 0 }), ['ada']), [])
  equal(await collect(paidEvent(invoice, { live: false }), ['ada']), [])
  equal(await collect(paidEvent({ ...invoice, tier: undefined }), ['ada']), [])
  equal(
    await collect(
      paidEvent(invoice, {
        payment: { kind: 'refunded', read: () => Promise.resolve(invoice) },
      }),
      ['ada'],
    ),
    [],
  )
  equal(await collect(paidEvent(invoice), ['one', 'two']), [])
})
