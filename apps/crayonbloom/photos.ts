import { sha256 } from '@yaks/graph'
import { claimPhotos, clearPhotos, photosAvailable } from '@yaks/print/photos'
import { type Binding, Refusal, type Store, was } from '@yaks/store'
import type { Who } from '@yaks/store/caller'
import type { Book } from './model.ts'

let stopDrawings = async (db: Store, book: Book) => {
  let pages = await db.query(`.coloring_page.book=${book.entity.eid}&.drawing`)
  return pages.map(({ entity }) => ({
    entity,
    drawing: null,
    photo_drawing: null,
  }))
}

export let changePhotos = async (
  db: Store,
  app: Binding,
  book: Book,
  caller: Who,
  value: unknown,
) => {
  let before = book.book_photos
  let next = await claimPhotos(app, caller, value, book.entity.eid)
  if (!next && value !== null) {
    throw new Refusal('Choose the photos for this book.')
  }
  let revision = next && sha256(JSON.stringify(next))
  if (revision === before?.revision) return
  await db.apply([
    ...await stopDrawings(db, book),
    {
      entity: book.entity,
      book_photos: next ? { ...next, revision } : null,
      drawing: null,
      photo_drawing: null,
      story_request: null,
      book_print_preparation: null,
      book_print_review: null,
      book_print_quote: null,
      gallery_consent: null,
      $was: before ? was(book, ['book_photos']) : { book_photos: { '': null } },
    },
  ])
  if (before?.group && before.group !== next?.group) {
    await clearPhotos(app, before.group)
  }
}

// Keep the edition's input fingerprint so approval and checkout still match.
export let finishPhotos = async (db: Store, app: Binding, book: Book) => {
  if (!book.book_photos?.group) return
  await clearPhotos(app, book.book_photos.group)
  await db.guarded([...await stopDrawings(db, book), {
    entity: book.entity,
    drawing: null,
    photo_drawing: null,
    book_photos: { group: null, photos: null },
    $was: was(book, ['book_photos']),
  }])
}

export let checkPhotos = async (app: Binding, book: Book) => {
  let set = book.book_photos
  if (
    set?.group && set.photos &&
    !await photosAvailable(app, set.group, set.photos)
  ) {
    throw new Refusal('These photos expired. Add your photos again to redraw.')
  }
}
