import { type Bundle, token } from '@yaks/graph'
import { identifier, Refusal, type Store, was } from '@yaks/store'
import { allowed, principal, type Who } from '@yaks/store/caller'
import {
  type Art,
  type Book,
  complete,
  current,
  fingerprint,
  input,
  ordered,
  type Page,
  storyPages,
  type Style,
} from './model.ts'
import { characterPrompt, pagePrompt, singlePrompt } from './prompts.ts'
import { profile } from './puzzles.ts'

export type AtelierIO = {
  puzzle(
    activity: string,
    age: string,
    text: string,
    seed: number,
  ): Promise<Omit<Art, 'input'>>
  /** A preview store keeps fixture art for an input in place of a drawing,
   * so it spends nothing on a model. */
  preview?: (input: string) => Promise<Omit<Art, 'input'>>
}
let selected = [
  'doc',
  'coloring_book',
  'character_art',
  'drawing',
  'book_print_review',
  'book_print_quote',
  'book_print_receipt',
  'gallery_consent',
  'story_request',
  'book_print_preparation',
]
let projection = selected.map((c) => '&?' + c).join('')
// The input a page's art, or a book's character sheet, answers.
let inputOf = (book: Book, row: Book | Page) =>
  'coloring_page' in row ? fingerprint(book, row as Page) : fingerprint(book)
let artOf = (row: Book | Page) =>
  'coloring_page' in row ? (row as Page).artwork : (row as Book).character_art
export let atelier = (db: Store, io: AtelierIO) => {
  let owned = async (id: unknown, caller: Who): Promise<Book> => {
    let [row] = await db.query(
      `.entity.eid=${identifier(id)}&.coloring_book${projection}`,
    ) as Book[]
    if (!row || !allowed(row.coloring_book, caller)) {
      throw new Refusal('That saved book is not available.', 403)
    }
    if (caller.person && !row.coloring_book.owner) {
      await db.apply([{
        entity: row.entity,
        coloring_book: { owner: caller.person },
        $was: {
          coloring_book: { owner: null, via: token(row.coloring_book.via) },
        },
      }])
      row.coloring_book.owner = caller.person
    }
    await stood(row, [row])
    return row
  }
  // How each drawing stands, read off its build: one that failed says so,
  // one still asked for is drawing. Nothing about it is stored.
  let stood = async (book: Book, rows: (Book | Page)[]) => {
    let asked = rows.filter((row) => {
      let input = inputOf(book, row)
      return row.drawing?.input === input && artOf(row)?.input !== input
    })
    if (!asked.length) return
    let builds = await db.query(
      `.build.for=${
        asked.map((row) => row.entity.eid).join(',')
      }&?build&?failed`,
    )
    for (let row of asked) {
      // The build's reason is the platform's, written for whoever runs it; a
      // parent is told what happened in CrayonBloom's words.
      let failed = builds.some((b) =>
        (b.build as { for: string; stale?: unknown }).for === row.entity.eid &&
        !(b.build as { stale?: unknown }).stale && b.failed
      )
      if (failed) {
        row.page_failed = {
          message:
            'This drawing did not finish. Redraw it; your other pages are kept.',
        }
      } else row.page_drawing = true
    }
  }
  let pages = async (book: Book) => {
    let all = ordered(
      await db.query(
        `.coloring_page.book=${book.entity.eid}&?coloring_page&?artwork&?drawing&?drawing_sheet&?drawing_anchor&?page_printable&?page_printable_job`,
      ) as Page[],
    )
    await stood(book, all)
    // A page waiting on art that could not be drawn says so.
    for (let page of all.filter((p) => p.page_drawing)) {
      let anchor = all.find((p) => p.entity.eid === page.drawing_anchor?.page)
      let waits = anchor?.page_failed
        ? `Page ${anchor.coloring_page.position} could not be drawn; redraw it first.`
        : page.drawing_sheet && book.page_failed
        ? 'The character sheet could not be drawn; retry it first.'
        : ''
      if (waits) {
        delete page.page_drawing
        page.page_failed = { message: waits }
      }
    }
    return all
  }
  let pageOf = async (book: Book, id: unknown) => {
    let page = (await pages(book)).find((p) => p.entity.eid === identifier(id))
    if (!page) throw new Refusal('That page is not available.', 403)
    return page
  }
  let style = async (book: Book): Promise<Style> => {
    let [row] = await db.query(
      `.entity.eid=${
        identifier(book.coloring_book.style)
      }&?coloring_style&?doc`,
    )
    if (!row?.coloring_style) throw new Refusal('Choose an art style.')
    return {
      ...(row.coloring_style as Style),
      name: String((row.doc as { title: string }).title),
    }
  }
  return {
    owned,
    pages,
    async shelf(caller: Who) {
      principal(caller)
      let vias = [
        ...new Set([
          caller.via,
          ...(caller.person ? caller.browsers ?? [] : []),
        ]),
      ].filter(Boolean).map(identifier)
      let filters = [
        caller.person
          ? `.coloring_book.owner=${identifier(caller.person)}`
          : '',
        vias.length
          ? `.coloring_book.via=${vias.join(',')}&!coloring_book.owner`
          : '',
      ].filter(Boolean)
      let all = (await Promise.all(
        filters.map((filter) => db.query(filter + projection)),
      )).flat() as Book[]
      return all.filter((book) => allowed(book.coloring_book, caller))
    },
    async save(value: Record<string, unknown>, caller: Who) {
      let title = String(value.title ?? '').trim().slice(0, 120) ||
          'Untitled coloring book',
        body = String(value.body ?? ''),
        settings = input(value)
      let draft = value.draft ? identifier(value.draft) : crypto.randomUUID()
      let [existing] = value.id
        ? []
        : await db.query(`.entity.eid=${draft}&.coloring_book`)
      let old = value.id || existing
          ? await owned(value.id ?? draft, caller)
          : null,
        entity = old?.entity ?? { eid: draft }
      if (!profile(settings.age).types.length) {
        throw new Refusal('Choose an age range.')
      }
      identifier(settings.style)
      await db.apply([{
        entity,
        doc: { title, body },
        coloring_book: {
          ...settings,
          ...principal(caller),
          ...(old?.coloring_book.via ? { via: old.coloring_book.via } : {}),
        },
        ...(!old || old.doc.title !== title || old.doc.body !== body ||
            JSON.stringify(input(old.coloring_book)) !==
              JSON.stringify(settings)
          ? {
            book_print_preparation: null,
            book_print_review: null,
            book_print_quote: null,
            story_request: null,
          }
          : {}),
        ...(old
          ? { $was: was(old, ['doc', 'coloring_book']) }
          : { $was: { entity: { eid: null } } }),
      }])
      return await owned(entity.eid, caller)
    },
    async outline(id: unknown, caller: Who) {
      let book = await owned(id, caller),
        previous = await pages(book),
        parts = storyPages(book.doc.body)
      if (!parts.length && !book.coloring_book.prompt.trim()) {
        throw new Refusal('Save the idea or story you want to draw first.')
      }
      if (!parts.length) parts = [book.coloring_book.prompt]
      if (book.coloring_book.mode === 'free') parts = parts.slice(0, 1)
      let changes: Bundle[] = parts.map((text, position) => ({
        entity: previous[position]?.entity ?? { eid: crypto.randomUUID() },
        coloring_page: {
          book: book.entity.eid,
          position: position + 1,
          prompt: text,
          caption: book.coloring_book.mode === 'story' ? text : '',
          activity: '',
          seed: previous[position]?.coloring_page.seed ?? position + 1,
        },
      }))
      changes.push(
        ...previous.slice(parts.length).map((p) => ({
          entity: p.entity,
          $delete: true,
        })),
      )
      await db.apply([...changes, {
        entity: book.entity,
        book_print_preparation: null,
        book_print_review: null,
        book_print_quote: null,
      }])
      return await pages(book)
    },
    async edit(
      id: unknown,
      pageId: unknown,
      value: Record<string, unknown>,
      caller: Who,
    ) {
      let book = await owned(id, caller), page = await pageOf(book, pageId)
      await db.apply([{
        entity: page.entity,
        coloring_page: {
          prompt: String(value.prompt ?? page.coloring_page.prompt),
          caption: String(value.caption ?? page.coloring_page.caption),
        },
        $was: was(page, ['coloring_page']),
      }, {
        entity: book.entity,
        book_print_preparation: null,
        book_print_review: null,
        book_print_quote: null,
      }])
    },
    async move(id: unknown, pageId: unknown, delta: number, caller: Who) {
      let book = await owned(id, caller),
        all = await pages(book),
        at = all.findIndex((p) => p.entity.eid === identifier(pageId)),
        other = all[at + Math.sign(delta)]
      if (at < 0) throw new Refusal('That page is not available.', 403)
      if (!other) return
      await db.apply([{
        entity: all[at].entity,
        coloring_page: { position: other.coloring_page.position },
      }, {
        entity: other.entity,
        coloring_page: { position: all[at].coloring_page.position },
      }, {
        entity: book.entity,
        book_print_preparation: null,
        book_print_review: null,
        book_print_quote: null,
      }])
    },
    async addPuzzle(id: unknown, activity: string, caller: Who) {
      let book = await owned(id, caller), all = await pages(book)
      if (!profile(book.coloring_book.age).types.includes(activity)) {
        throw new Refusal('Choose a puzzle suited to this age range.')
      }
      await db.apply([{
        entity: { eid: crypto.randomUUID() },
        coloring_page: {
          book: book.entity.eid,
          position: (all.at(-1)?.coloring_page.position ?? 0) + 1,
          prompt: book.coloring_book.prompt,
          caption: '',
          activity,
          seed: all.length + 1,
        },
      }, {
        entity: book.entity,
        book_print_preparation: null,
        book_print_review: null,
        book_print_quote: null,
      }])
    },
    async retry(id: unknown, pageId: unknown, caller: Who) {
      let book = await owned(id, caller), page = await pageOf(book, pageId)
      if (page.page_drawing) {
        throw new Refusal(
          'This page is still drawing; completed artwork is kept while you wait.',
        )
      }
      await db.apply([{
        entity: page.entity,
        coloring_page: { seed: page.coloring_page.seed + 1 },
      }, {
        entity: book.entity,
        book_print_preparation: null,
        book_print_review: null,
        book_print_quote: null,
      }])
    },
    /** Draw the character sheet a story needs again, as a new attempt. */
    async retrySheet(id: unknown, caller: Who) {
      let book = await owned(id, caller)
      if (book.page_drawing) {
        throw new Refusal('The character sheet is still drawing.')
      }
      if (book.drawing) {
        await db.apply([{
          entity: book.entity,
          drawing: { attempt: book.drawing.attempt + 1 },
        }])
      }
    },
    /** Ask for every page not yet drawn for what it says now: puzzles are
     * laid out here, and each drawing is saved where the app's drawing
     * builders (seed.json) draw it, a story's pages once its character sheet
     * is drawn and each later page beside the first. */
    async draw(id: unknown, caller: Who) {
      let book = await owned(id, caller), all = await pages(book)
      if (complete(book, all)) return { book, pages: all, complete: true }
      let look = await style(book),
        story = book.coloring_book.mode !== 'free',
        scenes = all.filter((p) => !p.coloring_page.activity),
        [first] = scenes,
        sheet = fingerprint(book),
        changes: Bundle[] = []
      let ask = async (
        row: Book | Page,
        prompt: string,
        extra: Bundle | Record<string, unknown> = {},
      ) => {
        let input = inputOf(book, row),
          name = 'coloring_page' in row ? 'coloring_page' : 'coloring_book',
          art = io.preview && { ...await io.preview(input), input }
        changes.push({
          entity: row.entity,
          ...art
            ? { [name === 'coloring_page' ? 'artwork' : 'character_art']: art }
            : {
              drawing: { prompt, input, attempt: row.drawing?.attempt ?? 0 },
              ...extra,
            },
          $was: was(row, [name]),
        })
      }
      for (let page of all.filter((p) => !current(book, p))) {
        if (page.coloring_page.activity) {
          let art = await io.puzzle(
            page.coloring_page.activity,
            book.coloring_book.age,
            book.coloring_book.prompt,
            page.coloring_page.seed,
          )
          changes.push({
            entity: page.entity,
            artwork: { ...art, input: fingerprint(book, page) },
            $was: was(page, ['coloring_page']),
          })
        } else if (!story) {
          await ask(page, singlePrompt(book, page, look))
        } else {
          let anchored = page !== first
          await ask(page, pagePrompt(book, page, look, anchored), {
            drawing_sheet: { input: sheet },
            drawing_anchor: anchored
              ? { page: first.entity.eid, input: fingerprint(book, first) }
              : null,
          })
        }
      }
      if (
        story && scenes.some((p) => !current(book, p)) &&
        book.character_art?.input !== sheet
      ) await ask(book, characterPrompt(book, look))
      if (changes.length) await db.apply(changes)
      book = await owned(id, caller)
      all = await pages(book)
      return { book, pages: all, complete: complete(book, all) }
    },
    async consent(id: unknown, agree: boolean, caller: Who) {
      let book = await owned(id, caller)
      await db.apply([{
        entity: book.entity,
        gallery_consent: agree ? { at: new Date().toISOString() } : null,
      }])
    },
  }
}
