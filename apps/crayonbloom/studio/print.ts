/** Printing a book: the composed document to review, where a copy goes, and
 * shipping prices for that address. */
import { h } from 'preact'
import { Button, Card, Cards } from '@yaks/ui/parts'
import { Desk } from '../look/parts/Desk.ts'
import { Picture } from '../picture.ts'
import { Sheet } from '../look/parts/Sheet.ts'
import { Shipping } from './shipping.ts'
import type { Place } from '../pages/chrome.ts'
import { filed, press } from './kit.ts'
import type { Book, Edition, Leaf } from './rows.ts'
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
      'Open any page to zoom in. Check the cover and each page, including any blank pages, before you approve the book.',
    ),
    h(
      Cards,
      { 'data-lightbox-group': '' },
      edition.pages.map((page) => {
        let name = page.role === 'cover' ? 'Cover' : `Page ${page.number}`
        return h(
          Sheet,
          {},
          h(Picture, { src: file(page.blob), alt: name }),
          h(Sheet.Caption, {}, name),
        )
      }),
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

export let Print = (
  { place, book, signed, pages }: {
    place: Place
    book: Book | null
    signed: boolean
    pages: Leaf[]
  },
) => {
  let edition = book?.book_print_review?.document
  if (!book || !edition) return null
  let approved = book.approval?.choice === APPROVE
  return [
    h(Review, { edition, file: filed(place, book) }),
    h(Approve, { book, signed }),
    approved &&
    h(Shipping, {
      book,
      drawn: pages.filter((p) => !p.coloring_page.activity).length,
    }),
  ]
}

/** The workflow's person step: the owner approves the document they just
 * reviewed, or goes back to change pages. Asked in their Updates too. */
let Approve = ({ book, signed }: { book: Book; signed: boolean }) => {
  let choice = book.approval?.choice
  return h(
    Card,
    {
      title: choice === APPROVE
        ? 'Approved for print'
        : 'Print it as the preview shows it?',
      empty: choice === APPROVE,
    },
    !signed
      ? h(
        Button,
        { href: 'https://yaks.app/login', 'data-account': true },
        'Sign in to approve your book',
      )
      : !book.approval
      ? [
        h(
          Card.Sub,
          {},
          'Your preview is ready. The approval buttons will appear here shortly.',
        ),
        press('review', 'Check again', { mod: 'quiet' }),
      ]
      : choice && choice !== APPROVE
      ? h(
        Card.Sub,
        {},
        'Edit, redraw or reorder pages above, then prepare the book again to approve the new document.',
      )
      : choice !== APPROVE &&
        h(
          Desk.Row,
          {},
          press('approve', APPROVE, {
            mod: 'go',
            'data-choice': APPROVE,
            'data-decision': book.approval.decision,
          }),
          press('approve', CHANGE, {
            mod: 'quiet',
            'data-choice': CHANGE,
            'data-decision': book.approval.decision,
          }),
        ),
  )
}
