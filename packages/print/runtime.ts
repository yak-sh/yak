// The hosted shell: an app's graph, private artifacts and seller payments,
// and its own Lulu connection. New-space previews use an explicit fixture
// configuration; live credentials and merchant activation are provisioned
// separately from deploying this code.
import { derivedEid } from '@yaks/graph/identity'
import type { Options } from '@yaks/outside'
import { type Quote, type QuoteReceipt } from '@yaks/host/payments'
import { type Order, RefundFailed, type Review } from './fulfillment.ts'
import { letter } from './letter.ts'
import { shipment } from './shipment.ts'
import {
  type Arrival,
  type Cost,
  lulu,
  type Printer,
  ProviderError,
  type Receipt,
} from './lulu.ts'
import { type Binding, Refusal, type Store, store } from '@yaks/store'
import { repository } from './orders.ts'
import { documents } from './render.ts'
import { type Box, catalogued, format, front } from './layout.ts'
import { advance, type Draft, type PageSource, start } from './document.ts'
import { type ServicePorts } from './service.ts'
import { AccessError, InputError } from './refusal.ts'
import { price, type Pricing } from './pricing.ts'
import { registered } from './tax.ts'
import { checkoutRate } from './shared-checkout.ts'
import { accepted } from './commission.ts'

/** What the app's worker is handed: its graph and its Lulu connection's
 * sentinels, used under the binding `LULU`. */
export type Environment = {
  APP: Binding
  LULU_KEY?: string
  LULU_SECRET?: string
}

/** The app that sells the print, as its buyers and its reviewer meet it. */
export type Seller = {
  /** The app's name, in its reviewer's decision and its errors. */
  name: string
  /** The app's public root, which file links in a review are under. */
  base: URL
  /** Where checkout returns a buyer once they paid for `order`, and where
   * it returns one who cancelled, both relative to the app's root. */
  success: (order: string) => string
  cancel: string
  /** Terms supplied by the app when its prices are part of its release. */
  pricing?: Pricing
  /** An owned edition may have a different first-copy price than stock. */
  editionPricing?: ServicePorts['editionPricing']
  /** Where page `page` of the edition `edition` shared at `preview` is
   * shown as a picture, relative to the app's root; only its `region`, in
   * fractions of the page, when one is given. */
  picture?: (
    preview: string,
    edition: string,
    page: number,
    region?: Box,
  ) => string
}
type Settings = {
  print_service: {
    preview: boolean
    font?: string
    product: string
    margin: number
    /** The least a hardcover copy sells for, in cents. */
    hardcover?: number
    /** The price is cost plus margin to the cent, never rounded to .99. */
    exact?: boolean
    contact: string
    sandbox?: boolean
    /** The person who reads every paid order before it is printed; the
     * owner of the app's space when unset. */
    reviewer?: string
    /** The day the seller starts charging sales tax where it is
     * registered (./tax.ts); none while unset. */
    sales_tax_from?: string
  }
}
type Sale = {
  entity: { eid: string }
  order: {
    quote: string
    buyer: string
    source: string
    document: string
    revision: string
    session: string
    intent: string
    total_cents: number
    currency: string
    email?: string
    status: string
    shipping_cents?: number
    shipping_level?: string
  }
}
/** An answer of the platform's that is not ok, with its status for a caller
 * that tells a refusal from a failure. */
class Unanswered extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
  }
}
let json = async <T>(
  name: string,
  store: Binding,
  path: string,
  body?: unknown,
): Promise<T> => {
  let response = await store.fetch(
    path,
    body === undefined ? undefined : {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    },
  )
  if (!response.ok) {
    // The platform's own sentence says why; without it a refusal reads as
    // a bare status in the app's errors.
    let said = await response.text()
    let reason: string = said
    let code: string | undefined
    try {
      let { error } = JSON.parse(said)
      reason = error?.message ?? error ?? said
      code = error?.code
    } catch { /* a body that is not JSON is its own reason */ }
    // A draft where no test payments are set up: a no to whoever is trying
    // it, where any other refusal is a fault in what the app sent.
    if (code === 'test_only') throw new AccessError(reason)
    throw new Unanswered(
      `${name} platform ${path.split('?')[0]} failed (${response.status})${
        reason ? `: ${String(reason).slice(0, 500)}` : ''
      }`,
      response.status,
    )
  }
  return response.json()
}
let sale = async (store: Store, order: Order) => {
  let rows = await store.query<Sale>(`.order.quote=${order.print_order.quote}`)
  if (rows.length > 1) {
    throw new Error('More than one platform payment names this print quote')
  }
  return rows[0]
}

// What the fake printer charges to ship at each level, and how many days
// it says each takes.
let FIXTURE: Record<string, { cents: number; days: [number, number] }> = {
  MAIL: { cents: 500, days: [10, 14] },
  PRIORITY_MAIL: { cents: 900, days: [7, 10] },
  EXPEDITED: { cents: 1500, days: [5, 7] },
  EXPRESS: { cents: 2500, days: [3, 5] },
}

/** A persistent fake printer for a new preview space, never a live account.
 * Its receipts live in the graph so restarting a preview loses no work. */
export let fixturePrinter = (store: Store, now: () => string): Printer => {
  let read = async (id: string) =>
    (await store.query<{ print_fixture: { receipt: Receipt } }>(
      `.entity.eid=${id}`,
    ))[0]?.print_fixture?.receipt
  let days = ([from, to]: [number, number]) => {
    let day = (n: number) =>
      new Date(Date.parse(now()) + n * 86_400_000).toISOString().slice(0, 10)
    return { earliest: day(from), latest: day(to) }
  }
  return {
    quote: (print): Promise<Cost> => {
      let shipping = FIXTURE[print.shipping]?.cents ?? 500
      return Promise.resolve({
        currency: print.currency,
        subtotal: 700 * print.quantity + shipping,
        shipping,
        tax: 0,
        total: 700 * print.quantity + shipping,
      })
    },
    levels: () => {
      return Promise.resolve(
        Object.entries(FIXTURE).map(([level, { days: taken }]) => ({
          level,
          arrival: days(taken),
        })),
      )
    },
    find: async (reference) => {
      let receipt = await read(reference)
      return receipt ? { found: receipt } : { absent: true }
    },
    submit: async (reference, print) => {
      let receipt: Receipt = {
        id: reference,
        reference,
        status: 'UNPAID',
        changed: now(),
        message: 'Preview simulation',
        tracking: [],
        dispatch: days([1, 2]),
        arrival: days((FIXTURE[print.shipping] ?? FIXTURE.MAIL).days),
      }
      await store.apply([{
        entity: { eid: reference },
        print_fixture: { receipt },
      }])
      return receipt
    },
    status: async (id) => {
      let receipt = await read(id)
      if (!receipt) throw new Error('Preview printer lost its receipt')
      let states = ['UNPAID', 'PRODUCTION_DELAYED', 'IN_PRODUCTION', 'SHIPPED']
      let next = states[states.indexOf(receipt.status) + 1]
      if (!next) return receipt
      receipt = { ...receipt, status: next, changed: now() }
      await store.apply([{ entity: { eid: id }, print_fixture: { receipt } }])
      return receipt
    },
    cancel: async (id) => {
      let receipt = await read(id)
      if (!receipt) throw new Error('Preview printer lost its receipt')
      await store.apply([{
        entity: { eid: id },
        print_fixture: {
          receipt: { ...receipt, status: 'CANCELED', changed: now() },
        },
      }])
    },
  }
}

export let APPROVE = 'Send it to Lulu'
export let REJECT = 'Cancel and refund'

let contiguous = new Set(
  'AL AZ AR CA CO CT DE DC FL GA ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY'
    .split(' '),
)

let dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`

let checkDelivery = async (
  printer: Printer,
  print: Order['print_order']['print'],
  paid: number,
  pricing: Pricing,
  product: string,
) => {
  let unsupported =
    'This shipping option is unavailable for the address from Stripe.'
  if (
    print.address.country_code !== 'US' ||
    !contiguous.has(print.address.state_code ?? '')
  ) {
    return {
      blocked: true,
      note: 'The delivery address is outside the contiguous US.',
    }
  }
  try {
    let level = (await printer.levels(print)).find((level) =>
      level.level === print.shipping
    )
    if (!level) return { blocked: true, note: unsupported }
    let cost = await printer.quote(print)
    let expected = price(
      pricing,
      cost.subtotal - cost.shipping + cost.tax,
      product,
      print.quantity,
      undefined,
      cost.fee,
    ) + cost.shipping
    let shortfall = expected - paid
    let blocked = shortfall > 300 || cost.total > paid
    return {
      blocked,
      arrival: level.arrival,
      note:
        `Lulu's delivered cost is ${
          dollars(cost.total)
        }. The live PrintBound price for this address would be ${
          dollars(expected)
        }.` +
        (shortfall > 0
          ? ` The fixed rate collected ${dollars(shortfall)} less.`
          : ''),
    }
  } catch (error) {
    if (
      error instanceof InputError ||
      error instanceof ProviderError && [400, 422].includes(error.status ?? 0)
    ) {
      return { blocked: true, note: unsupported }
    }
    throw error
  }
}

/** The seller's review of one paid order: a decision in the reviewer's
 * Updates (the space owner's when the seller names none), asked once,
 * whose answer the next fulfillment step reads. */
let review = async (
  store: Store,
  order: Order,
  reviewer: string | undefined,
  seller: Seller,
  printer: Printer,
  pricing: Pricing,
): Promise<Review> => {
  let decision = derivedEid(
    JSON.stringify([`${key(seller)} review`, order.entity.eid]),
  )
  let [asked] = await store.query<{
    decided?: { choice?: string }
    decision?: { choices: { label: string }[] }
  }>(
    `.entity.eid=${decision}&?decision&?decided`,
  )
  if (asked) {
    let choice = asked.decided?.choice
    return {
      verdict: choice === APPROVE && asked.decision?.choices.some((c) =>
          c.label === APPROVE
        )
        ? 'approved'
        : choice === REJECT
        ? 'rejected'
        : 'pending',
      decision,
    }
  }
  let [row] = await store.query<
    {
      service_quote: { snapshot: string }
      print_quote?: {
        arrival?: object
        manifest: { specification: { id: string } }
      }
    }
  >(`.entity.eid=${order.print_order.quote}`)
  let quote: Quote = JSON.parse(row.service_quote.snapshot)
  let { print, manifest } = order.print_order, a = print.address
  let paid = order.print_paid!.total
  let delivery = quote.shippingOptions
    ? await checkDelivery(
      printer,
      print,
      paid,
      pricing,
      row.print_quote!.manifest.specification.id,
    )
    : undefined
  let file = (blob: string) =>
    new URL(`api/pay/artifacts/${encodeURIComponent(blob)}`, seller.base).href
  let arrival = (delivery?.arrival ?? row.print_quote?.arrival) as
    | { earliest: string; latest: string }
    | undefined
  await store.apply([{
    entity: { eid: decision },
    task: {},
    ...reviewer ? { filed: { assignee: reviewer } } : {},
    doc: { title: `Print “${print.title}” for ${a.name}?` },
    decision: {
      question: [
        `A paid ${seller.name} order waits for you before it goes to Lulu.`,
        `“${print.title}”: ${print.quantity} ${
          print.quantity === 1 ? 'copy' : 'copies'
        }, ${print.pages} pages, to ${a.name} in ${a.city}${
          a.state_code ? ', ' + a.state_code : ''
        } by ${print.shipping}${
          arrival
            ? ` (Lulu expects ${arrival.earliest} to ${arrival.latest})`
            : ''
        }. Paid ${(paid / 100).toFixed(2)} ${quote.currency.toUpperCase()}.`,
        ...(delivery ? [delivery.note] : []),
        `Interior: ${file(manifest.interior.blob)}`,
        `Cover: ${file(manifest.cover.blob)}`,
      ].join('\n\n'),
      choices: [
        ...delivery?.blocked
          ? [{
            label: 'Keep on hold',
            description:
              'Leave the order open while you check the delivery details.',
          }]
          : [{
            label: APPROVE,
            description:
              `These files print as they are; Lulu charges the ${seller.name} account.`,
          }],
        {
          label: REJECT,
          description: 'Nothing is printed and the buyer is refunded in full.',
        },
      ],
      recommended: delivery?.blocked ? REJECT : APPROVE,
    },
    print_review: { order: order.entity.eid },
  }])
  return { verdict: 'pending', decision }
}

/// pictureBook({ images: ['a'] }) -> { pages: [{ blob: 'a', bleed: true }], lettered: true }
/// pictureBook({ images: ['a', 'b'], spreads: [2] }).pages -> [{ blob: 'a', bleed: true }, { blob: 'b', bleed: true, spread: true }]
/// pictureBook({ images: ['a', 'b'], spreads: [3] }) throws 'page 3'
/// pictureBook({ markdown: '# Pip' }) -> {}
/** A picture book given as its pictures alone: the model letters the words
 * into every page and the title into the front (M-12523), so each page is
 * printed to the edge and nothing is lettered over the front. `spreads` are
 * the numbers of the left-hand pages whose picture fills the next one too. */
export let pictureBook = (
  draft: Record<string, unknown>,
): { pages?: PageSource[]; lettered?: true } => {
  if (!Array.isArray(draft.images)) return {}
  let wide = new Set(Array.isArray(draft.spreads) ? draft.spreads : [])
  let n = 1
  let pages = draft.images.map((image): PageSource => {
    let spread = wide.delete(n)
    n += spread ? 2 : 1
    return { blob: String(image), bleed: true, ...spread && { spread } }
  })
  if (wide.size) {
    throw new InputError(
      `No picture starts on page ${
        [...wide].join(' or ')
      }. Count a picture across two pages as two.`,
    )
  }
  return { pages, lettered: true }
}

/** A picture book's cover is drawn, never lettered over (M-12527, decided
 * 2026-07-08): its front with the title in the art, and a wordless motif on
 * its back. */
let pictureCover = (draft: Record<string, unknown>) => {
  if (!draft.wrap && (!draft.front || !draft.back)) {
    throw new InputError(
      'A picture book needs its cover drawn. Give `wrap` as a single image with the title on the right and a wordless motif on the left.',
    )
  }
  if (draft.back_text) {
    throw new InputError(
      "A picture book's back carries no words: leave out `back_text`.",
    )
  }
}

// The words a seller's derived ids are kept under: PrintBound's are
// `printbound review`, `printbound refund`.
let key = (seller: Seller) => seller.name.toLowerCase()

/** A failure sent to the platform's tracker through the app's own door. */
let reporter = (env: Environment) =>
async (
  error: unknown,
  tags: Record<string, unknown>,
) => {
  let response = await env.APP.fetch('/report', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      message: error instanceof Error ? error.message : String(error),
      stack: error instanceof Error ? error.stack : '',
      tags,
      mechanism: 'catch',
    }),
  })
  if (!response.ok) {
    throw new Error('The platform could not record a print failure', {
      cause: error,
    })
  }
}

/** A seller whose print setup is missing is its operator's to fix, never its
 * buyer's: the tracker hears what is missing, and the buyer is told plainly
 * that printing is down. */
let unready = async (env: Environment, seller: Seller, missing: string) => {
  await reporter(env)(new Error(`${seller.name} ${missing}`), {
    location: 'print.setup',
  })
  return new Refusal(
    `${seller.name} can't print books right now. We've been told and are fixing it.`,
    503,
  )
}

/** A checkout the platform refused (a seller who can't take payments yet, a
 * quote it won't sell): its reason is written for the seller, so the tracker
 * hears that and the buyer is told plainly. A 5xx stays a failure. */
let unsold = (env: Environment, seller: Seller) => async (error: unknown) => {
  if (!(error instanceof Unanswered) || error.status >= 500) throw error
  await reporter(env)(error, { location: 'print.checkout' })
  throw new Refusal(
    `${seller.name} can't take your payment right now. You haven't been charged, and your book is saved. We've been told and are looking into it.`,
    503,
  )
}

/** The printer of a seller with no Lulu connection yet: preparing a document
 * needs no printer, so only a call to Lulu finds the setup missing. */
let unconnected = (env: Environment, seller: Seller): Printer => {
  let missing = async (): Promise<never> => {
    throw await unready(env, seller, 'has no Lulu connection under LULU')
  }
  return {
    quote: missing,
    levels: missing,
    find: missing,
    submit: missing,
    status: missing,
    cancel: missing,
  }
}

/** The ports of the print service for the app `seller`, from its settings
 * row (`print_service`) and its Lulu connection. `outside` is the clock its
 * calls out wait on and who hears how Lulu fares. */
export let runtime = async (
  env: Environment,
  seller: Seller,
  call: typeof fetch = fetch,
  outside: Pick<Options, 'clock' | 'observe'> = {},
): Promise<ServicePorts> => {
  let graph = store(env.APP)
  let [configured] = await graph.query<Settings>('.print_service&.limit=1')
  let settings = configured?.print_service
  if (!settings) throw await unready(env, seller, 'has no print_service row')
  let pricing = seller.pricing ?? {
    margin: settings.margin,
    hardcover: settings.hardcover,
    exact: settings.exact,
  }
  if (
    ![pricing.margin, pricing.hardcover ?? 0, pricing.paperback ?? 0].every((
      cents,
    ) => Number.isSafeInteger(cents) && cents >= 0) || !settings.contact
  ) {
    throw await unready(env, seller, 'has incomplete print_service settings')
  }
  let now = () => new Date().toISOString()
  let link = (blob: string) =>
    json<{ url: string; expires: number }>(
      seller.name,
      env.APP,
      `/pay/artifacts/${encodeURIComponent(blob)}/link`,
      {},
    )
  let preview = settings.preview === true
  let connected = !!env.LULU_KEY && !!env.LULU_SECRET
  let printer = preview ? fixturePrinter(graph, now) : connected
    ? lulu({
      key: env.LULU_KEY!,
      secret: env.LULU_SECRET!,
      base: settings.sandbox
        ? 'https://api.sandbox.lulu.com'
        : 'https://api.lulu.com',
      fetch: call,
      ...outside,
    })
    : unconnected(env, seller)
  let ports: ServicePorts = {
    store: graph,
    orders: repository(graph),
    printer,
    now,
    preview,
    shipped: async (order, receipt) => {
      let [row] = await graph.query<{ print_quote?: { arrival?: Arrival } }>(
        `.entity.eid=${order.print_order.quote}&?print_quote`,
      )
      let arrival = receipt.arrival ?? row?.print_quote?.arrival
      // The email given for shipping news, else the one the buyer paid with.
      // One paid from the shop's own address was placed for someone unnamed.
      let email = order.print_order.print.address.email ||
        (await sale(graph, order))?.order.email
      let buyer = email?.toLowerCase() === settings.contact.toLowerCase()
        ? undefined
        : email
      return shipment(order, {
        shop: seller.name,
        contact: settings.contact,
        buyer,
        tracking: receipt.tracking,
        arrival,
        now: now(),
        send: !preview && !settings.sandbox,
      })
    },
    pricing,
    editionPricing: seller.editionPricing,
    registrations: registered(settings.sales_tax_from),
    contact: settings.contact,
    receipt: (manifest, shared): QuoteReceipt => {
      let spec = catalogued(manifest.specification.id)
      if ('commission' in manifest) {
        return {
          ...(spec && { format: format(spec) }),
          next:
            `${seller.name} will make your book and send a preview. You can ask for one round of small fixes. A person checks your book before printing.`,
          contact: settings.contact,
        }
      }
      let cover = manifest.pages.findIndex((page) => page.role === 'cover')
      return {
        ...(spec ? { format: format(spec) } : {}),
        ...(pricing.wholeDollars && { subtotalFormat: 'omit-zero-cents' }),
        // The book's front, as it lies on the shelf; the wrap's back comes
        // first and shrinks to a strip.
        ...(shared && seller.picture && spec && cover >= 0
          ? {
            image: seller.picture(
              shared.preview,
              shared.document,
              cover,
              front(spec, manifest.interior.pages),
            ),
          }
          : {}),
        next: `${seller.name} checks every page of your book by hand. ` +
          'Then the printer prints and binds it, and ships it to you.',
        contact: settings.contact,
      }
    },
    authorize: async (order) => {
      if ((order.print_order.preview === true) !== preview) {
        throw new Error(
          'A print order cannot change between preview and live fulfillment',
        )
      }
      let [row] = await graph.query<{ service_quote: { snapshot: string } }>(
        `.entity.eid=${order.print_order.quote}`,
      )
      let quote: Quote = JSON.parse(row.service_quote.snapshot)
      let expected = quote.shippingOptions
        ? quote.subtotal +
          (quote.shippingOptions.find((rate) =>
            rate.id === order.print_order.print.shipping
          )?.cents ?? NaN)
        : quote.total
      if (
        !order.print_paid?.payment || order.print_paid.total !== expected ||
        order.print_paid.currency !== quote.currency ||
        order.print_order.person !== quote.buyer ||
        (order.print_order.manifest.revision !== quote.revision &&
          !await accepted(ports, quote, order.print_order.document))
      ) {
        throw new Error('Print fulfillment lost its paid order entitlement')
      }
      if (!preview && !order.print_submission && !order.print_receipt) {
        let current = await sale(graph, order)
        if (!current) {
          throw new Error('Print fulfillment lost its platform sale')
        }
        if (quote.shippingOptions) checkoutRate(quote, current.order)
        if (!['paid', 'restored'].includes(current.order.status)) {
          await ports.orders.patch(order.entity.eid, {
            print_payment_blocked: { at: now(), reason: current.order.status },
          })
          return false
        }
        if (order.print_payment_blocked) {
          await ports.orders.patch(order.entity.eid, {
            print_payment_blocked: null,
          })
        }
      }
      return true
    },
    review: (order) =>
      preview
        ? Promise.resolve({ verdict: 'approved', decision: 'preview' })
        : review(
          graph,
          order,
          settings.reviewer,
          seller,
          printer,
          ports.pricing,
        ),
    begin: (draft) => {
      if (!settings.font && !(draft.interior && draft.cover)) {
        return unready(env, seller, 'has no font in print_service').then(
          (no) => Promise.reject(no),
        )
      }
      let spec = catalogued(String(draft.product ?? settings.product))
      if (!spec) throw new InputError('Choose a supported print product')
      if (draft.images != null && draft.pages != null) {
        throw new InputError('Give the pages as images or as pages, not both')
      }
      if (draft.images != null) pictureCover(draft)
      return Promise.resolve(
        start(
          spec,
          {
            ...draft,
            ...pictureBook(draft),
            backText: draft.back_text,
            frontBleed: draft.front_bleed,
            font: settings.font,
            colophon: seller.name,
          } as Draft,
        ),
      )
    },
    advance: (state, who) => {
      let source: Binding = {
        fetch: (path, init) => {
          let url = new URL(path, 'https://source.invalid')
          url.searchParams.set('subject', 'customer')
          if (who.person) url.searchParams.set('buyer', who.person)
          if (who.via) url.searchParams.set('via', who.via)
          return env.APP.fetch(url.pathname + url.search, init)
        },
      }
      return advance(
        state,
        documents(
          env.APP,
          source,
          who,
          state.draft.font,
          call,
          outside.clock,
        ),
      )
    },
    issue: async (quote) =>
      (await json<{ quote: Quote }>(seller.name, env.APP, '/pay/quotes', quote))
        .quote,
    close: (id) =>
      preview ? Promise.resolve({ closed: 0, paid: false }) : json(
        seller.name,
        env.APP,
        `/pay/quotes/${encodeURIComponent(id)}/close`,
        {},
      ),
    checkout: async (quote, _who, urls) => {
      if (preview) {
        await graph.apply([{
          entity: { eid: quote.id },
          print_preview_paid: { at: now() },
        }])
        let url = new URL(seller.success(quote.id), seller.base)
        url.searchParams.set('preview', '1')
        return { url: url.href }
      }
      return json<{ url: string }>(seller.name, env.APP, '/pay/checkout', {
        quote: quote.id,
        // The payment endpoint resolves these against the app's public root.
        success: urls?.success ?? seller.success(quote.id),
        cancel: urls?.cancel ?? seller.cancel,
      }).catch(unsold(env, seller))
    },
    payment: async (order) => {
      let [quoted] = await graph.query<
        { service_quote: { snapshot: string }; print_preview_paid?: object }
      >(`.entity.eid=${order.print_order.quote}`)
      let quote: Quote = JSON.parse(quoted.service_quote.snapshot)
      if (quote.shippingOptions) {
        throw new Error(
          'Shared checkout payment must be received with its delivery details',
        )
      }
      if (preview) {
        return quoted.print_preview_paid
          ? {
            checkout: quote.id,
            payment: quote.id,
            total: quote.total,
            currency: quote.currency,
          }
          : undefined
      }
      let paid = await sale(graph, order)
      if (!paid) return undefined
      let o = paid.order
      if (
        o.total_cents !== quote.total || o.currency !== quote.currency ||
        o.buyer !== quote.buyer || o.source !== quote.source ||
        o.document !== quote.document || o.revision !== quote.revision
      ) {
        throw new Error(
          'Platform payment disagrees with the immutable print quote',
        )
      }
      return {
        checkout: o.session,
        payment: o.intent,
        total: o.total_cents,
        currency: o.currency,
      }
    },
    sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
    file: async (blob) => {
      let response = await env.APP.fetch(
        `/pay/artifacts/${encodeURIComponent(blob)}`,
      )
      if (!response.ok) {
        throw new Error('The prepared document file is unavailable')
      }
      let bytes = new Uint8Array(await response.arrayBuffer()),
        chunks: string[] = []
      for (let n = 0; n < bytes.length; n += 32768) {
        chunks.push(String.fromCharCode(...bytes.subarray(n, n + 32768)))
      }
      return {
        base64: btoa(chunks.join('')),
        mime: response.headers.get('content-type') ??
          'application/octet-stream',
      }
    },
    link,
    assets: async (document) => {
      let [interior, cover] = await Promise.all([
        link(document.interior.blob),
        link(document.cover.blob),
      ])
      return { interior: interior.url, cover: cover.url }
    },
    refund: async (order) => {
      if (preview) {
        return {
          id: derivedEid(
            JSON.stringify([`${key(seller)} preview refund`, order.entity.eid]),
          ),
        }
      }
      let paid = await sale(graph, order)
      if (!paid) throw new Error('The print refund lost its platform payment')
      if (paid.order.status === 'refunded') return { id: paid.entity.eid }
      let reference = derivedEid(
        JSON.stringify([`${key(seller)} refund`, order.entity.eid]),
      )
      await json(seller.name, env.APP, '/pay/refunds', {
        request: reference,
        order: paid.entity.eid,
        reason: order.print_refund_taken
          ? 'Refund offer taken'
          : 'Printing cancelled or rejected',
      })
      let result = await json<
        {
          completed?: object
          refund_sent?: { reference: string }
          refund_failed?: object
        }
      >(seller.name, env.APP, `/pay/refunds/${reference}`)
      // A request the provider turns away is retried and never marked failed,
      // so one it has not accepted in an hour counts as refused.
      let taken = order.print_refund_taken?.at
      let refused = !result.refund_sent && taken &&
        Date.parse(now()) - Date.parse(taken) > 3_600_000
      if (result.refund_failed || refused) {
        throw new RefundFailed(
          'The payment provider could not complete the print refund',
        )
      }
      return result.completed && result.refund_sent
        ? { id: result.refund_sent.reference }
        : null
    },
    // A record gives a no-reply address, so it opens no task (./shipment.ts).
    record: (order, { title, body, act }) =>
      letter({
        about: order.entity.eid,
        from: settings.contact,
        to: settings.contact,
        ...!act && { reply: `noreply@${settings.contact.split('@').pop()}` },
        title,
        body,
        send: !preview && !settings.sandbox,
      }),
    report: reporter(env),
  }
  return ports
}
