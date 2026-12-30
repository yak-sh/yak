import type {
  DeliveryEstimate,
  Quote,
  Shipping,
  ShippingRate,
} from '@yaks/host/payments'
import { derivedEid } from '@yaks/graph/identity'
import type { Order } from './fulfillment.ts'
import {
  type Address,
  type Arrival,
  type Print,
  type Receipt,
  validPrint,
} from './lulu.ts'
import {
  leveled,
  levelQuotes,
  type Levels,
  queue,
  type Quoting,
  settle,
} from './quotes.ts'
import { each, price, unit } from './pricing.ts'
import { InputError } from './refusal.ts'
import type { Prepared, ServicePorts, Summary, Who } from './service.ts'
import { type Commission, commissionPaid, selection } from './commission.ts'
export {
  checkCommission,
  completeCommission,
  createCommission,
} from './commission.ts'

// A link's offer: its first copy at `subtotal` and each further copy at
// the seller's extra-copy price, or, on a link for more copies of a book
// already bought, which has no `subtotal`, every copy at that price. An
// offer shared before the buyer's address was asked on our page also holds
// the shipping options and Stripe session it sold by.
type Offer = {
  document: string
  preview: string
  seller: string
  manifest: Prepared | Commission
  subtotal?: number
  currency: string
  expires?: string
}

/** The most copies one link sells in an order. */
export let COPIES = 20

export type SharedCheckout =
  & Pick<Offer, 'document' | 'preview' | 'manifest' | 'subtotal' | 'currency'>
  & {
    id: string
    commission?: true
    status: 'available' | 'paid' | 'refunded' | 'expired'
    /** What a paid link's buyer paid for, as their receipt shows it. */
    paid?: Paid
  }

/** A paid order as its buyer reads it: the total, the shipping they chose
 * and its delivery estimate in days from `at`, when they paid, and where the
 * book goes. `job` is how its print job stands, once the printer has it. */
export type Paid = {
  total: number
  currency: string
  shipping?: string
  estimate?: DeliveryEstimate
  at?: string
  destination?: Shipping
  job?: Job
}
type Job = Pick<Receipt, 'status' | 'dispatch' | 'arrival'>

/** A level a book ships to the buyer's address at, bought by its quote id:
 * the books, shipping, and the sales tax the seller collects (./tax.ts). */
export type ShippingLevel = {
  id: string
  shipping: ShippingRate
  subtotal: number
  copies?: Quote['copies']
  tax: number
  total: number
  arrival: Arrival
}

/** Shipping priced for one address and number of copies on a link:
 * pending until the app's step prices it, then the copies' `subtotal` and
 * its levels, or why there are none. */
export type CheckoutShipping = {
  id: string
  address: Address
  quantity: number
  subtotal?: number
  pending?: true
  failed?: string
  levels?: ShippingLevel[]
  expires?: string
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
    quote?: string
  }
}

let uuid = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value)
let hour = 60 * 60_000
// The platform's hosted checkout opens only on a quote with this long left.
let OPENS = 30 * 60_000

// What reading a link takes: the seller's store and the time.
type Reader = Pick<ServicePorts, 'store' | 'now'>

let offerAt = async (
  ports: Reader,
  id: string,
): Promise<Offer | undefined> => {
  let [row] = await ports.store.query<{ print_checkout?: Offer }>(
    `.entity.eid=${id}`,
  )
  return row?.print_checkout
}

// Every quote sold through a link names the link as its buyer, so the
// platform's orders for them are found by it.
let sales = (ports: Reader, id: string) =>
  ports.store.query<CollectedSale & { created?: { at?: string } }>(
    `.order.buyer=${id}`,
  )

// The receipt of a link's order that stands: its shipping read from the
// quote it was paid on, its print job from the order under the same id.
let receipt = async (
  ports: Reader,
  sale: Awaited<ReturnType<typeof sales>>[number],
): Promise<Paid> => {
  let { order } = sale, quote = order.quote
  let [row] = quote && uuid(quote)
    ? await ports.store.query<
      { service_quote?: { snapshot: string }; print_receipt?: Job }
    >(`.entity.eid=${quote}&.service_quote&?print_receipt`)
    : []
  let snapshot = row?.service_quote
    ? JSON.parse(row.service_quote.snapshot) as Quote
    : undefined
  let rate = snapshot?.shipping ??
    snapshot?.shippingOptions?.find((r) => r.id === order.shipping_level)
  let job = row?.print_receipt
  return {
    total: order.total_cents,
    currency: order.currency,
    shipping: rate?.name,
    estimate: rate?.estimate,
    at: sale.created?.at,
    destination: order.destination,
    ...job && {
      job: {
        status: job.status,
        dispatch: job.dispatch,
        arrival: job.arrival,
      },
    },
  }
}

// The quotes a link's checkouts were opened on, for every edition it sold.
let quotesOf = async (ports: ServicePorts, id: string) =>
  (await ports.store.query<
    { entity: { eid: string }; service_quote: { snapshot: string } }
  >(`.print_quote.checkout=${id}&.service_quote`)).map((row) => ({
    id: row.entity.eid,
    document: (JSON.parse(row.service_quote.snapshot) as Quote).document,
  }))

// A link's offer and how it stands, its orders read beside it.
let standing = async (ports: Reader, id: string) => {
  if (!uuid(id)) return undefined
  let [offer, orders] = await Promise.all([
    offerAt(ports, id),
    sales(ports, id),
  ])
  if (!offer) return undefined
  let kept = orders.find((o) => o.order.status !== 'refunded')
  let status: SharedCheckout['status'] = kept
    ? 'paid'
    : orders.length
    ? 'refunded'
    : offer.expires && Date.parse(offer.expires) <= Date.parse(ports.now())
    ? 'expired'
    : 'available'
  return { offer, status, kept }
}

/** An editor fixes the book's price from server-issued live quotes for this
 * edition: the highest of their subtotals. Shipping is quoted live for the
 * buyer's own address. Every unpaid link to the same book's preview moves to
 * this edition, so a buyer's link always sells the newest one. */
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
      { service_quote?: { snapshot: string } }
    >(`.entity.eid=${id}`)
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
    return quote
  }))
  let offer: Offer = {
    document,
    preview,
    seller: who.seller,
    manifest,
    subtotal: Math.max(...quotes.map((q) => q.subtotal)),
    currency: 'usd',
  }
  let links = await ports.store.query<{ entity: { eid: string } }>(
    `.print_checkout.preview=${preview}`,
  )
  let unpaid = (await Promise.all(
    links.map(async ({ entity }) =>
      (await sales(ports, entity.eid)).length ? [] : [entity.eid]
    ),
  )).flat()
  // A checkout the buyer may still have open for another edition is closed,
  // so the older book can no longer be paid for at the link.
  for (let link of unpaid) {
    for (let quote of await quotesOf(ports, link)) {
      if (quote.document === document) continue
      if ((await ports.close(quote.id)).paid) {
        throw new InputError('This book has already been paid for.')
      }
    }
  }
  let id = unpaid[0] ?? crypto.randomUUID()
  // A moved link's payment clock starts again, and what it sold by before
  // its buyer's address was asked here goes.
  await ports.store.apply([id, ...unpaid.slice(1)].map((eid) => ({
    entity: { eid },
    print_checkout: {
      ...offer,
      expires: null,
      shippingOptions: null,
      url: null,
    },
  })))
  return { id }
}

export let readCheckout = async (
  ports: Reader,
  id: string,
): Promise<SharedCheckout | null> => {
  let link = await standing(ports, id)
  if (!link) return null
  let { offer, status, kept } = link
  let { document, preview = id, manifest, subtotal, currency } = offer
  return {
    id,
    document,
    preview,
    manifest,
    subtotal,
    currency,
    status,
    ...'commission' in manifest && { commission: true },
    ...kept && { paid: await receipt(ports, kept) },
  }
}

/** A link for more copies of the book a paid link sold, every copy at the
 * seller's extra-copy price: the same one each time it's asked for until
 * it's paid, then the next. `edition` is the book the buyer has, and its
 * preview: a custom book's is the edition they approved. */
export let reorderCheckout = async (
  ports: ServicePorts,
  id: string,
  edition: { document: string; preview: string },
): Promise<{ id: string }> => {
  let link = await standing(ports, id)
  if (!link || ports.preview || link.status !== 'paid') {
    throw new InputError('Order more copies once this book is paid for.')
  }
  let { offer } = link, { document, preview } = edition
  let bought = 'commission' in offer.manifest
    ? (await selection(ports, id))?.document
    : offer.document
  let [row] = bought === document
    ? await ports.store.query<{ print_document?: { manifest: Prepared } }>(
      `.entity.eid=${document}`,
    )
    : []
  let manifest = row?.print_document?.manifest
  if (!manifest || !uuid(preview)) {
    throw new InputError('Order more copies once your book is approved.')
  }
  let next = derivedEid(JSON.stringify(['print reorder', id]))
  let later = await standing(ports, next)
  if (later?.status === 'paid' || later?.status === 'refunded') {
    return reorderCheckout(ports, next, edition)
  }
  if (later?.status !== 'available') {
    await ports.store.apply([{
      entity: { eid: next },
      print_checkout: {
        document,
        preview,
        seller: offer.seller,
        manifest,
        currency: 'usd',
        subtotal: null,
        expires: null,
        shippingOptions: null,
        url: null,
      },
    }])
  }
  return { id: next }
}

let available = async (ports: ServicePorts, id: string) => {
  let link = await standing(ports, id)
  if (!link || ports.preview) {
    throw new InputError('This checkout link is unavailable.')
  }
  let { offer, status } = link
  if (status === 'expired') {
    throw new InputError(
      'This checkout expired. Ask PrintBound for a new link.',
    )
  }
  if (status !== 'available') {
    throw new InputError('This book has already been paid for.')
  }
  return offer
}

let text = (value: unknown) => typeof value === 'string' ? value.trim() : ''

/** The copies of the offered edition the buyer asked for, sent to a US
 * address they gave. */
let printFor = (
  ports: ServicePorts,
  offer: Offer,
  given: unknown,
  copies: unknown,
): Print => {
  let a = (given && typeof given === 'object' ? given : {}) as Record<
    string,
    unknown
  >
  let street2 = text(a.street2)
  let address: Address = {
    name: text(a.name),
    street1: text(a.street1),
    ...(street2 ? { street2 } : {}),
    city: text(a.city),
    state_code: text(a.state_code).toUpperCase(),
    postcode: text(a.postcode),
    country_code: 'US',
    phone_number: text(a.phone_number),
  }
  if (!address.state_code) {
    throw new InputError('Enter the full shipping address and a phone number.')
  }
  let quantity = Number(copies ?? 1)
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > COPIES) {
    throw new InputError(`Choose 1 to ${COPIES} copies.`)
  }
  return validPrint({
    title: offer.manifest.title,
    contact: ports.contact,
    pages: offer.manifest.interior.pages,
    package: offer.manifest.specification.sku,
    quantity,
    address,
    shipping: '',
    currency: 'USD',
  })
}

/** Price the copies and their shipping to the buyer's address: checked
 * now, priced by the app's next step, and read back if it is priced within
 * the wait. `form` is the address with the number of copies, `quantity`. */
export let quoteCheckout = async (
  ports: ServicePorts,
  id: string,
  form: Record<string, unknown>,
): Promise<CheckoutShipping> => {
  let offer = await available(ports, id)
  let print = printFor(ports, offer, form, form.quantity)
  let request = await queue(ports, {
    checkout: id,
    address: print.address,
    quantity: print.quantity,
  }, { person: id, seller: offer.seller })
  return settle(ports, () => readShipping(ports, id, request))
}

/** A link's shipping request, as far as it has got. */
export let readShipping = async (
  ports: ServicePorts,
  id: string,
  request: string,
): Promise<CheckoutShipping> => {
  let [row] = uuid(request)
    ? await ports.store.query<Quoting>(`.entity.eid=${request}`)
    : []
  let asked = row?.print_quoting
  if (!asked || asked.args.checkout !== id) {
    throw new InputError('Enter the shipping address again.')
  }
  let address = asked.args.address as Address
  let quantity = Number(asked.args.quantity ?? 1)
  if (row.print_quoting_failed) {
    return {
      id: request,
      address,
      quantity,
      failed: row.print_quoting_failed.reason,
    }
  }
  let quote = row.print_quoted?.quote as Levels | undefined
  return quote
    ? {
      id: request,
      address,
      quantity,
      subtotal: quote.subtotal,
      levels: quote.levels,
      expires: quote.expires,
    }
    : { id: request, address, quantity, pending: true }
}

/** The app's step pricing a link's request: every level Lulu ships the
 * copies at to the address, for the link's price, until the link expires.
 * The copies share one parcel, so shipping is Lulu's for all of them. */
export let priceCheckout = async (
  ports: ServicePorts,
  args: Record<string, unknown>,
): Promise<Levels> => {
  let id = String(args.checkout)
  let offer = await available(ports, id)
  let now = Date.parse(ports.now())
  let ends = Math.min(
    now + hour,
    offer.expires ? Date.parse(offer.expires) : Infinity,
  )
  let print = printFor(ports, offer, args.address, args.quantity)
  let product = offer.manifest.specification.id, copies = print.quantity
  return leveled(
    await levelQuotes(ports, {
      buyer: id,
      seller: offer.seller,
      document: offer.document,
      manifest: offer.manifest,
      print,
      receipt: ports.receipt(offer.manifest, offer),
      pricing: ports.pricing,
      books: (cost, fee) => ({
        subtotal: price(
          ports.pricing,
          cost,
          product,
          copies,
          offer.subtotal ??
            each(ports.pricing, unit(cost, fee, copies), product),
          fee,
        ),
      }),
      expires: new Date(ends).toISOString(),
      checkout: id,
      first: offer.subtotal,
    }),
  )
}

/** Stripe's page for the level the buyer chose, with their address already
 * on it. The link's payment clock starts at the first one opened. */
export let openCheckout = async (
  ports: ServicePorts,
  id: string,
  who: Who,
  urls: { success: string; cancel: string },
  quote: string,
): Promise<{ url: string }> => {
  let offer = await available(ports, id)
  if (offer.seller !== who.seller) {
    throw new InputError('This checkout link is unavailable.')
  }
  let [row] = uuid(quote)
    ? await ports.store.query<
      { service_quote?: { snapshot: string }; print_quote?: Offered }
    >(`.entity.eid=${quote}`)
    : []
  if (!row?.service_quote || row.print_quote?.checkout !== id) {
    throw new InputError('Choose how to ship the book.')
  }
  let q: Quote = JSON.parse(row.service_quote.snapshot)
  if (
    q.document !== offer.document || q.revision !== offer.manifest.revision ||
    row.print_quote.first !== offer.subtotal ||
    Date.parse(q.expires) - Date.parse(ports.now()) < OPENS
  ) {
    throw new InputError(
      'These shipping prices are out of date. Get them again for your address.',
    )
  }
  if (!offer.expires) {
    let expires = new Date(Date.parse(ports.now()) + 23 * hour).toISOString()
    await ports.store.guarded([{
      entity: { eid: id },
      print_checkout: { expires },
      $was: { print_checkout: { expires: null } },
    }])
  }
  return ports.checkout(q, who, urls)
}

type Offered = {
  checkout?: string
  /** The link's first-copy price the quote was priced at. */
  first?: number
  manifest: Prepared | Commission
  print?: Print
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

/** Settlement creates the very same print order the regular studio does,
 * to the address the buyer gave on our page, or, on a link opened before we
 * asked for it, the one Stripe collected. Until payment there is no print
 * order to approve. */
export let receiveCheckout = async (
  ports: ServicePorts,
  id: string,
): Promise<boolean | Summary> =>
  checkoutReceived(
    ports,
    id,
    (await ports.store.query<CheckoutRow>(`.entity.eid=${id}`))[0],
  )

/** An order's row as a step reads it once: the order, if it is one yet, with
 * its checkout and the command it is scheduled on. */
export type CheckoutRow = Partial<Order> & {
  wake?: object
  call?: { to: string; args?: { order?: string } }
  service_quote?: { snapshot: string }
  print_quote?: Offered
}

/** `receiveCheckout` on the row the caller already read. */
export let checkoutReceived = async (
  ports: ServicePorts,
  id: string,
  row: CheckoutRow | undefined,
): Promise<boolean | Summary> => {
  if (!row?.print_quote?.checkout || !row.service_quote) return false
  if (row.print_order) return !row.wake
  let [sale] = await ports.store.query<CollectedSale>(`.order.quote=${id}`)
  if (!sale || ports.preview) {
    throw new Error('Missing verified shared checkout payment')
  }
  let q: Quote = JSON.parse(row.service_quote.snapshot)
  let manifest = row.print_quote.manifest
  if ('commission' in manifest) {
    return commissionPaid(ports, row.print_quote.checkout, q, sale.order)
  }
  let paid = sale.order
  // A fixed quote's payment is read and checked by the fulfillment step.
  let collected = q.shippingOptions && {
    print: delivery(q as SharedQuote, sale, manifest, ports.contact),
    print_paid: {
      checkout: paid.session,
      payment: paid.intent,
      total: paid.total_cents,
      currency: paid.currency,
    },
  }
  await ports.store.guarded([{
    entity: { eid: id },
    print_order: {
      quote: id,
      person: q.buyer,
      document: q.document,
      manifest,
      print: collected ? collected.print : row.print_quote.print,
      preview: false,
    },
    ...(collected ? { print_paid: collected.print_paid } : {}),
    $was: { print_order: { quote: null } },
  }])
  return true
}
