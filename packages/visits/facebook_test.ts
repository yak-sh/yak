import { assertEquals, assertRejects } from '@std/assert'
import type { Bundle, Comp } from '@yaks/graph'
import { merged } from '../graph/gather.ts'
import { test } from '@yaks/testing'
import { system } from '@yaks/fp'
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
    clock: { ...system, pause: () => Promise.resolve() },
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
        else {rows.set(
            row.entity.eid,
            merged(rows.get(row.entity.eid) ?? null, row),
          )}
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
  let { host, rows, batches, requests } = fixture()
  batches.push({ data: [post('789', 'School event')] })
  await syncPosts(host, page, now)
  let before = [...rows.values()]
  batches.push({
    data: [],
    paging: { next: 'next', cursors: { after: 'second' } },
  }, ...[1, 2, 3].map(() => new Response(null, { status: 503 })))
  let earlier = requests.length
  await assertRejects(
    () => syncPosts(host, page, now + 60_000),
    Error,
    'HTTP 503',
  )
  assertEquals([...rows.values()], before)
  assertEquals(requests.length - earlier, 4)
})

test('a Facebook read that fails once is asked again, and a refused one is not', async () => {
  let { host, batches, requests } = fixture()
  let seen: string[] = []
  host.observe = (event) => void seen.push(event.kind)
  batches.push(new Response(null, { status: 503 }), {
    data: [post('789', 'School event')],
  })
  assertEquals(await syncPosts(host, page, now), 1)
  assertEquals(requests.length, 2)
  assertEquals(seen, ['attempt-failed', 'answered'])
  batches.push(Response.json({ error: { code: 190 } }, { status: 400 }))
  await assertRejects(
    () => syncPosts(host, page, now + 60_000),
    Error,
    'Reconnect Facebook',
  )
  assertEquals(requests.length, 3)
})

test('Facebook originals use the largest photo and playable video once per media ID', async () => {
  let { host, rows, batches } = fixture()
  let requests: string[] = []
  let originalFetch = host.fetch
  host.fetch = (input, init) => {
    let req = new Request(input, init)
    let url = new URL(req.url)
    if (url.pathname.endsWith('/published_posts')) {
      return originalFetch(input, init)
    }
    requests.push(url.pathname)
    if (url.origin == 'https://graph.facebook.com') {
      assertEquals(req.headers.get('authorization'), 'Bearer page-token')
      return Promise.resolve(
        url.pathname.endsWith('/501')
          ? Response.json({
            images: [
              {
                source: 'https://scontent.xx.fbcdn.net/small.jpg',
                width: 400,
                height: 200,
              },
              {
                source: 'https://scontent.xx.fbcdn.net/large.jpg',
                width: 3000,
                height: 2000,
              },
            ],
          })
          : Response.json({ source: 'https://video.xx.fbcdn.net/film.mp4' }),
      )
    }
    assertEquals(req.headers.get('authorization'), null)
    return Promise.resolve(
      new Response(url.pathname, {
        headers: {
          'content-type': url.pathname.endsWith('.mp4')
            ? 'video/mp4'
            : 'image/jpeg',
        },
      }),
    )
  }
  host.keep = async (res) => ({ path: await res.text(), bundles: [] })
  let photo = { media_type: 'photo', target: { id: '501' } }
  let video = { media_type: 'video', target: { id: '502' } }
  let first = post('456', 'School opens', {
    attachments: {
      data: [{ media_type: 'album', subattachments: { data: [photo, video] } }],
    },
  })
  let second = post('789', 'Shared the school photo', {
    attachments: { data: [photo] },
  })
  batches.push({ data: [first, second] }, { data: [second] }, {
    data: [first, second],
  })
  await syncPosts(host, page, now, { originalMedia: true })
  let media = () =>
    [...rows.values()].flatMap((r) =>
      r.facebook_post ? [r.facebook_post as Comp] : []
    )
  let imported = media().find((r) => r.id == first.id)!
  assertEquals(imported.media, [
    { id: '501', kind: 'photo', blob: '/large.jpg', mime: 'image/jpeg' },
    { id: '502', kind: 'video', blob: '/film.mp4', mime: 'video/mp4' },
  ])
  await syncPosts(host, page, now + 60_000, { originalMedia: true })
  assertEquals(media().find((r) => r.removed)?.id, first.id)
  await syncPosts(host, page, now + 120_000, { originalMedia: true })
  assertEquals(media().some((r) => r.removed), false)
  assertEquals(requests, [
    '/v27.0/501',
    '/large.jpg',
    '/v27.0/502',
    '/film.mp4',
  ])
})
