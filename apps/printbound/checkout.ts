import { products } from '@yaks/print/products'
import { AccessError, InputError } from '@yaks/print/refusal'
import { runtime } from '@yaks/print/runtime'
import { caller } from '@yaks/print/service'
import {
  type CheckoutShipping,
  createCheckout,
  openCheckout,
  type Paid,
  quoteCheckout,
  readCheckout,
  readShipping,
  type SharedCheckout,
  type ShippingLevel,
} from '@yaks/print/shared-checkout'
import type { Address } from '@yaks/print/lulu'
import { store } from '@yaks/store'
import { root } from '@yaks/store/request'
import {
  Button,
  Card,
  Check,
  ErrorNotice,
  Field,
  Form,
  Notice,
} from '@yaks/ui/parts'
import { h } from 'preact'
import { createPreview, previewBook, readPreview } from './preview.ts'
import {
  type BookPage,
  bookPage,
  Preview,
  previewPath,
} from './preview-view.ts'
import { seller } from './request.ts'
import { note } from './site/note.ts'
import { Desk, Slip } from './site/parts.ts'
import type { Environment } from './worker.ts'

let headers = {
  'cache-control': 'private, no-store',
  'referrer-policy': 'same-origin',
  'x-robots-tag': 'noindex, nofollow, noarchive',
}
let path = (id: string) => `checkout?book=${encodeURIComponent(id)}`
let uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

let unavailable = (base: string, request: Request) =>
  html(
    request,
    note(
      base,
      'Checkout link unavailable',
      h(
        'p',
        {},
        'Check the link in your email or contact PrintBound for a new link.',
      ),
      h(Button, { href: 'mailto:hello@printbound.net' }, 'Contact PrintBound'),
    ),
    410,
  )

let html = (request: Request, body: string, status = 200) =>
  new Response(request.method === 'HEAD' ? null : body, {
    status,
    headers: { ...headers, 'content-type': 'text/html; charset=utf-8' },
  })

let cardHead = (title: string) => h(Card.Head, {}, h(Card.Title, {}, title))
let line = (name: string, value: string, mod?: string) =>
  h(Slip.Line, {}, h(Slip.Name, {}, name), h(Slip.Value, { mod }, value))
let money = (cents: number, currency: string) =>
  new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(
    cents / 100,
  )
// A date the printer gave, as the buyer reads one: "Tue, Dec 22".
let day = (iso: string) =>
  new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  })

let edition = (manifest: SharedCheckout['manifest']) => {
  let product = products[manifest.specification.id]
  let binding = product?.binding === 'casewrap' ? 'hardcover' : 'softcover'
  let size = product ? `${product.width / 72} × ${product.height / 72} in` : ''
  return [size, binding, `${manifest.interior.pages} pages`].filter(Boolean)
    .join(' · ')
}

/** What the buy card shows: where the buyer's shipping stands, what they
 * typed when it was refused, and why. */
type Asked = { shipping?: CheckoutShipping; typed?: Address; error?: string }

// The address fields, named as Lulu takes them, each with an example, and
// filled as a browser fills a shipping address.
let fields: [keyof Address, string, Record<string, string>][] = [
  ['name', 'Recipient’s name', {
    placeholder: 'e.g. Maya Chen',
    autocomplete: 'shipping name',
  }],
  ['street1', 'Street address', {
    placeholder: 'e.g. 123 Oak Street',
    autocomplete: 'shipping address-line1',
  }],
  ['street2', 'Apartment or unit', {
    placeholder: 'e.g. Apt 2B',
    autocomplete: 'shipping address-line2',
  }],
  ['city', 'City', {
    placeholder: 'e.g. Kalamazoo',
    autocomplete: 'shipping address-level2',
  }],
  ['state_code', 'State', {
    placeholder: 'e.g. MI',
    autocomplete: 'shipping address-level1',
  }],
  ['postcode', 'ZIP code', {
    placeholder: 'e.g. 49007',
    autocomplete: 'shipping postal-code',
    inputmode: 'numeric',
  }],
  ['phone_number', 'Phone, for the carrier', {
    placeholder: 'e.g. 269-555-0142',
    autocomplete: 'shipping tel',
    type: 'tel',
  }],
]

// The address form; the page's own (`id`) gives its button to the phone's
// bar, and one opened to ship somewhere else keeps its own.
let Where = ({ at, address, id }: {
  at: string
  address?: Address
  id?: string
}) =>
  h(
    Form,
    { method: 'post', action: at, id },
    fields.map(([name, title, props]) =>
      h(
        Form.Field,
        { key: name },
        h(
          Form.Label,
          { for: `to-${name}` },
          name === 'street2'
            ? [title + ' ', h(Form.Optional, {}, '(optional)')]
            : title,
        ),
        h(Field, {
          id: `to-${name}`,
          name,
          value: address?.[name] ?? '',
          required: name !== 'street2',
          placeholder: props.placeholder,
          ...props,
        }),
      )
    ),
    h(
      id ? Desk.Act : Form.Actions,
      { className: 'Form_Actions' },
      h(Button, { mod: 'go', type: 'submit' }, 'Get shipping prices'),
    ),
  )

let To = ({ address: a }: { address: Address }) =>
  h(
    Notice,
    {},
    `Shipping to ${a.name}, ${a.street1}${
      a.street2 ? ', ' + a.street2 : ''
    }, ${a.city}, ${a.state_code} ${a.postcode}`,
  )

let Levels = ({ at, levels, cost }: {
  at: string
  levels: ShippingLevel[]
  cost: (cents: number) => string
}) =>
  h(
    Form,
    { method: 'post', action: at, id: 'levels' },
    h(
      Form.Field,
      { as: 'fieldset' },
      h(Form.Label, { as: 'legend' }, 'Shipping, with estimated delivery'),
      levels.map((l, n) =>
        h(
          Check,
          { key: l.id },
          h(Check.Input, {
            type: 'radio',
            name: 'quote',
            value: l.id,
            checked: n === 0,
            'data-total': cost(l.total),
          }),
          h(
            'span',
            null,
            h('b', null, `${l.shipping.name} · ${cost(l.total)}`),
            ' ',
            h(
              Check.Note,
              null,
              `Estimated delivery ${day(l.arrival.earliest)} to ${
                day(l.arrival.latest)
              }`,
            ),
          ),
        )
      ),
      h(Form.Hint, {}, 'Each price is the total: the book, shipping and tax.'),
    ),
    h(
      Notice,
      {},
      'You pay on the next page, which already has your address. Delivery dates are the printer’s estimates, not a promise.',
    ),
    h(
      Desk.Act,
      { className: 'Form_Actions' },
      h(Button, { mod: 'go', type: 'submit' }, 'Continue to payment'),
    ),
  )

let Shipping = ({ at, asked, cost }: {
  at: string
  asked: Asked
  cost: (cents: number) => string
}) => {
  let { shipping, typed, error } = asked
  let refused = error && h(ErrorNotice, {}, error)
  if (shipping?.levels) {
    let here = `${at}&shipping=${shipping.id}`
    return [
      h(To, { address: shipping.address }),
      refused,
      h(Levels, { at: here, levels: shipping.levels, cost }),
      h(
        'details',
        {},
        h('summary', {}, 'Ship somewhere else'),
        h(Where, { at, address: typed ?? shipping.address }),
      ),
    ]
  }
  if (shipping?.pending) {
    return [
      h(To, { address: shipping.address }),
      h(
        Notice,
        { role: 'status' },
        'Getting shipping prices for this address.',
      ),
      h(Button, { href: `${at}&shipping=${shipping.id}#buy` }, 'Check again'),
    ]
  }
  return [
    h(
      Notice,
      {},
      'Enter the address the book goes to, in the U.S., for its shipping prices and delivery dates.',
    ),
    refused,
    shipping?.failed && h(ErrorNotice, {}, shipping.failed),
    h(Where, { at, address: typed ?? shipping?.address, id: 'where' }),
  ]
}

/** The phone's one way on: the price so far beside what to press next,
 * which sends the form on the page (or, its fields not filled, takes the
 * buyer to them). */
let Bar = ({ book, at, asked }: {
  book: SharedCheckout
  at: string
  asked: Asked
}) => {
  let cost = (cents: number) => money(cents, book.currency)
  let shipping = asked.shipping
  let [first] = shipping?.levels ?? []
  let total = (note: string, value: string) =>
    h(
      Desk.Total,
      {},
      h('small', {}, note),
      h('span', { 'data-bar-total': '' }, value),
    )
  return h(
    Desk.Bar,
    { role: 'region', 'aria-label': 'Price and checkout' },
    first
      ? [
        total('Total with shipping', cost(first.total)),
        h(
          Button,
          { mod: 'go', type: 'submit', form: 'levels' },
          'Continue to payment',
        ),
      ]
      : shipping?.pending
      ? [
        total('Plus shipping', cost(book.subtotal)),
        h(
          Button,
          { mod: 'go', href: `${at}&shipping=${shipping.id}#buy` },
          'Check again',
        ),
      ]
      : [
        total('Plus shipping', cost(book.subtotal)),
        h(
          Button,
          { mod: 'go', type: 'submit', form: 'where' },
          'Get shipping prices',
        ),
      ],
  )
}

// A day `days` after `at`, as the buyer reads one.
let after = (at: string, days: number) =>
  day(new Date(Date.parse(at) + days * 86_400_000).toISOString().slice(0, 10))

// When the printer estimates a paid book arrives: dates once the day it was
// paid is known, else days from it. Always an estimate.
let arrives = ({ estimate: e, at }: Paid) =>
  !e
    ? undefined
    : at
    ? `${after(at, e.minimum)} to ${after(at, e.maximum)}`
    : `${e.minimum} to ${e.maximum} days after payment`

let where = (to: NonNullable<Paid['destination']>) =>
  [
    to.name,
    to.address.line1,
    to.address.line2,
    `${to.address.city}, ${to.address.state ?? ''} ${to.address.postal_code}`,
  ].filter(Boolean).join(', ')

/** A paid link's page leads with this: that the payment went through, what
 * happens to the book next, and the receipt. */
let Received = ({ paid }: { paid?: Paid }) => {
  let when = paid && arrives(paid)
  return h(
    Card,
    { role: 'status' },
    cardHead('Payment received'),
    h(Notice, {}, 'Thank you. Your book is paid for.'),
    h(
      Desk.Steps,
      {},
      h('li', {}, 'PrintBound checks every page of the book by hand.'),
      h('li', {}, 'The printer prints and binds it, then ships it to you.'),
      h(
        'li',
        {},
        when
          ? `Estimated delivery: ${when}. It’s the printer’s estimate, not a promise.`
          : 'We email you when it ships.',
      ),
    ),
    paid && h(
      Slip,
      {},
      line('Paid', money(paid.total, paid.currency), 'total'),
      paid.shipping && line('Shipping', paid.shipping),
      paid.destination && line('Ships to', where(paid.destination)),
    ),
    h(
      Notice,
      {},
      'Questions about your order? Write to hello@printbound.net.',
    ),
  )
}

let Buy = ({ book, at, returned, asked }: {
  book: SharedCheckout
  at: string
  returned: boolean
  asked: Asked
}) => {
  if (book.status === 'refunded') {
    return h(Card, {}, cardHead('Payment refunded'))
  }
  if (book.status === 'paid') return h(Received, { paid: book.paid })
  if (book.status === 'expired') {
    return h(
      Card,
      {},
      cardHead('Checkout expired'),
      h(
        Notice,
        {},
        'Contact PrintBound for an updated checkout link.',
      ),
      h(Button, { href: 'mailto:hello@printbound.net' }, 'Contact PrintBound'),
    )
  }
  if (returned) {
    return h(
      Card,
      {},
      cardHead('Checking your payment'),
      h(
        Notice,
        { role: 'status' },
        'Payment confirmation can take a moment.',
      ),
      h(Button, { href: at + '&returned=1' }, 'Check again'),
    )
  }
  let cost = (cents: number) => money(cents, book.currency)
  return h(
    Card,
    {},
    cardHead('Price and shipping'),
    h(Slip, {}, line('One copy', cost(book.subtotal), 'total')),
    h(Shipping, { at, asked, cost }),
  )
}

let page = (
  frame: BookPage,
  base: string,
  book: SharedCheckout,
  preview: NonNullable<Awaited<ReturnType<typeof readPreview>>>,
  returned: boolean,
  asked: Asked = {},
) => {
  let at = new URL(path(book.id), base).href
  let images = new URL(previewPath(book.preview), base)
  images.searchParams.set('edition', book.document)
  let pages = h(Preview, { document: preview.document, at: images.href })
  let buy = h(Buy, { book, at, returned, asked })
  // Paid, refunded, expired or being confirmed, what the buyer came back to
  // read leads the page, the book below it; else the book leads and its
  // price waits beside it.
  let open = book.status === 'available' && !returned
  return frame(
    `${book.manifest.title} · PrintBound`,
    h(
      Desk,
      { id: 'main', mod: 'book' },
      !open && buy,
      h(
        Desk.Head,
        {},
        h(Desk.Title, {}, book.manifest.title),
        h(Notice, {}, edition(book.manifest)),
      ),
      open
        ? h(
          Desk.Spread,
          { mod: 'book' },
          pages,
          h(
            Desk.Aside,
            { id: 'buy', 'aria-label': 'Price and checkout' },
            buy,
          ),
        )
        : pages,
      open && h(Bar, { book, at, asked }),
    ),
  )
}

let refusal = (error: unknown) => {
  if (error instanceof AccessError || error instanceof InputError) {
    return error.message
  }
  throw error
}

/** A bearer link to the newest shared edition's preview and checkout: the
 * buyer's address is asked here, shipping is priced live for it, and Stripe
 * opens at the level chosen with that address already on it. */
export let checkoutDoor = async (
  request: Request,
  env: Environment,
): Promise<Response> => {
  let params = new URL(request.url).searchParams, home = root(request)
  let id = params.get('book')
  if (!['GET', 'HEAD', 'POST'].includes(request.method)) {
    return new Response(null, { status: 405, headers })
  }
  if (
    request.method === 'POST' && request.headers.get('origin') !== home.origin
  ) {
    return new Response(null, { status: 403, headers })
  }
  if (!id || !uuid.test(id)) return unavailable(home.href, request)
  // The seller's settings, the link and its orders are read at once, beside
  // the page's file (a POST answered with a redirect draws no page), and
  // then the preview with the edition the link sells and the shipping asked.
  let drawn = request.method === 'POST' ? null : bookPage(env.FILES, home.href)
  let graph = store(env.APP)
  let [ports, book] = await Promise.all([
    runtime(env, seller(request)),
    readCheckout({ store: graph, now: () => new Date().toISOString() }, id),
  ])
  if (!book) return unavailable(home.href, request)
  let asked = params.get('shipping')
  let [preview, shipping] = await Promise.all([
    readPreview(graph, book.preview, book.document),
    asked && book.status === 'available'
      ? readShipping(ports, id, asked).catch((error) => {
        refusal(error)
        return undefined
      })
      : undefined,
  ])
  if (
    !preview || preview.document.id !== book.document ||
    preview.document.revision !== book.manifest.revision
  ) {
    return unavailable(home.href, request)
  }
  let show = async (state: Asked, status = 200) =>
    html(
      request,
      await page(
        drawn ?? bookPage(env.FILES, home.href),
        home.href,
        book!,
        preview,
        params.get('returned') === '1',
        state,
      ),
      status,
    )
  let go = (location: string) =>
    new Response(null, { status: 303, headers: { ...headers, location } })
  if (request.method !== 'POST' || book.status !== 'available') {
    return show({ shipping })
  }
  let form = Object.fromEntries(
    [...await request.formData()].flatMap(([key, value]) =>
      typeof value === 'string' ? [[key, value]] : []
    ),
  )
  try {
    if (form.quote) {
      let here = path(id) + (shipping ? `&shipping=${shipping.id}` : '')
      let { url } = await openCheckout(ports, id, caller(request), {
        success: path(id) + '&returned=1',
        cancel: here,
      }, form.quote)
      return go(url)
    }
    let priced = await quoteCheckout(ports, id, form)
    return go(new URL(`${path(id)}&shipping=${priced.id}#buy`, home).href)
  } catch (error) {
    let said = refusal(error)
    book = await readCheckout(ports, id)
    if (!book) return unavailable(home.href, request)
    let typed = form.quote ? undefined : form as unknown as Address
    return show({ shipping, typed, error: said }, 409)
  }
}

/** Prepare a link from a finished studio document and trusted reference quotes. */
export let shareDoor = async (
  request: Request,
  env: Environment,
): Promise<Response> => {
  if (request.method !== 'POST') {
    return new Response(null, { status: 405, headers })
  }
  let who = caller(request), role = request.headers.get('x-yak-role')
  if (
    !who.person || !['owner', 'editor'].includes(role ?? '') ||
    request.headers.has('x-yak-visit')
  ) {
    return new Response(null, { status: 403, headers })
  }
  let args = await request.json().catch(() => null)
  let book = args?.book, doc = args?.document, references = args?.references
  if (
    typeof book !== 'string' || !uuid.test(book) || typeof doc !== 'string' ||
    !Array.isArray(references) ||
    !references.length ||
    !references.every((value) => typeof value === 'string')
  ) {
    throw new InputError(
      'Choose a prepared document and its shipping quote IDs.',
    )
  }
  let db = store(env.APP), record = await previewBook(db, book)
  if (!record || record.book_prepared?.document.id !== doc) {
    throw new InputError('Choose the prepared edition of the studio book.')
  }
  let preview = await createPreview(db, record)
  let { id } = await createCheckout(
    await runtime(env, seller(request)),
    doc,
    references,
    who,
    preview,
  )
  return Response.json({ url: new URL(path(id), root(request)).href }, {
    headers,
  })
}
