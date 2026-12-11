import { products } from '@yaks/print/products'
import { AccessError, InputError } from '@yaks/print/refusal'
import { runtime } from '@yaks/print/runtime'
import { caller } from '@yaks/print/service'
import {
  createCheckout,
  openCheckout,
  readCheckout,
  type SharedCheckout,
} from '@yaks/print/shared-checkout'
import { store } from '@yaks/store'
import { root } from '@yaks/store/request'
import { Button, Card, ErrorNotice, Form, Notice } from '@yaks/ui/parts'
import { h } from 'preact'
import { createPreview, previewBook, readPreview } from './preview.ts'
import { bookPage, Preview, previewPath } from './preview-view.ts'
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

// An estimate's dates as a person reads them: "Dec 23 – 28".
let dates = ({ earliest, latest }: { earliest: string; latest: string }) =>
  new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).formatRange(new Date(earliest), new Date(latest))

let edition = (manifest: SharedCheckout['manifest']) => {
  let product = products[manifest.specification.id]
  let binding = product?.binding === 'casewrap' ? 'hardcover' : 'softcover'
  let size = product ? `${product.width / 72} × ${product.height / 72} in` : ''
  return [size, binding, `${manifest.interior.pages} pages`].filter(Boolean)
    .join(' · ')
}

let Buy = ({ book, at, returned, failed }: {
  book: SharedCheckout
  at: string
  returned: boolean
  failed: boolean
}) => {
  if (book.status === 'refunded') {
    return h(Card, {}, cardHead('Payment refunded'))
  }
  if (book.status === 'paid') {
    return h(
      Card,
      {},
      cardHead('Payment received'),
      h(
        Notice,
        { role: 'status' },
        'Thank you. PrintBound will review the book before it goes to print.',
      ),
    )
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
  let cost = (cents: number) => money(cents, book.currency)
  return h(
    Card,
    {},
    cardHead('Price and shipping'),
    h(
      Slip,
      {},
      line('One copy', cost(book.subtotal), 'total'),
      book.shippingOptions.map((option) =>
        h(
          Slip.Line,
          {},
          h(Slip.Name, {}, option.name),
          h(Slip.Value, {}, cost(option.cents)),
          option.arrival &&
            h(Slip.Note, {}, `Estimated arrival ${dates(option.arrival)}`),
        )
      ),
    ),
    h(
      Notice,
      {},
      'Shipping rates include estimated tax. Choose a shipping option for the lower 48 U.S. states and enter your address on Stripe.',
      book.shippingOptions.some((option) => option.arrival) &&
        ' Arrival dates are Lulu’s estimate for a book paid for today, not a promise.',
    ),
    failed && h(
      ErrorNotice,
      {},
      'We couldn’t open checkout. Try again or contact PrintBound.',
    ),
    h(
      Form,
      { method: 'post', action: at },
      h(
        Form.Actions,
        {},
        h(Button, { mod: 'go', type: 'submit' }, 'Continue to payment'),
      ),
    ),
  )
}

let page = (
  files: Environment['FILES'],
  base: string,
  book: SharedCheckout,
  preview: NonNullable<Awaited<ReturnType<typeof readPreview>>>,
  returned: boolean,
  failed = false,
) => {
  let at = new URL(path(book.id), base).href
  let images = new URL(previewPath(book.preview), base)
  images.searchParams.set('edition', book.document)
  return bookPage(
    files,
    base,
    `${book.manifest.title} · PrintBound`,
    h(
      Desk,
      { id: 'main', mod: 'book' },
      h(
        Desk.Head,
        {},
        h(Desk.Title, {}, book.manifest.title),
        h(Notice, {}, edition(book.manifest)),
      ),
      h(
        Desk.Spread,
        { mod: 'book' },
        h(Preview, { document: preview.document, at: images.href }),
        h(
          Desk.Aside,
          { id: 'buy', 'aria-label': 'Price and checkout' },
          h(Buy, { book, at, returned, failed }),
        ),
      ),
      h(
        Button,
        { href: at + '#buy', mod: 'go', className: 'Desk_Jump' },
        'Price and checkout',
      ),
    ),
  )
}

/** A bearer link to the selected edition's studio preview and checkout. */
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
  let ports = await runtime(env, seller(request))
  let book = await readCheckout(ports, id)
  if (!book) return unavailable(home.href, request)
  let preview = await readPreview(ports.store, book.preview)
  if (
    !preview || preview.document.id !== book.document ||
    preview.document.revision !== book.manifest.revision
  ) {
    return unavailable(home.href, request)
  }
  if (request.method !== 'POST' || book.status !== 'available') {
    return html(
      request,
      await page(
        env.FILES,
        home.href,
        book,
        preview,
        params.get('returned') === '1',
      ),
    )
  }
  try {
    let cancel = path(id)
    let { url } = await openCheckout(ports, id, caller(request), {
      success: cancel + '&returned=1',
      cancel,
    })
    return new Response(null, {
      status: 303,
      headers: { ...headers, location: url },
    })
  } catch (error) {
    if (!(error instanceof AccessError || error instanceof InputError)) {
      throw error
    }
    book = await readCheckout(ports, id)
    return book
      ? html(
        request,
        await page(env.FILES, home.href, book, preview, false, true),
        409,
      )
      : unavailable(home.href, request)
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
