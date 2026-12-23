import { assertEquals, assertRejects } from '@std/assert'
import { test } from '@yaks/testing'
import { memory } from '../printbound/storefront_fixture.ts'
import manifest from './vocab.json' with { type: 'json' }
import { type Book, fingerprint, type Page } from './model.ts'
import { edition, printer, printing, seller } from './printing.ts'
import { fetchApp } from './worker.ts'
import { APPROVE } from './approve.ts'
import { Refusal } from '@yaks/store'
import { runtime } from '@yaks/print/runtime'
import { commands, quoteStep } from '@yaks/print/service'
import type { ShippingLevel } from '@yaks/print/shared-checkout'
import { each } from '@yaks/print/pricing'
import { first, pricing } from './offer.ts'

// The words the workflow's approval step writes beside the app's own.
let words = {
  $defs: {
    ...manifest.$defs,
    service_quote: {
      component: true,
      type: 'object',
      properties: { snapshot: { type: 'string' } },
    },
    decided: {
      component: true,
      type: 'object',
      properties: { choice: { type: 'string' } },
    },
  },
}

let cover = () => Promise.resolve('f'.repeat(64))

let fixture = async () => {
  let { db, binding } = memory(words)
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
      `.entity.eid=${book.entity.eid}&?doc&?coloring_book&?book_print_preparation&?book_print_review&?book_print_quote&?book_print_receipt`,
    ))[0] as Book
  return { db, binding, book, page, read }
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
  let drawing = true
  let wrap = () => drawing ? Promise.resolve(undefined) : cover()
  let press = printing(
    f.db,
    {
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
    },
    () => (name, args) => {
      requests.push([name, args])
      if (name === 'prepare') {
        return Promise.resolve(ready ? composed : { id: job, pending: true })
      }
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
      if (name === 'quote') {
        return Promise.resolve({ id: asked, pending: true })
      }
      if (name === 'quote_status') {
        return Promise.resolve(
          priced
            ? { id: crypto.randomUUID(), document: job }
            : { id: asked, pending: true },
        )
      }
      throw new Error('Checkout before review')
    },
    wrap,
  )
  assertEquals((await press.prepare(f.book, [f.page])).pending, true)
  assertEquals(requests, [])
  drawing = false
  await press.preparation(await f.read(), [f.page])
  let pending = await f.read()
  assertEquals(pending.book_print_review, undefined)
  await assertRejects(() => press.quote(pending, [f.page], {}))
  await press.prepare(pending, [f.page])
  let first = requests[0][1], resumed = requests[1][1]
  assertEquals(first.document, undefined)
  assertEquals(resumed.document, job)
  assertEquals(resumed.front, undefined)
  assertEquals(new URL(String(resumed.wrap)).pathname, '/' + await cover())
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
  assertEquals(reviewed.book_print_preparation, undefined)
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
  // A retry can also get the finished document straight from prepare.
  ready = false
  await press.prepare(await f.read(), [f.page])
  ready = true
  await press.prepare(await f.read(), [f.page])
  assertEquals((await f.read()).book_print_preparation, undefined)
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

test('a preview book ships at the chosen rate for the latest address, with single-rate checkout still available', async () => {
  let { db, binding, book, page, read } = await fixture()
  let document = crypto.randomUUID()
  let who = { person: book.coloring_book.owner, seller: crypto.randomUUID() }
  await db.apply([
    ...['print_step', 'print_quote_step'].map((name) => ({
      entity: { eid: crypto.randomUUID() },
      tool: { name },
    })),
    {
      entity: { eid: crypto.randomUUID() },
      print_service: {
        preview: true,
        margin: 0,
        exact: true,
        contact: 'books@example.com',
      },
    },
    {
      entity: { eid: document },
      print_preparation: {
        person: who.person,
        state: {
          draft: {
            pages: [
              ...Array.from({ length: 24 }, () => ({ kind: 'image' })),
              ...Array.from({ length: 8 }, () => ({ kind: 'puzzle' })),
            ],
          },
        },
      },
      print_document: {
        manifest: {
          title: book.doc.title,
          revision: 'c'.repeat(64),
          specification: { id: 'coloring', sku: 'coloring-sku' },
          interior: { pages: 32 },
          pages: [],
        },
      },
    },
    {
      entity: book.entity,
      book_print_review: {
        revision: document,
        document: {
          id: document,
          source: edition(book, [page]),
        },
      },
    },
    {
      entity: { eid: crypto.randomUUID() },
      print_approval: { book: book.entity.eid, revision: document },
      built: { current: true },
      decided: { choice: APPROVE },
    },
  ])
  let ports = await runtime(
    { APP: binding },
    seller(new URL('https://fixture.test/'), book.entity.eid),
  )
  ports.sleep = async () => {
    for (let { entity } of await db.query('.print_quoting')) {
      await quoteStep(ports, entity.eid)
    }
  }
  ports.issue = async (quote) => {
    await db.apply([{
      entity: { eid: quote.id },
      service_quote: { snapshot: JSON.stringify(quote) },
    }])
    return quote
  }
  let press = printing(
    db,
    binding,
    () => (name, args) => commands(ports)(name, args, who),
    cover,
  )
  let address = {
    name: 'Ada',
    street1: '1 Elm St',
    city: 'Sturgis',
    state_code: 'mi',
    country_code: 'us',
    postcode: '49091',
    phone_number: '269-555-0142',
  }
  let single = await press.quote(await read(), [page], {
    address,
    quantity: 1,
    shipping: 'MAIL',
  })
  let prior = await press.purchase(await read(), [page])
  assertEquals(prior.quote, single.id)
  let next = await press.quote(await read(), [page], {
    address: { ...address, street1: '2 Elm St' },
    quantity: 2,
  })
  let options = next.levels as ShippingLevel[]
  // The first copy at CrayonBloom's copy price, the second as an extra.
  assertEquals(
    next.subtotal,
    first(24) + each(pricing, 700, 'coloring'),
  )
  assertEquals(options[0].copies, {
    first: first(24),
    extra: each(pricing, 700, 'coloring'),
  })
  let priced = await read()
  await assertRejects(() => press.purchase(priced, [page], single.id), Refusal)
  await assertRejects(() => press.purchase(priced, [page]), Refusal)
  let express = options.find((level) => level.shipping.id === 'EXPRESS')!
  let receipt = await press.purchase(priced, [page], express.id)
  assertEquals(
    receipt.checkout,
    'https://fixture.test/studio/book/' + book.entity.eid + '?preview=1',
  )
  let bought = await read()
  await assertRejects(() => press.cancel(bought, prior.id), Refusal)
  let order = await ports.orders.read(express.id)
  assertEquals(order.print_cancel, undefined)
  assertEquals(order.print_order.print.address, {
    ...address,
    street1: '2 Elm St',
    country_code: 'US',
    state_code: 'MI',
  })
  assertEquals(order.print_order.print.shipping, 'EXPRESS')
  assertEquals(order.print_order.print.quantity, 2)
  let payment = await ports.payment(order)
  assertEquals(payment?.total, express.total)
  let returning = async () => {
    let response = await fetchApp(
      new Request('https://fixture.test/studio/book?id=' + book.entity.eid, {
        headers: { 'x-yak-person': who.person! },
      }),
      { APP: binding, STORE: binding, FILES: binding },
    )
    assertEquals(response.status, 200)
    return (await response.json()).book.book_print_receipt.receipt
  }
  assertEquals((await returning()).checkout, receipt.checkout)
  await ports.orders.patch(express.id, { print_expired: { at: ports.now() } })
  let expired = await returning()
  assertEquals([expired.status, expired.checkout], ['expired', undefined])
  // A payment that reached the store after expiry belongs to the ordered
  // edition even if the parent has already started editing a new one.
  await ports.orders.patch(express.id, { print_paid: payment })
  await db.apply([{
    entity: book.entity,
    doc: { title: 'A new bridge' },
    book_print_review: null,
  }])
  let paid = await returning()
  assertEquals([paid.status, paid.checkout, paid.title, paid.payment], [
    'awaiting_review',
    undefined,
    book.doc.title,
    { total: express.total, currency: 'usd' },
  ])
  assertEquals(
    (await ports.orders.read(String(single.id))).print_order.print.address
      .street1,
    '1 Elm St',
  )
})

test('a refused pending quote leaves the book readable with the reason to correct the address', async () => {
  let f = await fixture()
  let reason = 'Choose another address.'
  await f.db.apply([{
    entity: f.book.entity,
    book_print_quote: { quote: { pending: true, id: crypto.randomUUID() } },
  }])
  let press = printing(f.db, f.binding, () => () => {
    throw new Refusal(reason, 400)
  }, cover)
  assertEquals(await press.quoting(await f.read()), { failed: reason })
  assertEquals((await f.read()).book_print_quote?.quote, { failed: reason })
})
