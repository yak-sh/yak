import { equal, test } from '@yaks/testing'
import { memory } from '../printbound/storefront_fixture.ts'
import manifest from './vocab.json' with { type: 'json' }
import { fetchApp } from './worker.ts'

test('only the owner can request sizes of a drawing or print page, and the PDFs still open unmodified', async () => {
  let { db, binding } = memory(manifest)
  let id = crypto.randomUUID(), owner = crypto.randomUUID()
  let [art, front, pdf, other] = ['a', 'b', 'c', 'd'].map((n) => n.repeat(64))
  await db.apply([{
    entity: { eid: id },
    coloring_book: { owner },
    book_print_review: {
      document: { pages: [{ blob: front }], cover: { blob: pdf } },
    },
  }, {
    entity: { eid: crypto.randomUUID() },
    coloring_page: { book: id },
    artwork: { blob: art },
  }, {
    entity: { eid: crypto.randomUUID() },
    coloring_page: { book: crypto.randomUUID() },
    artwork: { blob: other },
  }])
  let files: string[] = []
  let APP = {
    fetch(path: string, init?: RequestInit) {
      if (!path.startsWith('/pay/artifacts/')) return binding.fetch(path, init)
      files.push(path)
      return Promise.resolve(
        new Response('bytes', {
          headers: {
            'content-type': path.endsWith(pdf)
              ? 'application/pdf'
              : 'image/webp',
          },
        }),
      )
    },
  }
  let open = (file: string, who = owner) =>
    fetchApp(
      new Request(`https://fixture.test/studio/file?id=${id}&blob=${file}`, {
        headers: { 'x-yak-person': who, 'x-yak-mount': '/' },
      }),
      { APP, STORE: binding, FILES: binding },
    )
  equal((await open(front + '&width=640', crypto.randomUUID())).status, 403)
  equal((await open(other + '&width=640')).status, 403)
  let thumb = await open(art + '&width=480&ticket=ignore')
  equal(thumb.headers.get('content-type'), 'image/webp')
  equal(thumb.headers.get('cache-control'), 'private, no-store')
  equal((await open(front + '&width=2048')).status, 200)
  equal((await open(pdf)).headers.get('content-type'), 'application/pdf')
  equal(files, [
    '/pay/artifacts/' + art + '?width=480',
    '/pay/artifacts/' + front + '?width=2048',
    '/pay/artifacts/' + pdf,
  ])
})
