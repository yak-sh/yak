import { equal, test } from '@yaks/testing'
import { PRICE, YEARLY } from '@yaks/platform/plans'
import type { PlanCard } from '@yaks/platform/billing'
import type { Selling } from './payment-rows.ts'
import {
  page,
  paymentRows,
  paymentShown,
  said,
  SOLD,
} from './payment_fixture_test.ts'

let cost = (tier: 'plus' | 'pro', per: 'month' | 'year') =>
  `$${(per == 'year' ? YEARLY : PRICE)[tier]} per ${per}`

let plan = (over: Partial<PlanCard>): PlanCard => ({
  tier: 'free',
  ends: '',
  known: false,
  sold: SOLD,
  ...over,
})

let has = (text: string, ...parts: string[]) => {
  for (let part of parts) equal(text.includes(part), true, part)
}

let billing = (over: Partial<PlanCard>) =>
  page(paymentShown(), paymentRows({ plan: plan(over) }))

test('a paid plan says unlimited apps, and offers nothing more to buy', () => {
  for (let tier of ['plus', 'pro'] as const) {
    let at = billing({ tier, known: true })
    has(at.textContent!, 'Unlimited apps')
    equal(at.textContent!.includes('null apps'), false)
    equal(!!at.querySelector('[data-door="checkout"]'), false, tier)
    equal(!!at.querySelector('[data-door="portal"]'), true, tier)
  }
})

test('a paying space keeps its billing portal and can compare its next plan', () => {
  let plus = billing({
    tier: 'plus',
    known: true,
    ends: '2026-12-05T15:00:00.000Z',
  })
  equal(
    plus.querySelector('#plan-plus [data-door="portal"]')?.textContent,
    'Manage billing',
  )
  equal(
    plus.querySelector('#plan-pro [data-door="portal"]')?.textContent,
    'Switch to the Pro plan',
  )
  has(plus.textContent!, 'runs until Dec 5th, 2026 and then stops renewing')
  has(plus.querySelector('#plan-plus')!.textContent!, 'Current plan')
  has(
    plus.querySelector('#plan-pro')!.textContent!,
    'Support by email',
    '10,000 emails per month',
  )
})

test('a plan given for a period says the day it runs through, and offers no checkout', () => {
  let at = billing({ tier: 'pro', through: '2027-12-21T00:00:00.000Z' })
  has(at.textContent!, 'Your plan runs through Dec 21st, 2027.')
  equal(at.querySelector('[data-door="checkout"]'), null)
})

test('a space on the Plus plan free says through when, and offers to keep it after', () => {
  let at = billing({
    tier: 'plus',
    free: '2026-12-05T15:00:00.000Z',
    known: true,
  })
  has(at.textContent!, 'free through Dec 5th, 2026')
  equal(
    at.querySelector('#plan-plus [data-door="checkout"]')?.textContent,
    'Keep the Plus plan',
  )
  equal(at.querySelector('[data-door="portal"]')?.textContent, 'Manage billing')
})

test('each plan has one action and checkout uses an available price', () => {
  let all = billing({})
  equal(
    [...all.querySelectorAll('.Plan')].map((card) =>
      card.querySelectorAll('button:not([hidden])').length
    ),
    [1, 1, 1],
  )
  has(all.querySelector('#plan-free')!.textContent!, 'Current plan')
  for (let tier of ['plus', 'pro'] as const) {
    let card = all.querySelector(`#plan-${tier}`)!
    has(card.textContent!, cost(tier, 'month'))
    equal(
      card.querySelector('[data-door="checkout"]')?.getAttribute('data-per'),
      'month',
    )
  }
  let yearly = billing({ sold: { plus: ['year'], pro: [] } })
  has(
    yearly.textContent!,
    cost('plus', 'year'),
    'The Pro plan is unavailable for online purchase',
  )
  equal(
    yearly.querySelector('[data-plan="plus"]')?.getAttribute('data-per'),
    'year',
  )
  equal(!!yearly.querySelector('[data-plan="pro"]'), false)
  equal(
    !!billing({ sold: { plus: [], pro: [] } }).querySelector(
      '[data-door="checkout"]',
    ),
    false,
  )
})

test('a trial comp offers checkout until the space starts a subscription', () => {
  let trial = billing({ tier: 'pro', trial: true })
  has(trial.textContent!, 'Trial until you subscribe')
  equal(
    trial.querySelector('#plan-pro [data-door="checkout"]')?.textContent,
    'Get the Pro plan',
  )
  let paying = billing({
    tier: 'pro',
    trial: true,
    subscribed: true,
    known: true,
  })
  equal(!!paying.querySelector('[data-door="checkout"]'), false)
  equal(!!paying.querySelector('[data-door="portal"]'), true)
})

test('a free space is offered the yearly Pro plan by invoice, where it may be', () => {
  let sold = { plus: ['month'], pro: ['year'] } as PlanCard['sold']
  let offered = billing({ sold, invoice: 60 })
  has(
    offered.textContent!,
    'Get a yearly invoice to pay by check or bank transfer.',
    '$490 per year, due 60 days after each invoice',
  )
  equal(
    !!offered.querySelector(
      '#plan-pro details[hidden] [data-invoice] [name=email]',
    ),
    true,
  )
  equal(!!billing({ sold }).querySelector('[data-invoice]'), false)
  equal(
    billing({ sold, tier: 'pro', known: true, invoice: 60 }).textContent!
      .includes('Get a yearly invoice'),
    false,
    'not to a space already paying',
  )
  let waiting = billing({ sold, known: true, invoice: 60, awaiting: true })
    .textContent!
  has(waiting, 'The Pro plan starts when its invoice is paid')
  equal(
    ['Get a yearly invoice', 'Get the Pro plan'].some((s) =>
      waiting.includes(s)
    ),
    false,
    'nothing more to buy while its invoice waits',
  )
})

test('billing shows each allowance and whom it bills', () => {
  let GB = 1024 ** 3
  let limits = {
    apps: { used: 3, limit: 5 },
    requests: { used: 41_000, limit: 50_000 },
    bytes: { used: 0, limit: GB },
    files: { used: GB, limit: GB },
    emails: { used: 12, limit: 100 },
    seconds: { used: 90, limit: 3_600 },
  }
  let month = (read: string | null = '2026-11-03T14:00:00.000Z') => ({
    limits,
    budget: { spent: 0.05, held: 0, estimated: 0, limit: 0.2 },
    read,
  })
  let view = { space: { eid: 'e', slug: 'ada', title: 'Ada’s kitchen' } }
  let one = said(view, {
    plan: plan({ provider: 'Paybox', sold: { plus: ['month'], pro: [] } }),
    allowances: month(),
  })
  equal(
    billing({}).querySelector('#plan-plus [data-door="checkout"]')
      ?.getAttribute('aria-label'),
    'Get the Plus plan for ada',
  )
  has(
    one,
    'Get the Plus plan',
    cost('plus', 'month'),
    'Nothing is billed.',
    'last read at 14:00 UTC',
    '3 of 5',
    '41,000 of 50,000',
    '12 of 100',
    '25% used',
    // Four fifths of request units is near; all of the files is at the limit.
    'Near the limit',
    'At the limit',
  )
  has(
    said(view, {
      allowances: {
        ...month(),
        budget: { spent: 0.05, held: 0.02, estimated: 0.1, limit: 0.2 },
      },
    }),
    '25% used, 10% held by calls still running, 50% estimated, which doesn’t count',
  )
  has(
    said(view, { allowances: month(null) }),
    'None counted yet this month, of 50,000',
  )
  let paying = plan({ tier: 'plus', known: true, provider: 'Paybox' })
  has(
    said(view, {
      plan: paying,
      payer: { email: 'ada@x.test', name: 'Ada' },
    }),
    'Billed to ada@x.test (Ada) through Paybox',
  )
  has(
    said(view, {
      plan: paying,
      payer: { email: '', name: 'Accounts Payable' },
    }),
    'Billed to Accounts Payable through Paybox',
  )
  has(said(view, { plan: paying }), 'Billed through Paybox.')
})

let shop = (over: Partial<Selling> = {}): Selling => ({
  state: 'none',
  house: false,
  linkable: false,
  provider: 'Paybox',
  fee: 0,
  ...over,
})
let selling = (sell?: Selling, tier: PlanCard['tier'] = 'plus') =>
  page(
    paymentShown({ view: 'selling' }),
    paymentRows({ plan: plan({ tier }), selling: sell }),
  )

test('selling names the provider it sells through, and its buttons say what they do', () => {
  let none = selling(shop())
  let head = none.querySelector('.Bill .Card_Head')!
  equal(head.querySelector('.Card_Name .Card_Title')?.textContent, 'Paybox')
  equal(
    head.querySelector('.Card_Name .State')?.textContent,
    'Not connected',
  )
  equal(
    head.querySelector('.Card_Actions [data-door="start"]')?.textContent,
    'Create a Paybox account',
  )
  let ready = selling(shop({ state: 'ready', linkable: true }))
  has(ready.textContent!, 'Paybox', 'Connected')
  equal(
    ready.querySelector('[data-sell-stop]')?.textContent,
    'Disconnect Paybox',
  )
  equal(!!ready.querySelector('[data-door="link"]'), true)
  equal(
    selling(shop({ state: 'setup', linkable: true }))
      .querySelector('[data-door="link"]')?.textContent,
    'Connect your Paybox account',
  )
  equal(
    selling(shop(), 'free').querySelector('[data-door="checkout"]')
      ?.textContent,
    `Subscribe — $${PRICE.plus} per month`,
  )
  has(selling().textContent!, 'Selling is not available for this space yet.')
})

test('selling links to the space’s donation funds', () => {
  let selling = page(
    paymentShown({ view: 'selling' }),
    paymentRows({ plan: plan({ tier: 'plus' }), selling: shop() }),
  )
  equal(
    selling.querySelector('a[href="#donation-funds"]')?.textContent,
    'Donation funds for one-time or monthly gifts',
  )
})

test('selling spells out every cost and works a $20 sale through them', () => {
  let costs = {
    card: { bps: 290, cents: 30 },
    recurring: 70,
    abroad: 150,
    dispute: 1500,
    refunded: false,
    payout: { days: 2, first: 7 },
    country: 'US',
    pricing: 'https://paybox.test/pricing',
  }
  let text = (over: Partial<Selling>, tier: PlanCard['tier'] = 'plus') =>
    selling(shop({ costs, ...over }), tier).textContent!
  has(
    text({ fee: 100 }),
    'Paybox: 2.9% + 30¢ per payment',
    'adds 1.5%',
    'Paybox Billing: 0.7% per recurring payment',
    'yaks.app: 1% per product sale or subscription payment',
    'yaks.app takes no fee on donations.',
    'about 2 days after each sale',
    'about 7 days after your first sale',
    'Paybox keeps its fee on a refunded payment. yaks.app gives its fee back.',
    'Disputes: $15 per dispute',
    'Any sales tax you owe is yours to pay.',
    '−$0.88',
    '−$0.20',
    '$18.92',
  )
  has(text({ fee: 0 }), 'yaks.app: no fee per payment', '$19.12')
  has(text({ fee: 100 }, 'free'), 'the Plus plan ($12 per month)')
  has(
    text({ state: 'ready', house: true, fee: 100 }),
    'as the house',
    'yaks.app: no fee per payment',
  )
})
