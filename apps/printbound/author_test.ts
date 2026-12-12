import { equal, ok, test } from '@yaks/testing'
import { sequencing } from '../../packages/session/append.ts'
import type { Author } from './author.ts'
import { memory, released } from './storefront_fixture.ts'
import manifest from './vocab.json' with { type: 'json' }
import worker from './worker.ts'

let base = 'https://checks.yaks.app/book/'
let png = Uint8Array.from(
  atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  ),
  (c) => c.charCodeAt(0),
)
let photo = 'c'.repeat(64)
let page = 'Page 2\nNell called, “Pops!”\nPicture: Nell peeks under the bridge.'

let visit = async () => {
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
  let APP = {
    fetch: (path: string, init?: RequestInit) => {
      if (!path.startsWith('/pay/artifacts?')) return binding.fetch(path, init)
      equal(new URL(path, base).searchParams.get('via'), via)
      equal(new Headers(init?.headers).get('content-type'), 'image/png')
      return Promise.resolve(Response.json({ eid: photo }))
    },
  }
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
        { APP, STORE: binding, FILES: released },
      ),
    )
    let chat = await response.json() as Author
    equal(response.status, status, chat.error)
    equal(response.headers.get('cache-control'), 'private, no-store')
    return chat
  }
  let answer = async (chat: Author, body: string) => {
    let source = chat.lines.at(-1)!.id
    await db.apply([{
      entity: { eid: crypto.randomUUID() },
      entry: { session: chat.book },
      output: { source },
      content: { body },
    }])
  }
  return { ask, answer, db, via }
}

test('Astra keeps a guest’s words, photos and revisions in the book they order', async () => {
  let { ask, answer, db } = await visit()
  equal((await ask()).book, '')
  let message = 'Nell likes bridges.'
  let first = await ask({
    message,
    consent: 'yes',
    photos: new File([png], 'bridge.png'),
  })
  let book = first.book
  equal(first.pending, true)
  equal(first.lines[0].photos, [base + 'api/pay/artifacts/' + photo])
  equal(await ask(), first)
  let [reference, prompt] = await db.query(
    `.entry.session=${book}&?using&?attachment&.order=entry.seq`,
  )
  equal(reference.attachment, { artifact: photo, audience: 'model' })
  equal(prompt.using, { model: 'astra' })
  await ask({ book, message: 'Again' }, {}, 409)
  await answer(first, 'Who’s under the bridge?')
  let changed = await ask({ book, message: 'Make it Pops.' })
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
    brief: {
      email,
      photos: [photo],
      conversation: saved.lines.map(({ role, body }) => ({ role, body })),
    },
  })
  equal((order.print_checkout as { subtotal: number }).subtotal, 9900)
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
