import { equal, test } from '@yaks/testing'
import { PRICE, YEARLY } from '@yaks/platform/plans'
import type { PlanCard } from './billing.ts'
import {
  billingRows,
  billingShown,
  page,
  said,
  SOLD,
} from './plan_fixture_test.ts'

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
  page(billingShown(), billingRows({ plan: plan(over) }))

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

test('months earned from invites are said with the free time or the charge they moved', () => {
  let free = billing({
    tier: 'plus',
    free: '2027-02-05T15:00:00.000Z',
    earned: { months: 2, moved: 0 },
  }).textContent!
  has(free, 'You’ve earned 2 free months from invites.', 'Feb 5th, 2027')
  let yearly = { tier: 'plus', known: true, charges: '2028-01-18T15:00:00Z' }
  has(
    billing({ ...yearly, earned: { months: 3, moved: 1 } } as PlanCard)
      .textContent!,
    'next charge is on Jan 18th, 2028, after 1 free month you earned',
  )
  has(
    billing({ ...yearly, earned: { months: 3, moved: 0 } } as PlanCard)
      .textContent!,
    'next charge is on Jan 18th, 2028. You’ve earned 3 free months',
  )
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
  let month = (spent = 0.05, limit = 0.2, credit = 0) => ({
    limits,
    budget: { spent, limit, credit },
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
    '3 of 5',
    '12 of 100',
    'About a quarter of this month’s allowance',
    // All of the files is at the limit.
    'At the limit',
  )
  // An agent reads these, in app_list.
  for (let gone of ['Request units', 'Compute seconds', 'UTC']) {
    equal(one.includes(gone), false, gone)
  }
  let paying = plan({ tier: 'plus', known: true, provider: 'Paybox' })
  for (
    let [spent, limit, text] of [
      [0, 8, 'None of this month’s $8'],
      [0.1, 8, 'A little of this month’s $8'],
      [4.2, 8, 'About half of this month’s $8'],
      [7, 8, 'Most of this month’s $8Near the limit'],
      [8, 8, 'All of this month’s $8At the limit'],
      [30, 107.6, 'About a quarter of this month’s $108'],
    ] as const
  ) has(said(view, { plan: paying, allowances: month(spent, limit) }), text)
  has(
    said(view, { plan: paying, allowances: month(14, 28, 20) }),
    'About half of this month’s $28 · Includes $20 of building credit.',
  )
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

test('yearly checkout explains upfront payment and adds the year after held time', () => {
  for (
    let held of [
      { free: '2027-01-24T12:44:05.000Z' },
      { through: '2027-01-24T12:44:05.000Z' },
    ]
  ) {
    let at = billing({
      tier: 'plus',
      sold: { plus: ['year'], pro: [] },
      ...held,
    })
    let card = at.querySelector('#plan-plus')!
    has(
      card.textContent!,
      'Pay $120 at checkout.',
      'The 12 paid months start when your current time ends.',
    )
    equal(
      card.querySelector('[data-door="checkout"]')?.getAttribute('data-per'),
      'year',
    )
  }
})
