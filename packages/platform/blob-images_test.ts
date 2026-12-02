import { mint } from '@yaks/graph'
import { sha256 } from '@yaks/graph/sha256'
import { equal, test } from '@yaks/testing'
import {
  imageSource,
  imageVariant,
  sourceMime,
  sourceParam,
} from './blob-images.ts'

let app = mint()
let sha = sha256('photo')
let secret = 'test secret'
let at = '/album/api/blob/'
let request = (query: string, init?: RequestInit) =>
  new Request(
    'https://space.example' + at + sha + '/representation' + query,
    init,
  )
let photo = (body: string, size: number) =>
  new Response(body, { headers: { 'content-length': String(size) } })
let webp = () =>
  new Response('thumbnail', {
    headers: { 'content-type': 'image/webp', 'set-cookie': 'internal=secret' },
  })
let meta = { mime: 'image/jpeg', etag: '"original"' }

test('small images stream through the binding and can be revalidated', async () => {
  let calls = 0
  let variant = imageVariant(app, at, {
    input: (stream) => ({
      transform: ({ width, fit }) => {
        equal([width, fit], [480, 'scale-down'])
        return {
          output: async ({ format }) => {
            equal(format, 'image/webp')
            equal(await new Response(stream).text(), 'original')
            return { response: webp }
          },
        }
      },
    }),
  }, secret)
  let read = () => {
    calls++
    return Promise.resolve(photo('original', 8))
  }
  let result = (await variant(request('?width=480'), sha, meta, read))!
  equal(await result.text(), 'thumbnail')
  equal(result.headers.get('content-type'), 'image/webp')
  equal(result.headers.has('set-cookie'), false)
  let conditional = request('?width=480', {
    headers: { 'if-none-match': result.headers.get('etag')! },
  })
  let validated = await variant(conditional, sha, meta, read)
  equal([validated?.status, calls], [304, 1])
})

test('an oversized image uses a signed, app-scoped Cloudflare source', async () => {
  let read = (asked: string) => {
    equal(asked, sha)
    return Promise.resolve(photo('original', 21_000_000))
  }
  let variant = imageVariant(
    app,
    at,
    undefined,
    secret,
    async (url, { cf }) => {
      equal([url.pathname, cf.image.width], [at + sha, 640])
      let token = url.searchParams.get(sourceParam)!
      let outsider = await imageSource(
        new Request(url),
        '/blob/' + sha,
        token,
        mint(),
        secret,
        read,
      )
      equal(outsider.status, 404)
      equal(
        await sourceMime(token, app, sha, secret, Date.now() + 7_200_000),
        null,
      )
      let source = await imageSource(
        new Request(url),
        '/blob/' + sha,
        token,
        app,
        secret,
        read,
      )
      equal([source.headers.get('cache-control'), await source.text()], [
        'private, no-store',
        'original',
      ])
      return webp()
    },
  )
  let result =
    (await variant(request('?width=640'), sha, meta, () => read(sha)))!
  equal([await result.text(), result.headers.has('location')], [
    'thumbnail',
    false,
  ])
  equal(await variant(request(''), sha, meta, () => read(sha)), null)
})

test('video widths reuse a stored frame and keep playback and downloads untouched', async () => {
  let { videoPoster } = await import('./blob-posters.ts')
  let prefix = 'album/blobs/'
  let objects = new Map([[prefix + sha, new Blob(['video'])]])
  let frames = 0
  let sizes = 0
  let poster = videoPoster(
    {
      open: (key) => {
        let held = objects.get(key)
        return Promise.resolve(
          held
            ? {
              size: held.size,
              version: '',
              read: () => Promise.resolve(held.stream()),
            }
            : null,
        )
      },
      put: (key, bytes) => {
        return Promise.resolve(
          void objects.set(key, new Blob([bytes as Uint8Array<ArrayBuffer>])),
        )
      },
    },
    prefix,
    {
      input: (stream) => ({
        transform: () => ({
          output: ({ mode, time }) => ({
            response: async () => {
              frames++
              equal([mode, time, await new Response(stream).text()], [
                'frame',
                '2s',
                'video',
              ])
              return new Response('frame', {
                headers: { 'content-type': 'image/jpeg' },
              })
            },
          }),
        }),
      }),
    },
    {
      input: (stream) => ({
        transform: ({ width }) => ({
          output: async () => {
            sizes++
            equal(await new Response(stream).text(), 'frame')
            return {
              response: () =>
                new Response(String(width), {
                  headers: { 'content-type': 'image/webp' },
                }),
            }
          },
        }),
      }),
    },
  )
  let variant = imageVariant(app, at, undefined, secret, undefined, poster)
  let video = { mime: 'video/mp4' }
  let read = () => Promise.resolve(photo('video', 5))
  let narrow = (await variant(request('?width=360'), sha, video, read))!
  let wide = (await variant(request('?width=960'), sha, video, read))!
  let again = (await variant(request('?width=360'), sha, video, read))!
  equal([await narrow.text(), await wide.text(), await again.text()], [
    '360',
    '960',
    '360',
  ])
  equal([frames, sizes], [1, 2])
  equal(await variant(request(''), sha, video, read), null)
  equal(
    await variant(request('?width=360&download'), sha, {
      ...video,
      download: true,
    }, read),
    null,
  )
})
