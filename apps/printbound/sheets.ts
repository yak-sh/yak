/** What the studio's desk draws: the shelf of saved books, and one book's
 * sheets, its words beside its proof and where it goes beside what that
 * costs. Each is paint over the rows the desk was answered with; what a
 * press or a typed word does is the desk's (`Does`, ./desk.ts).
 *
 * @module
 */

import { type ComponentChildren, type FunctionComponent, h } from 'preact'
import {
  Body,
  Button,
  Card,
  Cards,
  Check,
  Empty,
  Field,
  type FieldProps,
  Form,
  Notice,
} from '@yaks/ui/parts'
import { Desk, Proof, Slip } from './site/parts.ts'

type File = { blob: string }
type Leaf = File & {
  role: string
  number: number
  blank?: boolean
  images?: { dpi: number }[]
}
type Trim = { width: number; height: number; dpi: number }
type Level = {
  shipping: { id: string; name: string }
  total: number
  arrival: { earliest: string; latest: string }
}
type Quoted = {
  preview?: boolean
  currency: string
  levels?: Level[]
  expires: string
}
type Ordered = {
  preview?: boolean
  status: string
  checkout?: string
  tracking?: string[]
}

/** A saved book, as the studio's door answers it. */
export type Row = {
  entity: { eid: string }
  doc: { title: string }
  book_source?: {
    author?: string
    markdown?: string
    dedication?: string
    pdf_name?: string
    cover_name?: string
  }
  book_prepared?: {
    document?: {
      pages: Leaf[]
      interior: File
      cover: File
      specification?: Trim
    }
  }
  book_quote?: { quote?: Quoted }
  book_quoting?: { request: string }
  book_receipt?: { receipt?: Ordered }
}

type Heard = (event: Event) => void

/** What the desk does when a sheet is typed in, sent or pressed. */
export type Does = Record<
  | 'typed'
  | 'keep'
  | 'prepare'
  | 'upload'
  | 'quote'
  | 'purchase'
  | 'progress'
  | 'cancel',
  Heard
>

let prose = (text: string) => h(Body, {}, h(Body.Paragraph, {}, text))
let head = (title: string) => h(Card.Head, {}, h(Card.Title, {}, title))
let optional = (title: string) => [
  title + ' ',
  h(Form.Optional, {}, '(optional)'),
]

// One field of a form: its label over its control, named as the door reads it.
let field = (
  form: string,
  name: string,
  title: ComponentChildren,
  props: FieldProps,
  Control = Field,
) =>
  h(
    Form.Field,
    {},
    h(Form.Label, { for: `${form}-${name}` }, title),
    h(Control, { id: `${form}-${name}`, name, ...props }),
  )

let file = (id: string, blob: string) =>
  './studio/file?id=' + encodeURIComponent(id) + '&blob=' +
  encodeURIComponent(blob)

let money = (q: Quoted, cents: number) =>
  new Intl.NumberFormat(undefined, { style: 'currency', currency: q.currency })
    .format(cents / 100)

// A date Lulu gave, as the buyer reads one: "Tue, Dec 22".
let day = (iso: string) =>
  new Date(iso + 'T12:00:00Z').toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  })

let line = (name: string, value: ComponentChildren, mod?: string) =>
  h(Slip.Line, {}, h(Slip.Name, {}, name), h(Slip.Value, { mod }, value))

let LEDE =
  'Save the words you want to keep. Review a finished book before paying for print.'
let begin = () =>
  h(
    Button,
    { href: 'studio/new', 'data-route': '', mod: 'go' },
    'Start a book',
  )
let stands = (row: Row) =>
  row.book_receipt
    ? 'Print order saved'
    : row.book_prepared
    ? 'Ready to review'
    : 'Saved draft'

/** The shelf: every saved book, and where a new one starts. */
export let Shelf: FunctionComponent<{ rows: Row[] }> = ({ rows }) => [
  h(
    Desk.Head,
    {},
    h(Desk.Title, {}, 'Your books'),
    rows.length ? [prose(LEDE), begin()] : null,
  ),
  rows.length
    ? h(
      Cards,
      {},
      rows.map((row) =>
        h(
          Card,
          {
            key: row.entity.eid,
            href: 'studio/book/' + row.entity.eid,
            'data-route': '',
          },
          h(Card.Title, {}, row.doc.title),
          h(Card.Sub, {}, stands(row)),
        )
      ),
    )
    : h(Empty, {}, h('p', {}, LEDE), begin()),
]

// A finished book, uploaded whole: its PDF, and its front cover if the PDF's
// first page is not.
let Upload = ({ book, on }: { book: Row | null; on: Does }) => {
  let s = book?.book_source ?? {}
  return h(
    Form,
    { 'data-upload': '' },
    h(
      Form.Hint,
      {},
      s.pdf_name
        ? `Your book: ${s.pdf_name}${
          s.cover_name ? `, with the cover ${s.cover_name}` : ''
        }. Prepare it to see every page as a hardcover.`
        : 'Already finished your book? Upload its PDF and we print it as a hardcover. Its first page becomes the front cover unless you add one.',
    ),
    field(
      'upload',
      'pdf',
      s.pdf_name ? 'Replace your book’s PDF' : 'Your finished book (PDF)',
      { type: 'file', accept: 'application/pdf', onChange: on.upload },
    ),
    s.pdf_name && field(
      'upload',
      'cover',
      optional(s.cover_name ? 'Replace the front cover' : 'Front cover'),
      {
        type: 'file',
        accept: 'application/pdf,image/png,image/jpeg',
        onChange: on.upload,
      },
    ),
  )
}

// The book's words, saved as they are typed.
let Source = ({ book, on }: { book: Row | null; on: Does }) => {
  let s = book?.book_source ?? {}, words = !s.pdf_name
  return h(
    Card,
    {},
    h(
      Form,
      { 'data-source': '', onInput: on.typed, onSubmit: on.keep },
      field('book', 'title', 'Book title', {
        value: book?.doc.title,
        placeholder: 'e.g. The Long Way Home',
      }),
      words && field('book', 'author', optional('Author'), {
        value: s.author,
        placeholder: 'e.g. Maya Chen',
      }),
      words && field('book', 'markdown', 'Your conversation or Markdown', {
        lines: true,
        value: s.markdown,
        placeholder: 'Paste a conversation or write your text…',
      }, Desk.Words),
      words && field('book', 'dedication', optional('Dedication'), {
        value: s.dedication,
        placeholder: 'e.g. For everyone who helped me write this',
      }),
      words && h(
        Form.Hint,
        {},
        'Your draft is saved as you edit. Headings, paragraphs, lists and emphasis become the book’s typography.',
      ),
      h(
        Form.Actions,
        {},
        h(Button, { type: 'submit' }, 'Save draft'),
        h(
          Button,
          { type: 'button', mod: 'go', onClick: on.prepare },
          'Prepare book',
        ),
      ),
    ),
    h(Upload, { book, on }),
  )
}

let inches = (pt: number) => +(pt / 72).toFixed(2)
// The trim it prints at, and any pages whose pictures fall short of it.
let Checks = (
  { doc }: { doc: NonNullable<Row['book_prepared']>['document'] },
) => {
  let spec = doc?.specification
  if (!spec) return null
  let soft = doc!.pages.filter((page) =>
    page.role == 'interior' && !page.blank &&
    page.images?.some((image) => image.dpi + .1 < spec.dpi)
  ).map((page) => page.number)
  return h(
    Body,
    {},
    h(
      Body.Paragraph,
      {},
      `Printed ${inches(spec.width)} × ${inches(spec.height)} in.`,
      soft.length
        ? ` The pictures on page${soft.length > 1 ? 's' : ''} ${
          soft.join(', ')
        } are under ${spec.dpi} dpi, so they may print a little soft.`
        : '',
    ),
  )
}

let pdf = (href: string, words: string) =>
  h(Button, { href, target: '_blank', rel: 'noopener' }, words)

// The composed pages to check, once the book is prepared.
let Review = ({ book }: { book: Row | null }) => {
  let doc = book?.book_prepared?.document, id = book?.entity.eid ?? ''
  if (!doc) {
    return h(
      Card,
      {},
      head('Your final document'),
      prose(
        'Save your text, then prepare your book. You can review the complete document before requesting a destination quote.',
      ),
    )
  }
  return h(
    Card,
    {},
    head('Review your print document'),
    prose(
      'These are the composed pages PrintBound will print. Check every page before checkout.',
    ),
    h(Checks, { doc }),
    h(
      Proof,
      {},
      h(
        Proof.Pages,
        {},
        doc.pages.map((page) =>
          h(
            Proof.Page,
            {},
            h(Proof.Image, {
              src: file(id, page.blob),
              alt: `${page.role} ${page.number}`,
            }),
            h(Proof.Caption, {}, `${page.role} · page ${page.number}`),
          )
        ),
      ),
      h(
        Proof.Files,
        {},
        pdf(file(id, doc.interior.blob), 'Open interior PDF'),
        pdf(file(id, doc.cover.blob), 'Open cover PDF'),
      ),
    ),
  )
}

// How an order stands, in the buyer's words where the provider's are terse.
let STATUS: Record<string, string> = {
  payment_pending: 'Waiting for payment',
  awaiting_review: 'Paid. We are checking your files before they print.',
  approved: 'Checked and on its way to the printer',
}

// Where the book is sent, and how many.
let Destination = ({ on }: { on: Does }) =>
  h(
    Card,
    {},
    head('Where should it go?'),
    h(
      Form,
      { 'data-destination': '', onSubmit: on.quote },
      field('to', 'name', 'Recipient name', { placeholder: 'e.g. Maya Chen' }),
      field('to', 'street1', 'Street address', {
        placeholder: 'e.g. 123 Oak Street',
      }),
      field('to', 'street2', optional('Apartment or unit'), {
        placeholder: 'e.g. Apt 2B',
      }),
      field('to', 'city', 'City', { placeholder: 'e.g. Kalamazoo' }),
      field('to', 'state_code', 'State or region', { placeholder: 'e.g. MI' }),
      field('to', 'postcode', 'Postal code', { placeholder: 'e.g. 49007' }),
      field('to', 'country_code', 'Country code', {
        value: 'US',
        placeholder: 'e.g. US',
      }),
      field('to', 'phone_number', 'Delivery phone', {
        placeholder: '269-555-0142',
      }),
      field('to', 'quantity', 'Copies', {
        type: 'number',
        placeholder: 'e.g. 1',
        min: 1,
        max: 100,
        value: 1,
      }),
      h(
        Form.Actions,
        {},
        h(Button, { type: 'submit', mod: 'go' }, 'Get destination quote'),
      ),
    ),
  )

// What printing and sending it comes to at each way Lulu ships it, and the
// press that buys the one chosen.
let Quote = ({ quote: q, on }: { quote: Quoted; on: Does }) =>
  h(
    Card,
    {},
    head(q.preview ? 'Simulated PrintBound quote' : 'Your PrintBound quote'),
    h(
      Form,
      { 'data-level': '', onSubmit: on.purchase },
      h(
        Form.Field,
        { as: 'fieldset' },
        h(
          Form.Label,
          { as: 'legend' },
          'Shipping, with Lulu’s delivery estimate',
        ),
        (q.levels ?? []).map((l, n) =>
          h(
            Check,
            { key: l.shipping.id },
            h(Check.Input, {
              type: 'radio',
              name: 'shipping',
              value: l.shipping.id,
              defaultChecked: !n,
            }),
            h(
              'span',
              null,
              h('b', null, `${l.shipping.name} · ${money(q, l.total)}`),
              ' ',
              h(
                Check.Note,
                null,
                `Lulu estimates ${day(l.arrival.earliest)} to ${
                  day(l.arrival.latest)
                }`,
              ),
            ),
          )
        ),
        h(
          Form.Hint,
          {},
          'Each price is the whole order: printing, shipping and tax.',
        ),
      ),
      h(
        Slip,
        {},
        line('Seller', 'PrintBound'),
        line('Valid until', new Date(q.expires).toLocaleString()),
      ),
      prose(
        'Payment is made to PrintBound once. Your selected document stays attached to this quote. When it arrives is up to Lulu and the carrier, so we don’t promise a date.',
      ),
      h(
        Form.Actions,
        {},
        h(
          Button,
          { type: 'submit', mod: 'go' },
          q.preview
            ? 'Simulate print purchase'
            : 'Continue to PrintBound checkout',
        ),
      ),
    ),
  )

// The order once bought: how it stands, and what can still be done about it.
let Receipt = ({ receipt: r, on }: { receipt: Ordered; on: Does }) =>
  h(
    Card,
    {},
    head(r.preview ? 'Simulated print order' : 'Your print order'),
    h(
      Slip,
      {},
      line('Seller', 'PrintBound'),
      line(
        r.preview ? 'Simulated progress' : 'Progress',
        STATUS[r.status] ?? r.status,
      ),
    ),
    h(
      Card.Actions,
      {},
      (r.tracking ?? []).map((href) => h(Button, { href }, 'Track shipment')),
      h(Button, { type: 'button', onClick: on.progress }, 'Refresh progress'),
      h(
        Button,
        { type: 'button', mod: 'danger', onClick: on.cancel },
        'Request cancellation',
      ),
      r.checkout &&
        h(Button, { href: r.checkout, mod: 'go' }, 'Open secure checkout'),
    ),
  )

/** The line the desk says back, a refusal in the negative. The line is there
 * whether or not anything is said, so what comes to be said in it is heard. */
export let Said: FunctionComponent<{ text: string; bad: boolean }> = (
  { text, bad },
) =>
  h(
    Desk.Said,
    {},
    h(
      Notice,
      { role: 'status', 'aria-live': 'polite', mod: bad && 'negative' },
      text || null,
    ),
  )

/** A book on the desk: its words beside its proof, and, once it is prepared,
 * where it goes beside its quote and its order. */
export let Book: FunctionComponent<{ book: Row | null; on: Does }> = (
  { book, on },
) => {
  let quote = book?.book_quote?.quote, receipt = book?.book_receipt?.receipt
  return [
    h(
      Desk.Head,
      {},
      h(Desk.Back, { href: 'studio', 'data-route': '' }, '← Your shelf'),
      h(Desk.Title, {}, book ? book.doc.title : 'Make a book'),
    ),
    h(Desk.Spread, {}, h(Source, { book, on }), h(Review, { book })),
    book?.book_prepared?.document && h(
      Desk.Spread,
      {},
      h(Destination, { on }),
      h(
        Desk.Column,
        {},
        book.book_quoting && !quote &&
          prose('Asking Lulu for the price and its delivery estimate…'),
        quote && h(Quote, { quote, on }),
        receipt && h(Receipt, { receipt, on }),
      ),
    ),
  ]
}
