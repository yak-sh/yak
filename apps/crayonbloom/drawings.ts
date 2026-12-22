// What the drawing builders (seed.json) are asked to draw for a book: the
// prompts and reference rows of its style sample, character sheet, places and
// objects, pages and cover. The drawing workflow calls `brief` for the pages;
// ./generation.ts keeps what the builders draw.
import { type Bundle, derivedEid, sha256, token } from '@yaks/graph'
import { anchored, anchoredPhotos, photoScene } from '@yaks/print/illustration'
import { products } from '@yaks/print/products'
import { identifier, Refusal, type Store, was } from '@yaks/store'
import {
  boardId,
  books,
  failedBuild,
  inputOf,
  originals,
  story,
  swatchFailed,
} from './books.ts'
import {
  type Art,
  type Book,
  coverKey,
  current,
  type Drawn,
  fingerprint,
  type Page,
  type Style,
} from './model.ts'
import {
  boardPrompt,
  characterPrompt,
  coverPrompt,
  pagePrompt,
  plan,
  singlePrompt,
  swatchPrompt,
} from './prompts.ts'

export type IO = {
  photos(book: Book): Promise<string[]>
  puzzle(book: Book, page: Page): Promise<Omit<Art, 'input'>>
  /** A preview store keeps fixture art for an input in place of a drawing,
   * so it spends nothing on a model. */
  preview?: (
    book: Book,
    input: string,
    wrap?: boolean,
  ) => Promise<Omit<Art, 'input'>>
}

let scenery = async (db: Store, book: Book, pages: Page[], story: string) => {
  let eid = boardId(book), input = fingerprint(book)
  let [saved] = await db.query<{
    scene_board?: { input: string; attempt: number; prompt: string }
  }>(`.entity.eid=${eid}&?scene_board`)
  let prior = saved?.scene_board
  // Keep the same designs as any surviving pages when editing the story.
  let reuse = prior?.input === input &&
    pages.some((p) =>
      p.drawing_sheet?.board === eid && (current(book, p) || p.page_drawing)
    )
  let prompt = reuse && prior ? prior.prompt : boardPrompt(book, story)
  let attempt = prior?.attempt ?? 0
  if (prior?.input === input && prior.prompt === prompt) {
    if (!await failedBuild(db, eid)) return
    attempt++
  }
  let photos = originals(book)
  return {
    entity: { eid },
    scene_board: {
      book: book.entity.eid,
      style: book.coloring_book.style,
      input,
      prompt,
      attempt,
    },
    photo_drawing: photos ? { photos } : null,
  }
}

export let drawings = (db: Store, io: IO) => {
  let desk = books(db)
  let style = async (book: Book) => {
    let [row] = await db.query(
      `.entity.eid=${
        identifier(book.coloring_book.style)
      }&?coloring_style&?doc&?swatch`,
    )
    if (!row?.coloring_style) throw new Refusal('Choose an art style.')
    let look = {
      ...(row.coloring_style as Style),
      name: String((row.doc as { title: string }).title),
    }
    return { look, swatch: row.swatch as { attempt: number } | undefined }
  }
  let request = async (
    book: Book,
    row: Book | Page,
    prompt: string,
    extra: Record<string, unknown> = {},
  ): Promise<Bundle> => {
    let photos = originals(book),
      input = inputOf(book, row),
      page = 'coloring_page' in row
    return {
      entity: row.entity,
      ...io.preview
        ? {
          [page ? 'artwork' : 'character_art']: {
            ...await io.preview(book, input),
            input,
            ...photos && page ? { private: true } : {},
          },
        }
        : {
          drawing: {
            prompt,
            input,
            attempt: (row.drawing?.attempt ?? 0) + (row.page_failed ? 1 : 0),
            corrected: null,
            rejected: null,
          },
          scene_review: null,
          photo_drawing: photos ? { photos } : null,
          ...extra,
        },
      $was: was(row, [page ? 'coloring_page' : 'coloring_book']),
    }
  }
  let sheet = async (book: Book, look?: Style) =>
    request(
      book,
      book,
      characterPrompt(book, look ?? (await style(book)).look),
    )
  let references = async (
    book: Book,
    { look, swatch }: Awaited<ReturnType<typeof style>>,
  ) => {
    let changes: Bundle[] = [], eid = book.coloring_book.style
    if (!io.preview && (!swatch || await swatchFailed(db, eid))) {
      changes.push({
        entity: { eid },
        swatch: {
          prompt: swatchPrompt(look),
          attempt: (swatch?.attempt ?? -1) + 1,
        },
      })
    }
    if (book.character_art?.input !== fingerprint(book) && !book.page_drawing) {
      changes.push(await sheet(book, look))
    }
    return changes
  }
  let scene = (book: Book, board?: string) => ({
    drawing_sheet: { input: fingerprint(book), board: board ?? null },
    drawing_anchor: {
      style: book.coloring_book.style,
      page: null,
      input: null,
    },
  })
  let cover = async (book: Book, pages: Page[], resume: boolean) => {
    if (pages.length > products.coloring.maximum) {
      throw new Refusal(
        `Choose up to ${products.coloring.maximum} pages for this book.`,
      )
    }
    let prompt = coverPrompt(book, pages),
      input = sha256(JSON.stringify([prompt, fingerprint(book)])),
      id = book.entity.eid,
      eid = derivedEid('coloring_cover|' + id)
    let [cover] = await db.query<Bundle & Drawn & { artwork?: Art }>(
      `.entity.eid=${eid}&?drawing&?artwork`,
    )
    let sheet = book.character_art?.input === fingerprint(book)
      ? book.character_art.blob
      : undefined
    if (sheet && cover?.artwork?.input === coverKey(input, sheet)) {
      return cover.artwork.blob
    }
    if (io.preview) return (await io.preview(book, input, true)).blob
    let attempt = cover?.drawing?.attempt ?? 0
    if (cover?.drawing?.input === input) {
      let failed = cover.drawing.rejected || await failedBuild(db, eid)
      if (resume) {
        if (
          failed || book.page_failed ||
          await swatchFailed(db, book.coloring_book.style)
        ) {
          throw new Refusal(
            'The cover did not finish drawing. Prepare your book again to retry.',
          )
        }
        return
      }
      if (failed) attempt++
    }
    // Approval deletes the originals, but the saved sheet is still private.
    let photos = book.book_photos || book.book_chat?.private
      ? await io.photos(book)
      : undefined
    if (book.book_photos && !photos?.length && !sheet) {
      throw new Refusal(
        'Add the photos again to draw a new character sheet.',
      )
    }
    let board = pages.find((page) => page.drawing_sheet?.board)?.drawing_sheet
      ?.board
    if (board) prompt += '\n\n' + anchored
    if (photos?.length) {
      prompt += '\n\n' + (board ? anchoredPhotos : photoScene)
    }
    await db.apply([...await references(book, await style(book)), {
      entity: { eid },
      coloring_cover: { book: id },
      drawing: { prompt, input, attempt, corrected: null, rejected: null },
      scene_review: null,
      photo_drawing: photos ? { photos } : null,
      ...scene(book, board),
      $was: cover ? was(cover, ['drawing']) : { entity: { eid: null } },
    }])
  }
  // The briefs for every page not yet drawn for what it says now: puzzles are
  // laid out here, and each drawing is saved where the app's drawing builders
  // draw it. Story pages wait there for all three references.
  let briefs = async (book: Book): Promise<Bundle[]> => {
    let all = await desk.pages(book),
      material = await style(book),
      { look } = material,
      pending = all.filter((p) => !current(book, p) && !p.page_drawing),
      scenes = pending.filter((p) => !p.coloring_page.activity),
      narrative = plan(all),
      changes: Bundle[] = []
    for (let page of pending) {
      if (page.coloring_page.activity) {
        changes.push({
          entity: page.entity,
          artwork: {
            ...await io.puzzle(book, page),
            input: fingerprint(book, page),
          },
          $was: was(page, ['coloring_page']),
        })
      } else if (!story(book)) {
        changes.push(
          await request(book, page, singlePrompt(book, page, look), {
            drawing_sheet: null,
            drawing_anchor: null,
          }),
        )
      } else {
        changes.push(
          await request(
            book,
            page,
            pagePrompt(book, page, look, narrative),
            scene(book, boardId(book)),
          ),
        )
      }
    }
    if (story(book) && scenes.length) {
      changes.push(...await references(book, material))
      if (!io.preview) {
        let reference = await scenery(db, book, all, narrative)
        if (reference) changes.push(reference)
      }
    }
    return changes
  }
  /** The workflow's answer to a parent's ask, as one write. A newer ask, or
   * one already answered, is left alone, so a run repeated after a cut-off
   * asks nothing twice. */
  let brief = async (id: string, ask: string) => {
    let settle = { draw_ask: { id: token(ask) } }
    try {
      // A book edited while its briefs were written is read again.
      for (let tries = 0; tries < 3; tries++) {
        let row = await desk.read(id)
        if (row?.draw_ask?.id !== ask) return { superseded: true }
        let { draw_ask: _, ...book } = row
        await desk.stood(book as Book, [book as Book])
        let changes = await briefs(book as Book)
        if (
          await db.guarded([...changes, {
            entity: row.entity,
            draw_ask: null,
            $was: settle,
          }])
        ) return { asked: true }
      }
      throw new Refusal('This book changed while drawing. Draw it again.')
    } catch (error) {
      await db.guarded([{
        entity: { eid: id },
        draw_ask: {
          error: error instanceof Refusal
            ? error.message
            : 'This drawing did not finish. Redraw it; your other pages are kept.',
        },
        $was: settle,
      }])
      if (!(error instanceof Refusal)) throw error
      return { refused: true }
    }
  }
  return { ...desk, sheet, cover, brief }
}
