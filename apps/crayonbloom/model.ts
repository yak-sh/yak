import { type Bundle, sha256 } from '@yaks/graph'
export type Input = {
  owner?: string
  via?: string
  prompt: string
  age: string
  style: string
  character: string
  mode: string
  personalization: string
  dedication: string
}
export type Art = {
  blob: string
  mime: string
  hash: string
  input: string
  private?: boolean
}
/** What art is drawn from, as the studio saved it (vocab.json `drawing`). */
export type Drawing = {
  prompt: string
  input: string
  attempt: number
  corrected?: boolean
  rejected?: boolean
}
/** How a drawing stands, read off its build rather than stored: drawing, or
 * failed with the reason. */
export type Drawn = {
  drawing?: Drawing
  page_drawing?: true
  page_failed?: { message: string }
}
export type Line = {
  id: string
  role: 'user' | 'assistant'
  body: string
  photos: string[]
}
export type Book = Bundle & Drawn & {
  doc: { title: string; body: string }
  coloring_book: Input
  character_art?: Art
  book_photos?: {
    revision: string
    group?: string
    photos?: string[]
    sources?: Record<string, string>
  }
  book_chat?: {
    lines: Line[]
    pending?: string
    input?: string
    error?: string
    private?: boolean
  }
  draw_ask?: { id: string; error?: string }
  book_print_preparation?: { source: string; document?: string }
  book_print_review?: { document: Record<string, unknown>; revision?: string }
  book_print_quote?: { quote: Record<string, unknown> }
  book_print_receipt?: { receipt: Record<string, unknown> }
}
export type Page = Bundle & Drawn & {
  scene_review?: { image: string; prompt: string }
  drawing_sheet?: { input: string; board?: string }
  drawing_anchor?: { style?: string; page?: string; input?: string }
  coloring_page: {
    book: string
    position: number
    prompt: string
    caption: string
    activity: string
    seed: number
  }
  artwork?: Art
}
export type Style = {
  name: string
  prompt_modifier: string
  subject_portrayal?: string | null
  edge_direction?: string | null
  motif_vocabulary?: string
  page_band?: string | null
}
export let ordered = (pages: Page[]) =>
  pages.slice().sort((a, b) =>
    a.coloring_page.position - b.coloring_page.position
  )
export let fingerprint = (book: Book, page?: Page) =>
  sha256(
    JSON.stringify([
      book.coloring_book.prompt,
      book.coloring_book.age,
      book.coloring_book.style,
      book.coloring_book.character,
      book.coloring_book.personalization,
      ...book.book_photos && !page?.coloring_page.activity
        ? [book.book_photos.revision]
        : [],
      page
        ? [
          page.coloring_page.prompt,
          page.coloring_page.activity,
          page.coloring_page.seed,
        ]
        : null,
    ]),
  )
// The selected sheet can change on a retry of the same character brief.
export let coverKey = (input: string, sheet: string) =>
  sha256(JSON.stringify([input, sheet]))

export let current = (book: Book, page: Page) =>
  page.artwork?.input === fingerprint(book, page)
export let complete = (book: Book, pages: Page[]) =>
  !!pages.length &&
  pages.every((page) => current(book, page) && !page.page_drawing)
export let storyPages = (body: string) =>
  body.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)
export let input = (
  value: Record<string, unknown>,
): Omit<Input, 'owner' | 'via'> => ({
  prompt: String(value.prompt ?? ''),
  age: String(value.age ?? '4-8'),
  style: String(value.style ?? ''),
  character: String(value.character ?? ''),
  mode: String(value.mode ?? 'story'),
  personalization: String(value.personalization ?? '').slice(0, 100),
  dedication: String(value.dedication ?? '').slice(0, 2000),
})
