import { equal, test } from '@yaks/testing'
import { parseHTML } from 'linkedom'
import { storefront } from './storefront.ts'
import { memory, released } from './storefront_fixture.ts'
import { type Book, revision } from './source.ts'
import vocab from './vocab.json' with { type: 'json' }
import worker from './worker.ts'
import { TIMING } from './timing.ts'

let { db, binding } = memory(vocab)
let person = crypto.randomUUID(), bookId = crypto.randomUUID()
let origin = 'https://printbound.test'
let edition = (title: string) => {
  let id = crypto.randomUUID(), page = crypto.randomUUID()
  let manifest = {
    title,
    revision: crypto.randomUUID(),
    pages: [{ blob: page, role: 'cover', number: 1 }],
    interior: { blob: crypto.randomUUID() },
    cover: { blob: crypto.randomUUID() },
  }
  return { id, page, manifest }
}
let first = edition('First edition'), next = edition('New edition')
let source = { owner: person, author: '', markdown: 'Story', dedication: '' }
let book = {
  entity: { eid: bookId },
  doc: { title: 'First edition' },
  book_source: source,
} as Book
let prepare = (edition: typeof first, book: Book) =>
  db.apply([
    {
      entity: { eid: edition.id },
      print_document: { manifest: edition.manifest },
    },
    {
      ...book,
      book_prepared: {
        source: revision(book),
        document: { ...edition.manifest, id: edition.id },
      },
    },
  ])
await prepare(first, book)

let artifacts: string[] = []
let env = {
  STORE: binding,
  FILES: released,
  APP: {
    fetch: (path: string, init?: RequestInit) => {
      if (!path.startsWith('/pay/artifacts/')) return binding.fetch(path, init)
      artifacts.push(path.split('/').at(-1)!)
      return Promise.resolve(
        new Response('page image', {
          headers: { 'content-type': 'image/png' },
        }),
      )
    },
  },
}
let studio = (action: string, by = person, from = origin) =>
  storefront(
    new Request(`${origin}/studio/${action}`, {
      method: 'POST',
      headers: {
        origin: from,
        'x-yak-person': by,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ id: bookId }),
    }),
    env,
    () => Promise.reject(new Error('A preview must not call a service')),
  )
let preview = async (key: string, query = '', method = 'GET') =>
  (await worker.fetch(
    new Request(`${origin}/preview?book=${key}${query}`, { method }),
    env,
  ))!

test('the studio owner can share, update and revoke only the prepared preview', async () => {
  equal((await studio('share-preview', crypto.randomUUID()))?.status, 403)
  equal(
    (await studio('share-preview', person, 'https://other.test'))?.status,
    403,
  )
  let { key } = await (await studio('share-preview'))!.json()
  equal((await (await studio('share-preview'))!.json()).key, key)
  equal((await preview(bookId)).status, 410)
  let page = await preview(key)
  equal(page.headers.get('cache-control'), 'private, no-store')
  equal(
    page.headers.get(TIMING)?.replace(/dur=\d+/g, 'dur')
      .match(/(app|files)\d;dur;desc="[^"]*"/g)?.sort(),
    [
      'app2;dur;desc="/query .book_preview.key"',
      'app3;dur;desc="/query .entity.eid"',
      'files1;dur;desc="/book.html"',
    ],
  )
  equal((await page.text()).includes('First edition'), true)
  equal((await preview(key, '&page=0')).status, 200)
  equal(artifacts, [first.page])
  let shown = parseHTML(await (await preview(key)).text()).document
  let open = shown.querySelector('[data-lightbox-group] a[data-lightbox]')!
  let image = open.querySelector('img')!
  let at = `${origin}/preview?book=${key}&edition=${first.id}&page=0`
  equal([open.getAttribute('href'), image.getAttribute('src')], [
    `${at}&width=2048`,
    `${at}&width=960`,
  ])
  equal(
    image.getAttribute('srcset')!.split(', ').at(0),
    `${at}&width=360 360w`,
  )
  equal(!!shown.querySelector('dialog#lightbox'), true)
  equal(!!shown.querySelector('script[src="./book.ts"]'), true)
  let small = await preview(key, `&edition=${first.id}&page=0&width=480`)
  equal(
    small.headers.get('cache-control'),
    'private, max-age=31536000, immutable',
  )
  equal(artifacts.splice(1), [`${first.page}?width=480`])
  let front = `&edition=${first.id}&page=0&width=480&crop=0.5,0,0.5,1`
  equal((await preview(key, front)).status, 200)
  equal(artifacts.splice(1), [`${first.page}?width=480&crop=0.5%2C0%2C0.5%2C1`])
  equal((await preview(key, '&page=0&crop=0.5,0,0.5,1')).status, 404)
  equal((await preview(key, '&page=0&width=big')).status, 404)
  equal((await preview(key, '&page=4')).status, 404)
  equal(
    (await preview(key, `&page=${first.manifest.interior.blob}`)).status,
    404,
  )
  equal((await preview(key, '', 'POST')).status, 405)

  await db.apply([{ entity: book.entity, book_prepared: null }])
  equal((await (await preview(key)).text()).includes('First edition'), true)
  await prepare(next, { ...book, doc: { title: 'New edition' } })
  equal((await (await preview(key)).text()).includes('First edition'), true)
  equal((await (await studio('share-preview'))!.json()).key, key)
  equal((await preview(key, `&edition=${first.id}&page=0`)).status, 404)
  equal((await (await preview(key)).text()).includes('New edition'), true)
  equal((await preview(key, `&edition=${next.id}&page=0`)).status, 200)
  equal(artifacts, [first.page, next.page])

  equal((await studio('revoke-preview', crypto.randomUUID()))?.status, 403)
  equal((await studio('revoke-preview'))?.status, 200)
  equal((await preview(key)).status, 410)
  equal((await preview(key, '&page=0')).status, 404)
  let renewed = await (await studio('share-preview'))!.json()
  equal(renewed.key === key, false)
  equal((await preview(renewed.key)).status, 200)
  await db.apply([{ entity: book.entity, tombstone: {} }])
  equal((await preview(renewed.key)).status, 410)
})
