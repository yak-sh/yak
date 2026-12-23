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
  More,
  Notice,
  Select,
} from '@yaks/ui/parts'
import { Desk, Proof, Slip } from './site/parts.ts'
import { expected, said, settled } from '@yaks/print/fulfillment'
import { previewPath, seen } from './preview-links.ts'
import { ESTIMATES, extra, money } from './offer.ts'
import { menus } from './menus.ts'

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
  dispatch?: Level['arrival']
  arrival?: Level['arrival']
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
    format?: Record<string, string> | null
  }
  /** What it prints as and about what it costs (./edition.ts). */
  book_priced?: {
    format: string
    price: number
    extra: number
    from: boolean
  }
  book_prepared?: {
    document?: {
      id: string
      pages: Leaf[]
      interior: File
      cover: File
      specification?: Trim
    }
  }
  book_preview?: { key: string; document: string }
  book_quote?: { quote?: Quoted }
  book_quoting?: { request: string }
  book_receipt?: { receipt?: Ordered }
}

type Heard = (event: Event) => void

/** What the desk does when a sheet is typed in, sent or pressed. */
export type Does = Record<
  | 'typed'
  | 'keep'
  | 'formatted'
  | 'prepare'
  | 'sharePreview'
  | 'copyPreview'
  | 'revokePreview'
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
  'Made something with an AI? Paste in its words for a paperback, or upload a finished PDF for a hardcover. You see every page and the price before you pay.'
let begin = () =>
  h(
    Button,
    { href: 'studio/new', 'data-route': '', mod: 'go' },
    'Start a book',
  )
let stands = (row: Row) =>
  row.book_receipt
    ? 'Ordered'
    : row.book_prepared
    ? 'Pages ready to check'
    : 'Draft'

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
        }. Press Preview my book to see every page as it will print.`
        : 'Already have a finished book? Upload its PDF and we print it as a hardcover. Its first page is the front cover unless you add a separate one.',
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

// What the book prints as and about what it costs: the usual book first,
// and every part its author may choose instead folded under one line.
let Format = ({ book, on }: { book: Row | null; on: Does }) => {
  let p = book?.book_priced
  let chosen = book?.book_source?.format ?? {}
  return h(
    Form.Field,
    { as: 'fieldset' },
    h(Form.Label, { as: 'legend' }, 'Your book'),
    h(
      Form.Hint,
      {},
      p
        ? `${p.format[0].toUpperCase()}${p.format.slice(1)}: ${
          p.from ? 'from ' : 'about '
        }${money(p.price)}, and ${money(p.extra)} each extra copy. ${
          p.from ? 'The price follows your page count; y' : 'Y'
        }ou see the exact price with shipping before you pay.`
        : 'Words print as a 6 × 9 paperback, and a finished PDF as a hardcover, unless you choose otherwise.',
    ),
    h(
      More,
      { open: Object.keys(chosen).length > 0 },
      h(More.Summary, {}, 'More options: binding, size, ink, paper, cover'),
      h(
        More.Body,
        {},
        menus.map(({ part, name, values }) =>
          h(
            Form.Field,
            { key: part },
            h(Form.Label, { for: `book-${part}` }, name),
            h(
              Select,
              { id: `book-${part}`, name: part, onChange: on.formatted },
              h('option', { value: '', selected: !chosen[part] }, 'Usual'),
              values.map(([value, words]) =>
                h(
                  'option',
                  { key: value, value, selected: chosen[part] === value },
                  words,
                )
              ),
            ),
          )
        ),
        h(
          Form.Hint,
          {},
          'Leave a part on Usual and it stays as close to the usual book as the others allow.',
        ),
      ),
    ),
  )
}

// The book's words, saved as they are typed.
let Source = ({ book, on }: { book: Row | null; on: Does }) => {
  let s = book?.book_source ?? {}, words = !s.pdf_name
  return h(
    Card,
    {},
    h(Upload, { book, on }),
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
      words && field('book', 'markdown', 'Your words', {
        lines: true,
        value: s.markdown,
        placeholder: 'Paste a chat or your story, or start typing…',
      }, Desk.Words),
      words && field('book', 'dedication', optional('Dedication'), {
        value: s.dedication,
        placeholder: 'e.g. For everyone who helped me write this',
      }),
      words && h(
        Form.Hint,
        {},
        'Your draft saves as you type. Headings, lists, bold and italics keep their look in the book.',
      ),
      h(Format, { book, on }),
      h(
        Form.Actions,
        {},
        h(Button, { type: 'submit' }, 'Save draft'),
        h(
          Button,
          { type: 'button', mod: 'go', onClick: on.prepare },
          'Preview my book',
        ),
      ),
    ),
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
      `Prints at ${inches(spec.width)} × ${inches(spec.height)} inches.`,
      soft.length
        ? ` The pictures on page${soft.length > 1 ? 's' : ''} ${
          soft.join(', ')
        } are under ${spec.dpi} dpi, so they may print a little blurry.`
        : '',
    ),
  )
}

let pdf = (href: string, words: string) =>
  h(Button, { href, target: '_blank', rel: 'noopener' }, words)

let SharePreview = ({ book, on }: { book: Row | null; on: Does }) => {
  let shared = book?.book_preview, document = book?.book_prepared?.document
  if (!shared && !document) return null
  return h(
    Proof.Files,
    {},
    shared?.key && [
      h(Button, {
        href: previewPath(shared.key),
        target: '_blank',
        rel: 'noopener noreferrer',
      }, 'Open shared preview'),
      h(
        Button,
        { type: 'button', onClick: on.copyPreview },
        'Copy preview link',
      ),
      h(
        Button,
        { type: 'button', onClick: on.revokePreview },
        'Revoke preview link',
      ),
    ],
    document && shared?.document !== document.id &&
      h(
        Button,
        { type: 'button', onClick: on.sharePreview },
        shared?.key ? 'Update preview link' : 'Create preview link',
      ),
  )
}

// The composed pages to check, once the book is prepared.
let Review = ({ book, on }: { book: Row | null; on: Does }) => {
  let doc = book?.book_prepared?.document, id = book?.entity.eid ?? ''
  if (!doc) {
    return h(
      Card,
      {},
      head('Your preview'),
      prose(
        'Press Preview my book to see every page as it will print. You check them before you get a price.',
      ),
      h(SharePreview, { book, on }),
    )
  }
  return h(
    Card,
    {},
    head('Check every page'),
    prose(
      'This is your book as it will print. Look over every page before you order.',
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
              alt: seen(page),
            }),
            h(Proof.Caption, {}, seen(page)),
          )
        ),
      ),
      h(
        Proof.Files,
        {},
        pdf(file(id, doc.interior.blob), 'Open the pages (PDF)'),
        pdf(file(id, doc.cover.blob), 'Open the cover (PDF)'),
      ),
      h(SharePreview, { book, on }),
    ),
  )
}

// Where the book is sent, and how many.
let Destination = ({ on }: { on: Does }) =>
  h(
    Card,
    {},
    head('Where should we send it?'),
    h(
      Form,
      { 'data-destination': '', onSubmit: on.quote },
      field('to', 'name', 'Recipient’s name', {
        placeholder: 'e.g. Maya Chen',
      }),
      field('to', 'street1', 'Street address', {
        placeholder: 'e.g. 123 Oak Street',
      }),
      field('to', 'street2', optional('Apartment or unit'), {
        placeholder: 'e.g. Apt 2B',
      }),
      field('to', 'city', 'City', { placeholder: 'e.g. Kalamazoo' }),
      field('to', 'state_code', 'State', { placeholder: 'e.g. MI' }),
      field('to', 'postcode', 'ZIP code', { placeholder: 'e.g. 49007' }),
      field('to', 'country_code', 'Country', {
        value: 'US',
        placeholder: 'e.g. US',
      }),
      field('to', 'phone_number', 'Phone, for the carrier', {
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
        Form.Hint,
        {},
        `Each extra copy costs much less: from ${
          money(extra('hardcover'))
        } for a hardcover or ${
          money(extra('text'))
        } for a paperback. Copies in one order share shipping.`,
      ),
      h(
        Form.Actions,
        {},
        h(Button, { type: 'submit', mod: 'go' }, 'Get the price'),
      ),
    ),
  )

// What printing and sending it comes to at each way Lulu ships it, and the
// press that buys the one chosen.
let Quote = ({ quote: q, on }: { quote: Quoted; on: Does }) =>
  h(
    Card,
    {},
    head(q.preview ? 'Your price (simulated)' : 'Your price'),
    h(
      Form,
      { 'data-level': '', onSubmit: on.purchase },
      h(
        Form.Field,
        { as: 'fieldset' },
        h(
          Form.Label,
          { as: 'legend' },
          'Shipping, with estimated delivery',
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
              h(
                'b',
                null,
                `${l.shipping.name} · ${money(l.total, q.currency)}`,
              ),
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
        h(
          Form.Hint,
          {},
          'Each price is the total: the book, shipping and any sales tax.',
        ),
      ),
      h(
        Slip,
        {},
        line('Price good until', new Date(q.expires).toLocaleString()),
      ),
      prose(
        'You pay on the next page. A person checks your book before it prints. Delivery dates are estimates, not a promise.',
      ),
      h(
        Form.Actions,
        {},
        h(
          Button,
          { type: 'submit', mod: 'go' },
          q.preview ? 'Simulate the purchase' : 'Continue to payment',
        ),
      ),
    ),
  )

// The order once bought: how it stands, and what can still be done about it.
let Receipt = ({ receipt: r, on }: { receipt: Ordered; on: Does }) => {
  let dates = expected(r)
  return h(
    Card,
    {},
    head(r.preview ? 'Your order (simulated)' : 'Your order'),
    h(
      Slip,
      {},
      line('Status', said(r.status)),
      dates.map(([name, days]) => line(name, days)),
    ),
    dates.length > 0 && h(Notice, {}, ESTIMATES),
    h(
      Card.Actions,
      {},
      (r.tracking ?? []).map((href) => h(Button, { href }, 'Track shipment')),
      h(Button, { type: 'button', onClick: on.progress }, 'Check again'),
      !settled(r.status) && h(
        Button,
        { type: 'button', mod: 'danger', onClick: on.cancel },
        'Cancel order',
      ),
      r.checkout &&
        h(Button, { href: r.checkout, mod: 'go' }, 'Go to payment'),
    ),
  )
}

/** The line the desk says back, a refusal in the negative. The line is there
 * whether or not anything is said, so what comes to be said in it is heard. */
export let Said: FunctionComponent<
  { text: string; bad: boolean; sendBook: boolean }
> = (
  { text, bad, sendBook },
) =>
  h(
    Desk.Said,
    {},
    h(
      Notice,
      { role: 'status', 'aria-live': 'polite', mod: bad && 'negative' },
      text || null,
      sendBook &&
        [
          ' ',
          h(
            'a',
            { href: 'send-your-book' },
            'Send us your PDF for a hand check.',
          ),
        ],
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
      h(Desk.Back, { href: 'studio', 'data-route': '' }, '← Your books'),
      h(Desk.Title, {}, book ? book.doc.title : 'Make a book'),
    ),
    h(Desk.Spread, {}, h(Source, { book, on }), h(Review, { book, on })),
    book?.book_prepared?.document && h(
      Desk.Spread,
      {},
      h(Destination, { on }),
      h(
        Desk.Column,
        {},
        book.book_quoting && !quote &&
          prose('Getting the price and shipping options…'),
        quote && h(Quote, { quote, on }),
        receipt && h(Receipt, { receipt, on }),
      ),
    ),
  ]
}
