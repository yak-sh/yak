import { assertEquals, assertRejects } from '@std/assert'
import { test, until } from '@yaks/testing'
import manifest from './storefront-vocab.json' with { type: 'json' }
import { type Document, type Service, studio } from './source.ts'
import { memory } from './storefront_fixture.ts'

let alice = {
  person: '00000000-0000-4000-8000-000000000001',
  via: '00000000-0000-4000-8000-000000000003',
}
let bob = { person: '00000000-0000-4000-8000-000000000002', via: alice.via }
let doc: Document = {
  id: '00000000-0000-4000-8000-000000000004',
  revision: 'a'.repeat(64),
  pages: [{
    number: 1,
    role: 'interior',
    blob: 'b'.repeat(64),
    hash: 'b'.repeat(64),
  }],
  interior: { blob: 'c'.repeat(64) },
  cover: { blob: 'd'.repeat(64) },
}
let text = {
  title: 'A saved conversation',
  markdown: '# Chapter one\n\nWords worth keeping.',
  author: 'A. Writer',
  dedication: 'For family',
}
let QUOTING = crypto.randomUUID()
let LEVELS = [crypto.randomUUID(), crypto.randomUUID()]
let fixture = (override?: (...args: Parameters<Service>) => unknown) => {
  let { db, g } = memory(manifest),
    calls: [string, Record<string, unknown>][] = []
  let respond: (...args: Parameters<Service>) => unknown = override ??
    ((name, args) => {
      calls.push([name, args])
      if (name === 'prepare') return doc
      if (name === 'quote_request') return { id: QUOTING, pending: true }
      if (name === 'quote_status') {
        return {
          document: doc.id,
          currency: 'usd',
          expires: new Date(Date.now() + 60_000).toISOString(),
          levels: ['MAIL', 'EXPRESS'].map((id, n) => ({
            id: LEVELS[n],
            shipping: { id, name: id, cents: 600 },
            total: 2400,
            arrival: { earliest: '', latest: '', estimated_by: 'the printer' },
          })),
        }
      }
      return {
        id: args.quote,
        document: doc.revision,
        seller: 'PrintBound',
        status: name === 'order_status' ? 'printing' : 'payment_pending',
      }
    })
  return {
    desk: studio(db, (...args) => Promise.resolve(respond(...args))),
    g,
    calls,
  }
}

test('saved guest input continues through sign-in and becomes private to the bound customer', async () => {
  let { desk } = fixture(), guest = { via: alice.via }
  let row = await desk.save(text, guest)
  assertEquals(
    (await desk.owned(row.entity.eid, alice)).book_source.markdown,
    text.markdown,
  )
  await desk.save({ ...text, id: row.entity.eid }, alice)
  await assertRejects(() => desk.owned(row.entity.eid, bob))
  assertEquals((await desk.shelf(bob)).length, 0)
  assertEquals((await desk.shelf(alice)).length, 1)
})

test('failed preparation cannot quote or take payment', async () => {
  let bought = 0,
    { desk } = fixture((name) => {
      if (name === 'prepare') throw new Error('Artwork failed')
      bought++
      return {}
    })
  let row = await desk.save(text, alice)
  await assertRejects(
    () => desk.prepare(row.entity.eid, alice),
    Error,
    'Artwork failed',
  )
  await assertRejects(() => desk.quote(row.entity.eid, {}, alice))
  await assertRejects(() => desk.purchase(row.entity.eid, 'MAIL', alice))
  assertEquals(bought, 0)
})

test('quote and checkout carry the reviewed document UUID and progress reads the provider', async () => {
  let { desk, calls } = fixture(), row = await desk.save(text, alice)
  await desk.prepare(row.entity.eid, alice)
  await desk.quote(row.entity.eid, {
    quantity: 2,
    address: { city: 'Chicago' },
  }, alice)
  await assertRejects(() => desk.purchase(row.entity.eid, 'EXPRESS', alice))
  await desk.quoting(row.entity.eid, alice)
  await assertRejects(() => desk.purchase(row.entity.eid, 'GROUND', alice))
  await desk.purchase(row.entity.eid, 'EXPRESS', alice)
  assertEquals(
    calls.find(([name]) => name === 'purchase')![1].quote,
    LEVELS[1],
  )
  assertEquals(
    calls.find(([name]) => name === 'quote_request')![1].document,
    doc.id,
  )
  assertEquals(
    calls.find(([name]) => name === 'quote_status')![1].request,
    QUOTING,
  )
  assertEquals(
    calls.find(([name]) => name === 'purchase')![1].document,
    doc.id,
  )
  assertEquals(
    (await desk.progress(row.entity.eid, alice))!.status,
    'printing',
  )
  await desk.save(
    { ...text, id: row.entity.eid, markdown: 'Changed words' },
    alice,
  )
  await assertRejects(() => desk.purchase(row.entity.eid, 'MAIL', alice))
})

test('an edit racing preparation preserves the edit and does not attach a stale document', async () => {
  let finish!: (document: Document) => void
  let { desk } = fixture(() =>
    new Promise((resolve) => {
      finish = resolve
    })
  )
  let row = await desk.save(text, alice),
    pending = desk.prepare(row.entity.eid, alice)
  await until(() => finish, { label: 'preparation reaching its service' })
  await desk.save(
    { ...text, id: row.entity.eid, markdown: 'The newer text' },
    alice,
  )
  finish(doc)
  await assertRejects(() => pending)
  let after = await desk.owned(row.entity.eid, alice)
  assertEquals(after.book_source.markdown, 'The newer text')
  assertEquals(after.book_prepared, undefined)
})

test('pending preparation resumes one stored job and never becomes a reviewed document early', async () => {
  let starts = 0,
    polls = 0,
    { desk } = fixture((name, args) => {
      if (name === 'prepare') {
        if (!args.document) starts++
        else assertEquals(args.document, doc.id)
        return { id: doc.id, pending: true }
      }
      if (name === 'document_status') {
        return ++polls < 2 ? { id: doc.id, pending: true } : doc
      }
      throw new Error('Payment was reached before review')
    })
  let row = await desk.save(text, alice)
  await desk.prepare(row.entity.eid, alice)
  await desk.prepare(row.entity.eid, alice)
  assertEquals(starts, 1)
  await assertRejects(() => desk.purchase(row.entity.eid, 'MAIL', alice))
  assertEquals((await desk.preparation(row.entity.eid, alice))?.pending, true)
  await desk.preparation(row.entity.eid, alice)
  assertEquals(
    (await desk.owned(row.entity.eid, alice)).book_prepared?.document.id,
    doc.id,
  )
})

test('a preparation input error preserves its job and resumes the same document after correction', async () => {
  let resumed: unknown, failed = true
  let { desk } = fixture((name, args) => {
    if (name === 'prepare') {
      resumed = args.document
      return { id: doc.id, pending: true }
    }
    if (name === 'document_status') {
      return failed
        ? {
          id: doc.id,
          pending: false,
          error: 'Page 2 cannot be read.',
        }
        : doc
    }
    throw new Error('Checkout reached before review')
  })
  let row = await desk.save(text, alice)
  await desk.prepare(row.entity.eid, alice)
  await assertRejects(
    () => desk.preparation(row.entity.eid, alice),
    Error,
    'Page 2 cannot be read',
  )
  await assertRejects(() => desk.purchase(row.entity.eid, 'MAIL', alice))
  failed = false
  await desk.prepare(row.entity.eid, alice)
  assertEquals(resumed, doc.id)
  await desk.preparation(row.entity.eid, alice)
  assertEquals(
    (await desk.owned(row.entity.eid, alice)).book_prepared?.document.id,
    doc.id,
  )
})

test('a signed continuation binds a guest book before its quote or receipt can be shared by the browser', async () => {
  let { desk } = fixture(), row = await desk.save(text, { via: alice.via })
  await desk.prepare(row.entity.eid, { via: alice.via })
  await desk.quote(row.entity.eid, {}, alice)
  await desk.quoting(row.entity.eid, alice)
  await assertRejects(() => desk.owned(row.entity.eid, bob))
  await assertRejects(() => desk.purchase(row.entity.eid, 'MAIL', bob))
  assertEquals(
    (await desk.owned(row.entity.eid, alice)).book_source.owner,
    alice.person,
  )
})

test('a prior vouched browser restores an unopened guest book only to its person', async () => {
  let { desk } = fixture(), row = await desk.save(text, { via: alice.via })
  let signed = {
    person: alice.person,
    via: crypto.randomUUID(),
    browsers: [alice.via],
  }
  assertEquals((await desk.shelf(signed)).map((b) => b.entity.eid), [
    row.entity.eid,
  ])
  await assertRejects(() =>
    desk.owned(row.entity.eid, { person: bob.person, via: crypto.randomUUID() })
  )
  assertEquals(
    (await desk.owned(row.entity.eid, signed)).book_source.owner,
    alice.person,
  )
  await assertRejects(() =>
    desk.owned(row.entity.eid, {
      person: bob.person,
      via: crypto.randomUUID(),
      browsers: [alice.via],
    })
  )
})

test('an uploaded PDF survives later saves and prepares as a hardcover from its own cover', async () => {
  let { desk, calls } = fixture()
  let row = await desk.save({ title: 'Amelia’s Christmas Ballet' }, alice)
  let pdf = { blob: 'e'.repeat(64), name: 'ballet.pdf' }
  await desk.attach(row.entity.eid, 'pdf', pdf, alice)
  let saved = await desk.save(
    { title: 'Amelia’s Ballet', id: row.entity.eid },
    alice,
  )
  assertEquals(saved.book_source.pdf_name, 'ballet.pdf')
  await desk.prepare(row.entity.eid, alice)
  let cover = { blob: 'f'.repeat(64), name: 'front.jpg' }
  let covered = await desk.attach(row.entity.eid, 'cover', cover, alice)
  assertEquals(covered.book_prepared, undefined)
  await desk.prepare(row.entity.eid, alice)
  assertEquals(
    calls.filter(([name]) => name === 'prepare').map(([, args]) => args),
    [pdf.blob, cover.blob].map((front) => ({
      title: 'Amelia’s Ballet',
      pdf: pdf.blob,
      front,
      frontPage: 1,
      lettered: true,
      product: 'hardcover',
    })),
  )
})

test('a book prints as the parts its author chose, the rest as usual, until they choose the usual again', async () => {
  let { desk, calls } = fixture()
  let row = await desk.save({ ...text, binding: 'casewrap' }, alice)
  assertEquals(row.book_source.format, { binding: 'casewrap' })
  await desk.prepare(row.entity.eid, alice)
  await assertRejects(
    () =>
      desk.save(
        { ...text, id: row.entity.eid, binding: 'casewrap', trim: 'comic' },
        alice,
      ),
    Error,
    'together',
  )
  let usual = await desk.save({ ...text, id: row.entity.eid }, alice)
  assertEquals(usual.book_source.format ?? null, null)
  assertEquals(usual.book_prepared, undefined)
  await desk.prepare(row.entity.eid, alice)
  assertEquals(
    calls.filter(([name]) => name === 'prepare').map(([, args]) =>
      args.product
    ),
    ['0600X0900.BW.STD.CW.060UC444.MXX', 'text'],
  )
})
