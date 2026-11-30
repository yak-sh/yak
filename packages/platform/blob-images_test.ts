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
