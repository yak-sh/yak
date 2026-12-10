import { assertEquals, assertRejects } from '@std/assert'
import { test } from '@yaks/testing'
import { memory } from '../printbound/storefront_fixture.ts'
import manifest from './vocab.json' with { type: 'json' }
import { type Book, fingerprint, type Page } from './model.ts'
import { edition, printer, printing, seller } from './printing.ts'
import { APPROVE } from './approve.ts'
import { Refusal } from '@yaks/store'

// The words the workflow's approval step writes beside the app's own.
let words = {
  $defs: {
    ...manifest.$defs,
    decided: {
      component: true,
      type: 'object',
      properties: { choice: { type: 'string' } },
    },
  },
}

let fixture = async () => {
  let { db } = memory(words)
  let book: Book = {
    entity: { eid: crypto.randomUUID() },
    doc: { title: 'The bridge', body: '' },
    coloring_book: {
      owner: crypto.randomUUID(),
      prompt: 'Crossing the bridge',
      age: '4-8',
      style: crypto.randomUUID(),
      character: '',
      mode: 'coloring',
      personalization: '',
      dedication: '',
    },
  }
  let page: Page = {
    entity: { eid: crypto.randomUUID() },
    coloring_page: {
      book: book.entity.eid,
      position: 1,
      prompt: 'A bridge',
      caption: 'Across the river',
      activity: '',
      seed: 0,
    },
  }
  page.artwork = {
    blob: 'a'.repeat(64),
    hash: 'a'.repeat(64),
    mime: 'image/png',
    input: fingerprint(book, page),
  }
  await db.apply([book, page])
  let read = async () =>
    (await db.query(
      `.entity.eid=${book.entity.eid}&?doc&?coloring_book&?book_print_preparation&?book_print_review&?book_print_quote`,
    ))[0] as Book
  return { db, book, page, read }
}

test('the consumer renews original artwork tickets on resume, only reviews a complete composed document, and quotes it once approved and priced', async () => {
  let f = await fixture(),
    job = crypto.randomUUID(),
    asked = crypto.randomUUID(),
    priced = false,
    requests: [string, Record<string, unknown>][] = [],
    links = 0,
    ready = false,
    failed = false
  let composed = {
    id: job,
    revision: 'b'.repeat(64),
    pages: [{ blob: 'c'.repeat(64), role: 'interior', number: 1 }],
    interior: { blob: 'd'.repeat(64) },
    cover: { blob: 'e'.repeat(64) },
  }
  let press = printing(f.db, {
    fetch: (_path, init) => {
      let ids = JSON.parse(String(init?.body)).artifacts as string[]
      return Promise.resolve(
        Response.json({
          links: ids.map((artifact) => ({
            artifact,
            url: 'https://assets.example/' + artifact + '?ticket=' + ++links,
          })),
        }),
      )
    },
  }, () => (name, args) => {
    requests.push([name, args])
    if (name === 'prepare') return Promise.resolve({ id: job, pending: true })
    if (name === 'document_status') {
      return Promise.resolve(
        failed
          ? {
            id: job,
            pending: false,
            error: 'Resume the saved document.',
          }
          : ready
          ? composed
          : { id: job, pending: true },
      )
    }
    if (name === 'quote') return Promise.resolve({ id: asked, pending: true })
    if (name === 'quote_status') {
      return Promise.resolve(
        priced
          ? { id: crypto.randomUUID(), document: job }
          : { id: asked, pending: true },
      )
    }
    throw new Error('Checkout before review')
  }, { preview: true, font: '' })
  await press.prepare(f.book, [f.page])
  let pending = await f.read()
  assertEquals(pending.book_print_review, undefined)
  await assertRejects(() => press.quote(pending, [f.page], {}))
  await press.prepare(pending, [f.page])
  let first = requests[0][1], resumed = requests[1][1]
  assertEquals(first.document, undefined)
  assertEquals(resumed.document, job)
  assertEquals(resumed.front_bleed, false)
  assertEquals(resumed.product, 'coloring')
  let source = (value: Record<string, unknown>) =>
    new URL((value.pages as { blob: string }[])[0].blob)
  assertEquals(source(first).pathname, source(resumed).pathname)
  assertEquals(source(first).search === source(resumed).search, false)
  failed = true
  await assertRejects(
    () => press.preparation(pending, [f.page]),
    Error,
    'Resume the saved document',
  )
  assertEquals((await f.read()).book_print_review, undefined)
  failed = false
  ready = true
  await press.preparation(pending, [f.page])
  let reviewed = await f.read()
  assertEquals(
    reviewed.book_print_review?.document.source,
    edition(f.book, [f.page]),
  )
  await assertRejects(
    () => press.quote(reviewed, [f.page], { quantity: 1 }),
    Error,
    'Approve the print document',
  )
  await f.db.apply([{
    entity: { eid: crypto.randomUUID() },
    print_approval: { book: f.book.entity.eid, revision: job },
    built: { current: true },
    decided: { choice: APPROVE },
  }])
  await press.quote(reviewed, [f.page], { quantity: 1 })
  assertEquals(requests.at(-1)![1].document, job)
  // The printer answers the quote pending: it is asked after until priced.
  let pricing = await f.read()
  assertEquals(await press.quoting(pricing), { id: asked, pending: true })
  await assertRejects(
    () => press.purchase(pricing, [f.page]),
    Refusal,
    'still being worked out',
  )
  priced = true
  let quote = await press.quoting(await f.read())
  assertEquals(quote?.document, job)
  assertEquals((await f.read()).book_print_quote?.quote, quote)
})

test('a refusal from the print service reaches the parent on the card in its own words', async () => {
  // CrayonBloom's print settings, in preview: a fixture printer, no Lulu.
  let settings = { print_service: { preview: true, margin: 0, contact: 'c' } }
  let call = printer(
    {
      APP: {
        fetch: (path: string) =>
          Promise.resolve(
            Response.json(path.startsWith('/query') ? [settings] : {}),
          ),
      },
    },
    new Request('https://crayonbloom.test/studio/quote'),
    seller(new URL('https://crayonbloom.test/'), crypto.randomUUID()),
  )
  let refused = await assertRejects(() => call('quote', {}), Refusal)
  assertEquals(refused.status, 400)
  assertEquals(
    refused.message,
    'A signed-in person or guest receipt is required',
  )
})

test('checkout returns the parent to the book they bought from', () => {
  let book = crypto.randomUUID()
  let sold = seller(new URL('https://crayonbloom.test/'), book)
  assertEquals(sold.success('q'), `studio/book/${book}`)
  assertEquals(sold.cancel, `studio/book/${book}`)
})
