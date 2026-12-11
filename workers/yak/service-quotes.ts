// A seller's immutable document quote, persisted before any payment is asked.
import { line } from '@yaks/query'
import type {
  DeliveryEstimate,
  Paid,
  Quote,
  Sale,
  Shipping,
} from '@yaks/host/payments'
import { Stale } from '@yaks/graph/errors'
import { sha256 } from '@yaks/graph/sha256'
import type { Meta } from '@yaks/platform/meta'
import { refuse as refusal } from '@yaks/tools/arguments'

let refuse = (message: string): never => {
  throw refusal('quote', message)
}

export type Quoted = {
  entity: { eid: string }
  service_quote: { snapshot: string; hash: string }
}

let sorted = (value: unknown): unknown =>
  value && typeof value == 'object'
    ? Array.isArray(value) ? value.map(sorted) : Object.fromEntries(
      Object.entries(value).sort(([a], [b]) => a.localeCompare(b))
        .map(([key, value]) => [key, sorted(value)]),
    )
    : value

export let snapshot = (quote: Quote): string => JSON.stringify(sorted(quote))
export let quoteHash = (quote: Quote): string => sha256(snapshot(quote))
let cents = (n: number) => Number.isSafeInteger(n) && n >= 0
let eid = (s: unknown) =>
  typeof s == 'string' &&
  /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(s)
let text = (s: unknown): s is string => typeof s == 'string' && !!s.trim()

let completeAddress = (destination: Shipping): boolean => {
  let a = destination?.address
  return text(destination?.name) && text(a?.line1) && text(a?.city) &&
    text(a?.postal_code) && text(a?.country) && /^[A-Z]{2}$/.test(a.country)
}

// A delivery estimate in whole days after payment, the earliest first.
let days = (e: DeliveryEstimate) =>
  [e?.minimum, e?.maximum].every((n) =>
    Number.isSafeInteger(n) && n >= 0 && n <= 365
  ) && e.minimum <= e.maximum

let fixedOptions = (q: Quote) => {
  let options = q.shippingOptions
  if (
    q.currency !== 'usd' || q.destination !== undefined ||
    q.shipping !== undefined || q.tax !== undefined || q.total !== undefined ||
    !cents(q.subtotal) || q.subtotal === 0 || !Array.isArray(options) ||
    options.length < 1 || options.length > 5 ||
    !options.every((option) =>
      option && text(option.id) && option.id.length <= 500 &&
      text(option.name) && cents(option.cents) &&
      cents(q.subtotal + option.cents) &&
      (option.estimate === undefined || days(option.estimate))
    ) || new Set(options.map((option) => option.id)).size !== options.length
  ) {
    refuse(
      'a collected quote requires a USD subtotal and distinct shipping rates',
    )
  }
}

let exactPrice = (q: Extract<Quote, { destination: Shipping }>) => {
  if (!completeAddress(q.destination)) {
    refuse('a verified delivery address is required')
  }
  if (
    !q.shipping?.id || !q.shipping.name ||
    (q.shipping.estimate !== undefined && !days(q.shipping.estimate)) ||
    ![q.subtotal, q.shipping.cents, q.tax, q.total].every(cents) ||
    q.total <= 0 || q.total != q.subtotal + q.shipping.cents + q.tax
  ) refuse('quote total must include its subtotal, shipping and tax')
}

/** Checks the seller's complete quote, never a price posted by the buyer. */
export let validQuote = (q: Quote): Quote => {
  if (!q || ![q.id, q.buyer, q.source, q.seller, q.document].every(eid)) {
    refuse('a quote must identify its buyer, source, seller and document')
  }
  if (
    !text(q.name) || !text(q.specification) || !text(q.revision) ||
    !/^[0-9a-f]{64}$/i.test(q.revision)
  ) {
    refuse('a quote must name the document revision and print specification')
  }
  if (!Number.isSafeInteger(q.quantity) || q.quantity < 1) {
    refuse('invalid quantity')
  }
  if (!text(q.currency) || !/^[a-z]{3}$/.test(q.currency)) {
    refuse('invalid quote currency')
  }
  if (q.shippingOptions !== undefined) fixedOptions(q)
  else exactPrice(q)
  if (!Number.isFinite(Date.parse(q.expires))) refuse('invalid quote expiry')
  return q
}

/** Called by trusted service code with its kernel store door. Reusing an id
 * with different facts fails; a retry with the same facts changes nothing. */
export let issueQuote = async (store: Meta, quote: Quote): Promise<Quote> => {
  validQuote(quote)
  let hash = quoteHash(quote)
  let saved = async () => {
    let [row] = await store.query(line`.entity.eid=${quote.id}`) as Quoted[]
    if (!row?.service_quote) return false
    if (row.service_quote.hash != hash) {
      refuse('a quote cannot be changed; issue a new quote')
    }
    return true
  }
  if (await saved()) return quote
  try {
    await store.apply([{
      entity: { eid: quote.id },
      service_quote: { snapshot: snapshot(quote), hash },
      sale_access: { buyer: quote.buyer },
      $was: { service_quote: { hash: null } },
    }])
  } catch (error) {
    if (!(error instanceof Stale) || !await saved()) throw error
  }
  return quote
}

export let readQuote = async (store: Meta, id: string): Promise<Quote> => {
  if (!eid(id)) refuse('invalid quote identity')
  let [row] = await store.query(line`.entity.eid=${id}`) as Quoted[]
  if (!row?.service_quote) refuse('quote not found; request a new quote')
  let q: Quote
  try {
    q = validQuote(JSON.parse(row.service_quote.snapshot))
  } catch (cause) {
    throw new Error('stored quote snapshot is invalid', { cause })
  }
  if (q.id != id || quoteHash(q) != row.service_quote.hash) {
    throw new Error('stored quote does not match its immutable snapshot')
  }
  return q
}

/** The caller may buy only the verified destination and quantity. Stripe's
 * hosted checkout requires at least thirty minutes remaining on its expiry. */
export let checkedQuote = (
  q: Quote,
  who: { buyer?: string | null; source?: string; seller: string },
  asked: { quantity?: unknown; destination?: unknown },
  now: number,
): Quote => {
  validQuote(q)
  if (
    q.buyer != who.buyer || q.source != who.source || q.seller != who.seller
  ) {
    refuse('this quote belongs to another buyer, source or seller')
  }
  let remaining = Date.parse(q.expires) - now
  if (remaining < 30 * 60_000 || remaining > 24 * 60 * 60_000) {
    refuse('quote expired or too close to expiry; request a new quote')
  }
  if (
    (asked.quantity != null && asked.quantity !== q.quantity) ||
    (asked.destination != null && JSON.stringify(sorted(asked.destination)) !=
        JSON.stringify(sorted(q.destination)))
  ) {
    refuse('destination or quantity changed; request a new quote')
  }
  return q
}

export let quotedSale = (
  q: Quote,
  at: {
    space: string
    app: string
    bps: number
    done: string
    cancel: string
    email?: string
  },
): Sale => ({
  key: q.id,
  lines: [
    { name: `${q.name} × ${q.quantity}`, cents: q.subtotal, qty: 1 },
    ...(q.tax ? [{ name: 'Tax', cents: q.tax, qty: 1 }] : []),
  ],
  currency: q.currency,
  bps: at.bps,
  ...(q.shippingOptions
    ? { shippingOptions: q.shippingOptions, cardOnly: true }
    : {
      destination: q.destination,
      shipping: {
        name: q.shipping.name,
        cents: q.shipping.cents,
        ...(q.shipping.estimate ? { estimate: q.shipping.estimate } : {}),
      },
    }),
  expires: q.expires,
  done: at.done,
  cancel: at.cancel,
  ...(at.email ? { email: at.email } : {}),
  tags: {
    space: at.space,
    app: at.app,
    fee: String(at.bps),
    quote: q.id,
    quote_hash: quoteHash(q),
    buyer: q.buyer,
    source: q.source,
    ...(q.shippingOptions ? { collect_shipping: 'true' } : {}),
  },
})

/** Freeze the provider request before reaching it. A later change of fee,
 * email or return URL must not change the parameters under its retry key. */
export let checkoutQuote = async (
  store: Meta,
  quote: Quote,
  at: Parameters<typeof quotedSale>[1],
): Promise<Sale> => {
  let saved = async () => {
    let [row] = await store.query(line`.entity.eid=${quote.id}`)
    let stored = row?.service_checkout as { snapshot?: string } | undefined
    if (!stored?.snapshot) return
    let sale = JSON.parse(stored.snapshot) as Sale
    if (sale.key != quote.id || sale.tags.quote_hash != quoteHash(quote)) {
      throw new Error('stored checkout does not match its quote')
    }
    return sale
  }
  let previous = await saved()
  if (previous) return previous
  let sale = quotedSale(quote, at)
  try {
    await store.apply([{
      entity: { eid: quote.id },
      service_checkout: { snapshot: JSON.stringify(sale) },
      $was: { service_checkout: { snapshot: null } },
    }])
  } catch (error) {
    if (!(error instanceof Stale)) throw error
    let winner = await saved()
    if (!winner) throw error
    return winner
  }
  return sale
}

let collectedOrder = (
  q: Extract<Quote, { shippingOptions: unknown }>,
  paid: Paid,
) => {
  let delivered = paid.delivery
  if (!delivered) {
    throw new Error('paid checkout is missing its delivery details')
  }
  let { destination, level, cents } = delivered
  let rate = q.shippingOptions.find((option) => option.id === level)
  if (
    !destination || !completeAddress(destination) ||
    destination.address.country !== 'US' || !text(destination.address.state) ||
    !text(destination.phone) || !rate || cents !== rate.cents ||
    paid.total !== q.subtotal + rate.cents
  ) throw new Error('paid checkout does not match its quoted shipping options')
  return {
    destination,
    shipping_level: rate.id,
    shipping_cents: rate.cents,
    tax_cents: 0,
  }
}

/** Paid events may be delivered after expiry: the provider already enforced
 * the checkout deadline. Amount and snapshot must still agree exactly. */
export let quotedOrder = (q: Quote, paid: Paid) => {
  if (
    paid.tags.quote != q.id || paid.tags.quote_hash != quoteHash(q) ||
    (!q.shippingOptions && paid.total != q.total) || paid.currency != q.currency
  ) {
    throw new Error(
      'paid checkout does not match its quoted document and total',
    )
  }
  return {
    quote: q.id,
    document: q.document,
    revision: q.revision,
    specification: q.specification,
    buyer: q.buyer,
    source: q.source,
    quantity: q.quantity,
    currency: q.currency,
    ...(q.shippingOptions ? collectedOrder(q, paid) : {
      shipping_cents: q.shipping.cents,
      tax_cents: q.tax,
    }),
  }
}
