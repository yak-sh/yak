import { assertEquals, assertRejects } from '@std/assert'
import type { Bundle } from '@yaks/graph'
import { test } from '@yaks/testing'
import { type Feed, syncPosts } from './facebook.ts'

let now = Date.parse('2026-12-01T22:00:00Z')
let page = '123'
let post = (id: string, message: string, extra = {}) => ({
  id: `123_${id}`,
  created_time: '2026-11-25T08:00:00+0000',
  message,
  ...extra,
})

let fixture = () => {
  let rows = new Map<string, Bundle>(), requests: string[] = []
  let batches: (Response | object)[] = []
  let photos = 0
  let cdn = 'https://scontent.xx.fbcdn.net/school.jpg'
  let school = (signature: string) => ({
    media_type: 'photo',
    media: { image: { src: cdn + '?signature=' + signature } },
  })
  let host: Feed = {
    account: (req) => {
      let url = new URL(req.url)
      assertEquals(url.pathname, '/v27.0/me/accounts')
      return Promise.resolve(Response.json({
        data: [{ id: '321', access_token: 'other-token' }, {
          id: page,
          access_token: 'page-token',
        }],
      }))
    },
    fetch: ((input, init) => {
      let req = new Request(input, init)
      let url = new URL(req.url)
      requests.push(url.origin + url.pathname)
      if (url.pathname == '/school.jpg') {
        assertEquals(req.headers.get('authorization'), null)
        return Promise.resolve(
          new Response('image bytes', {
            headers: { 'content-type': 'image/jpeg' },
          }),
        )
      }
      assertEquals(req.headers.get('authorization'), 'Bearer page-token')
      assertEquals(url.origin, 'https://graph.facebook.com')
      assertEquals(url.pathname, '/v27.0/123/published_posts')
      let next = batches.shift()
      return Promise.resolve(
        next instanceof Response ? next : Response.json(next),
      )
    }) as typeof fetch,
    read: () => Promise.resolve([...rows.values()]),
    keep: async (photo, mime) => {
      assertEquals(await photo.text(), 'image bytes')
      assertEquals(mime, 'image/jpeg')
      photos++
      return { path: 'stored-photo', bundles: [] }
    },
    apply: (patch) => {
      for (let row of patch) {
        if (row.$delete) rows.delete(row.entity.eid)
        else rows.set(row.entity.eid, row)
      }
      return Promise.resolve()
    },
  }
  return { host, rows, batches, school, requests, photos: () => photos }
}

test('Facebook polls mirror posts, edits and deletions while retaining stored photos', async () => {
  let { host, rows, batches, requests, photos, school } = fixture()
  let opening = (message: string, signature: string) =>
    post('456', message, {
      permalink_url: 'https://www.facebook.com/123/posts/456',
      attachments: {
        data: [
          {
            media_type: 'album',
            subattachments: { data: [school(signature)] },
          },
          { media_type: 'link', target: { url: 'https://lovedfirst.org/' } },
        ],
      },
    })
  batches.push({
    data: [opening('School opens', 'first')],
    paging: {
      next: 'https://elsewhere.example/token',
      cursors: { after: 'second' },
    },
  }, { data: [post('789', 'School event')] })
  assertEquals(await syncPosts(host, page, now), 2)
  assertEquals(requests.length, 3)
  assertEquals(photos(), 1)
  let first = [...rows.values()].find((row) =>
    (row.facebook_post as { id?: string } | undefined)?.id == '123_456'
  )!
  assertEquals({ ...(first.facebook_post as object), photos: undefined }, {
    id: '123_456',
    page,
    at: '2026-11-25T08:00:00.000Z',
    text: 'School opens',
    permalink: 'https://www.facebook.com/123/posts/456',
    link: 'https://lovedfirst.org/',
    photos: undefined,
  })
  batches.push({
    data: [
      opening('Opening day at school', 'second'),
      post('999', 'New update'),
      post('777', 'Hidden', { is_hidden: true }),
      post('778', 'Restricted', { privacy: { value: 'SELF' } }),
    ],
  })
  assertEquals(await syncPosts(host, page, now + 60_000), 2)
  let edited = rows.get(first.entity.eid)!.facebook_post as {
    text: string
    photos: unknown
  }
  assertEquals(edited.text, 'Opening day at school')
  assertEquals(
    edited.photos,
    (first.facebook_post as { photos: unknown }).photos,
  )
  assertEquals(photos(), 1)
  assertEquals(
    [...rows.values()].filter((r) => r.facebook_post)
      .map((r) => (r.facebook_post as { id: string }).id).sort(),
    ['123_456', '123_999'],
  )
})

test('a partial Facebook response keeps the previous feed available', async () => {
  let { host, rows, batches } = fixture()
  batches.push({ data: [post('789', 'School event')] })
  await syncPosts(host, page, now)
  let before = [...rows.values()]
  batches.push({
    data: [],
    paging: { next: 'next', cursors: { after: 'second' } },
  }, new Response(null, { status: 503 }))
  await assertRejects(
    () => syncPosts(host, page, now + 60_000),
    Error,
    'HTTP 503',
  )
  assertEquals([...rows.values()], before)
})
