import { type Bundle, sha256, token } from '@yaks/graph'
import { identifier, Refusal, type Store, was } from '@yaks/store'
import { allowed, principal, type Who } from '@yaks/store/caller'
import { chosen, edition, type Format } from './edition.ts'

export type Source = {
  owner?: string
  via?: string
  author: string
  markdown: string
  dedication: string
  /** A finished book's PDF, uploaded in place of words. */
  pdf?: string
  pdf_name?: string
  /** Its front cover, or a complete wraparound; else the PDF's first page. */
  cover?: string
  cover_name?: string
  /** The parts of the book its author chose (./edition.ts); the usual
   * book for what was sent while unset. */
  format?: Format | null
}
/** What a customer may upload to a book: its finished PDF, and its cover. */
export type Attached = 'pdf' | 'cover'
export type Document = {
  id: string
  pending?: false
  preview?: boolean
  revision: string
  pages: { number: number; role: string; blob: string; hash: string }[]
  interior: { blob: string }
  cover: { blob: string }
}
/** One way a quote ships: bought by its own id. */
export type Level = {
  id: string
  shipping: { id: string; name: string; cents: number }
  total: number
  arrival: { earliest: string; latest: string; estimated_by: string }
}
/** A book priced at every shipping level Lulu ships it at. */
export type Quote = {
  document: string
  expires: string
  currency: string
  levels: Level[]
}
export type Receipt = {
  id: string
  document?: string
  seller: string
  status: string
  tracking?: string[]
  dispatch?: { earliest: string; latest: string }
  arrival?: { earliest: string; latest: string }
  checkout?: string
  historical?: boolean
}
export type Book = Bundle & {
  doc: { title: string }
  book_source: Source
  book_preparation?: { source: string; document: string }
  book_prepared?: { source: string; document: Document }
  book_preview?: { key: string; document: string }
  book_quote?: { quote: Quote }
  book_quoting?: { request: string; document: string }
  book_receipt?: { receipt: Receipt }
}
export type Service = (
  name:
    | 'prepare'
    | 'quote_request'
    | 'quote_status'
    | 'purchase'
    | 'order_status'
    | 'cancel'
    | 'document_status',
  args: Record<string, unknown>,
  caller: Who,
) => Promise<unknown>

export class PreparationRefusal extends Refusal {
  constructor(
    message: string,
    public reason: 'missing_source' | 'changed_source' | 'composition',
  ) {
    super(message)
  }
}

// A book without uploads keeps the revision it had before uploads existed.
export let revision = (book: Book) => {
  let s = book.book_source
  return sha256(
    JSON.stringify([
      book.doc.title,
      s.author,
      s.markdown,
      s.dedication,
      ...s.pdf || s.cover ? [s.pdf ?? null, s.cover ?? null] : [],
      ...s.format ? [s.format] : [],
    ]),
  )
}
let uploads = (s: Partial<Source> = {}) =>
  Object.fromEntries(
    (['pdf', 'pdf_name', 'cover', 'cover_name'] as const)
      .filter((key) => s[key]).map((key) => [key, s[key]]),
  )
export let source = (value: Record<string, unknown>) => ({
  title: String(value.title ?? 'Untitled book').slice(0, 120) ||
    'Untitled book',
  author: String(value.author ?? '').slice(0, 120),
  markdown: String(value.markdown ?? ''),
  dedication: String(value.dedication ?? '').slice(0, 2000),
})
export let studio = (db: Store, service: Service) => {
  let owned = async (id: unknown, caller: Who): Promise<Book> => {
    let [row] = await db.query(
      `.entity.eid=${
        identifier(id)
      }&.book_source&?doc&?book_prepared&?book_quote&?book_quoting&?book_receipt&?book_preparation&?book_preview`,
    ) as Book[]
    if (!row || !allowed(row.book_source, caller)) {
      throw new Refusal('That saved book is not available.', 403)
    }
    if (caller.person && !row.book_source.owner) {
      await db.apply([{
        entity: row.entity,
        book_source: { owner: caller.person },
        $was: { book_source: { owner: null, via: token(row.book_source.via) } },
      }])
      row.book_source.owner = caller.person
    }
    return row
  }
  let write = async (book: Book, changes: Bundle) => {
    await db.apply([{
      ...changes,
      entity: book.entity,
      $was: was(book, ['doc', 'book_source']),
    }])
    return { ...book, ...changes }
  }
  let prepared = (book: Book) => {
    if (!book.book_prepared || book.book_prepared.source !== revision(book)) {
      throw new Refusal(
        'Prepare and review this edition before asking for its price.',
      )
    }
    return book.book_prepared.document
  }
  return {
    owned,
    async shelf(caller: Who) {
      principal(caller)
      let vias = [
        ...new Set([
          caller.via,
          ...(caller.person ? caller.browsers ?? [] : []),
        ]),
      ].filter(Boolean).map(identifier)
      let filters = [
        caller.person ? `.book_source.owner=${identifier(caller.person)}` : '',
        vias.length
          ? `.book_source.via=${vias.join(',')}&!book_source.owner`
          : '',
      ].filter(Boolean)
      let rows = (await Promise.all(
        filters.map((filter) =>
          db.query(
            `${filter}&?doc&?book_source&?book_prepared&?book_quote&?book_quoting&?book_receipt&?book_preparation`,
          )
        ),
      )).flat() as Book[]
      return rows.filter((row) => allowed(row.book_source, caller))
    },
    async save(value: Record<string, unknown>, caller: Who) {
      let input = source(value)
      if (!input.title.trim()) throw new Refusal('Give your book a title.')
      let draft = value.draft ? identifier(value.draft) : crypto.randomUUID()
      let [existing] = value.id
        ? []
        : await db.query(`.entity.eid=${draft}&.book_source`)
      let row = value.id || existing
        ? await owned(value.id ?? draft, caller)
        : null
      let entity = row?.entity ?? { eid: draft }
      let format: Format | null
      try {
        format = chosen(value, !!row?.book_source.pdf) ?? null
      } catch (error) {
        if (!(error instanceof RangeError)) throw error
        throw new Refusal(error.message)
      }
      let content = {
        entity,
        doc: { title: input.title },
        book_source: {
          author: input.author,
          markdown: input.markdown,
          dedication: input.dedication,
          ...uploads(row?.book_source),
          format,
        },
      } as Book
      let changed = !row || revision(row) !== revision(content)
      let changes = {
        entity,
        doc: { title: input.title },
        book_source: {
          ...principal(caller),
          ...(row?.book_source.via ? { via: row.book_source.via } : {}),
          author: input.author,
          markdown: input.markdown,
          dedication: input.dedication,
          ...uploads(row?.book_source),
          format,
        },
        ...(changed
          ? {
            book_preparation: null,
            book_prepared: null,
            book_quote: null,
            book_quoting: null,
          }
          : {}),
      }
      await db.apply([{
        ...changes,
        ...(row
          ? { $was: was(row, ['doc', 'book_source']) }
          : { $was: { entity: { eid: null } } }),
      }])
      return await owned(entity.eid, caller)
    },
    /** Keep an uploaded file as the book's `role`: its finished PDF or its
     * cover. A new file is a new edition to prepare. */
    async attach(
      id: unknown,
      role: Attached,
      file: { blob: string; name: string },
      caller: Who,
    ) {
      let book = await owned(id, caller)
      await write(book, {
        entity: book.entity,
        book_source: {
          ...book.book_source,
          [role]: file.blob,
          [role + '_name']: file.name.slice(0, 200),
        },
        book_preparation: null,
        book_prepared: null,
        book_quote: null,
      })
      return await owned(id, caller)
    },
    async prepare(id: unknown, caller: Who) {
      let book = await owned(id, caller), s = book.book_source
      if (!s.pdf && !s.markdown.trim()) {
        throw new PreparationRefusal(
          'Your draft is saved. Upload your finished PDF or paste your text, then choose Preview my book.',
          'missing_source',
        )
      }
      // A finished PDF is a hardcover unless its author chose otherwise:
      // its own cover, or its first page, on the front, and its title on
      // the spine.
      let { format: _, ...words } = s
      let content = s.pdf
        ? {
          pdf: s.pdf,
          front: s.cover ?? s.pdf,
          frontPage: 1,
          lettered: true,
          product: edition(s),
        }
        : { ...words, product: edition(s) }
      let document = await service('prepare', {
        ...(book.book_preparation?.source === revision(book)
          ? { document: book.book_preparation.document }
          : {}),
        title: book.doc.title,
        ...content,
      }, caller) as Document | { id: string; pending: true }
      if ('error' in document && document.error) {
        throw new PreparationRefusal(String(document.error), 'composition')
      }
      if (document?.pending) {
        await write(book, {
          entity: book.entity,
          book_preparation: { source: revision(book), document: document.id },
          book_quote: null,
          book_quoting: null,
        })
        return document
      }
      if (!document?.revision || !document.pages?.length) {
        throw new Error('Preparation returned no reviewable document.')
      }
      await write(book, {
        entity: book.entity,
        book_prepared: { source: revision(book), document },
        book_quote: null,
        book_quoting: null,
      })
      return document
    },
    async preparation(id: unknown, caller: Who) {
      let book = await owned(id, caller), pending = book.book_preparation
      if (!pending) return book.book_prepared?.document ?? null
      if (pending.source !== revision(book)) {
        throw new PreparationRefusal(
          'Your draft changed. Choose Preview my book again.',
          'changed_source',
        )
      }
      let document = await service('document_status', {
        document: pending.document,
      }, caller) as Document | { id: string; pending: true }
      if (document.pending) return document
      if ('error' in document && document.error) {
        throw new PreparationRefusal(String(document.error), 'composition')
      }
      if (!document.revision || !document.pages?.length) {
        throw new Error('Preparation returned no reviewable document.')
      }
      await write(book, {
        entity: book.entity,
        book_preparation: null,
        book_prepared: { source: pending.source, document },
        book_quote: null,
        book_quoting: null,
      })
      return document
    },
    async quote(
      id: unknown,
      destination: Record<string, unknown>,
      caller: Who,
    ) {
      let book = await owned(id, caller), document = prepared(book)
      // No level is asked: the quote prices every one, to choose from.
      let asked = await service('quote_request', {
        quantity: destination.quantity,
        address: destination.address,
        document: document.id,
      }, caller) as { id: string; pending: true }
      await write(book, {
        entity: book.entity,
        book_quote: null,
        book_quoting: { request: asked.id, document: document.id },
      })
      return asked
    },
    async quoting(id: unknown, caller: Who) {
      let book = await owned(id, caller), asked = book.book_quoting
      if (!asked) return book.book_quote?.quote ?? null
      let quote = await service('quote_status', {
        request: asked.request,
      }, caller) as Quote | { id: string; pending: true }
      if ('pending' in quote) return quote
      await write(book, {
        entity: book.entity,
        book_quoting: null,
        ...quote.document === asked.document ? { book_quote: { quote } } : {},
      })
      return quote
    },
    async purchase(id: unknown, shipping: unknown, caller: Who) {
      let book = await owned(id, caller),
        document = prepared(book),
        quote = book.book_quote?.quote
      if (!quote?.levels || quote.document !== document.id) {
        throw new Refusal('Request a quote for the document you reviewed.')
      }
      if (!(Date.parse(quote.expires) > Date.now())) {
        throw new Refusal('This quote expired. Request a fresh quote.')
      }
      let level = quote.levels.find((l) => l.shipping.id === shipping)
      if (!level) throw new Refusal('Choose how your book ships.')
      let receipt = await service('purchase', {
        quote: level.id,
        document: document.id,
      }, caller) as Receipt
      await write(book, { entity: book.entity, book_receipt: { receipt } })
      return receipt
    },
    async progress(id: unknown, caller: Who) {
      let book = await owned(id, caller)
      if (!book.book_receipt) return null
      if (book.book_receipt.receipt.historical) {
        return book.book_receipt.receipt
      }
      let receipt = await service('order_status', {
        order: book.book_receipt.receipt.id,
      }, caller) as Receipt
      await db.apply([{ entity: book.entity, book_receipt: { receipt } }])
      return receipt
    },
    async cancel(id: unknown, caller: Who) {
      let book = await owned(id, caller)
      if (!book.book_receipt) {
        throw new Refusal('This book has no print order.')
      }
      if (book.book_receipt.receipt.historical) {
        throw new Refusal(
          'Contact PrintBound about changes to this earlier order.',
        )
      }
      return await service(
        'cancel',
        { order: book.book_receipt.receipt.id },
        caller,
      )
    },
  }
}
