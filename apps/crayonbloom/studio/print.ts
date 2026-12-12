/** Printing a book: the composed document to review, where a copy goes, and
 * shipping prices for that address. */
import { h } from 'preact'
import { Button, Card, Cards } from '@yaks/ui/parts'
import { Desk } from '../look/parts/Desk.ts'
import { Sheet } from '../look/parts/Sheet.ts'
import { Shipping } from './shipping.ts'
import type { Place } from '../pages/chrome.ts'
import { filed, press } from './kit.ts'
import type { Book, Edition } from './rows.ts'
import { APPROVE, CHANGE } from '../approve.ts'

let Review = (
  { edition, file }: { edition: Edition; file: (blob: string) => string },
) =>
  h(
    Card,
    {},
    h(
      Card.Head,
      {},
      h(Card.Title, {}, 'Review your complete print document'),
    ),
    h(
      Card.Sub,
      {},
      'These are the pages we print, the same files sent to the printer, including the cover and blank leaves.',
    ),
    h(
      Cards,
      {},
      edition.pages.map((page) =>
        h(
          Sheet,
          {},
          h(
            Sheet.Art,
            {},
            h(Sheet.Line, {
              src: file(page.blob),
              alt: `${page.role} ${page.number}`,
              loading: 'lazy',
            }),
          ),
          h(Sheet.Caption, {}, `${page.role} · page ${page.number}`),
        )
      ),
    ),
    h(
      Desk.Row,
      {},
      [
        [edition.interior.blob, 'Open interior PDF'],
        [edition.cover.blob, 'Open cover PDF'],
      ].map(([blob, said]) =>
        h(Button, { href: file(blob), target: '_blank', rel: 'noopener' }, said)
      ),
    ),
  )

export let Print = ({ place, book }: { place: Place; book: Book | null }) => {
  let edition = book?.book_print_review?.document
  if (!book || !edition) return null
  let approved = book.approval?.choice === APPROVE
  return [
    h(Review, { edition, file: filed(place, book) }),
    h(Approve, { book }),
    approved && h(Shipping, { book }),
  ]
}

/** The workflow's person step: the owner approves the document they just
 * reviewed, or goes back to change pages. Asked in their Updates too. */
let Approve = ({ book }: { book: Book }) => {
  let choice = book.approval?.choice
  return h(
    Card,
    {},
    h(
      Card.Head,
      {},
      h(
        Card.Title,
        {},
        choice === APPROVE
          ? 'Approved for print'
          : 'Print it as the preview shows it?',
      ),
    ),
    !book.approval
      ? h(
        Card.Sub,
        {},
        'Asking you to approve this document… it shows here and in your Updates in a moment.',
      )
      : choice === CHANGE
      ? h(
        Card.Sub,
        {},
        'Edit, redraw or reorder pages above, then prepare the book again to approve the new document.',
      )
      : choice !== APPROVE &&
        h(
          Desk.Row,
          {},
          press('approve', APPROVE, { mod: 'go', 'data-choice': APPROVE }),
          press('approve', CHANGE, { mod: 'quiet', 'data-choice': CHANGE }),
        ),
  )
}
