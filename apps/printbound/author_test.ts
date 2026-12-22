import { selected } from '@yaks/builders'
import { render } from '@yaks/builders/model'
import { type Bundle } from '@yaks/graph'
import { script } from '@yaks/print/illustration'
import seed from './seed.json' with { type: 'json' }
import { drawingFixture, png, upload } from './photos_fixture.ts'
import { digest } from '@yaks/blob/browser'
import { referenceProbe } from '@yaks/platform/reference-probe'
import { equal, match, ok, test } from '@yaks/testing'
import { sequencing } from '../../packages/session/append.ts'
import type { Author } from './author.ts'
import { PORTRAITS, SHEET } from './characters.ts'
import { memory } from './storefront_fixture.ts'
import manifest from './vocab.json' with { type: 'json' }
import worker from './worker.ts'
import { custom } from './offer.ts'

let base = 'https://checks.yaks.app/book/'
let photo = 'c'.repeat(64)
let page =
  'Page 2\n“Pops?”\nPicture: At dusk, Nell peers under the bridge. A familiar red cap floats by.'

let visit = async (ready = true) => {
  let { g, db, binding } = memory(manifest)
  g.use({ name: 'entry allocation', hooks: { precondition: sequencing } })
  let via = crypto.randomUUID()
  let origin = new URL(base).origin
  let headers = {
    'x-yak-app': 'book',
    'x-yak-app-eid': crypto.randomUUID(),
    'x-yak-via': via,
    origin,
  }
  await db.apply([{
    entity: { eid: crypto.randomUUID() },
    print_service: {
      sandbox: true,
      margin: 2000,
      contact: 'hello@printbound.net',
    },
  }])
  let files = referenceProbe('book', ready)
  let { APP, FILES, draw } = drawingFixture(db, binding, files)
  let read = async (path: string, init?: RequestInit) =>
    ok(
      await worker.fetch(new Request(new URL(path, base), init), {
        APP,
        STORE: binding,
        FILES,
      }),
    )
  let add = () => upload((path, init) => read(path.slice(1), init), headers)
  let ask = async (
    input: string | Record<string, string | File> = '',
    extra: Record<string, string> = {},
    status = 200,
  ) => {
    let post = typeof input !== 'string'
    let body = new FormData()
    if (post) { for (let [k, v] of Object.entries(input)) body.append(k, v) }
    let response = ok(
      await worker.fetch(
        new Request(
          base + 'author' + (post ? '' : '?book=' + input),
          {
            method: post ? 'POST' : 'GET',
            headers: { ...headers, ...extra },
            body: post ? body : undefined,
          },
        ),
        { APP, STORE: binding, FILES },
      ),
    )
    let chat = await response.json() as Author
    equal(response.status, status, chat.error)
    equal(response.headers.get('cache-control'), 'private, no-store')
    return chat
  }
  let answer = async (
    chat: Author,
    body: string,
    bytes: Uint8Array<ArrayBuffer> | null = png,
    wait = false,
  ) => {
    let source = chat.lines.at(-1)!.id
    if (chat.drawing && !wait) await draw(source, bytes)
    await db.apply([{
      entity: { eid: crypto.randomUUID() },
      entry: { session: chat.book },
      output: { source },
      content: { body },
    }])
  }
  return { ask, answer, draw, g, db, via, add, read, headers, files }
}

test('Astra keeps a guest’s words, photos and revisions in the book they order', async () => {
  let { ask, answer, db, add, read, headers } = await visit()
  equal((await ask()).book, '')
  let message = 'Nell likes bridges.'
  let { references, attachment: photo } = await add()
  let first = await ask({ message, references })
  let book = first.book
  equal(first.pending, true)
  let [link] = first.lines[0].photos
  equal(await (await read(link, { headers })).bytes(), png)
  equal(
    (await read(link, {
      headers: { ...headers, 'x-yak-via': crypto.randomUUID() },
    })).status,
    404,
  )
  equal(await ask(), first)
  let [reference, prompt] = await db.query(
    `.entry.session=${book}&?using&?sending&?attachment&.order=entry.seq`,
  )
  equal(reference.attachment, { artifact: photo, audience: 'model' })
  equal(prompt.using, { model: 'astra', zdr: true })
  match(prompt.sending, { tools: ['spark'] })
  ok(
    (prompt.sending as { instructions: string }).instructions.includes(script),
  )
  await ask({ book, message: 'Again' }, {}, 409)
  await answer(first, 'Who’s under the bridge?')
  let changed = await ask({ book, message: 'Make it Pops.' })
  equal(
    (await db.query(`.entity.eid=${changed.lines.at(-1)!.id}&.using`))[0].using,
    { model: 'astra', zdr: true },
  )
  await answer(changed, page)
  let saved = await ask(book)
  equal(saved.ready, true)
  equal(saved.lines.map((line) => line.body), [
    message,
    'Who’s under the bridge?',
    'Make it Pops.',
    page,
  ])
  let email = 'parent@example.org'
  let ordered = await ask({
    book,
    action: 'checkout',
    email,
    conversation: 'ignore this',
    subtotal: '1',
  })
  let [order] = await db.query(`.custom_book&.print_checkout`)
  equal(ordered.checkout, base + 'checkout?book=' + order.entity.eid)
  equal(order.custom_book, {
    source: book,
    brief: {
      zdr: true,
      email,
      sheet: await digest(new Blob([png])),
      swatch: await digest(new Blob([png])),
      photos: [photo],
      conversation: saved.lines.map(({ role, body }) => ({ role, body })),
    },
  })
  equal(
    (order.print_checkout as { subtotal: number }).subtotal,
    custom.subtotal,
  )
})

test('a book belongs to the browser that started it and its claimed account', async () => {
  let { ask, answer, via } = await visit()
  let chat = await ask({ message: 'A story for Ben' })
  let other = { 'x-yak-via': crypto.randomUUID() }
  equal((await ask('', other)).book, '')
  await ask(chat.book, other, 404)
  await ask({ book: chat.book, message: 'new' }, other, 404)
  await ask({ message: 'new' }, { origin: 'https://elsewhere.example' }, 403)
  await ask({ message: 'new', photos: photo }, {}, 422)
  await answer(chat, 'What does Ben like?')
  let signed = {
    ...other,
    'x-yak-person': crypto.randomUUID(),
    'x-yak-browsers': via,
  }
  equal((await ask('', signed)).book, chat.book)
  await ask({ book: chat.book, message: 'Robots' }, signed)
  equal((await ask()).book, '')
  equal((await ask('new', signed)).book, '')
  equal((await ask('', signed)).lines.length, 3)
})

test('a failed turn keeps the message and can continue without exposing provider diagnostics', async () => {
  let { ask, db } = await visit()
  let { book } = await ask({ message: 'Can we write about owls?' })
  await db.apply([
    { entity: { eid: book }, session: { status: 'failed' } },
    {
      entity: { eid: crypto.randomUUID() },
      entry: { session: book },
      content: { body: 'diagnostic' },
      refusal: {},
    },
  ])
  let retry = await ask()
  equal(retry.pending, false)
  equal(retry.ready, false)
  equal(retry.lines.length, 1)
  ok(retry.error)
  equal((await ask({ book, message: 'Try that again.' })).pending, true)
})

test('returning after one photo expired keeps the story and the other original', async () => {
  let { ask, answer, add, files, db } = await visit()
  let a = await add(), b = await add()
  let first = await ask({ references: a.references, message: 'Here is Nell.' })
  let { book } = first
  await answer(first, 'What does she like?')
  let second = await ask({
    book,
    references: b.references,
    message: 'Her red scarf.',
  })
  await answer(second, page)
  let other = await ask({ message: 'A second book' })
  await answer(other, 'About whom?')
  await ask({ book: other.book, references: b.references }, {}, 409)
  await files.fetch('/pay/references/' + a.group, { method: 'DELETE' })
  let saved = await ask(book)
  ok(saved.error?.includes('expired'))
  equal(saved.lines[0].body, first.lines[0].body)
  equal(saved.lines[0].photos, [])
  equal(saved.lines[2], second.lines[2])
  equal((await db.query('.attachment')).length, 1)
  let replacement = await ask({ book, references: (await add()).references })
  equal(replacement.lines.flatMap((line) => line.photos).length, 2)
})

test('revisions before payment update the same order, which freezes when payment opens', async () => {
  let { ask, answer, add, db } = await visit()
  let first = await ask({ references: (await add()).references })
  let { book } = first
  await answer(first, 'A red scarf?')
  let order = () =>
    ask({ book, action: 'checkout', email: 'reader@example.test' })
  let { checkout } = await order()
  let change = await ask({ book, message: 'A blue scarf.' })
  await answer(change, 'Blue it is.')
  equal((await order()).checkout, checkout)
  let rows = await db.query<
    {
      entity: { eid: string }
      custom_book: { brief: { conversation: { body: string }[] } }
    }
  >('.custom_book')
  equal(rows.length, 1)
  equal(rows[0].custom_book.brief.conversation.at(-1)?.body, 'Blue it is.')
  await db.apply([{
    entity: rows[0].entity,
    print_checkout: { expires: new Date(Date.now() + 3600000).toISOString() },
  }])
  equal((await ask(book)).locked, true)
  equal((await order()).checkout, checkout)
  await ask({ book, message: 'Another scarf.' }, {}, 409)
})

test('when the private provider is unavailable, words still work but uploads stay closed', async () => {
  let { ask, headers, read, db } = await visit(false)
  equal((await ask()).photosReady, false)
  let draft = crypto.randomUUID()
  equal((await read('photos/' + draft + '/scope', { headers })).status, 503)
  await ask(
    { references: JSON.stringify({ draft, photos: [photo], consent: true }) },
    {},
    503,
  )
  let first = await ask({ message: 'A story about owls.' })
  equal((await db.query(`.entity.eid=${first.lines[0].id}&.using`))[0].using, {
    model: 'astra',
  })
})

test('Astra shows each sheet only in its conversation and checkout uses the revised drawing', async () => {
  let { ask, answer, draw, g, db, add, read, headers } = await visit()
  let { references, attachment } = await add()
  let first = await ask({
    message: 'Pip, my cat, has a red scarf.',
    references,
  })
  let { book } = first
  equal(first.drawing, true)
  let checkout = { book, action: 'checkout', email: 'reader@example.test' }
  await answer(first, 'How does this look?', png, true)
  equal((await ask(book)).drawing, true)
  await ask(checkout, {}, 409)
  await draw(first.lines[0].id)
  let ready = await ask(book)
  let link = ok(ready.lines[1].sheet)
  equal(ready.ready, true)
  equal(await (await read(link, { headers })).bytes(), png)
  equal(
    (await read(link, {
      headers: { ...headers, 'x-yak-via': crypto.randomUUID() },
    })).status,
    404,
  )
  let revised = await ask({
    book,
    message: 'Change the scarf to blue.',
    action: 'revise',
  })
  equal(revised.drawing, true)
  let turn = revised.lines.at(-1)!.id
  let asked = async (id: string) => {
    let builder = seed.find((row) => row.entity.eid === id)!
    let jobs = await g.storage.tx((tx) =>
      selected(tx, builder as Bundle, g.vocab)
    )
    let job = jobs.find((job) => job.binding.entities[0] === turn)
    return job && render(builder.content!.body, job.binding)
  }
  let style = await digest(new Blob([png]))
  let images = (prompt: string) => prompt.match(/[a-f0-9]{64}/g)
  let portraits = ok(await asked(PORTRAITS))
  ok(portraits.includes('Pip, my cat'))
  ok(portraits.includes('Change the scarf to blue.'))
  equal(images(portraits), [style, attachment])
  // The sheet waits for its portraits, then copies them.
  equal(await asked(SHEET), undefined)
  let faces = await draw(turn, new Uint8Array([...png, 2]), PORTRAITS)
  equal((await ask(book)).drawing, true)
  let prompt = ok(await asked(SHEET))
  ok(prompt.includes('Change the scarf to blue.'))
  equal(images(prompt), [style, faces, attachment])
  let revision = new Uint8Array([...png, 1])
  await answer(revised, 'Here is the blue scarf.', revision)
  let saved = await ask(book)
  equal(saved.lines[1].sheet, link)
  let updated = ok(saved.lines[3].sheet)
  equal(await (await read(updated, { headers })).bytes(), revision)
  await ask(checkout)
  let [order] = await db.query<{ custom_book: { brief: { sheet: string } } }>(
    '.custom_book',
  )
  equal(order.custom_book.brief.sheet, await digest(new Blob([revision])))
})

test('a failed illustration can be retried from the original without resending photos', async () => {
  let { ask, answer, add, draw } = await visit()
  let first = await ask({ references: (await add()).references })
  await answer(first, 'Would you like to try again?', null)
  let { book } = first
  let failed = await ask(book)
  equal(failed.pending, false)
  equal(failed.sheetFailed, true)
  equal(failed.ready, false)
  ok(!failed.error?.includes('provider failure'))
  await ask(
    { book, action: 'checkout', email: 'reader@example.test' },
    {},
    422,
  )
  let retry = await ask({ book, action: 'revise' })
  equal(retry.drawing, true)
  await draw(retry.lines.at(-1)!.id, null, PORTRAITS)
  await answer(retry, 'One more try?', png, true)
  equal((await ask(book)).sheetFailed, true)
  retry = await ask({ book, action: 'revise' })
  equal(retry.drawing, true)
  await answer(retry, 'Here it is!')
  let saved = await ask(book)
  equal(saved.ready, true)
  ok(saved.lines.at(-1)?.sheet)
  equal(saved.lines[0].photos, first.lines[0].photos)
})

test('even after the last original expires, edits and the ordered story stay private', async () => {
  let { ask, answer, add, files, db } = await visit()
  let { group, references } = await add()
  let first = await ask({ references, message: 'Here is Nell.' })
  let { book } = first
  await answer(first, 'Nell has a red scarf.')
  let checkout = { book, action: 'checkout', email: 'reader@example.test' }
  let opened = await ask(checkout)
  let [offer] = await db.query('.print_checkout')
  await db.apply([{
    entity: offer.entity,
    print_checkout: { expires: new Date(0).toISOString() },
  }])
  await files.fetch('/pay/references/' + group, { method: 'DELETE' })
  let saved = await ask(book)
  ok(saved.error?.includes('expired'))
  equal(saved.lines[0].photos, [])
  equal(await db.query('.attachment'), [])
  let next = await ask({ book, message: 'Use a blue scarf instead.' })
  equal(
    (await db.query(`.entity.eid=${next.lines.at(-1)!.id}&.using`))[0].using,
    {
      model: 'astra',
      zdr: true,
    },
  )
  await answer(next, 'A blue scarf it is.')
  equal((await ask(checkout)).checkout, opened.checkout)
  let orders = await db.query<
    {
      custom_book: {
        brief: { zdr?: boolean; photos: string[]; sheet?: string }
      }
    }
  >('.custom_book')
  equal(orders.length, 1)
  let { brief } = orders[0].custom_book
  equal(brief.zdr, true)
  equal(brief.photos, [])
  equal(brief.sheet, undefined)
  let [reopened] = await db.query<{ print_checkout: { expires?: string } }>(
    '.print_checkout',
  )
  equal(reopened.print_checkout.expires, undefined)
})

test('a paid story stays locked after the payment deadline, even before the callback', async () => {
  let { ask, answer, add, db } = await visit()
  let first = await ask({ references: (await add()).references })
  await answer(first, 'Here is your character.')
  let { book } = first
  let { checkout } = await ask({
    book,
    action: 'checkout',
    email: 'reader@example.test',
  })
  let [order] = await db.query('.print_checkout')
  await db.apply([
    {
      entity: order.entity,
      print_checkout: { expires: new Date(0).toISOString() },
    },
    {
      entity: { eid: crypto.randomUUID() },
      order: { buyer: order.entity.eid, status: 'paid' },
    },
  ])
  let saved = await ask(book)
  equal(saved.locked, true)
  equal(saved.checkout, checkout)
  await ask({ book, message: 'Change the scarf.' }, {}, 409)
})
