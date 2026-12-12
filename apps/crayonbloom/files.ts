// The platform keeps a picture's sizes beside the original. A browser must
// still pass the book or gallery check each time it asks for one.
import { type Binding, identifier, Refusal, type Store } from '@yaks/store'
import { allowed, type Who } from '@yaks/store/caller'
import type { Book } from './model.ts'
import type { Manifest } from '@yaks/print/document'

export let artifact = async (
  app: Binding,
  blob: string,
  width: string | null,
) => {
  let size = width === null ? '' : '?' + new URLSearchParams({ width })
  let file = await app.fetch('/pay/artifacts/' + identifier(blob) + size)
  let headers = new Headers(file.headers)
  headers.set('cache-control', 'private, no-store')
  return new Response(file.body, { status: file.status, headers })
}

// A composed book's pages and PDFs are already named on the book itself.
// For an original drawing, look up only the matching page, without loading
// every page and its drawing progress for each thumbnail.
export let bookFile = async (
  db: Store,
  app: Binding,
  caller: Who,
  query: URLSearchParams,
) => {
  let id = identifier(query.get('id')), blob = identifier(query.get('blob'))
  let [book] = await db.query<Book>(
    `.entity.eid=${id}&.coloring_book&?book_print_review&?character_art`,
  )
  if (!book || !allowed(book.coloring_book, caller)) {
    throw new Refusal('That saved book is not available.', 403)
  }
  let doc = book.book_print_review?.document as Manifest | undefined
  if (
    blob !== book.character_art?.blob &&
    blob !== doc?.interior?.blob && blob !== doc?.cover?.blob &&
    !doc?.pages?.some((page) => page.blob === blob) &&
    !(await db.query(`.coloring_page.book=${id}&.artwork.blob=${blob}`)).length
  ) {
    throw new Refusal('That document is not available.', 403)
  }
  return artifact(app, blob, query.get('width'))
}
