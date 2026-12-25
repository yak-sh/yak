import { equal, test } from '@yaks/testing'
import { cardTag, COPIED, KEEP, SITE_TAG, TAGS, UNKEPT } from './kept.ts'
import { etagged, pictured, unshared } from './site-validation.ts'

let ask = (etag = '', method = 'GET') =>
  new Request('https://site.invalid/', {
    method,
    headers: { 'if-none-match': etag },
  })

test('an unshared answer keeps its bytes and drops what it told Site', async () => {
  let page = unshared(
    new Response('mine', {
      status: 404,
      headers: { [KEEP]: 'app:1', [COPIED]: '1' },
    }),
  )
  equal(
    [page.status, await page.text(), [...page.headers]],
    [404, 'mine', [
      ['cache-control', UNKEPT],
      ['content-type', 'text/plain;charset=UTF-8'],
    ]],
  )
})

test('a page validated by its bytes answers 304 to one holding them', async () => {
  let first = await etagged(ask(), 'a page', new Headers())
  let etag = first.headers.get('etag')!
  let again = await etagged(ask(etag), 'a page', new Headers())
  let other = await etagged(ask(etag), 'another', new Headers())
  equal([again.status, other.status], [304, 200])
})

test('a HEAD carries no validator', async () => {
  let head = await etagged(ask('', 'HEAD'), '', new Headers({ etag: '"old"' }))
  equal(head.headers.get('etag'), null)
})

test("a card's redirect is tagged with its app beside the site", () => {
  let page = new Response(null, { status: 302 })
  equal(
    [undefined, 'a1'].map((card) =>
      pictured(ask(), page, card).headers.get(TAGS)
    ),
    [SITE_TAG, `${SITE_TAG},${cardTag('a1')}`],
  )
})
