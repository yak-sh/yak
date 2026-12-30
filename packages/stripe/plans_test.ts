// Stripe's plans (plans.ts): a subscription read into the host's words, and
// what each call puts on the wire, against a Stripe stood in by `fetch`.
import { clock, equal, ok, test } from '@yaks/testing'
import { stub } from '@std/testing/mock'
import type { Bought, Changed } from '@yaks/host/payments'
import {
  changed,
  ONCE_TAX,
  periodEnd,
  plans,
  type Pricing,
  read,
  statusOf,
  type Sub,
  trialFor,
} from './plans.ts'

let PERIOD = 1_790_000_000
let PRO = ['price_pro_month', 'price_pro_year']
let PRICES = {
  plus: { month: 'price_plus' },
  pro: { month: PRO[0], year: PRO[1] },
}
let sub = (over: Partial<Sub> = {}): Sub => ({
  id: 'sub_1',
  customer: 'cus_1',
  status: 'active',
  metadata: { space: 'space-eid' },
  items: { data: [{ current_period_end: PERIOD }] },
  ...over,
})
let priced = (price: unknown, over: Partial<Sub> = {}) =>
  sub({
    items: { data: [{ current_period_end: PERIOD, price } as never] },
    ...over,
  })
let NOW = Date.parse('2026-11-05T15:00:00.000Z')
let at = (unix: number) => new Date(unix * 1000).toISOString()

// Stripe, answering each call with `answer(path)`, and the calls it heard.
let stripe = (answer: (path: string) => Response) => {
  let asked: {
    path: string
    method: string
    body: URLSearchParams
    key?: string
  }[] = []
  let fetch = stub(
    globalThis,
    'fetch',
    (url: string | URL | Request, init?: RequestInit) => {
      let { pathname, search } = new URL(String(url))
      let path = pathname + decodeURIComponent(search)
      asked.push({
        path,
        method: init?.method ?? 'GET',
        body: new URLSearchParams(String(init?.body ?? '')),
        key: (init?.headers as Record<string, string>)?.['idempotency-key'],
      })
      return Promise.resolve(answer(path))
    },
  )
  return { asked, [Symbol.dispose]: () => fetch.restore() }
}
let OPTIONS = { key: 'sk', clock: clock(NOW), prices: PRICES }
let lent = plans(OPTIONS)
let heard = (event: unknown) => changed(OPTIONS)(event) as Changed
let bought = (event: unknown) => changed(OPTIONS)(event) as Bought

test('the period end is read off the item, and off the subscription', () => {
  equal(periodEnd(sub()), PERIOD)
  equal(periodEnd({ current_period_end: 42, items: { data: [] } }), 42)
  equal(periodEnd({}), null)
})

test('a paying status keeps the plan, and the rest do not', () => {
  let { standing } = lent
  equal(
    ['active', 'trialing', 'past_due', 'incomplete'].map(standing),
    ['paying', 'paying', 'owing', 'awaiting'],
  )
  equal(
    ['unpaid', 'paused', 'canceled', 'incomplete_expired'].map(standing),
    ['lapsed', 'lapsed', 'ended', 'ended'],
  )
})

// An invoiced subscription made at START, its first billed period starting
// then (or when its trial ends), read with its latest invoice.
let START = 1_780_000_000
let YEAR = 365 * 86400
let invoiced = (over: Partial<Sub> = {}): Sub =>
  sub({
    collection_method: 'send_invoice',
    start_date: START,
    current_period_start: START,
    latest_invoice: { status: 'open', total: 49000 },
    ...over,
  })

test('only a new prepaid year gets the portal that cannot end its covered term early', async () => {
  using s = stripe((path) =>
    Response.json(
      path.startsWith('/v1/subscriptions/')
        ? sub({
          status: 'trialing',
          metadata: path.includes('sub_prepaid') ? { prepaid_year: 'yes' } : {},
        })
        : path.startsWith('/v1/billing_portal/configurations?')
        ? {
          data: [{
            id: 'bpc_cancel',
            metadata: { yaks: 'yaks.app subscriptions' },
          }],
          has_more: false,
        }
        : { url: 'https://portal' },
    )
  )
  await lent.portal('cus_1', 'https://back', 'sub_prepaid')
  await lent.portal('cus_1', 'https://back', 'sub_legacy')
  equal(
    s.asked.filter((call) => call.path == '/v1/billing_portal/sessions').map(
      (call) => call.body.get('configuration'),
    ),
    ['bpc_cancel', null],
  )
})

test('an invoiced plan holds once its first period is paid, and stops once an invoice is past due', () => {
  let paid = { status: 'paid', total: 49000 }
  let cases: [string, Partial<Sub>, string][] = [
    ['asked, its invoice open', {}, 'incomplete'],
    ['asked, its invoice not read', { latest_invoice: 'in_1' }, 'incomplete'],
    ['paid', { latest_invoice: paid }, 'active'],
    ['a renewal not yet due', { current_period_start: START + YEAR }, 'active'],
    ['past due', { status: 'past_due', latest_invoice: paid }, 'unpaid'],
    ['cancelled', { status: 'canceled' }, 'canceled'],
    [
      'in a trial, its opening invoice paid with nothing',
      {
        status: 'trialing',
        trial_end: START + 30 * 86400,
        latest_invoice: { status: 'paid', total: 0 },
      },
      'incomplete',
    ],
    [
      'its trial over, its first invoice open',
      { trial_end: START, current_period_start: START },
      'incomplete',
    ],
  ]
  for (let [what, over, status] of cases) {
    equal(statusOf(invoiced(over)), status, what)
  }
  // One charged at checkout is read as Stripe says.
  equal(statusOf(sub({ latest_invoice: { status: 'open' } })), 'active')
})

test('the tier is read off the price, the first tier where none is listed', () => {
  let tier = (price: unknown, pricing: Pricing = { prices: PRICES }) =>
    read(priced(price), pricing).tier
  for (let price of [...PRO, { id: PRO[1] }]) equal(tier(price), 'pro')
  equal(tier('price_plus'), 'plus')
  equal(tier('price_old'), 'plus')
  equal(read(sub(), { prices: PRICES }).tier, 'plus')
  equal(tier(PRO[0], { prices: { plus: {} } }), 'plus')
  // A price a tier keeps after a raise buys it, wherever it is listed.
  let kept = { prices: PRICES, kept: { pro: ['price_pro_old'] } }
  equal(tier('price_pro_old', kept), 'pro')
  equal(tier('price_old', kept), 'plus')
  equal(tier(PRO[0], { ...kept, kept: { plus: [PRO[0]] } }), 'pro')
})

test('billing cadence follows the configured or previously sold price', () => {
  let pricing = { prices: PRICES, kept: { plus: ['old_annual'] } }
  equal(read(priced(PRO[0]), pricing).per, 'month')
  equal(read(priced(PRO[1]), pricing).per, 'year')
  equal(
    read(
      priced({
        id: 'old_annual',
        recurring: { interval: 'year' },
      }),
      pricing,
    ).per,
    'year',
  )
  equal(read(priced('old_annual'), pricing).per, undefined)
})

test('a subscription says when its period began and how it is paid', () => {
  let START = PERIOD - 365 * 86400
  let items = {
    data: [{ current_period_start: START, current_period_end: PERIOD }],
  }
  let card = read(sub({ items }))
  equal([card.from, card.until, card.method], [at(START), at(PERIOD), 'card'])
  let invoiced = read(sub({ items, collection_method: 'send_invoice' }))
  equal([invoiced.from, invoiced.method], [at(START), 'invoice'])
  equal(read(sub()).from, null)
})

test('cancelled but paid through says both', () => {
  let renewing = read(sub())
  equal([renewing.until, renewing.ending], [at(PERIOD), null])
  equal(read(sub({ cancel_at_period_end: true })).ending, at(PERIOD))
  let over = read(sub({ status: 'canceled', ended_at: 1_789_000_000 }))
  equal(over.ending, at(1_789_000_000))
  equal(
    [over.payer, over.id, over.tags],
    ['cus_1', 'sub_1', { space: 'space-eid' }],
  )
})

test('a tier is on sale where its price is, and nothing is without a key', () => {
  equal(
    [
      lent.offers('plus', 'month'),
      lent.offers('plus', 'year'),
      lent.offers('pro', 'year'),
    ],
    [true, false, true],
  )
  let unkeyed = plans({ prices: PRICES })
  equal([unkeyed.on(), unkeyed.offers('plus', 'month')], [false, false])
})

test('subscribing while free starts with a trial as long as the free time, and two days at least', () => {
  equal(trialFor('2026-12-05T15:00:00.000Z', NOW), {
    trial_end: Date.parse('2026-12-05T15:00:00.000Z') / 1000,
  })
  equal(trialFor('2026-11-06T15:00:00.000Z', NOW), {
    trial_end: (NOW + 49 * 3600_000) / 1000,
  })
  equal(trialFor(null, NOW), {})
})

test('checkout is a Managed Payments subscription carrying the tags and the trial', async () => {
  using s = stripe((path) =>
    Response.json(
      path.includes('?')
        ? { data: [], has_more: false }
        : { url: 'https://checkout' },
    )
  )
  let url = await lent.checkout({
    payer: 'cus_1',
    tier: 'pro',
    per: 'month',
    done: 'https://yes',
    cancel: 'https://no',
    reference: 'space-eid',
    tags: { space: 'space-eid', apex: 'yaks.fyi' },
    trial: '2026-12-05T15:00:00.000Z',
  })
  equal(url, 'https://checkout')
  let made = s.asked.find((call) => call.method == 'POST')!
  let body = Object.fromEntries(made.body)
  equal(made.path, '/v1/checkout/sessions')
  ok(body['metadata[_checkout]'])
  delete body['metadata[_checkout]']
  equal(body, {
    mode: 'subscription',
    customer: 'cus_1',
    'line_items[0][price]': PRO[0],
    'line_items[0][quantity]': '1',
    success_url: 'https://yes',
    cancel_url: 'https://no',
    client_reference_id: 'space-eid',
    'metadata[space]': 'space-eid',
    'metadata[apex]': 'yaks.fyi',
    'subscription_data[metadata][space]': 'space-eid',
    'subscription_data[metadata][apex]': 'yaks.fyi',
    'subscription_data[trial_end]': String(
      Date.parse('2026-12-05T15:00:00.000Z') / 1000,
    ),
    'managed_payments[enabled]': 'true',
    allow_promotion_codes: 'true',
  })
})

let yearly = (trial?: string) =>
  lent.checkout({
    payer: 'cus_1',
    tier: 'pro',
    per: 'year',
    done: 'https://yes',
    cancel: 'https://no',
    reference: 'space-eid',
    tags: { space: 'space-eid' },
    trial,
  })

let annualStripe = () =>
  stripe((path) =>
    Response.json(
      path.startsWith('/v1/prices/')
        ? {
          currency: 'usd',
          unit_amount: 49000,
          product: { name: 'Pro', tax_code: 'txcd_1' },
          tax_behavior: 'inclusive',
        }
        : path.includes('?')
        ? { data: [], has_more: false }
        : { url: 'https://checkout' },
    )
  )

test('yearly without held time charges through the ordinary recurring line', async () => {
  using s = annualStripe()
  await yearly()
  let made = s.asked.find((call) => call.method == 'POST')!
  equal(made.body.get('line_items[0][price]'), PRO[1])
  equal(made.body.has('line_items[1][quantity]'), false)
  equal(made.body.has('subscription_data[trial_end]'), false)
})

test('yearly with held time charges the full price at checkout and renews a calendar year later', async () => {
  using s = annualStripe()
  await yearly('2028-02-29T15:00:00.000Z')
  let made = s.asked.find((call) => call.method == 'POST')!
  equal(made.body.get('line_items[0][price]'), PRO[1])
  equal(made.body.get('line_items[1][price_data][unit_amount]'), '49000')
  let line = (field: string) =>
    made.body.get(`line_items[1][price_data][product_data][${field}]`)
  equal(line('name'), 'Pro, 12 months')
  equal(line('tax_code'), 'txcd_1')
  ok(line('description')?.includes('next charge is on February 28, 2029'))
  equal(made.body.get('line_items[1][price_data][tax_behavior]'), 'inclusive')
  equal(
    made.body.get('subscription_data[trial_end]'),
    String(Date.parse('2029-02-28T15:00:00.000Z') / 1000),
  )
  equal(
    s.asked.filter((call) => call.method == 'POST').map((call) => call.path),
    ['/v1/checkout/sessions'],
  )
})

test('an invoiced plan is a subscription sent its invoices, to the address asked, under the key asked', async () => {
  let answer = priced(PRO[1], {
    created: START,
    collection_method: 'send_invoice',
    start_date: START,
    current_period_start: START,
    latest_invoice: { status: 'draft', total: 49000 },
  })
  using s = stripe((path) =>
    Response.json(path == '/v1/subscriptions' ? answer : { id: 'cus_1' })
  )
  let made = await lent.invoice({
    payer: 'cus_1',
    tier: 'pro',
    per: 'year',
    to: { email: 'clerk@township.test', name: 'Hollow Township' },
    due: 60,
    key: 'invoice|space-eid||',
    tags: { space: 'space-eid', apex: 'yaks.fyi' },
  })
  equal(made, { subscription: read(answer, { prices: PRICES }), at: at(START) })
  equal([made.subscription.tier, made.subscription.status], [
    'pro',
    'incomplete',
  ])
  equal(s.asked.map((a) => a.path), [
    '/v1/customers/cus_1',
    '/v1/subscriptions',
  ])
  equal(Object.fromEntries(s.asked[0].body), {
    email: 'clerk@township.test',
    name: 'Hollow Township',
  })
  // No payment method is named and nothing of Managed Payments is sent: the
  // invoice offers what the account's invoice settings do.
  equal(Object.fromEntries(s.asked[1].body), {
    customer: 'cus_1',
    'items[0][price]': PRO[1],
    'items[0][quantity]': '1',
    collection_method: 'send_invoice',
    days_until_due: '60',
    'metadata[space]': 'space-eid',
    'metadata[apex]': 'yaks.fyi',
    'expand[0]': 'latest_invoice',
  })
  equal(s.asked[1].key, 'invoice|space-eid||')
})

test('an invoiced plan with no name keeps the customer’s, and refuses a tier with no price', async () => {
  using s = stripe((path) =>
    Response.json(path == '/v1/subscriptions' ? priced(PRO[1]) : {})
  )
  let ask = {
    payer: 'cus_1',
    tier: 'pro',
    per: 'year' as const,
    to: { email: 'clerk@township.test', name: '' },
    due: 60,
    key: 'k',
    tags: {},
  }
  await lent.invoice(ask)
  equal(Object.fromEntries(s.asked[0].body), { email: 'clerk@township.test' })
  let refused = await lent.invoice({ ...ask, tier: 'plus', per: 'year' })
    .then(() => '', (e) => e.message)
  equal(refused, 'stripe has no price for plus by the year')
})

test('a one-off checkout is Managed Payments in payment mode, its price inline and tax included', async () => {
  using s = stripe(() => Response.json({ url: 'https://checkout' }))
  let url = await lent.once({
    payer: 'cus_1',
    name: '$10 of AI credit for ada',
    cents: 1000,
    currency: 'USD',
    done: 'https://yes',
    cancel: 'https://no',
    reference: 'space-eid',
    tags: { space: 'space-eid', credit: '10' },
  })
  equal(url, 'https://checkout')
  equal(s.asked[0].path, '/v1/checkout/sessions')
  equal(Object.fromEntries(s.asked[0].body), {
    mode: 'payment',
    customer: 'cus_1',
    'line_items[0][price_data][currency]': 'usd',
    'line_items[0][price_data][unit_amount]': '1000',
    'line_items[0][price_data][tax_behavior]': 'inclusive',
    'line_items[0][price_data][product_data][name]': '$10 of AI credit for ada',
    'line_items[0][price_data][product_data][tax_code]': ONCE_TAX,
    'line_items[0][quantity]': '1',
    success_url: 'https://yes',
    cancel_url: 'https://no',
    client_reference_id: 'space-eid',
    'metadata[space]': 'space-eid',
    'metadata[credit]': '10',
    'payment_intent_data[metadata][space]': 'space-eid',
    'payment_intent_data[metadata][credit]': '10',
    'managed_payments[enabled]': 'true',
  })
})

test('a checkout in payment mode is a purchase, paid once its money is there', () => {
  let session = (type: string, payment_status: string) =>
    bought({
      type,
      created: PERIOD,
      livemode: false,
      data: {
        object: {
          id: 'cs_1',
          mode: 'payment',
          payment_status,
          client_reference_id: 'space-eid',
          metadata: { space: 'space-eid', credit: '10' },
        },
      },
    })
  equal(session('checkout.session.completed', 'paid'), {
    about: 'purchase',
    at: at(PERIOD),
    live: false,
    checkout: 'cs_1',
    paid: true,
    tags: { space: 'space-eid', credit: '10' },
    reference: 'space-eid',
  })
  equal(session('checkout.session.completed', 'unpaid').paid, false)
  equal(
    session('checkout.session.async_payment_succeeded', 'paid').paid,
    true,
  )
  // A subscription's checkout is still about its subscription.
  equal(
    heard({
      type: 'checkout.session.completed',
      data: { object: { mode: 'subscription' } },
    }).about,
    'subscription',
  )
  // It says where its payer is billed: the town, state and country alone.
  let billed = (address?: Record<string, string | null>) =>
    (heard({
      type: 'checkout.session.completed',
      data: {
        object: { mode: 'subscription', customer_details: { address } },
      },
    }) as { billed?: unknown }).billed
  equal(
    billed({
      line1: '1 Main St',
      postal_code: '49007',
      city: 'Kalamazoo',
      state: 'MI',
      country: 'US',
    }),
    { city: 'Kalamazoo', state: 'MI', country: 'US' },
  )
  equal(billed({ country: 'US', city: null }), { country: 'US' })
  equal(billed(), undefined)
})

test('a subscription Stripe cannot find reads as none', async () => {
  using _ = stripe(() =>
    Response.json({
      error: { message: 'No such subscription', code: 'resource_missing' },
    }, { status: 404 })
  )
  equal(await lent.subscription('sub_gone'), null)
})

test('a deleted customer is billed to nobody', async () => {
  using _ = stripe(() => Response.json({ id: 'cus_1', deleted: true }))
  equal(await lent.billed('cus_1'), null)
})

test('a paid one-off checkout is refunded whole, once per key', async () => {
  let made: Record<string, unknown>[] = []
  using s = stripe((path) =>
    Response.json(
      path.startsWith('/v1/checkout/sessions/cs_1')
        ? { payment_intent: 'pi_1', amount_total: 1117 }
        : path.startsWith('/v1/refunds?')
        ? { data: made, has_more: false }
        : {
          id: 're_1',
          payment_intent: 'pi_1',
          amount: 1117,
          status: 'succeeded',
          metadata: { request: 'k', domain: 'ada.com' },
        },
    )
  )
  let ask = () =>
    lent.refunded({ key: 'k', checkout: 'cs_1', tags: { domain: 'ada.com' } })
  let first = await ask()
  equal([first.id, first.amount, first.status], ['re_1', 1117, 'succeeded'])
  let post = s.asked.find((a) => a.method == 'POST')!
  equal([post.path, post.key, Object.fromEntries(post.body)], [
    '/v1/refunds',
    'k',
    {
      payment_intent: 'pi_1',
      amount: '1117',
      'metadata[domain]': 'ada.com',
      'metadata[request]': 'k',
    },
  ])
  // Stripe forgets an idempotency key after a day; the refund's metadata
  // still names it.
  made.push({
    id: 're_1',
    payment_intent: 'pi_1',
    amount: 1117,
    status: 'succeeded',
    metadata: { request: 'k' },
  })
  equal((await ask()).id, 're_1')
  equal(s.asked.filter((a) => a.method == 'POST').length, 1)
})

test('a charge is moved later once, and never earlier', async () => {
  let ends = PERIOD
  using s = stripe(() => Response.json(sub({ current_period_end: ends })))
  await lent.postpone('sub_1', at(PERIOD + 86400))
  await lent.postpone('sub_1', at(PERIOD - 86400))
  let posts = s.asked.filter((a) => a.method == 'POST')
  equal(posts.length, 1)
  equal(posts[0].body.get('trial_end'), String(PERIOD + 86400))
  equal(posts[0].body.get('proration_behavior'), 'none')
})

test('an event reads its tags, its subscription and whether it moved money', async () => {
  let updated = heard({
    type: 'customer.subscription.updated',
    created: PERIOD,
    data: { object: sub({ metadata: { space: 's', apex: 'yaks.app' } }) },
  })
  equal([updated.at, updated.live, updated.tags.apex], [
    at(PERIOD),
    true,
    'yaks.app',
  ])
  equal((await updated.subscription())?.id, 'sub_1')
  // An invoice carries its subscription's tags under `parent`, and names it.
  // Stripe answers the subscription each GET names.
  using s = stripe((path) =>
    Response.json(sub({ id: path.split('/')[3].split('?')[0] }))
  )
  let invoice = heard({
    type: 'invoice.paid',
    livemode: false,
    data: {
      object: {
        metadata: {},
        parent: {
          subscription_details: {
            subscription: 'sub_2',
            metadata: { apex: 'yaks.fyi' },
          },
        },
      },
    },
  })
  equal([invoice.live, invoice.tags.apex], [false, 'yaks.fyi'])
  equal((await invoice.subscription())?.id, 'sub_2')
  // An invoiced subscription's own event lacks its latest invoice, so it is
  // asked for with it, as an invoice's subscription is.
  let own = heard({
    type: 'customer.subscription.updated',
    data: { object: invoiced({ id: 'sub_3', latest_invoice: 'in_1' }) },
  })
  equal((await own.subscription())?.id, 'sub_3')
  equal(s.asked.map((a) => a.path), [
    '/v1/subscriptions/sub_2?expand[]=latest_invoice',
    '/v1/subscriptions/sub_3?expand[]=latest_invoice',
  ])
  let none = heard({ type: 'checkout.session.completed', data: {} })
  ok((await none.subscription()) === undefined)
})

// ---- use past a plan, billed on its invoices --------------------------------

let PAST = { month: 'price_past', year: 'price_past' }
let METERED = { ...OPTIONS, past: PAST, meter: 'past_plan' }
let metering = plans(METERED)
// A subscription to `price` by the `per`, carrying the metered line or not.
let held = (price: string, carries: boolean, over: Partial<Sub> = {}) =>
  sub({
    items: {
      data: [
        { current_period_end: PERIOD, price } as never,
        ...carries ? [{ id: 'si_past', price: PAST.month } as never] : [],
      ],
    },
    ...over,
  })

test('use past a plan is billed only where its price and meter are lent', () => {
  equal(metering.metered('month'), true)
  equal(plans({ ...METERED, past: { month: 'p' } }).metered('year'), false)
  equal(plans({ ...METERED, meter: undefined }).metered('month'), false)
  equal(plans({ ...METERED, key: undefined }).metered('month'), false)
  equal(lent.metered('month'), false)
})

test('a monthly checkout carries the metered line from the start, a yearly one not', async () => {
  using s = stripe((path) =>
    Response.json(
      path.includes('?')
        ? { data: [], has_more: false }
        : { url: 'https://checkout' },
    )
  )
  let ask = (per: 'month' | 'year') =>
    metering.checkout({
      payer: 'cus_1',
      tier: 'pro',
      per,
      done: 'https://yes',
      cancel: 'https://no',
      reference: 'space-eid',
      tags: {},
    })
  await ask('month')
  await ask('year')
  let [month, year] = s.asked.filter((a) => a.method == 'POST')
  equal(month.body.get('line_items[1][price]'), 'price_past')
  equal(month.body.has('line_items[1][quantity]'), false)
  equal(year.body.has('line_items[1][price]'), false)
})

test('an invoiced plan carries the metered line, in flexible billing mode', async () => {
  using s = stripe((path) =>
    Response.json(
      path == '/v1/subscriptions' ? priced(PRO[1]) : { id: 'cus_1' },
    )
  )
  await metering.invoice({
    payer: 'cus_1',
    tier: 'pro',
    per: 'year',
    to: { email: 'clerk@township.test', name: '' },
    due: 60,
    key: 'k',
    tags: {},
  })
  let made = Object.fromEntries(s.asked[1].body)
  equal(made['items[1][price]'], 'price_past')
  equal(made['items[1][quantity]'], undefined)
  equal(made['billing_mode[type]'], 'flexible')
})

test('a subscription is given the metered line once, a yearly one moved to flexible billing first', async () => {
  let cases: [string, Sub | null, string | null, string[]][] = [
    ['monthly, carrying it', held(PRO[0], true), null, []],
    ['monthly', held(PRO[0], false), null, ['/v1/subscription_items']],
    ['yearly', held(PRO[1], false), null, [
      '/v1/subscriptions/sub_1/migrate',
      '/v1/subscription_items',
    ]],
    [
      'yearly, already flexible',
      held(PRO[1], false, { billing_mode: { type: 'flexible' } }),
      null,
      ['/v1/subscription_items'],
    ],
    [
      'ended',
      held(PRO[0], false, { status: 'canceled' }),
      'That plan has ended',
      [],
    ],
    ['gone', null, 'That plan has ended', []],
  ]
  for (let [name, answer, said, posted] of cases) {
    using s = stripe((path) =>
      path.startsWith('/v1/subscriptions/sub_1?')
        ? answer
          ? Response.json(answer)
          : Response.json({ error: { code: 'resource_missing' } }, {
            status: 404,
          })
        : Response.json({ id: 'x' })
    )
    equal(await metering.meter('sub_1'), said, name)
    let posts = s.asked.filter((a) => a.method == 'POST')
    equal(posts.map((a) => a.path), posted, name)
    let item = posts.find((a) => a.path == '/v1/subscription_items')
    if (item) {
      equal(Object.fromEntries(item.body), {
        subscription: 'sub_1',
        price: 'price_past',
        proration_behavior: 'none',
      }, name)
    }
  }
})

test('a plan paid so often with no metered price says it cannot be billed', async () => {
  using _ = stripe(() => Response.json(held(PRO[1], false)))
  let monthly = plans({ ...METERED, past: { month: 'price_past' } })
  equal(
    await monthly.meter('sub_1'),
    "Use past the plan can't be billed on a plan paid by the year yet",
  )
})

test('a kept price carrying the metered line still reads its own interval', () => {
  let kept = {
    prices: PRICES,
    kept: { plus: ['old'] },
    past: PAST,
  }
  let old = { id: 'old', recurring: { interval: 'month' } }
  equal(read(held(old as never, true), kept).per, 'month')
})

test('use is reported as one meter event per key, a long key hashed to fit', async () => {
  using s = stripe(() => Response.json({}))
  let at = '2026-11-05T15:00:00.000Z'
  await metering.usage({ payer: 'cus_1', cents: 236, key: 'past|a|0', at })
  await metering.usage({ payer: 'cus_1', cents: 0, key: 'none', at })
  await metering.usage({ payer: 'cus_1', cents: 1, key: 'x'.repeat(101), at })
  equal(s.asked.length, 2)
  equal(s.asked[0].path, '/v1/billing/meter_events')
  equal(Object.fromEntries(s.asked[0].body), {
    event_name: 'past_plan',
    'payload[stripe_customer_id]': 'cus_1',
    'payload[value]': '236',
    identifier: 'past|a|0',
    timestamp: String(Date.parse(at) / 1000),
  })
  equal(s.asked[0].key, 'past|a|0')
  equal(s.asked[1].body.get('identifier')?.length, 64)
})
