import type { Term } from '@yaks/host/payments'
import { ask, found, type Keyed } from './mod.ts'
import { type Bill, ending, type Sub, when } from './plans.ts'

type InvoiceLine = {
  type?: string
  proration?: boolean
  parent?: { subscription_item_details?: { proration?: boolean } | null }
  period?: { end?: number }
}

type Invoice = Bill & { lines?: { data: InvoiceLine[] } }

let periodOf = (invoice?: Invoice): number | null => {
  let ends = (invoice?.lines?.data ?? []).flatMap((line) => {
    let item = line.parent?.subscription_item_details
    let recurring = item ? !item.proration : line.type == 'subscription' &&
      !line.proration
    return recurring && typeof line.period?.end == 'number'
      ? [line.period.end]
      : []
  })
  return ends.length ? Math.min(...ends) : null
}

let invoiceOf = (sub: Sub): Invoice | undefined =>
  typeof sub.latest_invoice == 'object'
    ? sub.latest_invoice ?? undefined
    : undefined

/** Stripe advances subscription periods while it is still collecting payment.
 * The paid invoice's line period is the period covered by the payment. */
let paidThrough = async (options: Keyed, account: string, sub: Sub) => {
  if (sub.status == 'incomplete' || sub.status == 'incomplete_expired') {
    return null
  }
  let invoice = invoiceOf(sub)
  let until = invoice?.status == 'paid' ? periodOf(invoice) : null
  if (until == null && sub.id) {
    let params = new URLSearchParams({
      subscription: sub.id,
      status: 'paid',
      limit: '1',
    })
    let paid = await ask(
      options,
      `/v1/invoices?${params}`,
      undefined,
      account,
    ) as {
      data: Invoice[]
    }
    until = periodOf(paid.data[0])
  }
  let ended = sub.status == 'canceled' ? sub.ended_at ?? sub.canceled_at : null
  return until != null && ended != null ? Math.min(until, ended) : until
}

let termOf = async (
  options: Keyed,
  account: string,
  sub: Sub,
): Promise<Term> => ({
  id: String(sub.id ?? ''),
  until: when(await paidThrough(options, account, sub)),
  ending: ending(sub, sub.status ?? ''),
  tags: { ...sub.metadata },
})

let pathOf = (id: string) => `/v1/subscriptions/${encodeURIComponent(id)}`

export let termAt = async (options: Keyed, account: string, id: string) => {
  let sub = await found(
    options,
    `${pathOf(id)}?expand[]=latest_invoice`,
    account,
  ) as Sub | null
  return sub && await termOf(options, account, sub)
}

export let cancelTerm = async (options: Keyed, account: string, id: string) =>
  termOf(
    options,
    account,
    await ask(options, pathOf(id), {
      cancel_at_period_end: true,
      expand: ['latest_invoice'],
    }, account) as Sub,
  )
