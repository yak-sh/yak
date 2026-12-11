// App commands share this interface with the storefront and connected callers.
// The worker constructs Who from vouched headers; arguments carry no identity.
import { AccessError, InputError } from './refusal.ts'
import { DocumentInputError, type Preparation } from './document.ts'
import {
  documentStatus,
  prepareCommand,
  prepareStep,
} from './preparation-service.ts'
import type { Quote } from '@yaks/host/payments'
import {
  fulfill,
  type Fulfillment,
  type Manifest,
  type Order,
  progress,
  retryAbsent,
} from './fulfillment.ts'
import {
  type Address,
  type Level,
  type Print,
  ProviderError,
  validPrint,
} from './lulu.ts'
import { shipping } from './layout.ts'
import { token } from '@yaks/graph/sha256'
import type { Store } from '@yaks/store'
import { allowed } from '@yaks/store/caller'
import { price, type Pricing } from './pricing.ts'
import { receiveCheckout } from './shared-checkout.ts'

export type Prepared = Manifest & {
  title: string
  specification: { id: string; sku: string }
  pages: { blob: string }[]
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
  contact: string
}

type DocumentRow = {
  entity: { eid: string }
  print_document: { manifest: Prepared }
  print_preparation: { person?: string; via?: string }
}
type QuoteRow = {
  entity: { eid: string }
  print_quote: { manifest: Prepared; print: Print }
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
  document: string
  revision: string
  status: string
  preview: boolean
  provider?: string
  tracking: string[]
  cancellation?: string
  quote: string
}
let summary = (order: Order): Summary => ({
  id: order.entity.eid,
  document: order.print_order.document,
  revision: order.print_order.manifest.revision,
  status: progress(order),
  preview: order.print_order.preview === true,
  provider: order.print_receipt?.status,
  tracking: order.print_receipt?.tracking ?? [],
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
  return { person, document, manifest, print }
}

let words = (level: string) => shipping[level] ?? level
let either = (all: string[]) =>
  all.length < 2
    ? all.join('')
    : `${all.slice(0, -1).join(', ')} or ${all.at(-1)}`

/** Why a book can't go at the chosen level, and the levels it can go at. */
let unshipped = (level: string, offered: Level[]) =>
  offered.length
    ? `Lulu doesn't ship this book to this address by ${words(level)}. Choose ${
      either(offered.map((o) => words(o.level)))
    }.`
    : "Lulu doesn't ship this book to this address."

/** The quote itself, priced at the printer: only the app's own scheduled
 * step calls it, since a buyer's request may not call out to Lulu. One
 * level asked answers its quote; none asked answers a quote for each level
 * Lulu ships the book at, each bought by its own id. */
let priced = async (
  ports: ServicePorts,
  args: Record<string, unknown>,
  who: Who,
) => {
  let { person, document, manifest, print } = await ordering(ports, args, who)
  let offered = await ports.printer.levels(print)
  let chosen = print.shipping
    ? offered.filter((o) => o.level === print.shipping)
    : offered
  if (!chosen.length) throw new InputError(unshipped(print.shipping, offered))
  let prints = chosen.map((o) => ({ ...print, shipping: o.level }))
  let costs = await Promise.all(prints.map((p) => ports.printer.quote(p)))
  let expires = new Date(Date.parse(ports.now()) + 60 * 60_000).toISOString()
  let quotes = await Promise.all(chosen.map(async ({ level, arrival }, n) => {
    let cost = costs[n], print = prints[n]
    let items = price(
      ports.pricing,
      cost.subtotal - cost.shipping,
      manifest.specification.id,
      print.quantity,
    )
    let quote: Quote = {
      id: crypto.randomUUID(),
      buyer: person,
      source: who.seller,
      seller: who.seller,
      name: manifest.title,
      document,
      revision: manifest.revision,
      specification: manifest.specification.sku,
      quantity: print.quantity,
      currency: cost.currency.toLowerCase(),
      destination: {
        name: print.address.name,
        phone: print.address.phone_number,
        address: {
          line1: print.address.street1,
          ...(print.address.street2 ? { line2: print.address.street2 } : {}),
          city: print.address.city,
          state: print.address.state_code,
          postal_code: print.address.postcode,
          country: print.address.country_code,
        },
      },
      shipping: { id: level, name: words(level), cents: cost.shipping },
      subtotal: items,
      tax: cost.tax,
      total: items + cost.shipping + cost.tax,
      expires,
    }
    await ports.issue(quote)
    await ports.store.apply([{
      entity: { eid: quote.id },
      print_quote: { manifest, print, arrival },
    }])
    // When the book arrives is up to Lulu and the carrier, so the quote says
    // whose estimate its dates are: never the seller's promise.
    return { ...quote, arrival: { ...arrival, estimated_by: 'the printer' } }
  }))
  if (print.shipping) return { ...quotes[0], preview: ports.preview }
  let [first] = quotes
  return {
    document,
    revision: first.revision,
    name: first.name,
    quantity: first.quantity,
    currency: first.currency,
    destination: first.destination,
    subtotal: first.subtotal,
    expires,
    preview: ports.preview,
    levels: quotes.map(({ id, shipping, tax, total, arrival }) => ({
      id,
      shipping,
      tax,
      total,
      arrival,
    })),
  }
}

type QuotingRow = {
  entity: { eid: string }
  print_quoting: {
    args: Record<string, unknown>
    call: string
    person: string
    via?: string
    seller: string
  }
  print_quoted?: { quote: Record<string, unknown> }
  print_quoting_failed?: { reason: string }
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
  let [tool] = await ports.store.query<{ entity: { eid: string } }>(
    '.tool.name=print_quote_step',
  )
  if (!tool) throw new Error('The print quote command is not installed')
  let eid = crypto.randomUUID(), call = crypto.randomUUID()
  await ports.store.apply([{
    entity: { eid },
    print_quoting: {
      args,
      call,
      person,
      via: who.via,
      seller: who.seller,
    },
  }, {
    entity: { eid: call },
    call: { to: tool.entity.eid, source: eid, args: { request: eid } },
  }])
  return { id: eid, pending: true }
}

let quoting = async (ports: ServicePorts, value: unknown) => {
  let [row] = await ports.store.query<QuotingRow>(`.entity.eid=${id(value)}`)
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

// How long `quote` waits for the app to price its request before answering
// it pending, for `quote_status` to read once it is priced: by the clock,
// and inside the shortest time the platform gives an app's worker to answer
// a caller (@yaks/platform/app-worker `workerWaits.service`), past which the
// caller is told the worker did not answer at all.
let QUOTE_WAIT = 4_000, QUOTE_POLL = 500

/** A quote in one call: the request is priced by the app's own step, as a
 * studio quote is, and read back once it is. Every caller asks this way, an
 * assistant through the connector and the app's own pages alike. */
let quoted = async (
  ports: ServicePorts,
  args: Record<string, unknown>,
  who: Who,
) => {
  let { id } = await quoteLater(ports, args, who)
  let until = Date.parse(ports.now()) + QUOTE_WAIT
  for (;;) {
    let quote = await quoteStatus(ports, { request: id }, who)
    if (!quote.pending || Date.parse(ports.now()) >= until) return quote
    await ports.sleep(QUOTE_POLL)
  }
}

export let quoteStep = async (
  ports: ServicePorts,
  value: unknown,
): Promise<{ done: boolean }> => {
  let row = await quoting(ports, value)
  if (row.print_quoted || row.print_quoting_failed) return { done: true }
  let { args, person, via, seller } = row.print_quoting
  try {
    let quote = await priced(ports, args, { person, via, seller })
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
  let [row] = await ports.store.query<QuoteRow & Partial<QuotingRow>>(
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
  if (quote.shippingOptions) {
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
  let checkout = await ports.checkout(quote, who)
  return {
    ...summary(await ports.orders.read(quoteId)),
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
): Promise<void> => {
  let [tool] = await ports.store.query<{ entity: { eid: string } }>(
    '.tool.name=print_step',
  )
  if (!tool) throw new Error('The print fulfillment command is not installed')
  await ports.store.apply([{
    entity: { eid: order },
    call: { to: tool.entity.eid, args: { order } },
    wake: {
      at: new Date(Date.parse(ports.now()) + delay).toISOString(),
      every: '1m',
    },
  }])
}

export let step = async (
  ports: ServicePorts,
  orderId: string,
): Promise<Summary> => {
  if (await receiveCheckout(ports, orderId)) await schedule(ports, orderId)
  let order = await ports.orders.read(orderId)
  if (!order.print_paid) {
    let paid = await ports.payment(order)
    if (paid) await ports.orders.patch(orderId, { print_paid: paid })
    else {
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
  order = await fulfill(ports, orderId)
  if (
    [
      'refunded',
      'shipped',
      'delivered',
      'payment_refunded',
      'payment_lost',
    ].includes(progress(order)) ||
    (progress(order) === 'cancelled' && !order.print_paid)
  ) {
    await ports.store.apply([{
      entity: { eid: orderId },
      call: null,
      wake: null,
    }])
  } else await schedule(ports, orderId, 60_000)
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
    ...summary(await ports.orders.read(order.entity.eid)),
    seller: who.seller,
  }
}

/** The print service's own doors, `/service/<name>`. */
export let SERVICE: RegExp =
  /^\/service\/(prepare|quote|quote_request|quote_status|quote_step|purchase|order_status|cancel|step|reconcile|document_file|document_status|prepare_step)$/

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
