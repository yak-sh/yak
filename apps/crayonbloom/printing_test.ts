import { assertEquals, assertRejects } from '@std/assert'
import { test } from '@yaks/testing'
import { memory } from '../printbound/storefront_fixture.ts'
import manifest from './vocab.json' with { type: 'json' }
import { type Book, fingerprint, type Page } from './model.ts'
import {
  connecting,
  edition,
  OPERATIONS,
  printer,
  printing,
} from './printing.ts'
import { APPROVE } from './approve.ts'
import { Refusal } from './db.ts'

// The words the workflow's approval step writes beside the app's own.
let words = {
  $defs: {
    ...manifest.$defs,
    built: {
      component: true,
      type: 'object',
      properties: { current: { type: 'boolean' } },
    },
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
      `.entity.eid=${book.entity.eid}&?doc&?coloring_book&?print_preparation&?print_review&?print_quote`,
    ))[0] as Book
  return { db, book, page, read }
}

test('the consumer renews original artwork tickets on resume, only reviews a complete composed document, and quotes it once approved', async () => {
  let f = await fixture(),
    job = crypto.randomUUID(),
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
  }, (name, args) => {
    requests.push([name, args])
    if (name === 'prepare') return Promise.resolve({ id: job, pending: true })
    if (name === 'document_status') {
      return Promise.resolve(
        failed
          ? {
            id: job,
            pending: false,
            error: 'Reconnect PrintBound before resuming.',
          }
          : ready
          ? composed
          : { id: job, pending: true },
      )
    }
    if (name === 'quote') {
      return Promise.resolve({ id: crypto.randomUUID(), document: job })
    }
    throw new Error('Checkout before review')
  }, { preview: true, font: '', printer: '', model: '' })
  await press.prepare(f.book, [f.page])
  let pending = await f.read()
  assertEquals(pending.print_review, undefined)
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
    'Reconnect PrintBound',
  )
  assertEquals((await f.read()).print_review, undefined)
  failed = false
  ready = true
  await press.preparation(pending, [f.page])
  let reviewed = await f.read()
  assertEquals(
    reviewed.print_review?.document.source,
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
})

test('the service adapter unwraps the shared command answer envelope', async () => {
  let call = printer({
    fetch: () =>
      Promise.resolve(
        Response.json({
          value: { answer: JSON.stringify({ id: 'prepared', pending: true }) },
        }),
      ),
  }, crypto.randomUUID())
  assertEquals(await call('prepare', {}), { id: 'prepared', pending: true })
})

test('a PrintBound failure answers the person on the card, never the failure itself', async () => {
  let call = printer({
    fetch: () =>
      Promise.resolve(
        Response.json({
          error: {
            code: 'failed',
            message: 'Lulu authentication failed (403)',
            request_id: 'r1',
          },
        }, { status: 500 }),
      ),
  }, crypto.randomUUID())
  let refused = await assertRejects(() => call('quote', {}), Refusal)
  assertEquals(refused.status, 424)
  assertEquals(
    refused.message,
    'PrintBound could not finish that just now. Your book is kept; try again in a little while. (Request r1.)',
  )
})

test("PrintBound's refusal reaches the person in PrintBound's words", async () => {
  let call = printer({
    fetch: () =>
      Promise.resolve(
        Response.json({
          error: {
            code: 'access',
            message: 'PrintBound cannot reach Lulu for you',
          },
        }, { status: 403 }),
      ),
  }, crypto.randomUUID())
  let refused = await assertRejects(() => call('quote', {}), Refusal)
  assertEquals(refused.status, 403)
  assertEquals(refused.message, 'PrintBound cannot reach Lulu for you')
})

test('connecting asks for the operations and answers the page where the parent allows them, which returns to their book', async () => {
  let sent: unknown[] = []
  let service = crypto.randomUUID()
  let connect = connecting({
    fetch: (path: string, init?: RequestInit) => {
      sent.push([path, JSON.parse(String(init!.body))])
      return Promise.resolve(Response.json({ url: 'https://yaks.app/allow' }))
    },
  }, service)
  let book = 'https://crayonbloom.com/studio/book/1'
  assertEquals(await connect(book), { url: 'https://yaks.app/allow' })
  assertEquals(sent, [['/service/connect', {
    service,
    operations: OPERATIONS,
    return: book,
  }]])
})
