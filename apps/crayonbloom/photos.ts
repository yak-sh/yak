import { sha256 } from '@yaks/graph'
import {
  claimPhotos,
  clearPhotos,
  COUNT,
  PHOTO,
  photoGroup,
  type PhotoInput,
  photoSize,
  readPhoto,
} from '@yaks/print/photos'
import { type Binding, Refusal, type Store, was } from '@yaks/store'
import type { Who } from '@yaks/store/caller'
import type { Book } from './model.ts'

export let stopDrawings = async (db: Store, book: Book) => {
  let pages = await db.query(`.coloring_page.book=${book.entity.eid}&.drawing`)
  let covers = await db.query(
    `.coloring_cover.book=${book.entity.eid}&.drawing`,
  )
  let boards = await db.query(`.scene_board.book=${book.entity.eid}`)
  return [
    { entity: book.entity, draw_ask: null },
    ...[...pages, ...covers].map(({ entity }) => ({
      entity,
      drawing: null,
      photo_drawing: null,
      scene_review: null,
      drawing_sheet: null,
    })),
    ...boards.map(({ entity }) => ({
      entity,
      scene_board: null,
      photo_drawing: null,
    })),
  ]
}

// A single upload group from the editor or one per message in a conversation.
let sources = ({ book_photos: set }: Book): Record<string, string> =>
  set?.sources ??
    Object.fromEntries((set?.photos ?? []).map((id) => [id, set!.group!]))

/** The private upload groups a book's photos are kept in. */
export let photoGroups = (book: Book) => new Set(Object.values(sources(book)))

export let original = async (app: Binding, book: Book, id: string) => {
  let group = sources(book)[id]
  if (!group) throw new Refusal('Photo unavailable.', 404)
  return await readPhoto(app, group, id)
}

let sizesOf = (app: Binding, files: Record<string, string>) =>
  Promise.all(
    Object.entries(files).map(([id, group]) => photoSize(app, group, id)),
  )

export let coverPhotos = async (app: Binding, book: Book) => {
  let photos = book.book_photos?.photos ?? []
  let sizes = await sizesOf(app, sources(book))
  return sizes.length === photos.length && sizes.every(Boolean) ? photos : []
}

let total = async (app: Binding, files: Record<string, string>) => {
  let sizes = await sizesOf(app, files)
  if (sizes.some((size) => !size)) {
    throw new Refusal('These photos expired. Add your photos again to redraw.')
  }
  return sizes.reduce<number>((sum, size) => sum + size!, 0)
}

export let appendPhotos = async (
  app: Binding,
  book: Book,
  caller: Who,
  add: PhotoInput,
) => {
  let files = { ...sources(book) }
  let group = photoGroup(caller, add.draft)
  let photos = [...(book.book_photos?.photos ?? []), ...add.photos]
  if (new Set(photos).size !== photos.length || photos.length > COUNT) {
    throw new Refusal(`Choose up to ${COUNT} different photos for this book.`)
  }
  for (let id of add.photos) files[id] = group
  if (await total(app, files) > PHOTO) {
    throw new Refusal('Choose photos totaling up to 8 MB for this book.', 413)
  }
  await claimPhotos(app, caller, add, book.entity.eid)
  return { photos, sources: files, revision: sha256(JSON.stringify(photos)) }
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
      book_photos: next ? { ...next, revision, sources: null } : null,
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
  for (let group of photoGroups(book)) {
    if (group !== next?.group) await clearPhotos(app, group)
  }
}

// Keep the edition's input fingerprint so approval and checkout still match.
export let finishPhotos = async (db: Store, app: Binding, book: Book) => {
  if (!book.book_photos?.photos?.length) return
  for (let group of photoGroups(book)) await clearPhotos(app, group)
  await db.guarded([...await stopDrawings(db, book), {
    entity: book.entity,
    drawing: null,
    photo_drawing: null,
    book_photos: { group: null, photos: null, sources: null },
    $was: was(book, ['book_photos']),
  }])
}

export let checkPhotos = async (app: Binding, book: Book) => {
  await total(app, sources(book))
}
