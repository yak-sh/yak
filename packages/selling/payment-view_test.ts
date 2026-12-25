import { equal, test } from '@yaks/testing'
import { PRICE } from '@yaks/platform/plans'
import type { PlanCard } from '@yaks/billing/billing'
import type { Selling } from './payment-rows.ts'
import {
  page,
  paymentRows,
  paymentShown,
  SOLD,
} from './payment_fixture_test.ts'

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
    paymentShown(),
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
    paymentShown(),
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
