// Pricing a print at the levels Lulu ships it at, and the request the app's
// own scheduled step prices it by: a buyer's request may not call Lulu.
import type { DeliveryEstimate, Quote, QuoteReceipt } from '@yaks/host/payments'
import type { Commission } from './commission.ts'
import { shipping } from './layout.ts'
import type { Arrival, Level, Print } from './lulu.ts'
import { InputError } from './refusal.ts'
import type { Prepared, ServicePorts } from './service.ts'
import { minimum, type Pricing } from './pricing.ts'
import { salesTax } from './tax.ts'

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

let DAY = 24 * 60 * 60_000

/// within('2026-12-09T15:00:00Z', { earliest: '2026-12-18', latest: '2026-12-22' }) -> { minimum: 9, maximum: 13 }
/// within('2026-12-09T23:00:00Z', { earliest: '2026-12-09', latest: '2026-12-10' }) -> { minimum: 1, maximum: 1 }
/** An arrival estimate as the calendar days from `now` to each of its dates,
 * at least one. */
export let within = (now: string, arrival: Arrival): DeliveryEstimate => {
  let days = (date: string) =>
    Math.max(
      1,
      Math.round((Date.parse(date) - Date.parse(now.slice(0, 10))) / DAY),
    )
  return { minimum: days(arrival.earliest), maximum: days(arrival.latest) }
}

/** What a quote sells: a document printed and sent where `print` says. */
export type Sold = {
  buyer: string
  seller: string
  document: string
  manifest: Prepared | Commission
  print: Print
  /** What the buyer's receipt says of it. */
  receipt: QuoteReceipt
  /** What the copies sell for, from what Lulu charges to print them, its
   * tax included, `fee` of it Lulu's once an order. */
  pricing: Pricing
  books: (
    cost: number,
    fee: number,
    shipping: number,
    taxRate: number,
  ) => Pick<Quote, 'subtotal' | 'copies'>
  expires: string
  /** The shared checkout its quotes are bought through. */
  checkout?: string
  /** The checkout's first-copy price, when it fixes one. */
  first?: number
}

/** A quote for one address at one level. */
export type Fixed = Extract<Quote, { destination: unknown }>

export type Leveled = Fixed & {
  arrival: Arrival & { estimated_by: string }
}

/** One issued quote for each level asked, or for each level Lulu ships the
 * book at when none is. */
export let levelQuotes = async (
  ports: ServicePorts,
  sold: Sold,
): Promise<Leveled[]> => {
  let { print, manifest } = sold
  let offered = await ports.printer.levels(print)
  let chosen = print.shipping
    ? offered.filter((o) => o.level === print.shipping)
    : offered
  if (!chosen.length) throw new InputError(unshipped(print.shipping, offered))
  return Promise.all(chosen.map(async ({ level, arrival }) => {
    let at = { ...print, shipping: level }
    let cost = await ports.printer.quote(at)
    let a = at.address
    // The printer's tax is part of what printing costs (./tax.ts).
    let printCost = cost.subtotal - cost.shipping + cost.tax
    let fee = cost.fee ?? 0
    let taxFor = (subtotal: number) =>
      salesTax(
        ports.registrations,
        a.state_code ?? '',
        ports.now(),
        subtotal,
      )
    let taxRate = taxFor(10_000) / 10_000
    let books = sold.books(printCost, fee, cost.shipping, taxRate)
    let { subtotal } = books
    if (subtotal < minimum(sold.pricing, printCost, cost.shipping, taxRate)) {
      throw new InputError(
        'This book cannot be sold at its quoted price for that shipping option. Choose a different shipping option or request a new price.',
      )
    }
    let tax = taxFor(subtotal)
    let quote: Fixed = {
      id: crypto.randomUUID(),
      buyer: sold.buyer,
      source: sold.seller,
      seller: sold.seller,
      name: manifest.title,
      document: sold.document,
      revision: manifest.revision,
      specification: manifest.specification.sku,
      quantity: at.quantity,
      currency: cost.currency.toLowerCase(),
      destination: {
        name: a.name,
        phone: a.phone_number,
        address: {
          line1: a.street1,
          ...(a.street2 ? { line2: a.street2 } : {}),
          city: a.city,
          state: a.state_code,
          postal_code: a.postcode,
          country: a.country_code,
        },
      },
      shipping: {
        id: level,
        name: words(level),
        cents: cost.shipping,
        ...!('commission' in manifest) && {
          estimate: within(ports.now(), arrival),
        },
      },
      ...books,
      tax,
      total: subtotal + cost.shipping + tax,
      expires: sold.expires,
      receipt: sold.receipt,
    }
    await ports.issue(quote)
    await ports.store.apply([{
      entity: { eid: quote.id },
      print_quote: {
        manifest,
        print: at,
        ...!('commission' in manifest) && { arrival },
        ...(sold.checkout ? { checkout: sold.checkout } : {}),
        ...(sold.first !== undefined && { first: sold.first }),
      },
    }])
    // When the book arrives is up to Lulu and the carrier, so the quote says
    // whose estimate its dates are: never the seller's promise.
    return { ...quote, arrival: { ...arrival, estimated_by: 'the printer' } }
  }))
}

/** Quotes at several levels as one answer, each level bought by its id.
 * `subtotal` is the first level's books. Each level carries its own, since
 * the printer's tax, part of printing, can differ where shipping is taxed. */
export type Levels =
  & Pick<
    Fixed,
    | 'document'
    | 'revision'
    | 'name'
    | 'quantity'
    | 'currency'
    | 'destination'
    | 'subtotal'
    | 'expires'
  >
  & {
    levels: Pick<
      Leveled,
      'id' | 'shipping' | 'subtotal' | 'copies' | 'tax' | 'total' | 'arrival'
    >[]
  }

export let leveled = (quotes: Leveled[]): Levels => {
  let [first] = quotes
  return {
    document: first.document,
    revision: first.revision,
    name: first.name,
    quantity: first.quantity,
    currency: first.currency,
    destination: first.destination,
    subtotal: first.subtotal,
    expires: first.expires,
    levels: quotes.map((
      { id, shipping, subtotal, copies, tax, total, arrival },
    ) => ({
      id,
      shipping,
      subtotal,
      ...(copies && { copies }),
      tax,
      total,
      arrival,
    })),
  }
}

/** A quote request: what to price, for whom, and how it ended. */
export type Quoting = {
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

/** Ask the app's next scheduled step to price `args`, as `owner`. */
export let queue = async (
  ports: ServicePorts,
  args: Record<string, unknown>,
  owner: Omit<Quoting['print_quoting'], 'args' | 'call'>,
): Promise<string> => {
  let [tool] = await ports.store.query<{ entity: { eid: string } }>(
    '.tool.name=print_quote_step',
  )
  if (!tool) throw new Error('The print quote command is not installed')
  let eid = crypto.randomUUID(), call = crypto.randomUUID()
  await ports.store.apply([{
    entity: { eid },
    print_quoting: { args, call, ...owner },
  }, {
    entity: { eid: call },
    call: { to: tool.entity.eid, source: eid, args: { request: eid } },
  }])
  return eid
}

// How long a quote waits for the app to price its request before answering
// it pending, to be read again once it is priced: by the clock, and inside
// the shortest time the platform gives an app's worker to answer a caller
// (@yaks/store/app-worker `workerWaits.service`), past which the caller is
// told the worker did not answer at all.
let QUOTE_WAIT = 4_000, QUOTE_POLL = 500

/** Read a quote request until it is priced or the wait is over. */
export let settle = async <T extends { pending?: boolean }>(
  ports: ServicePorts,
  read: () => Promise<T>,
): Promise<T> => {
  let until = Date.parse(ports.now()) + QUOTE_WAIT
  for (;;) {
    let quote = await read()
    if (!quote.pending || Date.parse(ports.now()) >= until) return quote
    await ports.sleep(QUOTE_POLL)
  }
}
