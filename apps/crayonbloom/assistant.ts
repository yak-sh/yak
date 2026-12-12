/** What a parent's assistant (ChatGPT, Claude) does with CrayonBloom through
 * the commands `vocab.json` declares: make a book from an idea and its story,
 * and read how a book stands. The studio's own steps (prepare, approve,
 * quote, buy) are the same worker actions the studio presses. */
import { type Store } from '@yaks/store'
import { type Book, complete, current, ordered, type Page } from './model.ts'
import type { Approval } from './approval.ts'

type Styled = { entity: { eid: string }; doc?: { title?: string } }

/** The art style a person named, by its name, else the house style. */
export let styleNamed = async (db: Store, said: unknown) => {
  let styles = await db.query('.coloring_style&?doc') as Styled[]
  let name = (s: Styled) => (s.doc?.title ?? '').toLowerCase()
  let wanted = String(said ?? '').trim().toLowerCase()
  let found = wanted
    ? styles.find((s) => name(s) === wanted) ??
      styles.find((s) => name(s).includes(wanted))
    : undefined
  return (found ??
    styles.find((s) => name(s).includes('storybook')) ?? styles[0])?.entity
    .eid
}

/** What the person's book is, in an assistant's words: its pages, where its
 * print stands, and the address where they see it (`link`, a path made
 * whole). */
export let summary = (
  book: Book,
  pages: Page[],
  link: (path: string) => string,
  approval: Approval | null,
) => {
  let quote = book.book_print_quote?.quote,
    receipt = book.book_print_receipt?.receipt
  return {
    book: book.entity.eid,
    title: book.doc.title,
    studio: link('/studio/book/' + book.entity.eid),
    drawn: complete(book, pages),
    pages: ordered(pages).map((p) => ({
      page: p.entity.eid,
      position: p.coloring_page.position,
      caption: p.coloring_page.caption,
      prompt: p.coloring_page.prompt,
      state: p.page_failed
        ? `failed: ${p.page_failed.message}`
        : p.page_drawing
        ? 'drawing'
        : current(book, p)
        ? 'drawn'
        : 'waiting to draw',
    })),
    print: receipt || quote
      ? { ...receipt && { ordered: receipt }, ...quote && { quoted: quote } }
      : book.book_print_review
      ? {
        prepared: book.book_print_review.revision,
        approved: approval?.choice ?? null,
      }
      : book.book_print_preparation
      ? { preparing: true }
      : null,
  }
}
