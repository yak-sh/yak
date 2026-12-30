import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert'
import { test } from '@yaks/testing'
import { encode } from 'fast-png'
import { decodePDFRawStream, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib'
import { memory } from '../printbound/storefront_fixture.ts'
import { font } from '../../packages/print/font_fixture.ts'
import { inspect } from '@yaks/print/inspection'
import manifest from './vocab.json' with { type: 'json' }
import { type Book, fingerprint, type Page } from './model.ts'
import { STORY, story } from './story.ts'
import { printable, printableRequest } from './printable.ts'
import { placed } from './pages/chrome.ts'

let place = placed(
  'https://crayonbloom.test/studio/printable',
  '/studio/printable',
)
let runtime = { preview: true, font: 'f'.repeat(64) }
let fixture = async (mode = 'free') => {
  let { db } = memory(manifest)
  let book: Book = {
    entity: { eid: crypto.randomUUID() },
    doc: { title: 'Across the bridge', body: '' },
    coloring_book: {
      owner: crypto.randomUUID(),
      prompt: 'A child follows the river to a treehouse.',
      age: '4-8',
      style: crypto.randomUUID(),
      character: 'A striped hat',
      mode,
      personalization: '',
      dedication: '',
    },
  }
  await db.apply([book])
  let read = async () =>
    (await db.query(
      `.entity.eid=${book.entity.eid}&?doc&?coloring_book&?story_request&?book_print_preparation`,
    ))[0] as Book
  // The story builder's answer for the book: a take, or a failure.
  let answered = async (answer: Record<string, unknown>) => {
    let build = crypto.randomUUID()
    await db.apply([
      {
        entity: { eid: build },
        build: { for: book.entity.eid, builder: STORY },
        ...answer.failed ? { failed: answer.failed } : {},
      },
      ...answer.failed ? [] : [{
        entity: { eid: crypto.randomUUID() },
        built: { build, current: true },
        story_suggestion: answer,
      }],
    ])
  }
  return { db, book, read, answered }
}
let suggestion = {
  character: 'A girl in a striped hat',
  pages: [1, 2, 3].map((n) => ({ prompt: `Scene ${n}`, caption: `Line ${n}` })),
}

test('a new book asks the writer for 24 coloring pages', async () => {
  let f = await fixture('story')
  await story(f.db, { ...runtime, preview: false })(f.book)
  assertStringIncludes(
    ((await f.read()).story_request as { prompt: string }).prompt,
    'in 24 pages',
  )
})

test('a suggested story lays out as pages the parent edits, keeping their idea', async () => {
  let f = await fixture(), suggest = story(f.db, { ...runtime, preview: false })
  assertEquals((await suggest(f.book)).pending, true)
  assertEquals((await suggest(await f.read())).pending, true)
  await f.answered(suggestion)
  assertEquals((await suggest(await f.read())).pending, false)
  let saved = await f.read(),
    pages = await f.db.query(
      `.coloring_page.book=${saved.entity.eid}&?coloring_page`,
    )
  assertEquals(saved.coloring_book.prompt, f.book.coloring_book.prompt)
  assertEquals(saved.doc.body, 'Line 1\n\nLine 2\n\nLine 3')
  assertEquals(pages.length, 3)
  assertEquals(saved.story_request, undefined)
})

test('a preview store lays out its fixture story at once', async () => {
  let f = await fixture()
  await f.db.apply([{
    entity: f.book.entity,
    book_print_preparation: {
      document: crypto.randomUUID(),
      source: 'earlier',
    },
  }])
  assertEquals((await story(f.db, runtime)(f.book)).pending, false)
  let saved = await f.read()
  assertEquals(saved.doc.body.split('\n\n').length, 4)
  assertEquals(saved.book_print_preparation, undefined)
})

test('an edit made while a story is pending is never replaced by that suggestion', async () => {
  let f = await fixture(), suggest = story(f.db, { ...runtime, preview: false })
  await suggest(f.book)
  await f.db.apply([{
    entity: f.book.entity,
    doc: { body: 'Keep my new ending.' },
  }])
  await f.answered(suggestion)
  await assertRejects(async () => suggest(await f.read()))
  assertEquals((await f.read()).doc.body, 'Keep my new ending.')
  assertEquals((await f.read()).story_request, undefined)
})

test('a free printable retains the selected artwork pixels in a one-page Letter PDF', async () => {
  let f = await fixture(),
    page: Page = {
      entity: { eid: crypto.randomUUID() },
      coloring_page: {
        book: f.book.entity.eid,
        position: 1,
        prompt: f.book.coloring_book.prompt,
        caption: '',
        activity: '',
        seed: 0,
      },
    }
  page.artwork = {
    blob: 'a'.repeat(64),
    hash: 'a'.repeat(64),
    mime: 'image/png',
    input: fingerprint(f.book, page),
  }
  let pixels = Uint8Array.from(
    { length: 16 * 20 * 3 },
    (_, i) => Math.floor(i / 3) % 7 === 0 ? 0 : 255,
  )
  let image = encode({ width: 16, height: 20, channels: 3, data: pixels })
  let output = await printable(
    {
      fetch: (path) =>
        Promise.resolve(
          new Response(
            new Uint8Array(path.endsWith(runtime.font) ? font : image),
          ),
        ),
    },
    runtime,
    f.book,
    page,
  )
  assertEquals(output.headers.get('content-type'), 'application/pdf')
  let bytes = new Uint8Array(await output.arrayBuffer()),
    sheets = await inspect(bytes)
  let pdf = await PDFDocument.load(bytes)
  let embedded = pdf.context.enumerateIndirectObjects().map(([, object]) =>
    object
  ).find((object) =>
    object instanceof PDFRawStream &&
    object.dict.get(PDFName.of('Subtype'))?.toString() === '/Image'
  ) as PDFRawStream
  assertEquals(decodePDFRawStream(embedded).decode(), pixels)
  assertEquals(
    sheets.map((
      p,
    ) => [p.width, p.height, p.images.map((i) => [i.width, i.height])]),
    [[612, 792, [[16, 20]]]],
  )
})

test('free printable requests enqueue one retained job and perform no layout in the ordinary request', async () => {
  let f = await fixture(),
    page: Page = {
      entity: { eid: crypto.randomUUID() },
      coloring_page: {
        book: f.book.entity.eid,
        position: 1,
        prompt: '',
        caption: '',
        activity: '',
        seed: 0,
      },
    }
  page.artwork = {
    blob: 'a'.repeat(64),
    hash: 'a'.repeat(64),
    mime: 'image/png',
    input: fingerprint(f.book, page),
  }
  await f.db.apply([page, {
    entity: { eid: crypto.randomUUID() },
    tool: { name: 'coloring_printable' },
  }])
  let app = {
    fetch: () => {
      throw new Error('Layout or bytes were fetched in the ordinary request')
    },
  }
  assertEquals(
    (await printableRequest(f.db, app, f.book, page, place)).status,
    202,
  )
  let [saved] = await f.db.query(
    `.entity.eid=${page.entity.eid}&?coloring_page&?artwork&?page_printable_job`,
  ) as Page[]
  assertEquals(
    (await printableRequest(f.db, app, f.book, saved, place)).status,
    202,
  )
  let jobs = await f.db.query('.printable_job&?call&?wake')
  assertEquals(jobs.length, 1)
  assertEquals((jobs[0].call as { args: unknown }).args, {
    job: jobs[0].entity.eid,
  })
})

test('a story request that failed or came back unreadable is asked for again', async () => {
  for (
    let answer of [{ failed: { reason: 'restart' } }, { pages: [] }]
  ) {
    let f = await fixture(),
      suggest = story(f.db, { ...runtime, preview: false })
    await suggest(f.book)
    await f.answered(answer)
    await assertRejects(async () => suggest(await f.read()))
    assertEquals((await f.read()).story_request, undefined)
    assertEquals((await suggest(await f.read())).pending, true)
  }
})
