// A parent deletes a book: it and its pages go to the store's trash, and the
// private photos it was drawn from are deleted.
import { clearPhotos } from '@yaks/print/photos'
import { over } from '@yaks/print/fulfillment'
import { type Binding, Refusal, type Store } from '@yaks/store'
import type { Book } from './model.ts'
import { photoGroups } from './photos.ts'

/** How the book's latest print order stands now. */
export type Order = () => Promise<unknown>

/** Delete `book`, unless its print order is still on the way: its tracking and
 * cancellation are read from the book. */
export let discard = async (
  db: Store,
  app: Binding,
  book: Book,
  order: Order,
) => {
  let receipt = await order() as
    | { status: string; historical?: boolean }
    | null
  if (
    receipt && !receipt.historical && !over(receipt.status.toLowerCase())
  ) {
    throw new Refusal(
      'This book has an open print order. You can delete it once the order has shipped or been canceled.',
      409,
    )
  }
  // Photos go first, so a failure leaves the book here to delete again.
  for (let group of photoGroups(book)) await clearPhotos(app, group)
  let id = book.entity.eid
  // Covers and scenery sheets go with the book; pages and the approval asked
  // in the parent's Updates are named here.
  let rows = (await Promise.all([
    db.query(`.coloring_page.book=${id}`),
    db.query(`.print_approval.book=${id}`),
  ])).flat()
  await db.apply(
    [...rows, book].map(({ entity }) => ({ entity, $delete: true })),
  )
}
