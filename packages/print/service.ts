// App commands share this interface with the storefront and connected callers.
// The worker constructs Who from vouched headers; arguments carry no identity.
import { AccessError, InputError } from './refusal.ts'
import { offerRefund, refundLink } from './refund-offer.ts'
import { root } from '@yaks/store/request'
import { DocumentInputError, type Preparation } from './document.ts'
import {
  documentStatus,
  prepareCommand,
  prepareStep,
} from './preparation-service.ts'
import type { Quote, QuoteReceipt } from '@yaks/host/payments'
import type { Dates } from './lulu.ts'
import {
  cadence,
  CADENCE_MS,
  ended,
  fulfill,
  type Fulfillment,
  type Manifest,
  type Order,
  progress,
  retryAbsent,
} from './fulfillment.ts'
import { type Address, type Print, ProviderError, validPrint } from './lulu.ts'
import { token } from '@yaks/graph/sha256'
import type { Store } from '@yaks/store'
import { allowed } from '@yaks/store/caller'
import { shipping } from './layout.ts'
import { each, price, type Pricing, unit } from './pricing.ts'
import type { Registration } from './tax.ts'
import { leveled, levelQuotes, queue, type Quoting, settle } from './quotes.ts'
import {
  checkoutReceived,
  type CheckoutRow,
  priceCheckout,
} from './shared-checkout.ts'
import type { Commission } from './commission.ts'
import { scheduled } from './orders.ts'

export type Prepared = Manifest & {
  title: string
  specification: { id: string; sku: string }
  pages: { blob: string; role?: 'interior' | 'cover' }[]
}
export type Who = {
  person?: string
  via?: string
  seller: string
  browsers?: string[]
}
export type ServicePorts = Fulfillment & {
  store: Store
  begin: (draft: Record<string, unknown>, who: Who) => Promise<Preparation>
  advance: (state: Preparation, who: Who) => Promise<Preparation | Prepared>
  issue: (quote: Quote) => Promise<Quote>
  /** Close every checkout a buyer could still pay for quote `id`: how many
   * it closed, and whether one was paid already. */
  close: (id: string) => Promise<{ closed: number; paid: boolean }>
  checkout: (
    quote: Quote,
    who: Who,
    urls?: { success: string; cancel: string },
  ) => Promise<{ url: string }>
  payment: (order: Order) => Promise<Order['print_paid']>
  file: (blob: string) => Promise<{ base64: string; mime: string }>
  /** A signed address the file is read at for a while, where its bytes are
   * too many to hand over: a finished book's PDF. */
  link: (blob: string) => Promise<{ url: string; expires: number }>
  sleep: (ms: number) => Promise<void>
  preview: boolean
  pricing: Pricing
  editionPricing?: (manifest: Prepared, draft?: Preparation['draft']) => Pricing
  /** The states the seller collects sales tax in (./tax.ts). */
  registrations: Registration[]
  contact: string
  /** What the buyer's receipt says of a book, in the seller's words, with
   * its cover when the edition `document` is shared at `preview`. */
  receipt: (
    manifest: Prepared | Commission,
    shared?: { preview: string; document: string },
  ) => QuoteReceipt
}

type DocumentRow = {
  entity: { eid: string }
  print_document: { manifest: Prepared }
  print_preparation: { person?: string; via?: string; state?: Preparation }
}
type QuoteRow = {
  entity: { eid: string }
  print_quote: { manifest: Prepared; print: Print; checkout?: string }
  service_quote: { snapshot: string }
}
let id = (value: unknown): string => {
  if (
    typeof value !== 'string' ||
    !/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value)
  ) {
    throw new InputError('A document, quote or order UUID is required')
  }
  return value
}
let object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value != 'object' || Array.isArray(value)) {
    throw new InputError('Expected an object')
  }
  return value as Record<string, unknown>
}
let owns = (row: DocumentRow, who: Who) =>
  allowed(
    { owner: row.print_preparation.person, via: row.print_preparation.via },
    who,
  )
let requirePerson = (who: Who): string => {
  if (!who.person) {
    throw new InputError('Sign in before requesting a print quote or purchase')
  }
  return who.person
}
export type Summary = {
  id: string
  title: string
  quantity: number
  shipping: string
  payment?: { total: number; currency: string }
  canceling?: boolean
  document: string
  revision: string
  status: string
  preview: boolean
  provider?: string
  tracking: string[]
  /** The printer's estimates of when the book ships and arrives. */
  dispatch?: Dates
  arrival?: Dates
  cancellation?: string
  quote: string
}
let summary = (order: Order): Summary => ({
  id: order.entity.eid,
  title: order.print_order.print.title,
  quantity: order.print_order.print.quantity,
  shipping: shipping[order.print_order.print.shipping] ??
    order.print_order.print.shipping,
  ...(order.print_paid && {
    payment: {
      total: order.print_paid.total,
      currency: order.print_paid.currency,
    },
  }),
  ...(order.print_cancel && !order.print_cancelled &&
    !order.print_cancel_denied && !order.print_refunded && { canceling: true }),
  document: order.print_order.document,
  revision: order.print_order.manifest.revision,
  status: progress(order),
  preview: order.print_order.preview === true,
  provider: order.print_receipt?.status,
  tracking: order.print_receipt?.tracking ?? [],
  dispatch: order.print_receipt?.dispatch,
  arrival: order.print_receipt?.arrival,
  cancellation: order.print_cancel_denied?.status,
  quote: order.print_order.quote,
})

let ownedDocument = async (
  ports: ServicePorts,
  document: string,
  who: Who,
): Promise<DocumentRow> => {
  let [row] = await ports.store.query<DocumentRow>(`.entity.eid=${document}`)
  if (!row?.print_document || !owns(row, who)) {
    throw new InputError('This document is not available to this buyer')
  }
  if (who.person && !row.print_preparation.person) {
    await ports.store.guarded([{
      entity: row.entity,
      print_preparation: { person: who.person },
      $was: {
        print_preparation: {
          person: null,
          via: token(row.print_preparation.via),
        },
      },
    }])
    return ownedDocument(ports, document, who)
  }
  return row
}

let documentFile = async (
  ports: ServicePorts,
  args: Record<string, unknown>,
  who: Who,
) => {
  let document = id(args.document)
  let row = await ownedDocument(ports, document, who)
  let manifest = row.print_document.manifest, blob = String(args.blob ?? '')
  if (
    ![manifest.interior, manifest.cover, ...manifest.pages].some((file) =>
      file.blob === blob
    )
  ) {
    throw new InputError(
      'This file is not part of the selected print document',
    )
  }
  // A page's preview is a picture an assistant shows; a whole book's PDF is
  // megabytes, which it is handed as an address to open instead.
  if (blob === manifest.interior.blob || blob === manifest.cover.blob) {
    let { url, expires } = await ports.link(blob)
    return {
      mime: 'application/pdf',
      url,
      expires: new Date(expires).toISOString(),
    }
  }
  return ports.file(blob)
}

/** What a quote prices: the buyer's own document, sent where they asked. */
let ordering = async (
  ports: ServicePorts,
  args: Record<string, unknown>,
  who: Who,
) => {
  let person = requirePerson(who), document = id(args.document)
  let row = await ownedDocument(ports, document, who)
  let manifest = row.print_document.manifest
  let print: Print = validPrint({
    title: manifest.title,
    contact: ports.contact,
    pages: manifest.interior.pages,
    package: manifest.specification.sku,
    quantity: Number(args.quantity),
    address: object(args.address) as Address,
    // None asked prices every level Lulu ships the book at.
    shipping: String(args.shipping ?? ''),
    currency: 'USD',
  })
  let pricing = ports.editionPricing?.(
    manifest,
    row.print_preparation.state?.draft,
  )
  return { person, document, manifest, print, pricing }
}

/** The quote itself, priced at the printer: only the app's own scheduled
 * step calls it, since a buyer's request may not call out to Lulu. One
 * level asked answers its quote; none asked answers a quote for each level
 * Lulu ships the book at, each bought by its own id. */
let priced = async (
  ports: ServicePorts,
  args: Record<string, unknown>,
  who: Who,
) => {
  let { person, document, manifest, print, pricing } = await ordering(
    ports,
    args,
    who,
  )
  let terms = pricing ?? ports.pricing
  let product = manifest.specification.id
  // A buyer who already has this book pays the extra-copy price for every
  // copy they order again.
  let again = (await ports.store.query<{ print_refunded?: object }>(
    `.print_order.document=${document}&.print_order.person=${person}&.print_paid&?print_refunded`,
  )).some((order) => !order.print_refunded)
  let quotes = await levelQuotes(ports, {
    buyer: person,
    seller: who.seller,
    document,
    manifest,
    print,
    receipt: ports.receipt(manifest),
    // Keep the unit prices on the quote so Stripe and the studio show exactly
    // what was priced, even if the catalog changes before this quote expires.
    pricing: terms,
    books: (cost, fee, shipping, taxRate) => {
      let extra = each(terms, unit(cost, fee, print.quantity), product)
      let subtotal = price(
        terms,
        cost,
        product,
        print.quantity,
        again ? extra : undefined,
        fee,
        shipping,
        taxRate,
      )
      return {
        subtotal,
        ...((pricing || terms.fixed) && terms.extra && {
          copies: {
            ...(again
              ? {}
              : { first: subtotal - (print.quantity - 1) * extra }),
            extra,
          },
        }),
      }
    },
    expires: new Date(Date.parse(ports.now()) + 60 * 60_000).toISOString(),
  })
  return print.shipping
    ? { ...quotes[0], preview: ports.preview }
    : { ...leveled(quotes), preview: ports.preview }
}

/** A quote the app prices as itself, for a buyer on its own pages: their
 * request is checked now and priced by the next scheduled step, which may
 * call the printer where a visitor's own request may not. */
let quoteLater = async (
  ports: ServicePorts,
  args: Record<string, unknown>,
  who: Who,
) => {
  let { person } = await ordering(ports, args, who)
  // Only what `ordering` reads: a shared checkout's request is its own kind.
  let { document, quantity, address, shipping } = args
  let id = await queue(ports, { document, quantity, address, shipping }, {
    person,
    via: who.via,
    seller: who.seller,
  })
  return { id, pending: true }
}

let quoting = async (ports: ServicePorts, value: unknown) => {
  let [row] = await ports.store.query<Quoting>(`.entity.eid=${id(value)}`)
  if (!row?.print_quoting) throw new InputError('Request a print quote first')
  return row
}

let quoteStatus = async (
  ports: ServicePorts,
  args: Record<string, unknown>,
  who: Who,
) => {
  let row = await quoting(ports, args.request)
  if (row.print_quoting.person !== requirePerson(who)) {
    throw new InputError('This quote belongs to another buyer')
  }
  if (row.print_quoting_failed) {
    throw new InputError(row.print_quoting_failed.reason)
  }
  return row.print_quoted?.quote ?? { id: row.entity.eid, pending: true }
}

/** A quote in one call: the request is priced by the app's own step, as a
 * studio quote is, and read back once it is. Every caller asks this way, an
 * assistant through the connector and the app's own pages alike. */
let quoted = async (
  ports: ServicePorts,
  args: Record<string, unknown>,
  who: Who,
) => {
  let { id } = await quoteLater(ports, args, who)
  return settle(ports, () => quoteStatus(ports, { request: id }, who))
}

export let quoteStep = async (
  ports: ServicePorts,
  value: unknown,
): Promise<{ done: boolean }> => {
  let row = await quoting(ports, value)
  if (row.print_quoted || row.print_quoting_failed) return { done: true }
  let { args, person, via, seller } = row.print_quoting
  try {
    let quote = args.checkout
      ? await priceCheckout(ports, args)
      : await priced(ports, args, { person, via, seller })
    await ports.store.apply([{ entity: row.entity, print_quoted: { quote } }])
  } catch (error) {
    if (
      !(error instanceof InputError || error instanceof AccessError ||
        error instanceof ProviderError)
    ) throw error
    await ports.store.apply([{
      entity: row.entity,
      print_quoting_failed: { reason: error.message },
    }])
  }
  return { done: true }
}

let purchased = async (
  ports: ServicePorts,
  args: Record<string, unknown>,
  who: Who,
) => {
  let person = requirePerson(who), quoteId = id(args.quote)
  let [row] = await ports.store.query<QuoteRow & Partial<Quoting>>(
    `.entity.eid=${quoteId}`,
  )
  // A quote answered pending is named by its request until it is priced:
  // that name buys the quote it was priced as, or, priced at every level,
  // none of them until one is chosen.
  if (row?.print_quoted?.quote.levels) {
    throw new InputError(
      "Choose a shipping level: buy it by the id of one of this quote's levels",
    )
  }
  let priced = row?.print_quoted?.quote.id
  if (typeof priced === 'string') {
    quoteId = id(priced)
    ;[row] = await ports.store.query(`.entity.eid=${quoteId}`)
  }
  if (!row?.service_quote || !row.print_quote) {
    throw new InputError('Request a print quote first')
  }
  let quote: Quote = JSON.parse(row.service_quote.snapshot)
  if (quote.shippingOptions || row.print_quote.checkout) {
    throw new InputError('Open the shared checkout to buy this book')
  }
  if (
    quote.buyer !== person || quote.seller !== who.seller ||
    (args.document != null && args.document !== quote.document &&
      args.document !== quote.revision)
  ) {
    throw new InputError(
      'This quote belongs to another buyer or document',
    )
  }
  // The immutable quote entity becomes the order; repeated purchase requests
  // reach one checkout and one durable fulfillment intent.
  await ports.store.apply([{
    entity: { eid: quoteId },
    print_order: {
      quote: quoteId,
      person,
      preview: ports.preview,
      document: quote.document,
      manifest: row.print_quote.manifest,
      print: row.print_quote.print,
    },
  }])
  await schedule(ports, quoteId)
  // Read before the checkout opens: once it can be paid, the scheduled step may
  // move the order on at any moment.
  let order = await ports.orders.read(quoteId)
  let checkout = await ports.checkout(quote, who)
  return {
    ...summary(order),
    seller: who.seller,
    checkout: checkout.url,
  }
}

let ownedOrder = async (ports: ServicePorts, value: unknown, who: Who) => {
  let [order] = await ports.store.query<Order>(`.entity.eid=${id(value)}`)
  if (
    !order?.print_order || order.print_order.person !== who.person
  ) {
    throw new InputError('This order is not available to this buyer')
  }
  return order
}

export let schedule = async (
  ports: ServicePorts,
  order: string,
  delay = 0,
  tool?: string,
  every?: string,
): Promise<void> => {
  await ports.store.apply([await scheduled(ports, order, delay, tool, every)])
}

export let step = async (
  ports: ServicePorts,
  orderId: string,
): Promise<Summary> => {
  // One read of the order serves the whole step: each Store read is a round
  // trip, and a step makes its reads one after another inside the worker's
  // deadline. Only a write whose result the step goes on with reads again.
  let [row] = await ports.store.query<CheckoutRow>(`.entity.eid=${orderId}`)
  let receipt = await checkoutReceived(ports, orderId, row)
  if (typeof receipt === 'object') return receipt
  // The print_step this order is scheduled on, as `scheduled` wrote it.
  let tool = row?.call?.args?.order === orderId ? row.call.to : undefined
  if (receipt) await schedule(ports, orderId, 0, tool)
  let order = row?.print_order ? row as Order : await ports.orders.read(orderId)
  if (!order.print_paid) {
    let paid = await ports.payment(order)
    if (paid) {
      await ports.orders.patch(orderId, { print_paid: paid })
      order = { ...order, print_paid: paid }
    } else {
      let [row] = await ports.store.query<
        { service_quote: { snapshot: string } }
      >(`.entity.eid=${order.print_order.quote}`)
      let quote: Quote = JSON.parse(row.service_quote.snapshot)
      if (Date.parse(quote.expires) <= Date.parse(ports.now())) {
        await ports.orders.patch(orderId, {
          print_expired: { at: ports.now() },
        })
        await ports.store.apply([{
          entity: { eid: orderId },
          call: null,
          wake: null,
        }])
        return summary(await ports.orders.read(orderId))
      }
    }
  }
  order = await fulfill(ports, orderId, order)
  if (ended(order)) {
    await ports.store.apply([{
      entity: { eid: orderId },
      call: null,
      wake: null,
    }])
  } else {
    // A wake already at this order's cadence recurs on its own; it is
    // written again only when what the order waits for changes its pace.
    let every = cadence(order)
    if ((row?.wake as { every?: string } | undefined)?.every !== every) {
      await schedule(ports, orderId, CADENCE_MS[every], tool, every)
    }
  }
  return summary(order)
}

export let commands = (ports: ServicePorts) =>
async (
  name: string,
  args: Record<string, unknown>,
  who: Who,
): Promise<Record<string, unknown>> => {
  if (!who.person && !who.via) {
    throw new InputError('A signed-in person or guest receipt is required')
  }
  if (name === 'prepare') return prepareCommand(ports, args, who)
  if (name === 'document_status') return documentStatus(ports, args, who)
  if (name === 'document_file') return documentFile(ports, args, who)
  if (name === 'quote') return quoted(ports, args, who)
  if (name === 'quote_request') return quoteLater(ports, args, who)
  if (name === 'quote_status') return quoteStatus(ports, args, who)
  if (name === 'purchase') return purchased(ports, args, who)
  let order = await ownedOrder(ports, args.order, who)
  if (name === 'cancel') {
    await ports.orders.patch(order.entity.eid, {
      print_cancel: { at: ports.now() },
    })
    await schedule(ports, order.entity.eid)
  } else if (name !== 'order_status') {
    throw new InputError('Unknown print command')
  }
  return {
    ...summary(
      name === 'cancel' ? await ports.orders.read(order.entity.eid) : order,
    ),
    seller: who.seller,
  }
}

/** The print service's own doors, `/service/<name>`. */
export let SERVICE: RegExp =
  /^\/service\/(prepare|quote|quote_request|quote_status|quote_step|purchase|order_status|cancel|step|reconcile|document_file|document_status|prepare_step|refund_offer)$/

export let caller = (request: Request): Who => {
  let seller = request.headers.get('x-yak-app-eid') ?? ''
  let person = request.headers.get('x-yak-person') ?? undefined
  return {
    person,
    browsers: person
      ? request.headers.get('x-yak-browsers')?.split(',').filter(Boolean)
      : undefined,
    via: request.headers.get('x-yak-via') ?? undefined,
    seller,
  }
}

export let printService = async (
  request: Request,
  ports: ServicePorts,
): Promise<Response | null> => {
  let match = new URL(request.url).pathname.match(SERVICE)
  if (!match) return null
  if (request.method !== 'POST') {
    return new Response('POST required', { status: 405 })
  }
  try {
    let sent: unknown
    try {
      sent = await request.json()
    } catch (error) {
      if (error instanceof SyntaxError) {
        throw new InputError('Send a valid JSON request')
      }
      throw error
    }
    let args = object(sent)
    if (match[1] === 'reconcile') {
      if (
        request.headers.get('x-yak-role') !== 'owner' ||
        args.confirm_absent !== true
      ) {
        return new Response('Owner confirmation of provider absence required', {
          status: 403,
        })
      }
      let order = id(args.order)
      await retryAbsent(ports, order)
      await schedule(ports, order)
      return Response.json(summary(await ports.orders.read(order)))
    }
    if (match[1] === 'refund_offer') {
      if (
        !['owner', 'editor'].includes(
          request.headers.get('x-yak-role') ?? '',
        ) || request.headers.has('x-yak-visit')
      ) return new Response('Only the seller offers a refund', { status: 403 })
      let offer = await offerRefund(
        ports,
        id(args.order),
        args.withdraw === true,
      )
      return Response.json(
        'key' in offer ? { url: refundLink(root(request), offer.key) } : offer,
        { headers: { 'cache-control': 'private, no-store' } },
      )
    }
    if (match[1] === 'prepare_step') {
      if (!request.headers.get('x-yak-command-call')) {
        return new Response('Scheduled command required', { status: 403 })
      }
      return Response.json(
        await prepareStep(
          ports,
          args.document ?? request.headers.get('x-yak-command-source'),
        ),
      )
    }
    if (match[1] === 'quote_step') {
      if (!request.headers.get('x-yak-command-call')) {
        return new Response('Scheduled command required', { status: 403 })
      }
      return Response.json(
        await quoteStep(
          ports,
          args.request ?? request.headers.get('x-yak-command-source'),
        ),
      )
    }
    if (match[1] === 'step') {
      if (!request.headers.get('x-yak-command-call')) {
        return new Response('Scheduled command required', { status: 403 })
      }
      return Response.json(
        await step(
          ports,
          id(args.order ?? request.headers.get('x-yak-command-source')),
        ),
      )
    }
    return Response.json(
      await commands(ports)(match[1], args, caller(request)),
    )
  } catch (error) {
    if (error instanceof InputError || error instanceof DocumentInputError) {
      return Response.json({ error: { message: error.message } }, {
        status: 400,
      })
    }
    if (error instanceof AccessError) {
      return Response.json({ error: { message: error.message } }, {
        status: 403,
      })
    }
    throw error
  }
}
