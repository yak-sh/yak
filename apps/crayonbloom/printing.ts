import { sha256 } from '@yaks/graph'
import { caller, commands } from '@yaks/print/service'
import {
  type Environment,
  runtime as ports,
  type Seller,
} from '@yaks/print/runtime'
import { AccessError, InputError } from '@yaks/print/refusal'
import { DocumentInputError } from '@yaks/print/document'
import { type Binding, json, Refusal, type Store, was } from '@yaks/store'
import {
  type Book,
  complete,
  fingerprint,
  ordered,
  type Page,
} from './model.ts'
import type { drawings } from './drawings.ts'
import { finishPhotos } from './photos.ts'
import { approved } from './approval.ts'
import { checkoutBy } from './quote.ts'
import { first, pricing } from './offer.ts'

/** One print command (@yaks/print/service) run for the parent this worker
 * serves: `prepare`, `document_status`, `quote`, `purchase`, `order_status`,
 * `cancel` or `document_file`. */
export type Printer = (
  name: string,
  args: Record<string, unknown>,
) => Promise<Record<string, unknown>>

/** CrayonBloom as the seller of a book's print: checkout returns the parent
 * to that book, paid or not. */
export let seller = (base: URL, book: string): Seller => ({
  name: 'CrayonBloom',
  base,
  success: () => book ? `studio/book/${book}` : 'studio',
  cancel: book ? `studio/book/${book}` : 'studio',
  pricing,
  editionPricing: (manifest, draft) => ({
    ...pricing,
    paperback: first(
      draft?.pages?.filter((page) => page.kind === 'image').length ??
        manifest.interior.pages,
    ),
  }),
})

/** The print commands, run in this app's own store with its own Lulu
 * connection; a refusal of the parent's input is said to them on the card. */
export let printer = (
  env: Environment,
  request: Request,
  seller: Seller,
): Printer =>
async (name, args) => {
  try {
    return await commands(await ports(env, seller))(
      name,
      args,
      caller(request),
    )
  } catch (error) {
    if (error instanceof InputError || error instanceof DocumentInputError) {
      throw new Refusal(error.message, 400)
    }
    if (error instanceof AccessError) throw new Refusal(error.message, 403)
    throw error
  }
}
export let edition = (book: Book, pages: Page[]) =>
  sha256(
    JSON.stringify([
      book.doc.title,
      book.coloring_book.dedication,
      ordered(pages).map((
        p,
      ) => [
        p.entity.eid,
        p.artwork?.hash,
        fingerprint(book, p),
        p.coloring_page.caption,
      ]),
    ]),
  )
export let printing = (
  db: Store,
  app: Binding,
  service: (book: Book) => Printer,
  cover: ReturnType<typeof drawings>['cover'],
) => {
  let links = async (blobs: string[]) => {
    let answer = await json<{ links: { artifact: string; url: string }[] }>(
      await app.fetch('/pay/artifacts/links', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ artifacts: [...new Set(blobs)] }),
      }),
    )
    let indexed = new Map(
      answer.links.map((link) => [link.artifact, link.url]),
    )
    return (blob: string) => {
      let url = indexed.get(blob)
      if (!url) {
        throw new Error(
          'A selected artwork link was missing from the signed batch.',
        )
      }
      return url
    }
  }
  let reviewable = (document: Record<string, unknown>) => {
    if (document.error) throw new Refusal(String(document.error))
    if (
      !document.revision || !Array.isArray(document.pages) ||
      !document.pages.length || !document.interior || !document.cover
    ) {
      throw new Error('Preparation returned no reviewable document.')
    }
  }
  let prepare = async (book: Book, pages: Page[], resume = false) => {
    if (!complete(book, pages)) {
      throw new Refusal(
        'Finish drawing every selected page before preparing your print document.',
      )
    }
    let pending = book.book_print_preparation
    let selected = ordered(pages), source = edition(book, pages)
    let wrap = await cover(book, selected, resume)
    if (!wrap) {
      if (pending?.source !== source || pending.document) {
        await db.apply([{
          entity: book.entity,
          book_print_preparation: { source, document: null },
          book_print_quote: null,
          $was: was(book, ['doc', 'coloring_book']),
        }])
      }
      return { pending: true }
    }
    let link = await links([
        wrap,
        ...selected.map((page) => page.artwork!.blob),
      ]),
      assets = []
    for (let page of selected) {
      assets.push({
        blob: link(page.artwork!.blob),
        caption: page.coloring_page.caption,
        kind: page.coloring_page.activity ? 'puzzle' : 'image',
      })
    }
    let document = await service(book)('prepare', {
      ...(pending?.source === source && pending.document
        ? { document: pending.document }
        : {}),
      title: book.doc.title,
      dedication: book.coloring_book.dedication,
      pages: assets,
      wrap: link(wrap),
      product: 'coloring',
    })
    if (document.error) throw new Refusal(String(document.error))
    if (document.pending) {
      await db.apply([{
        entity: book.entity,
        book_print_preparation: {
          source,
          document: document.id,
        },
        book_print_quote: null,
        $was: was(book, ['doc', 'coloring_book']),
      }])
      return document
    }
    reviewable(document)
    await db.apply([{
      entity: book.entity,
      book_print_preparation: null,
      book_print_review: {
        document: { ...document, source },
        revision: String(document.id),
      },
      book_print_quote: null,
      $was: was(book, ['doc', 'coloring_book']),
    }])
    return document
  }
  let document = (book: Book, pages: Page[]) => {
    if (!complete(book, pages)) {
      throw new Refusal(
        'Finish drawing the selected edition before requesting a print quote.',
      )
    }
    let doc = book.book_print_review?.document
    if (!doc || doc.source !== edition(book, pages)) {
      throw new Refusal(
        'Prepare and review this edition before asking for its price.',
      )
    }
    return doc
  }
  // A quote the printer is still pricing is answered pending, named by its
  // request: asked after here, and kept once it is priced.
  let quoting = async (book: Book) => {
    let quote = book.book_print_quote?.quote
    if (!quote?.pending) return quote ?? null
    let priced: Record<string, unknown>
    try {
      priced = await service(book)('quote_status', { request: quote.id })
    } catch (error) {
      // A refused address must not stop the owner reopening their book.
      if (!(error instanceof Refusal) || error.status !== 400) throw error
      priced = { failed: error.message }
    }
    if (priced.pending) return priced
    await db.apply([{
      entity: book.entity,
      book_print_quote: { quote: priced },
      $was: was(book, ['book_print_quote']),
    }])
    book.book_print_quote = { quote: priced }
    return priced
  }
  return {
    prepare,
    quoting,
    async preparation(book: Book, pages: Page[]) {
      if (!complete(book, pages)) {
        throw new Refusal(
          'Your selected pages changed. Finish drawing them before reviewing a print document.',
        )
      }
      let pending = book.book_print_preparation
      if (!pending) return book.book_print_review?.document ?? null
      if (pending.source !== edition(book, pages)) {
        throw new Refusal(
          'Your selected pages changed. Prepare this edition again.',
        )
      }
      if (!pending.document) return await prepare(book, pages, true)
      let doc = await service(book)('document_status', {
        document: pending.document,
      })
      if (doc.pending) return doc
      reviewable(doc)
      await db.apply([{
        entity: book.entity,
        book_print_preparation: null,
        book_print_review: {
          document: { ...doc, source: pending.source },
          revision: String(doc.id),
        },
        book_print_quote: null,
        $was: was(book, ['book_print_preparation', 'doc', 'coloring_book']),
      }])
      return doc
    },
    async quote(book: Book, pages: Page[], value: Record<string, unknown>) {
      let doc = document(book, pages)
      if (!await approved(db, book)) {
        throw new Refusal(
          'Approve the print document on this card before asking for its price.',
        )
      }
      // A parent may have approved in Updates, outside the studio.
      await finishPhotos(db, app, book)
      let address = value.address as Record<string, unknown> | undefined
      let quote = await service(book)('quote', {
        document: doc.id,
        quantity: value.quantity,
        address: {
          ...address,
          country_code: String(address?.country_code ?? '').trim()
            .toUpperCase(),
          state_code: String(address?.state_code ?? '').trim().toUpperCase(),
        },
        ...(value.shipping ? { shipping: value.shipping } : {}),
      })
      await db.apply([{
        entity: book.entity,
        book_print_quote: { quote },
        $was: was(book, ['book_print_review']),
      }])
      return quote
    },
    async purchase(book: Book, pages: Page[], selected?: unknown) {
      let doc = document(book, pages), quote = await quoting(book)
      if (quote?.pending) {
        throw new Refusal(
          'Your price is still being worked out. Try again in a moment.',
        )
      }
      if (!quote || quote.document !== doc.id) {
        throw new Refusal('Request a quote for the document you reviewed.')
      }
      if (!(checkoutBy(String(quote.expires)) > Date.now())) {
        throw new Refusal('Check your address and get fresh shipping prices.')
      }
      let id = selected ?? quote.id
      let choices = Array.isArray(quote.levels) ? quote.levels : [quote]
      if (
        typeof id !== 'string' || !choices.some((choice) => choice.id === id)
      ) {
        throw new Refusal('Choose a shipping option from the latest prices.')
      }
      let receipt = await service(book)('purchase', {
        quote: id,
        document: doc.id,
      })
      await db.apply([{
        entity: book.entity,
        book_print_receipt: { receipt },
        $was: was(book, ['book_print_review', 'book_print_quote']),
      }])
      return receipt
    },
    async progress(book: Book) {
      let existing = book.book_print_receipt?.receipt
      if (!existing || existing.historical) return existing ?? null
      let current = await service(book)('order_status', { order: existing.id })
      let receipt =
        current.status === 'payment_pending' && !current.canceling &&
          existing.checkout
          ? { ...current, checkout: existing.checkout }
          : current
      // Reading an old order must never overwrite a newer checkout.
      book.book_print_receipt = { receipt }
      return receipt
    },
    async cancel(book: Book, order?: unknown) {
      let receipt = book.book_print_receipt?.receipt
      if (!receipt || receipt.historical || (order && receipt.id !== order)) {
        throw new Refusal('Reopen the book to check your latest print order.')
      }
      return await service(book)('cancel', { order: receipt.id })
    },
  }
}
