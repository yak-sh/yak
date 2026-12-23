import { catalogued, format } from '@yaks/print/products'
import {
  type CheckoutShipping,
  COPIES,
  type Paid,
  type SharedCheckout,
  type ShippingLevel,
} from '@yaks/print/shared-checkout'
import type { Address } from '@yaks/print/lulu'
import { expected } from '@yaks/print/fulfillment'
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
import type { progress } from './custom.ts'
import { ESTIMATES, extra, money } from './offer.ts'
import type { readPreview } from './preview.ts'
import { previewPath } from './preview-links.ts'
import { type BookPage, Preview } from './preview-view.ts'
import { Desk, Slip } from './site/parts.ts'

let cardHead = (title: string) => h(Card.Head, {}, h(Card.Title, {}, title))
let line = (name: string, value: string, mod?: string) =>
  h(Slip.Line, {}, h(Slip.Name, {}, name), h(Slip.Value, { mod }, value))
// A date the printer gave, as the buyer reads one: "Tue, Dec 22".
let day = (iso: string) =>
  new Date(iso + 'T12:00:00Z').toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  })

let edition = (manifest: SharedCheckout['manifest']) => {
  let product = catalogued(manifest.specification.id)
  return [product && format(product), `${manifest.interior.pages} pages`]
    .filter(Boolean)
    .join(' · ')
}

/** What the buy card shows: where the buyer's shipping stands, what they
 * typed when it was refused, and why. */
export type Asked = {
  shipping?: CheckoutShipping
  typed?: Address
  error?: string
  fixes?: string
}
type Progress = Awaited<ReturnType<typeof progress>>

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

// How many copies, and what each extra one costs: copies in one order
// share one parcel, so they ship for less together.
let Copies = ({ copies, each }: { copies: number; each: string }) =>
  h(
    Form.Field,
    {},
    h(Form.Label, { for: 'to-quantity' }, 'Copies'),
    h(Field, {
      id: 'to-quantity',
      name: 'quantity',
      type: 'number',
      min: 1,
      max: COPIES,
      placeholder: '1',
      value: String(copies),
      required: true,
      inputmode: 'numeric',
      'aria-describedby': 'copies-hint',
    }),
    h(
      Form.Hint,
      { id: 'copies-hint' },
      `Extra copies ${each} each — give them to grandparents. Order them together to share shipping.`,
    ),
  )

// The address form with the number of copies; the page's own (`id`) gives
// its button to the phone's bar, and one opened to ship somewhere else
// keeps its own.
let Where = ({ at, address, id, copies, each }: {
  at: string
  address?: Address
  id?: string
  copies: number
  each: string
}) =>
  h(
    Form,
    { method: 'post', action: at, id },
    h(Copies, { copies, each }),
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

let Levels = ({ at, levels, cost, custom }: {
  custom?: boolean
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
      h(
        Form.Label,
        { as: 'legend' },
        custom ? 'Shipping' : 'Shipping, with estimated delivery',
      ),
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
            !custom && h(
              Check.Note,
              null,
              `Estimated delivery ${day(l.arrival.earliest)} to ${
                day(l.arrival.latest)
              }`,
            ),
          ),
        )
      ),
      h(
        Form.Hint,
        {},
        'Each total includes the books, shipping and any sales tax.',
      ),
    ),
    h(
      Notice,
      {},
      custom
        ? 'You pay on the next page. Your book goes to print after you approve the preview and we check every page.'
        : 'You pay on the next page, which already has your address. Delivery dates are the printer’s estimates, not a promise.',
    ),
    h(
      Desk.Act,
      { className: 'Form_Actions' },
      h(Button, { mod: 'go', type: 'submit' }, 'Continue to payment'),
    ),
  )

let Shipping = ({ at, asked, cost, custom, each, copies }: {
  custom?: boolean
  at: string
  asked: Asked
  cost: (cents: number) => string
  each: string
  copies: number
}) => {
  let { shipping, typed, error } = asked
  let where = { at, each, copies }
  let refused = error && h(ErrorNotice, {}, error)
  if (shipping?.levels) {
    let here = `${at}&shipping=${shipping.id}`
    return [
      h(To, { address: shipping.address }),
      refused,
      h(Levels, { at: here, levels: shipping.levels, cost, custom }),
      h(
        'details',
        {},
        h('summary', {}, 'Ship somewhere else'),
        h(Where, { ...where, address: typed ?? shipping.address }),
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
      custom
        ? 'We ship to the lower 48 states. Enter the delivery address to see shipping and any sales tax.'
        : 'Enter the address the book goes to, in the U.S., for its shipping prices and delivery dates.',
    ),
    refused,
    shipping?.failed && h(ErrorNotice, {}, shipping.failed),
    h(Where, { ...where, address: typed ?? shipping?.address, id: 'where' }),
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
  let subtotal = book.commission
    ? 'Plus shipping and any sales tax'
    : 'Plus shipping'
  let price = cost(
    shipping?.subtotal ?? book.subtotal ??
      extra(book.manifest.specification.id),
  )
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
        total(subtotal, price),
        h(
          Button,
          { mod: 'go', href: `${at}&shipping=${shipping.id}#buy` },
          'Check again',
        ),
      ]
      : [
        total(subtotal, price),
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
let Received = ({ paid, stage, at, each, error }: {
  paid?: Paid
  stage?: Progress
  at: string
  each: string
  error?: string
}) => {
  // The print job's own estimates, once it has them, replace the quote's.
  let dates = paid?.job ? expected(paid.job) : []
  let when = paid && !paid.job?.arrival && arrives(paid)
  return h(
    Card,
    { role: 'status' },
    cardHead('Payment received'),
    h(Notice, {}, 'Thank you. Your book is paid for.'),
    stage
      ? h(
        Notice,
        {},
        stage.approved
          ? 'You approved the preview. A person checks every page before printing.'
          : stage.requested
          ? 'We received your fixes. We’ll email you when the updated preview is ready.'
          : stage.document
          ? 'Read the preview below, then tell us if the book is ready to print.'
          : 'We’re making your book. We’ll email you a private link to preview every page. You can ask for one round of small fixes before you approve the book.',
      )
      : h(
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
      dates.map(([name, days]) => line(name, days)),
    ),
    dates.length > 0 && h(Notice, {}, ESTIMATES),
    error && h(ErrorNotice, {}, error),
    (!stage || stage.approved) && h(More, { at, each }),
    h(
      Notice,
      {},
      'Questions about your order? Write to hello@printbound.net.',
    ),
  )
}

/** More copies of a paid book, each at the extra-copy price. */
let More = ({ at, each }: { at: string; each: string }) =>
  h(
    Form,
    { method: 'post', action: at },
    h(Form.Hidden, { name: 'action', value: 'more' }),
    h(
      Notice,
      {},
      `More copies are ${each} each — give them to grandparents.`,
    ),
    h(
      Form.Actions,
      {},
      h(Button, { type: 'submit', mod: 'go' }, 'Order more copies'),
    ),
  )

let Buy = ({ book, at, returned, asked, stage }: {
  stage?: Progress
  book: SharedCheckout
  at: string
  returned: boolean
  asked: Asked
}) => {
  if (book.status === 'refunded') {
    return h(Card, { title: 'Payment refunded', empty: true })
  }
  let cost = (cents: number) => money(cents, book.currency)
  let each = cost(extra(book.manifest.specification.id))
  if (book.status === 'paid') {
    return h(Received, {
      paid: book.paid,
      stage,
      at,
      each,
      error: asked.error,
    })
  }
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
  let { shipping } = asked, copies = shipping?.quantity ?? 1
  return h(
    Card,
    {},
    cardHead('Price and shipping'),
    h(
      Slip,
      {},
      book.subtotal === undefined ? line('Each copy', each, 'total') : [
        line(
          book.commission ? 'Your book and one copy' : 'First copy',
          cost(book.subtotal),
          'total',
        ),
        line('Each extra copy', each),
      ],
      shipping?.subtotal !== undefined &&
        line(
          `${copies} ${copies === 1 ? 'copy' : 'copies'}`,
          cost(shipping.subtotal),
          'total',
        ),
    ),
    h(Shipping, { at, asked, cost, custom: book.commission, each, copies }),
  )
}

let Included = () =>
  h(
    Card,
    {},
    cardHead('We make your book.'),
    h(
      Desk.Steps,
      {},
      h(
        'li',
        {},
        'We use AI to turn your story idea into a full-color hardcover. You don’t need an AI account.',
      ),
      h(
        'li',
        {},
        'We email you a preview of every page. One round of small fixes is included.',
      ),
      h(
        'li',
        {},
        'Once you approve the preview, a person checks the book before it goes to print.',
      ),
    ),
  )

let Feedback = (
  { stage, asked, at }: { stage: Progress; asked: Asked; at: string },
) => {
  if (!stage.document || stage.requested || stage.approved) {
    return asked.error ? h(ErrorNotice, {}, asked.error) : null
  }
  let choice = (action: string) => [
    h(Form.Hidden, { name: 'document', value: stage.document }),
    h(Form.Hidden, { name: 'action', value: action }),
  ]
  return h(
    Card,
    { id: 'review' },
    cardHead(stage.revised ? 'Review your updated book.' : 'Review your book.'),
    asked.error && h(ErrorNotice, {}, asked.error),
    !stage.revised &&
      h(
        Form,
        { method: 'post', action: at + '#review' },
        choice('fixes'),
        h(
          Form.Field,
          {},
          h(Form.Label, { for: 'fixes' }, 'Small fixes'),
          h(Field, {
            lines: true,
            id: 'fixes',
            name: 'fixes',
            placeholder: 'On page 5, change Mina to Nina.',
            value: asked.fixes,
            required: true,
            maxlength: 2000,
            'aria-describedby': 'fixes-hint',
          }),
          h(
            Form.Hint,
            { id: 'fixes-hint' },
            'One round is included. List all your changes together, with page numbers.',
          ),
        ),
        h(Form.Actions, {}, h(Button, { type: 'submit' }, 'Request fixes')),
      ),
    h(
      Form,
      { method: 'post', action: at },
      choice('approve'),
      h(
        Notice,
        {},
        'Approval is final. A person at PrintBound will check this version before printing.',
      ),
      h(
        Form.Actions,
        {},
        h(Button, { type: 'submit', mod: 'go' }, 'Approve this book'),
      ),
    ),
  )
}

export let page = (frame: BookPage, {
  base,
  book,
  preview,
  stage,
  at,
  returned,
  asked,
}: {
  base: string
  book: SharedCheckout
  preview: Awaited<ReturnType<typeof readPreview>>
  stage?: Progress
  at: string
  returned: boolean
  asked: Asked
}) => {
  let pages = preview && h(Preview, {
    document: preview.document,
    at:
      new URL(previewPath(preview.id) + '&edition=' + preview.document.id, base)
        .href,
  })
  let title = preview?.title ?? book.manifest.title
  let buy = h(Buy, { book, at, returned, asked, stage })
  // Paid, refunded, expired or being confirmed, what the buyer came back to
  // read leads the page, the book below it; else the book leads and its
  // price waits beside it.
  let open = book.status === 'available' && !returned
  return frame(
    `${title} · PrintBound`,
    h(
      Desk,
      { id: 'main', mod: 'book' },
      !open && buy,
      h(
        Desk.Head,
        {},
        h(Desk.Title, {}, title),
        h(Notice, {}, edition(book.manifest)),
      ),
      open
        ? h(
          Desk.Spread,
          { mod: book.commission ? undefined : 'book' },
          pages ?? h(Included, {}),
          h(
            Desk.Aside,
            { id: 'buy', 'aria-label': 'Price and checkout' },
            buy,
          ),
        )
        : pages,
      stage && h(Feedback, { stage, asked, at }),
      open && h(Bar, { book, at, asked }),
    ),
  )
}
