// A plan invoice records the money and the price it was billed for. The
// subscription itself may already have moved to another price by delivery.
import type { Per, PlanPayment, Tags } from '@yaks/host/payments'
import { ask, idOf, type Keyed, list } from './mod.ts'
import type { Pricing } from './plans.ts'

type Ref = string | { id?: string } | null
type Price = { id?: string; recurring?: { interval?: string } }
type Line = {
  id: string
  amount?: number
  price?: Price | null
  pricing?: { price_details?: { price?: Ref } | null } | null
}

type Bill = {
  id?: string
  amount_paid?: number
  currency?: string
  billing_reason?: string | null
  paid_out_of_band?: boolean
  status_transitions?: { paid_at?: number | null }
  lines?: { data?: Line[]; has_more?: boolean }
  subscription?: Ref
  subscription_details?: { metadata?: Tags } | null
  parent?: {
    subscription_details?: { subscription?: Ref; metadata?: Tags } | null
  } | null
}

/** Where a Stripe invoice names its subscription, before and since Basil. */
export let subscriptionOf = (o: Bill): string =>
  idOf(o.subscription ?? o.parent?.subscription_details?.subscription)

let cadence = (interval?: string): Per | undefined =>
  interval == 'month' || interval == 'year' ? interval : undefined

let reason = (value?: string | null): PlanPayment['reason'] =>
  value == 'subscription_create'
    ? 'started'
    : value == 'subscription_cycle'
    ? 'renewed'
    : value == 'subscription_update'
    ? 'changed'
    : undefined

let priceOf = (line: Line) =>
  idOf(line.pricing?.price_details?.price ?? line.price)

let tierOf = ({ prices = {}, kept = {} }: Pricing, id: string) =>
  Object.keys(prices).find((tier) =>
    Object.values(prices[tier]).includes(id)
  ) ??
    Object.keys(kept).find((tier) => kept[tier]?.includes(id))

let planLine = async (at: Keyed & Pricing, bill: Bill, id: string) => {
  let paysForPlan = (line: Line) =>
    (line.amount ?? 0) >= 0 && tierOf(at, priceOf(line))
  let line = bill.lines?.data?.find(paysForPlan)
  if (line || !bill.lines?.has_more) return line
  let path = `/v1/invoices/${encodeURIComponent(id)}/lines`
  for await (let item of list<Line>(at, path, {})) {
    if (paysForPlan(item)) return item
  }
}

/** Read the paid amount from the event's own invoice, including zero. Read
 * the positive plan line's cadence from its Stripe price. A credit line on
 * a proration describes the price the customer is leaving. */
export let planPayment = (
  at: Keyed & Pricing,
  bill: Bill,
  refund?: PlanPayment['refund'],
): (() => Promise<PlanPayment>) | undefined => {
  let { id, amount_paid: cents, currency } = bill
  if (!id || typeof cents != 'number' || !currency) return
  return async () => {
    let line = await planLine(at, bill, id)
    let price = line && priceOf(line)
    let tier = price ? tierOf(at, price) : undefined
    let per = cadence(line?.price?.recurring?.interval) ??
      (price
        ? cadence(
          (await ask(at, `/v1/prices/${encodeURIComponent(price)}`) as Price)
            .recurring?.interval,
        )
        : undefined)
    let paidAt = bill.status_transitions?.paid_at
    return {
      invoice: id,
      cents,
      currency,
      ...(paidAt == null ? {} : { at: new Date(paidAt * 1000).toISOString() }),
      per,
      tier,
      reason: reason(bill.billing_reason),
      outside: bill.paid_out_of_band,
      refund,
    }
  }
}

type Refund = {
  id?: string
  status?: string
  amount?: number
  payment_intent?: Ref
  charge?: Ref
  metadata?: Tags
}

/** Follow one successful refund back to the subscription invoice it paid.
 * A payment spread across several invoices has no single invoice to report
 * the whole refund against. Shop and one-off refunds take their usual door. */
export let refundedBill = async (at: Keyed, o: Refund) => {
  if (
    o.status != 'succeeded' || !o.id || !o.amount ||
    (o.metadata?.app && o.metadata?.request)
  ) return
  let payment = idOf(o.payment_intent)
  let invoice = ''
  if (!payment && o.charge) {
    let charge = await ask(
      at,
      `/v1/charges/${encodeURIComponent(idOf(o.charge))}`,
    )
    invoice = idOf(charge.invoice as Ref)
    payment = idOf(charge.payment_intent as Ref)
  }
  if (!invoice && payment) {
    let rows = list<{ id: string; invoice: Ref }>(at, '/v1/invoice_payments', {
      'payment[type]': 'payment_intent',
      'payment[payment_intent]': payment,
      status: 'paid',
    })
    for await (let row of rows) {
      let found = idOf(row.invoice)
      if (invoice && invoice != found) return
      invoice = found
    }
  }
  if (!invoice) return
  let bill = await ask(
    at,
    `/v1/invoices/${encodeURIComponent(invoice)}`,
  ) as Bill
  let tags = bill.parent?.subscription_details?.metadata ??
    bill.subscription_details?.metadata
  if (!subscriptionOf(bill) || tags?.app_subscription || tags?.fund) return
  return { bill, refund: { id: o.id, cents: o.amount } }
}
