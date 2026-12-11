import { derivedEid } from '@yaks/graph/identity'
import type {
  DeliveryEstimate,
  Quote,
  Shipping,
  ShippingRate,
} from '@yaks/host/payments'
import type { Order } from './fulfillment.ts'
import type { Arrival, Print } from './lulu.ts'
import { InputError } from './refusal.ts'
import type { Prepared, ServicePorts, Who } from './service.ts'

type Offer = {
  document: string
  preview: string
  seller: string
  manifest: Prepared
  subtotal: number
  currency: string
  shippingOptions: ShippingRate[]
  expires?: string
  url?: string
}

/** A shared checkout as its page shows it: each shipping option with the
 * dates the printer estimates it arrives, if paid for today. */
export type SharedCheckout =
  & Pick<
    Offer,
    | 'document'
    | 'preview'
    | 'manifest'
    | 'subtotal'
    | 'currency'
  >
  & {
    id: string
    status: 'available' | 'paid' | 'refunded' | 'expired'
    shippingOptions: (ShippingRate & { arrival?: Arrival })[]
  }

type SharedQuote = Extract<Quote, { shippingOptions: ShippingRate[] }>

export type CollectedSale = {
  order: {
    buyer: string
    source: string
    document: string
    revision: string
    status: string
    session: string
    intent: string
    currency: string
    total_cents: number
    shipping_cents: number
    shipping_level: string
    destination: Shipping
  }
}

let uuid = (value: string) =>
  /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value)
let quoteId = (id: string) => derivedEid(JSON.stringify(['print checkout', id]))
let hour = 60 * 60_000
let day = 24 * hour

/** Lulu's arrival dates for a quote that `expires` an hour after it was made,
 * as days after that day: how long after payment the printer expects the
 * book to arrive.
 *
 * ```ts
 * import { estimate } from '@yaks/print/shared-checkout'
 * import { assertEquals } from '@std/assert'
 * assertEquals(
 *   estimate('2026-12-11T22:30:00Z', { earliest: '2026-12-23', latest: '2026-12-28' }),
 *   { minimum: 12, maximum: 17 },
 * )
 * ```
 */
export let estimate = (
  expires: string,
  arrival: Arrival,
): DeliveryEstimate | undefined => {
  let made = Date.parse(
    new Date(Date.parse(expires) - hour).toISOString().slice(0, 10),
  )
  let [minimum, maximum] = [arrival.earliest, arrival.latest].map((date) =>
    Math.round((Date.parse(date) - made) / day)
  )
  return minimum >= 0 && minimum <= maximum && maximum <= 365
    ? { minimum, maximum }
    : undefined
}

// The dates a book paid for at `now` is estimated to arrive.
let arriving = (now: string, { minimum, maximum }: DeliveryEstimate) => {
  let today = Date.parse(now.slice(0, 10))
  let [earliest, latest] = [minimum, maximum].map((days) =>
    new Date(today + days * day).toISOString().slice(0, 10)
  )
  return { earliest, latest }
}

// A rate's estimate spans every reference address's: the earliest any expects
// to the latest, or none where one of them has none.
let widest = (estimates: (DeliveryEstimate | undefined)[]) =>
  estimates.every((e) => e)
    ? {
      estimate: {
        minimum: Math.min(...estimates.map((e) => e!.minimum)),
        maximum: Math.max(...estimates.map((e) => e!.maximum)),
      },
    }
    : {}

let offerAt = async (
  ports: ServicePorts,
  id: string,
): Promise<Offer | undefined> => {
  if (!uuid(id)) return undefined
  let [row] = await ports.store.query<{ print_checkout?: Offer }>(
    `.entity.eid=${id}`,
  )
  return row?.print_checkout
}

/** An editor fixes rates from server-issued live quotes for this edition. Use
 * the highest observed delivery cost (including the printer's tax) for each
 * level offered at all reference addresses. */
export let createCheckout = async (
  ports: ServicePorts,
  document: string,
  references: string[],
  who: Who,
  preview: string,
): Promise<{ id: string }> => {
  if (
    ports.preview || !uuid(document) || !uuid(preview) || !references.length ||
    references.length > 50 ||
    references.some((id) => !uuid(id))
  ) {
    throw new InputError(
      'Choose a prepared book and its live shipping quotes.',
    )
  }
  let [row] = await ports.store.query<
    { print_document?: { manifest: Prepared } }
  >(
    `.entity.eid=${document}`,
  )
  let manifest = row?.print_document?.manifest
  if (!manifest) {
    throw new InputError('Prepare the book before sharing checkout.')
  }
  let now = Date.parse(ports.now())
  let quotes = await Promise.all([...new Set(references)].map(async (id) => {
    let [row] = await ports.store.query<
      {
        service_quote?: { snapshot: string }
        print_quote?: { arrival?: Arrival }
      }
    >(`.entity.eid=${id}&.service_quote&?print_quote`)
    let quote: Quote | undefined = row?.service_quote &&
      JSON.parse(row.service_quote.snapshot)
    if (
      !quote?.destination || quote.document !== document ||
      quote.revision !== manifest.revision ||
      quote.seller !== who.seller || quote.quantity !== 1 ||
      quote.currency !== 'usd' ||
      quote.destination.address.country !== 'US' ||
      Date.parse(quote.expires) < now - 24 * hour
    ) {
      throw new InputError(
        'Use recent US quotes for one copy of this edition.',
      )
    }
    return { ...quote, arrival: row.print_quote?.arrival }
  }))
  let addresses = new Set(
    quotes.map((q) => JSON.stringify(q.destination.address)),
  )
  let rates = new Map<
    string,
    {
      name: string
      maximum: number
      addresses: Set<string>
      estimates: (DeliveryEstimate | undefined)[]
    }
  >()
  for (let q of quotes) {
    let { id, name, cents } = q.shipping
    let rate = rates.get(id) ??
      { name, maximum: 0, addresses: new Set<string>(), estimates: [] }
    rate.maximum = Math.max(rate.maximum, cents + q.tax)
    rate.addresses.add(JSON.stringify(q.destination.address))
    rate.estimates.push(q.arrival && estimate(q.expires, q.arrival))
    rates.set(id, rate)
  }
  let shippingOptions = [...rates].flatMap(([id, rate]) =>
    rate.addresses.size === addresses.size
      ? [{
        id,
        name: rate.name,
        cents: rate.maximum,
        ...widest(rate.estimates),
      }]
      : []
  )
  if (!shippingOptions.length || shippingOptions.length > 5) {
    throw new InputError(
      'Choose up to five shipping options available at every reference address.',
    )
  }
  let id = crypto.randomUUID()
  let offer: Offer = {
    document,
    preview,
    seller: who.seller,
    manifest,
    subtotal: Math.max(...quotes.map((q) => q.subtotal)),
    currency: 'usd',
    shippingOptions,
  }
  await ports.store.apply([{ entity: { eid: id }, print_checkout: offer }])
  return { id }
}

export let readCheckout = async (
  ports: ServicePorts,
  id: string,
): Promise<SharedCheckout | null> => {
  let offer = await offerAt(ports, id)
  if (!offer) return null
  let [paid] = await ports.store.query<CollectedSale>(
    `.order.quote=${quoteId(id)}`,
  )
  let {
    document,
    preview,
    manifest,
    subtotal,
    currency,
    shippingOptions,
    expires,
  } = offer
  return {
    id,
    document,
    preview,
    manifest,
    subtotal,
    currency,
    shippingOptions: shippingOptions.map((rate) => ({
      ...rate,
      ...rate.estimate && { arrival: arriving(ports.now(), rate.estimate) },
    })),
    status: paid?.order.status === 'refunded'
      ? 'refunded'
      : paid
      ? 'paid'
      : expires && Date.parse(expires) <= Date.parse(ports.now())
      ? 'expired'
      : 'available',
  }
}

/** One payable session per link. Page reads leave the payment clock alone. */
export let openCheckout = async (
  ports: ServicePorts,
  id: string,
  who: Who,
  urls: { success: string; cancel: string },
): Promise<{ url: string }> => {
  let offer = await offerAt(ports, id)
  if (!offer || ports.preview || offer.seller !== who.seller) {
    throw new InputError('This checkout link is unavailable.')
  }
  let eid = quoteId(id)
  let [paid] = await ports.store.query<CollectedSale>(`.order.quote=${eid}`)
  if (paid) throw new InputError('This book has already been paid for.')
  if (!offer.expires) {
    // A retry and a second buyer opening the same link use the same expiry,
    // quote and Stripe idempotency key, even before the redirect is recorded.
    let expires = new Date(Date.parse(ports.now()) + 23 * hour).toISOString()
    await ports.store.guarded([{
      entity: { eid: id },
      print_checkout: { expires },
      $was: { print_checkout: { expires: null } },
    }])
    offer = (await offerAt(ports, id))!
  }
  let expires = offer.expires!
  if (Date.parse(expires) <= Date.parse(ports.now())) {
    throw new InputError(
      'This checkout expired. Ask PrintBound for a new link.',
    )
  }
  if (offer.url) return { url: offer.url }
  let q: SharedQuote = {
    id: eid,
    buyer: id,
    source: offer.seller,
    seller: offer.seller,
    document: offer.document,
    revision: offer.manifest.revision,
    specification: offer.manifest.specification.sku,
    name: offer.manifest.title,
    quantity: 1,
    currency: offer.currency,
    subtotal: offer.subtotal,
    shippingOptions: offer.shippingOptions,
    expires,
  }
  await ports.issue(q)
  await ports.store.apply([{
    entity: { eid },
    print_quote: { manifest: offer.manifest, checkout: id },
  }])
  let checkout = await ports.checkout(q, who, urls)
  await ports.store.apply([{
    entity: { eid: id },
    print_checkout: { url: checkout.url },
  }])
  return checkout
}

type RateOrder =
  & Omit<
    CollectedSale['order'],
    'shipping_cents' | 'shipping_level' | 'destination'
  >
  & Partial<Pick<CollectedSale['order'], 'shipping_cents' | 'shipping_level'>>

export let checkoutRate = (
  quote: SharedQuote,
  order: RateOrder,
): ShippingRate => {
  let rate = quote.shippingOptions.find((rate) =>
    rate.id === order.shipping_level
  )
  if (
    !rate || rate.cents !== order.shipping_cents ||
    quote.subtotal + rate.cents !== order.total_cents ||
    quote.currency !== order.currency ||
    quote.buyer !== order.buyer || quote.source !== order.source ||
    quote.document !== order.document || quote.revision !== order.revision
  ) {
    throw new Error('Platform payment disagrees with the shared print quote')
  }
  return rate
}

let delivery = (
  q: SharedQuote,
  sale: CollectedSale,
  manifest: Prepared,
  contact: string,
): Print => {
  let rate = checkoutRate(q, sale.order)
  let { name, phone, address } = sale.order.destination
  return {
    title: q.name,
    contact,
    pages: manifest.interior.pages,
    package: q.specification,
    quantity: q.quantity,
    shipping: rate.id,
    currency: q.currency.toUpperCase(),
    address: {
      name,
      street1: address.line1,
      ...(address.line2 ? { street2: address.line2 } : {}),
      city: address.city,
      state_code: address.state,
      postcode: address.postal_code,
      country_code: address.country,
      phone_number: phone ?? '',
    },
  }
}

/** Settlement creates the very same print order the regular studio does.
 * Until payment there is no recipient or print order to approve. */
export let receiveCheckout = async (
  ports: ServicePorts,
  id: string,
): Promise<boolean> => {
  let [row] = await ports.store.query<
    Partial<Order> & {
      wake?: object
      service_quote?: { snapshot: string }
      print_quote?: { checkout?: string; manifest: Prepared }
    }
  >(`.entity.eid=${id}`)
  if (!row?.print_quote?.checkout || !row.service_quote) return false
  if (row.print_order) return !row.wake
  let [sale] = await ports.store.query<CollectedSale>(`.order.quote=${id}`)
  if (!sale || ports.preview) {
    throw new Error('Missing verified shared checkout payment')
  }
  let q: SharedQuote = JSON.parse(row.service_quote.snapshot)
  let manifest = row.print_quote.manifest
  let print = delivery(q, sale, manifest, ports.contact)
  let paid = sale.order
  await ports.store.guarded([{
    entity: { eid: id },
    print_order: {
      quote: id,
      person: q.buyer,
      document: q.document,
      manifest,
      print,
      preview: false,
    },
    print_paid: {
      checkout: paid.session,
      payment: paid.intent,
      total: paid.total_cents,
      currency: paid.currency,
    },
    $was: { print_order: { quote: null } },
  }])
  return true
}
