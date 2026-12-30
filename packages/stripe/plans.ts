// What Stripe sells a party as @yaks/host's `Plans`: a customer minted once,
// a subscription bought through Checkout and managed in the customer portal,
// its trial moved to give time free, a one-off Checkout in payment mode for
// something paid for once, and the events Stripe posts about either read into
// the host's words (`changed`, which ./doors.ts hears them with).
//
// Checkout runs under Managed Payments: Stripe is the merchant of record, so
// it sells, collects and remits the tax, and the parameters it controls
// (automatic_tax, payment_method_types, tax_id_collection, customer_update,
// invoice_creation) must not be sent at all, so none of them appear below.
// A plan paid by invoice (`invoice`) cannot be: Managed Payments covers no
// subscription made outside Checkout, so on those the account itself is the
// seller. Its invoices take whatever the account's invoice settings allow
// (card, bank transfer), and a check is marked paid in the Dashboard. Stripe
// calls such a subscription `active` before anything is paid, so its status is
// read with its latest invoice (`statusOf`), and it holds no plan until its
// first period is paid for.
//
// Which tier a subscription buys is read off its price, never off metadata a
// checkout wrote: a plan changed in the portal moves the price and nothing
// else. A price a tier no longer sells but keeps (`kept`), because a raise
// leaves its subscribers on what they signed up for, still buys that tier. A
// paying price no tier lists buys the first tier the options name, so a
// subscription made before a later tier existed reads as it did.
//
// Use past a plan is billed on the plan's own invoices, as a metered line on
// the subscription (`past`) that a Billing Meter (`meter`) sums the cents
// reported to it into (`usage`). A plan paid by the month carries the line
// from its checkout. One paid by the year gets it from `meter`, after Checkout
// made it: Checkout makes no subscription whose lines bill at different
// intervals, and a yearly plan's use is billed by the month, so the
// subscription is moved to flexible billing mode first, which mixed intervals
// need (docs.stripe.com/billing/subscriptions/mixed-interval).
import type {
  Bought,
  Changed,
  Checkout,
  Per,
  Plans,
  Standing,
  Subscription,
  Tags,
  Usage,
} from '@yaks/host/payments'
import { ask, found, idOf, type Keyed, list, minimum } from './mod.ts'
import { checkout } from './checkout.ts'
import { addOnPrice, invoiceMethods, invoiceOnce } from './invoices.ts'
import { planPayment, refundedBill, subscriptionOf } from './plan-payments.ts'
import { refund } from './refunds.ts'
import { renewalPortal } from './shop-portal.ts'

/** What a config gives the plans: the key and clock every call is made with
 * (`Keyed`), each tier's price ids by how often it is paid for, in the order
 * a price none lists falls back to the first of, and each tier's price ids it
 * no longer sells but whose subscriptions are still on it. */
export type Options = Keyed & {
  invoiceKey?: string
  prices?: Record<string, Partial<Record<Per, string>>>
  kept?: Record<string, string[] | undefined>
  /** the metered price use past a plan is billed at, by how often the plan
   * is paid for */
  past?: Partial<Record<Per, string>>
  /** the event name of the Billing Meter that price is metered by */
  meter?: string
}

/** What a subscription's tier is read with. */
export type Pricing = Pick<Options, 'prices' | 'kept' | 'past'>

// The slice of a Stripe invoice read here: whether it is paid, and whether
// it was for anything, which a trial's opening invoice is not.
export type Bill = { status?: string; total?: number }

// The slice of a Stripe subscription read here. Everything is optional: the
// shape is Stripe's to move, and a field that went missing must leave a
// readable row rather than a throw in the middle of somebody's billing.
export type Sub = {
  id?: string
  customer?: string | { id?: string }
  status?: string
  collection_method?: string
  billing_mode?: { type?: string }
  created?: number
  start_date?: number
  metadata?: Record<string, string>
  cancel_at?: number | null
  cancel_at_period_end?: boolean
  canceled_at?: number | null
  ended_at?: number | null
  trial_end?: number | null
  current_period_start?: number | null
  current_period_end?: number | null
  billing_cycle_anchor?: number
  /** expanded where it is asked for; an id otherwise */
  latest_invoice?: string | Bill | null
  items?: {
    data?: {
      id?: string
      metadata?: Tags
      current_period_start?: number | null
      current_period_end?: number | null
      price?: string | {
        id?: string
        unit_amount?: number
        recurring?: { interval?: string }
      } | null
    }[]
  }
}

// `past_due` keeps the plan on purpose: Stripe retries a failed card for days
// before it gives up, and taking somebody's apps away on the first decline is
// the wall T-32756 says not to build. When Stripe does give up the status
// becomes `canceled` or `unpaid`. `incomplete` is a subscription whose first
// payment has not come. Stripe never moves a subscription out of `canceled`
// or `incomplete_expired`, which is what makes `ended` final.
let STANDING: Record<string, Standing> = {
  active: 'paying',
  trialing: 'paying',
  past_due: 'owing',
  incomplete: 'awaiting',
  canceled: 'ended',
  incomplete_expired: 'ended',
}

/// standing('trialing') -> 'paying'
/// standing('incomplete') -> 'awaiting'
/// standing('unpaid') -> 'lapsed'
/** Where a subscription with this status stands. */
export let standing = (status: string): Standing =>
  Object.hasOwn(STANDING, status) ? STANDING[status] : 'lapsed'

/// when(0) -> '1970-01-01T00:00:00.000Z'
/// when(null) -> null
/** A Stripe time, in seconds, as an ISO date. */
export let when = (unix?: number | null): string | null =>
  unix == null ? null : new Date(unix * 1000).toISOString()

/** When the paid-for period runs out. The field moved off the subscription
 * onto each of its items in API version 2025-03-31.basil, and the webhook
 * endpoint pins no version of its own, so the version it sends can move under
 * us. Either shape is read: the latest item wins, since a subscription of
 * these has one item. */
export let periodEnd = (sub: Sub): number | null => {
  if (sub.current_period_end != null) return sub.current_period_end
  let ends = (sub.items?.data ?? [])
    .map((i) => i.current_period_end)
    .filter((n): n is number => typeof n == 'number')
  return ends.length ? Math.max(...ends) : null
}

/** When the current period began, read off either shape as `periodEnd`
 * reads its end. */
export let periodStart = (sub: Sub): number | null => {
  if (sub.current_period_start != null) return sub.current_period_start
  let starts = (sub.items?.data ?? [])
    .map((i) => i.current_period_start)
    .filter((n): n is number => typeof n == 'number')
  return starts.length ? Math.max(...starts) : null
}

/** Stripe's status for a subscription, with an invoiced one's invoice read
 * into it. Stripe calls a subscription sent its invoices `active` the moment
 * it is made and `past_due` once an invoice is late, and neither is a plan
 * paid for. Its first billed period, the one starting when it was made or
 * when its trial ends, holds once that period's invoice is paid: until then
 * it is `incomplete`, as Stripe says of a charged subscription whose first
 * payment has not come, and a trial given free (`trialFor`) is no payment.
 * A later period holds while its invoice is not yet due, and one past due is
 * `unpaid`: nothing retries a check. The latest invoice is read only where it
 * was expanded, and one that was not is taken as unpaid. */
export let statusOf = (sub: Sub): string => {
  let status = sub.status ?? ''
  if (sub.collection_method != 'send_invoice') return status
  if (status == 'past_due') return 'unpaid'
  if (status != 'active' && status != 'trialing') return status
  let bill = typeof sub.latest_invoice == 'object' ? sub.latest_invoice : null
  let paid = bill?.status == 'paid' && (bill.total ?? 0) > 0
  let first = (periodStart(sub) ?? 0) <=
    (sub.trial_end ?? sub.start_date ?? sub.created ?? 0)
  return first && !paid ? 'incomplete' : status
}

/** The tier a subscription's price buys: the first of `prices` listing one of
 * its items' prices, else the first of `kept` listing one, else the first of
 * `prices`. */
export let tierFor = (
  sub: Sub,
  { prices = {}, kept = {} }: Pricing = {},
): string => {
  let bought = (sub.items?.data ?? []).map((i) => idOf(i.price))
  let buys = (ids: (string | undefined)[] = []) =>
    ids.some((p) => !!p && bought.includes(p))
  let found =
    Object.entries(prices).find(([, by]) => buys(Object.values(by))) ??
      Object.entries(kept).find(([, ids]) => buys(ids))
  return found?.[0] ?? Object.keys(prices)[0] ?? ''
}

/** When a subscription with this status stops, set only when it will not
 * renew, so "cancelled, but paid through the 14th" is one row to read: an
 * explicit `cancel_at`, else the period end it is riding out, else, for one
 * already over, when it ended. */
export let ending = (sub: Sub, status: string): string | null => {
  let end = periodEnd(sub)
  return when(
    sub.cancel_at ??
      (sub.cancel_at_period_end ? end : null) ??
      (standing(status) == 'ended'
        ? sub.ended_at ?? sub.canceled_at ?? end
        : null),
  )
}

let cadence = (sub: Sub, tier: string, pricing?: Pricing): Per | undefined => {
  let prices = pricing?.prices?.[tier]
  let items = sub.items?.data ?? []
  let known = items.find(({ price }) =>
    idOf(price) == prices?.month || idOf(price) == prices?.year
  )
  let id = idOf(known?.price)
  if (id && id == prices?.year) return 'year'
  if (id && id == prices?.month) return 'month'
  let metered = Object.values(pricing?.past ?? {})
  let plain = items.filter((it) => !metered.includes(idOf(it.price) ?? ''))
  let [only] = plain
  let interval = plain.length == 1 && typeof only.price == 'object'
    ? only.price?.recurring?.interval
    : undefined
  if (interval == 'month' || interval == 'year') return interval
}

/** A Stripe subscription in the host's words. */
export let read = (sub: Sub, pricing?: Pricing): Subscription => {
  let status = statusOf(sub)
  let tier = tierFor(sub, pricing)
  let per = cadence(sub, tier, pricing)
  return {
    id: sub.id ?? '',
    payer: idOf(sub.customer),
    tier,
    ...per ? { per } : {},
    status,
    from: when(periodStart(sub)),
    until: when(periodEnd(sub)),
    ending: ending(sub, status),
    method: sub.collection_method == 'send_invoice' ? 'invoice' : 'card',
    tags: { ...sub.metadata },
  }
}

/** The trial a subscription bought while time given free runs starts with,
 * so the free time is kept and the first charge falls when it ends. Stripe
 * takes a trial ending no sooner than two days away, so one ending sooner is
 * two days. */
export let trialFor = (
  free: string | null | undefined,
  now: number,
): { trial_end?: number } =>
  free
    ? {
      trial_end: Math.floor(
        Math.max(Date.parse(free), now + 49 * 60 * 60_000) / 1000,
      ),
    }
    : {}

let dated = (at: Date) =>
  at.toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' })

// Checkout can charge a one-time line on the opening invoice of a trialing
// subscription. The trial here is the whole interval before *renewal*, not
// just the free time: that first invoice already pays for the following year.
// Stripe's page calls that interval free days, and Managed Payments refuses
// `custom_text`, so the line charged today says what it buys. It names no
// amount: the page shows the price in the buyer's own currency.
let prepaidYear = async (
  options: Keyed,
  price: string,
  asked: Checkout,
  now: number,
) => {
  let through = Date.parse(asked.trial ?? '')
  if (asked.per != 'year' || !(through > now)) return null
  let at = new Date(through)
  let month = at.getUTCMonth()
  at.setUTCFullYear(at.getUTCFullYear() + 1)
  if (at.getUTCMonth() != month) at.setUTCDate(0) // Feb 29 → Feb 28
  let { currency, unit_amount, product, tax_behavior } = await ask(
    options,
    `/v1/prices/${encodeURIComponent(price)}?expand[]=product`,
  )
  let { name, tax_code } = (product ?? {}) as Record<string, unknown>
  if (
    typeof currency != 'string' || typeof unit_amount != 'number' ||
    typeof name != 'string'
  ) throw new Error('Stripe has no fixed yearly price to charge at checkout')
  return {
    renewal: { trial_end: Math.ceil(at.getTime() / 1000) },
    today: {
      quantity: 1,
      price_data: {
        currency,
        unit_amount,
        tax_behavior,
        product_data: {
          name: `${name}, 12 months`,
          description:
            `Charged today. These 12 months start when the time you already have ends. Your next charge is on ${
              dated(at)
            }.`,
          tax_code,
        },
      },
    },
  }
}

// What a Stripe object was tagged with: its own metadata, over the copy of
// its subscription's an invoice carries under `parent`.
let tagsOf = (o: Record<string, unknown>): Tags => {
  let parent = o.parent as
    | { subscription_details?: { metadata?: Tags } }
    | undefined
  return {
    ...(o.subscription_details as { metadata?: Tags } | undefined)?.metadata,
    ...parent?.subscription_details?.metadata,
    ...o.metadata as Tags | undefined,
  }
}

type Address = {
  city?: string | null
  state?: string | null
  country?: string | null
}

type Event = {
  type?: string
  created?: number
  livemode?: boolean
  data?: { object?: Record<string, unknown> }
}

/** The tax code a one-off purchase is sold under: artificial intelligence as
 * a service, cloud based, for business use, which Managed Payments takes
 * (its eligibility page). A product made inline carries its own. */
export let ONCE_TAX = 'txcd_10105002'

let path = (subscription: string) =>
  `/v1/subscriptions/${encodeURIComponent(subscription)}`

// A subscription with its latest invoice, which an invoiced one is read by.
let EXPAND = { expand: ['latest_invoice'] }
let expanded = (subscription: string) =>
  `${path(subscription)}?expand[]=latest_invoice`

/** Stripe's plans, every call made with `options` as they read at the
 * time. */
export let plans = (options: Options): Plans => {
  let now = () => options.clock?.now() ?? Date.now()
  let invoicing = (): Keyed => ({
    key: options.invoiceKey,
    clock: options.clock,
    observe: options.observe,
    fetch: options.fetch,
  })
  let price = (tier: string, per: Per) => options.prices?.[tier]?.[per]
  let subscription = async (id: string) => {
    let sub = await found(options, expanded(id)) as Sub | null
    return sub && read(sub, options)
  }
  let charges = async (id: string) => {
    let sub = await ask(options, path(id)) as Sub
    let end = Math.max(sub.trial_end ?? 0, periodEnd(sub) ?? 0)
    return end ? new Date(end * 1000).toISOString() : null
  }
  return {
    on: () => !!options.key,
    offers: (tier, per) => !!options.key && !!price(tier, per),
    standing,
    payer: async ({ email, name, tags, key }) => {
      let made = await ask(
        options,
        '/v1/customers',
        {
          email,
          name,
          metadata: tags,
        },
        undefined,
        'POST',
        key,
      )
      let customer = String(made.id ?? '')
      if (!customer) throw new Error('stripe made a customer with no id')
      return customer
    },
    billed: async (payer) => {
      let c = await ask(options, `/v1/customers/${encodeURIComponent(payer)}`)
      return c.deleted
        ? null
        : { email: String(c.email ?? ''), name: String(c.name ?? '') }
    },
    checkout: async (asked) => {
      let bought = price(asked.tier, asked.per)
      if (!bought) {
        throw new Error(
          `stripe has no price for ${asked.tier} by the ${asked.per}`,
        )
      }
      // Everything here survives Managed Payments, verified against the
      // account rather than assumed: the reference rides
      // `client_reference_id` for the session and the tags ride
      // `subscription_data[metadata]` for the subscription, which every later
      // `customer.subscription.*` event is read by. `allow_promotion_codes`
      // puts the code box on Stripe's page, the only place one belongs, since
      // Stripe is the seller and owns the price it charges.
      // A plan by the month carries its metered line from the start; one by
      // the year is given it by `meter`, since a checkout makes no mixed
      // intervals.
      let prepaid = await prepaidYear(options, bought, asked, now())
      let past = asked.per == 'month' && options.past?.month
      return await checkout(options, asked, {
        mode: 'subscription',
        customer: asked.payer,
        line_items: {
          0: { price: bought, quantity: 1 },
          ...prepaid
            ? { 1: prepaid.today }
            : past
            ? { 1: { price: past } }
            : {},
        },
        success_url: asked.done,
        cancel_url: asked.cancel,
        client_reference_id: asked.reference,
        metadata: asked.tags,
        subscription_data: {
          metadata: prepaid
            ? { ...asked.tags, prepaid_year: 'yes' }
            : asked.tags,
          ...prepaid?.renewal ??
            (asked.per == 'month' ? trialFor(asked.trial, now()) : {}),
        },
        managed_payments: { enabled: true },
        allow_promotion_codes: true,
      })
    },
    // A subscription sent its invoices rather than charged, made here and not
    // at Checkout: the invoices go to the customer's email, so the address
    // asked for becomes the customer's, and its name the organization's
    // where one is given. No payment method is named, so the invoice offers
    // what the account's invoice settings do. Stripe finalizes the first
    // invoice within the hour and emails it; each renewal's is sent the day
    // the period turns, due `due` days on. It is answered with its first
    // invoice, unpaid, so it reads as awaiting it (`statusOf`).
    invoice: async (asked) => {
      let bought = price(asked.tier, asked.per)
      if (!bought) {
        throw new Error(
          `stripe has no price for ${asked.tier} by the ${asked.per}`,
        )
      }
      await ask(options, `/v1/customers/${encodeURIComponent(asked.payer)}`, {
        email: asked.to.email,
        name: asked.to.name || undefined,
      })
      let addOn = asked.addOn
      let start = addOn && Date.parse(addOn.start) / 1000
      let renewal = addOn && Date.parse(addOn.renewal) / 1000
      let future = start != null && start > now() / 1000
      let contract = addOn
        ? {
          payment_settings: invoiceMethods,
          billing_cycle_anchor: renewal,
          ...(future ? { trial_end: start } : { backdate_start_date: start }),
        }
        : trialFor(asked.trial, now())
      // Made here, not at Checkout, so it may carry its metered line from the
      // start, at whatever interval: flexible billing mode lets it.
      let past = options.past?.[asked.per]
      let made = await ask(
        options,
        '/v1/subscriptions',
        {
          customer: asked.payer,
          items: [
            { price: bought, quantity: 1 },
            ...addOn ? [await addOnPrice(invoicing(), addOn)] : [],
            ...past ? [{ price: past }] : [],
          ],
          ...past ? { billing_mode: { type: 'flexible' } } : {},
          collection_method: 'send_invoice',
          days_until_due: asked.due,
          metadata: asked.tags,
          ...contract,
          ...EXPAND,
        },
        undefined,
        'POST',
        asked.key,
      ) as Sub
      if (!made.id) throw new Error('stripe made a subscription with no id')
      return {
        subscription: read(made, options),
        at: when(made.created) ?? new Date(now()).toISOString(),
      }
    },
    invoicingOn: () => !!options.key && !!options.invoiceKey,
    addOn: async (id, item) => {
      let sub = await ask(options, path(id)) as Sub
      let items = sub.items?.data ?? []
      let held = items.find((it) => it.metadata?.yaks_add_on == item.key)
      let tier = tierFor(sub, options)
      if (
        sub.collection_method != 'send_invoice' ||
        cadence(sub, tier, options) != 'year' ||
        sub.status == 'canceled' || sub.status == 'incomplete_expired'
      ) {
        return 'Support contracts require a yearly plan paid by invoice.'
      }
      let end = when(periodEnd(sub))?.slice(0, 10)
      if (end != item.renewal) {
        return `The yearly plan renews on ${
          end ?? 'an unknown date'
        }. Use the plan renewal date.`
      }
      if (
        typeof held?.price == 'object' && held.price?.unit_amount == item.cents
      ) return null
      let price = await addOnPrice(invoicing(), item)
      await ask(
        options,
        path(id),
        {
          items: [{ ...price, id: held?.id }],
          payment_settings: invoiceMethods,
          proration_behavior: held ? 'none' : 'create_prorations',
        },
        undefined,
        'POST',
        `add-on|${id}|${item.key}|${idOf(held?.price)}|${item.cents}`,
      )
      return null
    },
    invoiceOnce: (asked) => invoiceOnce(invoicing(), asked),
    minimum,
    // Payment mode under Managed Payments, the price made inline with its
    // tax code and tax included, as every price here is: no dashboard price
    // to keep in step. The tags ride the session's own metadata, which the
    // event saying it was paid carries back whole.
    once: async (asked) => {
      let made = await ask(options, '/v1/checkout/sessions', {
        mode: 'payment',
        customer: asked.payer,
        line_items: {
          0: {
            price_data: {
              currency: asked.currency.toLowerCase(),
              unit_amount: asked.cents,
              tax_behavior: 'inclusive',
              product_data: { name: asked.name, tax_code: ONCE_TAX },
            },
            quantity: 1,
          },
        },
        success_url: asked.done,
        cancel_url: asked.cancel,
        client_reference_id: asked.reference,
        metadata: asked.tags,
        payment_intent_data: { metadata: asked.tags },
        managed_payments: { enabled: true },
      })
      let url = String(made.url ?? '')
      if (!url) throw new Error('stripe made a checkout session with no url')
      return url
    },
    // The session names the payment it made and what it took, and the
    // refund is made on the platform's own account.
    refunded: async ({ key, checkout, tags, cents }) => {
      let session = await ask(
        options,
        `/v1/checkout/sessions/${encodeURIComponent(checkout)}`,
      )
      let payment = idOf(
        session.payment_intent as string | { id?: string } | undefined,
      )
      if (!payment) throw new Error(`stripe holds no payment for ${checkout}`)
      return await refund(options, undefined, {
        key,
        payment,
        amount: cents ?? Number(session.amount_total ?? 0),
        tags,
      })
    },
    // The portal needs a configuration on the account; without one Stripe
    // refuses, and the refusal throws.
    portal: async (payer, back, id) => {
      let sub = id ? await subscription(id) : null
      // A plan change in the default portal ends a trial and invoices now.
      // Keep cancellation and receipts available without cutting a paid year short.
      let protectedYear = sub?.status == 'trialing' &&
        sub.tags.prepaid_year == 'yes'
      let made = await ask(options, '/v1/billing_portal/sessions', {
        customer: payer,
        return_url: back,
        ...(protectedYear
          ? { configuration: await renewalPortal(options) }
          : {}),
      })
      let url = String(made.url ?? '')
      if (!url) throw new Error('stripe made a portal session with no url')
      return url
    },
    subscription,
    subscriptions: async (payer) => {
      let out: Subscription[] = []
      for await (
        let sub of list<Sub & { id: string }>(options, '/v1/subscriptions', {
          customer: payer,
          status: 'all',
          'expand[]': 'data.latest_invoice',
        })
      ) out.push(read(sub, options))
      return out
    },
    charges,
    // The trial set to end then, prorating nothing.
    postpone: async (id, until) => {
      let next = await charges(id)
      if (next && Date.parse(next) >= Date.parse(until)) return
      await ask(options, path(id), {
        trial_end: Math.floor(Date.parse(until) / 1000),
        proration_behavior: 'none',
      })
    },
    metered: (per) => !!options.key && !!options.meter && !!options.past?.[per],
    meter: async (id) => {
      let sub = await found(options, expanded(id)) as Sub | null
      if (!sub || standing(statusOf(sub)) == 'ended') {
        return 'That plan has ended'
      }
      let per = cadence(sub, tierFor(sub, options), options)
      let past = per && options.meter && options.past?.[per]
      if (!past) {
        return `Use past the plan can't be billed on a plan paid ${
          per ? `by the ${per}` : 'that way'
        } yet`
      }
      if ((sub.items?.data ?? []).some((it) => idOf(it.price) == past)) {
        return null
      }
      if (per == 'year' && sub.billing_mode?.type != 'flexible') {
        await ask(
          options,
          `${path(id)}/migrate`,
          { billing_mode: { type: 'flexible' } },
          undefined,
          'POST',
          `migrate|${id}`,
        )
      }
      await ask(
        options,
        '/v1/subscription_items',
        { subscription: id, price: past, proration_behavior: 'none' },
        undefined,
        'POST',
        `meter|${id}|${past}`,
      )
      return null
    },
    usage: (asked) => usage(options, asked),
  }
}

/** Cents of use reported to the payer's metered line, as one meter event
 * named by `key`: Stripe counts an identifier once (for at least a day), and
 * takes one of at most 100 characters, so a longer key is hashed to fit. */
export let usage = async (options: Options, asked: Usage): Promise<void> => {
  if (!options.meter) throw new Error('stripe: no meter was lent')
  if (!(asked.cents > 0)) return
  let identifier = asked.key.length <= 100 ? asked.key : await hashed(asked.key)
  await ask(
    options,
    '/v1/billing/meter_events',
    {
      event_name: options.meter,
      payload: { stripe_customer_id: asked.payer, value: String(asked.cents) },
      identifier,
      timestamp: Math.floor(Date.parse(asked.at) / 1000),
    },
    undefined,
    'POST',
    identifier,
  )
}

let hashed = async (text: string) =>
  [
    ...new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)),
    ),
  ].map((n) => n.toString(16).padStart(2, '0')).join('')

/** A verified event Stripe posted to the platform's own endpoint, read: a
 * `customer.subscription.*` event carries its subscription whole, save an
 * invoiced one's latest invoice, so that one is asked for with it, and a
 * checkout session or an invoice names it, which one GET answers. An
 * invoice's name for it moved under `parent` in API 2025-03-31.basil, and the
 * old field is read too, for the reason `periodEnd` reads both. A checkout
 * session in payment mode is a purchase: completed, its money there or on
 * its way, and `checkout.session.async_payment_succeeded` when what was on
 * its way arrives. */
export let changed =
  (options: Options) => (event: unknown): Changed | Bought => {
    let e = (event ?? {}) as Event
    let o = e.data?.object ?? {}
    let reference = o.client_reference_id
    let now = options.clock?.now() ?? Date.now()
    let at = new Date((e.created ?? Math.floor(now / 1000)) * 1000)
      .toISOString()
    let live = e.livemode !== false
    let referred = typeof reference == 'string' && reference
      ? { reference }
      : {}
    let details = e.type == 'checkout.session.completed'
      ? o.customer_details as
        | { name?: string; email?: string; address?: Address }
        | undefined
      : undefined
    let payer = typeof details?.name == 'string' && details.name.trim()
      ? {
        payerName: {
          name: details.name,
          ...typeof details.email == 'string' ? { email: details.email } : {},
        },
      }
      : {}
    if ((e.type ?? '').startsWith('checkout.session.') && o.mode == 'payment') {
      return {
        about: 'purchase',
        at,
        live,
        checkout: String(o.id ?? ''),
        paid: o.payment_status == 'paid',
        tags: tagsOf(o),
        ...referred,
        ...payer,
      }
    }
    let itself = (e.type ?? '').startsWith('customer.subscription.')
    let whole = itself && o.collection_method != 'send_invoice'
    let named = itself ? idOf(o.id as string | undefined) : subscriptionOf(o)
    let payment = named && e.type == 'invoice.paid' && planPayment(options, o)
    // A completed checkout says where its payer is billed, when Stripe asked
    // (under Managed Payments, what tax needs: at least the country). Only
    // the town, state and country are read of it.
    let address = details?.address
    let billed = address && Object.fromEntries(
      (['city', 'state', 'country'] as const).flatMap((k) =>
        address[k] ? [[k, String(address[k])]] : []
      ),
    )
    return {
      about: 'subscription',
      at,
      live,
      tags: tagsOf(o),
      ...referred,
      ...payer,
      ...billed && Object.keys(billed).length ? { billed } : {},
      ...payment ? { payment: { kind: 'paid', read: payment } } : {},
      subscription: () =>
        whole
          ? Promise.resolve(read(o as Sub, options))
          : named
          ? plans(options).subscription(named)
          : Promise.resolve(undefined),
    }
  }

/** The platform's refund events share a door with house sales. Only refunds
 * of a plan invoice are handled here. */
export let refundedPlan = async (
  options: Options,
  event: unknown,
): Promise<Changed | undefined> => {
  let e = (event ?? {}) as Event
  if (e.type != 'refund.created' && e.type != 'refund.updated') return
  let result = await refundedBill(options, e.data?.object ?? {})
  if (!result) return
  let { bill, refund } = result
  let payment = planPayment(options, bill, refund)
  if (!payment) return
  let heard = changed(options)({ ...e, data: { object: bill } })
  if (heard.about == 'subscription') {
    return { ...heard, payment: { kind: 'refunded', read: payment } }
  }
}
