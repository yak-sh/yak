import type { Bundle } from '@yaks/graph'
import { Stale, token } from '@yaks/graph/guard'
import { type Line as QueryLine, line } from '@yaks/query'
import {
  type Item,
  type Line,
  packed,
  type Per,
  type Term,
  unpacked,
} from '@yaks/host/payments'
import { CallError } from '@yaks/tools/errors'

/** A product row, as the store answers it. */
export type Product = {
  entity: { eid: string }
  doc?: { title?: string | null }
  product?: { price_cents?: number | null; interval?: Per | null }
}

/**
 * The cart priced against the store's own rows: the sale's lines, the total
 * in cents, and the items packed for one tag, which takes `tag` characters at
 * most (the lent shops' `tag`).
 *
 * Every refusal here happens before the provider is asked, and each says which line
 * is wrong: a product this store does not have (an eid off another app, or one
 * somebody made up), a product with no price, which is a seller's row that
 * is not finished rather than a free shirt, and a cart too big for its tag,
 * refused by name rather than sent for the provider to cut short.
 */
export let priced = (rows: Product[], items: Item[], tag: number): {
  lines: Line[]
  total: number
  packed: string
  per?: Per | undefined
} => {
  let by = new Map(rows.map((r) => [r.entity.eid, r]))
  let total = 0
  let intervals = new Set<Per | null>()
  let lines = items.map((one): Line => {
    let row = by.get(one.product)
    if (!row?.product) {
      throw new CallError('missing', `no product ${one.product} in this app`)
    }
    intervals.add(row.product.interval ?? null)
    let cents = Math.floor(Number(row.product.price_cents ?? 0))
    if (!(cents > 0)) {
      throw new CallError(
        'conflict',
        `${row.doc?.title || one.product} has no price`,
      )
    }
    let name = row.doc?.title || 'Item'
    total += cents * one.qty
    return {
      name: one.options ? `${name} (${one.options})` : name,
      cents,
      qty: one.qty,
    }
  })
  if (intervals.size > 1) {
    throw new CallError(
      'arguments',
      'Check out one-time products and products with different billing intervals separately.',
    )
  }
  let [per] = intervals
  let meta = packed(items)
  if (meta.length > tag) {
    throw new CallError(
      'limit',
      `that is too many different things in one order — about ` +
        `${Math.floor(items.length * tag / meta.length)} lines fit`,
    )
  }
  return { lines, total, packed: meta, ...(per ? { per } : {}) }
}

export type SubscriptionOrder = {
  subscription: string
  payer?: string
  account: string
  items: string
  until?: string | null
}

export let orderSubscription = (
  row?: Bundle,
): SubscriptionOrder | undefined => {
  let order = row?.order as SubscriptionOrder | undefined
  return order?.subscription ? order : undefined
}

/** Refresh an order from the provider after reading the local term. If another
 * delivery moves it while the provider is answering, read both again. */
export let syncTerm = async (
  store: {
    query: (line: QueryLine) => Promise<Bundle[]>
    apply: (rows: Bundle[]) => Promise<Bundle[]>
  },
  account: string,
  subscription: string,
  current: () => Promise<Term | null>,
): Promise<
  'no order for that subscription' | 'subscription updated' | 'unchanged'
> => {
  for (let attempt = 0;; attempt++) {
    let [row] = await store.query(
      line`.order.subscription=${subscription} .order.account=${account}`,
    )
    let order = orderSubscription(row)
    if (!order) return 'no order for that subscription'
    let term = await current()
    if (!term || term.id != subscription) {
      throw new Error('the provider did not return the order’s subscription')
    }
    let was = order.until ?? null
    if (was == term.until) return 'unchanged'
    try {
      await store.apply([{
        entity: row.entity,
        order: { until: term.until },
        $was: {
          order: { subscription: token(subscription), until: token(was) },
        },
      }])
      return 'subscription updated'
    } catch (e) {
      if (!(e instanceof Stale) || attempt == 2) throw e
    }
  }
}

/** The paid term for a product, or the most recent term for any product when
 * none was selected. An expired term can still point the buyer to their portal. */
export let subscriptionStatus = (
  rows: Bundle[],
  product: string | null,
  now: number,
): {
  active: boolean
  until: string | null
  order: string | null
} => {
  let until: string | null = null
  let id: string | null = null
  for (let row of rows) {
    let order = orderSubscription(row)
    if (
      !order ||
      product && !unpacked(order.items).some((i) => i.product == product)
    ) {
      continue
    }
    if (id != null && (!order.until || until && order.until <= until)) continue
    until = order.until ?? null
    id = row.entity.eid
  }
  return { active: until != null && Date.parse(until) > now, until, order: id }
}
