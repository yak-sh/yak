/** The rows the studio's worker answers with, as its page reads them. */

import type { Line } from '../model.ts'
import type { Quote } from '../quote.ts'

type Row = { entity: { eid: string } }

/** The composed print document a preparation answers with (@yaks/print). */
export type Edition = {
  pages: { blob: string; role: string; number: number }[]
  interior: { blob: string }
  cover: { blob: string }
}

/** A print order, as far as it has come. */
export type Receipt = {
  id?: string
  title?: string
  historical?: boolean
  quantity?: number
  shipping?: string
  payment?: { total: number; currency: string }
  cancellation?: string
  canceling?: boolean
  preview?: boolean
  status: string
  checkout?: string
  tracking?: string[] | string
  dispatch?: { earliest: string; latest: string }
  arrival?: { earliest: string; latest: string }
  quote?: string
}

/** A book on the shelf: its idea, its story, and where its print stands. */
export type Book = Row & {
  doc: { title: string; body: string }
  coloring_book: {
    prompt: string
    mode: string
    age: string
    style: string
    character: string
    personalization: string
    dedication: string
  }
  page_drawing?: unknown
  page_failed?: { message: string }
  book_print_review?: { document?: Edition; revision?: string }
  book_print_preparation?: { document?: string; source: string }
  /** The owner's approval asked of the reviewed document, and their answer. */
  approval?: { decision: string; choice?: string } | null
  book_print_quote?: { quote?: Quote }
  book_print_receipt?: { receipt?: Receipt }
  photos?: { count: number }
  sheet?: string
  chat?: { lines: Line[]; pending: boolean; error?: string }
  gallery_consent?: unknown
}

export type OnShelf =
  & Pick<Book, 'entity' | 'book_print_review' | 'book_print_receipt'>
  & {
    doc: Pick<Book['doc'], 'title'>
    coloring_book: Pick<Book['coloring_book'], 'prompt' | 'mode'>
  }

/** One page of a book: the scene to draw, and its artwork once drawn. */
export type Leaf = Row & {
  coloring_page: {
    position: number
    prompt: string
    caption: string
    activity?: string
  }
  artwork?: { blob: string; mime: string }
  page_drawing?: unknown
  page_failed?: { message: string }
}

/** A finished page somewhere on the shelf, offered for gathering. */
export type Offered = { title: string; page: Leaf }

/** What the studio is set up with. */
export type Settings = {
  /** fixtures stand in for models, payments and print orders */
  preview: boolean
  photos?: boolean
  photoScope?: string
  styles: (Row & { doc: { title: string } })[]
}
