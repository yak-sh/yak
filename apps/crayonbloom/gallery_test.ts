import { assertEquals, assertRejects } from '@std/assert'
import { test } from '@yaks/testing'
import { memory } from '../printbound/storefront_fixture.ts'
import manifest from './vocab.json' with { type: 'json' }
import { gallery } from './gallery.ts'

test('a gallery page needs continuing consent and serves only its reviewed public caption', async () => {
  let { db } = memory(manifest),
    book = crypto.randomUUID(),
    page = crypto.randomUUID(),
    blob = 'a'.repeat(64)
  await db.apply([{
    entity: { eid: book },
    gallery_consent: { at: new Date().toISOString() },
  }, {
    entity: { eid: page },
    coloring_page: {
      book,
      position: 1,
      prompt: 'Private family idea',
      caption: 'Private story sentence',
    },
    artwork: { blob, hash: blob, mime: 'image/png', input: blob },
    gallery_approved: {
      at: new Date().toISOString(),
      caption: 'A day at the river',
    },
  }])
  let published = gallery(db, {
    fetch: (path) =>
      Promise.resolve(
        new Response(path, {
          headers: {
            'content-type': path.includes('?width=')
              ? 'image/webp'
              : 'image/png',
          },
        }),
      ),
  })
  assertEquals((await published.list()).map((row) => row.caption), [
    'A day at the river',
  ])
  assertEquals(
    await (await published.file(page)).text(),
    '/pay/artifacts/' + blob,
  )
  let small = await published.file(page, '480')
  assertEquals(small.headers.get('content-type'), 'image/webp')
  assertEquals(small.headers.get('cache-control'), 'private, no-store')
  assertEquals(await small.text(), '/pay/artifacts/' + blob + '?width=480')
  await db.apply([{
    entity: { eid: page },
    gallery_approved: { caption: null },
  }])
  assertEquals((await published.list()).map((row) => row.caption), [''])
  await db.apply([{ entity: { eid: book }, gallery_consent: null }])
  assertEquals(await published.list(), [])
  await assertRejects(() => published.file(page))
  await assertRejects(() => published.file(page, '480'))
})

test('a private drawing stays out of the public gallery despite review and consent', async () => {
  let { db, binding } = memory(manifest),
    book = crypto.randomUUID(),
    page = crypto.randomUUID()
  await db.apply([{
    entity: { eid: book },
    gallery_consent: { at: new Date().toISOString() },
  }, {
    entity: { eid: page },
    coloring_page: { book, position: 1 },
    artwork: { private: true, blob: 'a'.repeat(64) },
    gallery_approved: { at: new Date().toISOString() },
  }])
  let published = gallery(db, binding)
  assertEquals(await published.list(), [])
  await assertRejects(() => published.file(page))
})
