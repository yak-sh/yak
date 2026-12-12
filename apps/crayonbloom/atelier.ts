import { type Bundle, derivedEid, sha256, token } from '@yaks/graph'
import { anchored, anchoredPhotos, photoScene } from '@yaks/print/illustration'
import { products } from '@yaks/print/products'
import { identifier, Refusal, type Store, was } from '@yaks/store'
import { allowed, principal, type Who } from '@yaks/store/caller'
import {
  type Art,
  type Book,
  complete,
  coverKey,
  current,
  type Drawn,
  fingerprint,
  input,
  ordered,
  type Page,
  storyPages,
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
import { layout, type Story, words } from './story.ts'
import { profile } from './puzzles.ts'

export type AtelierIO = {
  photos(book: Book): Promise<string[]>
  puzzle(
    activity: string,
    age: string,
    text: string,
    seed: number,
  ): Promise<Omit<Art, 'input'>>
  /** A preview store keeps fixture art for an input in place of a drawing,
   * so it spends nothing on a model. */
  preview?: (input: string, wrap?: boolean) => Promise<Omit<Art, 'input'>>
}
let selected = [
  'doc',
  'coloring_book',
  'character_art',
  'book_photos',
  'book_chat',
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
let failedBuild = async (db: Store, id: string, builder?: string) => {
  let filter = builder ? `&.build.builder=${builder}` : ''
  let rows = await db.query(
    `.build.for=${id}${filter}&.build.variant=main&.failed&?build`,
  )
  return rows.some((row) => !(row.build as { stale?: boolean }).stale)
}
// This builder runs once per library style. A second parent using the same
// style never puts their book or their character sheet in the shared drawing.
let swatchFailed = (db: Store, style: string) =>
  failedBuild(db, style, 'e4248740-3fc6-43b1-a402-d40dbbbb5279')

let boardId = (book: Book) =>
  derivedEid('CrayonBloom scenery ' + book.entity.eid)

let originals = (book: Book) => {
  if (book.book_photos && !book.book_photos.photos?.length) {
    throw new Refusal(
      'These photos were deleted after approval. Add the photos again or remove the references to redraw.',
    )
  }
  return book.book_photos?.photos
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
      if (row.drawing?.rejected) {
        row.page_failed = {
          message:
            'We couldn’t confirm this drawing matches the story. Redraw it to try again.',
        }
      } else if (failed) {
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
    let waiting = all.filter((p) => p.page_drawing)
    let missing = waiting.some((p) => p.drawing_anchor?.style) &&
      await swatchFailed(db, book.coloring_book.style)
    let boardMissing = waiting.some((p) => p.drawing_sheet?.board) &&
      await failedBuild(db, boardId(book))
    // A page waiting on art that could not be drawn says so.
    for (let page of waiting) {
      let anchor = all.find((p) => p.entity.eid === page.drawing_anchor?.page)
      // A retry changes the old first page's fingerprint. A dependent
      // waiting for the previous input is now ready for a fresh draw.
      if (
        page.drawing_anchor?.input &&
        (!anchor || fingerprint(book, anchor) !== page.drawing_anchor.input)
      ) {
        delete page.page_drawing
        continue
      }
      let waits = anchor?.page_failed
        ? `Page ${anchor.coloring_page.position} could not be drawn; redraw it first.`
        : page.drawing_anchor?.style && missing
        ? 'The style sample could not be drawn. Redraw this page to try again.'
        : page.drawing_sheet?.board && boardMissing
        ? 'The places and objects could not be drawn. Redraw this page to try again.'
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
            ...await io.preview(input),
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
  return {
    sheet,
    owned,
    async cover(book: Book, pages: Page[], resume: boolean) {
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
      if (io.preview) return (await io.preview(input, true)).blob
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
    },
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
    async save(value: Record<string, unknown>, caller: Who, script?: Story) {
      let title = String(value.title ?? '').trim().slice(0, 120) ||
          'Untitled coloring book',
        body = script ? words(script) : String(value.body ?? ''),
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
      await db.apply([
        {
          entity,
          doc: { title, body },
          coloring_book: {
            ...settings,
            ...principal(caller),
            ...(old?.coloring_book.via ? { via: old.coloring_book.via } : {}),
          },
          ...(!old || script || old.doc.title !== title ||
              old.doc.body !== body ||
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
        },
        ...script
          ? layout(entity.eid, old ? await pages(old) : [], script)
          : [],
      ])
      return await owned(entity.eid, caller)
    },
    async outline(id: unknown, caller: Who) {
      let book = await owned(id, caller),
        previous = await pages(book),
        parts = storyPages(book.doc.body)
      // A page can carry a visual beat with no words or several paragraphs.
      // Re-splitting an unchanged script would lose those page boundaries.
      let scenes = previous.filter((p) => !p.coloring_page.activity)
      if (
        book.coloring_book.mode === 'story' && scenes.length &&
        words({ pages: scenes.map((p) => p.coloring_page) }) === book.doc.body
      ) return previous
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
          prompt: previous[position]?.coloring_page.caption === text
            ? previous[position].coloring_page.prompt
            : text,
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
      if (!page.coloring_page.activity) originals(book)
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
      originals(book)
      if (book.drawing) {
        await db.apply([{
          entity: book.entity,
          drawing: { attempt: book.drawing.attempt + 1 },
        }])
      }
    },
    /** Ask for every page not yet drawn for what it says now: puzzles are
     * laid out here, and each drawing is saved where the app's drawing
     * builders (seed.json) draw it. Story pages wait for all three references. */
    async draw(id: unknown, caller: Who) {
      let book = await owned(id, caller), all = await pages(book)
      if (complete(book, all)) return { book, pages: all, complete: true }
      let material = await style(book),
        { look } = material,
        story = !!book.book_photos || book.coloring_book.mode !== 'free',
        pending = all.filter((p) => !current(book, p) && !p.page_drawing),
        scenes = pending.filter((p) => !p.coloring_page.activity),
        narrative = plan(all),
        changes: Bundle[] = []
      for (let page of pending) {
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
      if (story && scenes.length) {
        changes.push(...await references(book, material))
        if (!io.preview) {
          let reference = await scenery(db, book, all, narrative)
          if (reference) changes.push(reference)
        }
      }
      if (changes.length) await db.apply(changes)
      book = await owned(id, caller)
      all = await pages(book)
      return { book, pages: all, complete: complete(book, all) }
    },
    async consent(id: unknown, agree: boolean, caller: Who) {
      let book = await owned(id, caller)
      if (agree && book.book_photos) {
        throw new Refusal('Pages drawn from photos stay private.')
      }
      await db.apply([{
        entity: book.entity,
        gallery_consent: agree ? { at: new Date().toISOString() } : null,
      }])
    },
  }
}
