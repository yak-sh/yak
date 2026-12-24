// A seller's immutable document quote, persisted before any payment is asked.
import { line } from '@yaks/query'
import type {
  DeliveryEstimate,
  Paid,
  Quote,
  QuoteReceipt,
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
let days = (e: DeliveryEstimate): boolean =>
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

// The seller's words for the receipt: short text, an address that is an
// address, and a picture at https or relative to the order's page.
let told = (r: QuoteReceipt | undefined) =>
  r === undefined || !!r && typeof r == 'object' &&
    Object.entries(r).every(([key, value]) =>
      key === 'subtotalFormat'
        ? value === 'omit-zero-cents'
        : ['format', 'image', 'next', 'contact'].includes(key) && text(value) &&
          value.length <= 2000
    ) &&
    (r.contact === undefined || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.contact)) &&
    (r.image === undefined || /^(https:\/\/|[^:]*$)/i.test(r.image))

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
  if (q.copies !== undefined) {
    let { first, extra } = q.copies ?? {}
    if (
      !cents(extra!) || (first !== undefined && !cents(first)) ||
      (first ?? 0) + (q.quantity - Number(first !== undefined)) * extra! !==
        q.subtotal
    ) refuse('copy prices must add up to the quoted subtotal')
  }
  if (!told(q.receipt)) refuse('invalid receipt words')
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

let copyLines = (q: Quote): Sale['lines'] => {
  if (!q.copies) {
    return [{ name: `${q.name} × ${q.quantity}`, cents: q.subtotal, qty: 1 }]
  }
  let { first, extra } = q.copies
  let qty = q.quantity - Number(first !== undefined)
  return [
    ...(first === undefined
      ? []
      : [{ name: `${q.name} — first copy`, cents: first, qty: 1 }]),
    ...(qty
      ? [{
        name: `${q.name} — ${first === undefined ? 'reorder' : 'extra copies'}`,
        cents: extra,
        qty,
      }]
      : []),
  ]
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
    arrived?: string
  },
): Sale => ({
  key: q.id,
  lines: [
    ...copyLines(q),
    ...(q.tax ? [{ name: 'Sales tax', cents: q.tax, qty: 1 }] : []),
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
    ...(at.arrived ? { arrived: at.arrived } : {}),
  },
})

/** The browser which opened a quote stays in its app. Only the sale goes
 * to the payment provider. Older checkouts have no browser recorded. */
export let frozenCheckout = async (
  store: Meta,
  quote: Quote,
): Promise<{ sale: Sale; via?: string } | undefined> => {
  let [row] = await store.query(line`.entity.eid=${quote.id}`)
  let stored = row?.service_checkout as { snapshot?: string } | undefined
  if (!stored?.snapshot) return
  let { via, ...sale } = JSON.parse(stored.snapshot) as Sale & { via?: string }
  if (sale.key != quote.id || sale.tags.quote_hash != quoteHash(quote)) {
    throw new Error('stored checkout does not match its quote')
  }
  return { sale, via }
}

/** Freeze the provider request before reaching it. A later change of fee,
 * email or return URL must not change the parameters under its retry key. */
export let checkoutQuote = async (
  store: Meta,
  quote: Quote,
  at: Parameters<typeof quotedSale>[1] & { via?: string | null },
): Promise<Sale> => {
  let saved = async () => (await frozenCheckout(store, quote))?.sale
  let previous = await saved()
  if (previous) return previous
  let sale = quotedSale(quote, at)
  try {
    await store.apply([{
      entity: { eid: quote.id },
      service_checkout: {
        snapshot: JSON.stringify({ ...sale, via: at.via ?? undefined }),
      },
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
type QuotedOrder = {
  quote: string
  document: string
  revision: string
  specification: string
  buyer: string
  source: string
  quantity: number
  currency: string
  destination?: Shipping
  shipping_level?: string
  shipping_cents: number
  tax_cents: number
}

export let quotedOrder = (q: Quote, paid: Paid): QuotedOrder => {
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
      destination: q.destination,
      shipping_cents: q.shipping.cents,
      tax_cents: q.tax,
    }),
  }
}

let money = (cents: number, currency: string, omitZeroCents = false) =>
  new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    ...(omitZeroCents && cents % 100 === 0 && { minimumFractionDigits: 0 }),
  }).format(cents / 100)

/// estimated('2026-12-11T22:00:00Z', { minimum: 9, maximum: 13 }) -> 'Sun, Dec 20 to Thu, Dec 24'
/// estimated('2026-12-11T22:00:00Z', { minimum: 3, maximum: 3 }) -> 'Mon, Dec 14'
/** A delivery estimate in days after `paid`, as the dates a buyer reads. */
export let estimated = (paid: string, e: DeliveryEstimate): string => {
  let day = (n: number) =>
    new Date(Date.parse(paid.slice(0, 10)) + n * 86_400_000)
      .toLocaleDateString('en-US', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        timeZone: 'UTC',
      })
  return e.minimum == e.maximum
    ? day(e.minimum)
    : `${day(e.minimum)} to ${day(e.maximum)}`
}

// A table cell's own pipes are written `\|` (@yaks/mail md.ts).
let cell = (s: string) => s.replace(/\|/g, '\\|')

/**
 * The buyer's receipt for a quoted sale, in Markdown (mail.ts): what they
 * bought and its picture, each amount and the total, where it goes, what
 * happens next with the delivery estimate, where they follow the order
 * (`page`), and who to write to. It never shows an id: those are the
 * platform's, and a buyer has no use for one.
 *
 * `seller` is the app's name and `paid` when the money arrived, which the
 * estimate counts its days from.
 */
export let quotedLetter = (
  seller: string,
  q: Quote,
  order: {
    total_cents: number
    tax_cents: number
    shipping_level?: string
    destination?: Shipping
  },
  at: { paid: string; page?: string },
): { title: string; body: string } => {
  let told = q.receipt ?? {}
  let cost = (cents: number) => money(cents, q.currency)
  let subtotal = money(
    q.subtotal,
    q.currency,
    told.subtotalFormat === 'omit-zero-cents',
  )
  let rate = q.shipping ??
    q.shippingOptions?.find((r) => r.id == order.shipping_level)
  let to = q.destination ?? order.destination
  let picture = told.image && at.page
    ? new URL(told.image, at.page).href
    : told.image && /^https:\/\//i.test(told.image)
    ? told.image
    : undefined
  let where = to && [
    to.name,
    to.address.line1,
    to.address.line2,
    `${to.address.city}${
      to.address.state ? `, ${to.address.state}` : ''
    } ${to.address.postal_code}`,
    ...(to.address.country == 'US' ? [] : [to.address.country]),
  ].filter(Boolean)
  let when = rate?.estimate && estimated(at.paid, rate.estimate)
  let block = (...lines: (string | false | undefined)[]) =>
    lines.filter(Boolean).join('\n')
  let next = [
    told.next,
    when && `Estimated delivery: ${when}. That’s an estimate, not a promise.`,
  ].filter(Boolean)
  return {
    title: `Your order from ${seller}: ${q.name}`,
    body: [
      `Thank you for your order. Your payment went through, and this is ` +
      `your receipt.`,
      picture && `![${q.name}](${picture})`,
      block(`**${q.name}**`, told.format),
      block(
        `| ${cell(q.name)} × ${q.quantity} | ${subtotal} |`,
        rate && `| Shipping: ${cell(rate.name)} | ${cost(rate.cents)} |`,
        order.tax_cents > 0 && `| Sales tax | ${cost(order.tax_cents)} |`,
        `| **Total paid** | **${cost(order.total_cents)}** |`,
      ),
      where && block('**Ships to**', ...where),
      next.length && block('**What happens next**', ...next),
      at.page && `[See your order](${at.page})`,
      told.contact
        ? `Questions, or need to change something? Write to ` +
          `${told.contact}, or reply to this email.`
        : 'Questions, or need to change something? Reply to this email ' +
          `and it reaches ${seller}.`,
    ].filter(Boolean).join('\n\n'),
  }
}
