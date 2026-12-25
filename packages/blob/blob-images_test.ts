import { mint } from '@yaks/graph'
import { sha256 } from '@yaks/graph/sha256'
import { equal, test } from '@yaks/testing'
import { posterKey, type PosterStore, videoPoster } from './blob-posters.ts'
import {
  imageSource,
  imageVariant,
  sourceMime,
  sourceParam,
} from './blob-images.ts'
import type { Signer } from './signer.ts'

// Stands in for a host's signer: a token says its label and value in the open.
let signer: Signer = {
  signed: (label, value) => Promise.resolve(JSON.stringify([label, value])),
  opened: <T>(label: string, token: string) => {
    let [made, value] = JSON.parse(token)
    return Promise.resolve(made == label ? value as T : null)
  },
}

let app = mint()
let sha = sha256('photo')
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
let encode = (text: string) => new TextEncoder().encode(text)
// An object store over `files`, as R2 keeps uploads and what is made of them.
let shelf = (files: Map<string, Uint8Array<ArrayBuffer>>): PosterStore => ({
  open: (key) => {
    let bytes = files.get(key)
    return Promise.resolve(
      bytes
        ? {
          size: bytes.length,
          version: sha256(bytes),
          read: () => Promise.resolve(new Blob([bytes]).stream()),
        }
        : null,
    )
  },
  put: (key, bytes) =>
    Promise.resolve(void files.set(key, bytes as Uint8Array<ArrayBuffer>)),
})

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
  }, signer)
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

test('a size is made once and kept beside the uploads', async () => {
  let made = 0
  let files = new Map<string, Uint8Array<ArrayBuffer>>()
  let variant = imageVariant(
    app,
    at,
    {
      input: (stream) => ({
        transform: ({ width }) => ({
          output: async () => {
            made++
            let text = await new Response(stream).text()
            return {
              response: () =>
                new Response(`${text} at ${width}`, {
                  headers: { 'content-type': 'image/webp' },
                }),
            }
          },
        }),
      }),
    },
    signer,
    undefined,
    undefined,
    { store: shelf(files), prefix: 'album/blobs/' },
  )
  let read = () => Promise.resolve(photo('original', 8))
  for (let width of [480, 480, 960]) {
    let result = (await variant(request(`?width=${width}`), sha, meta, read))!
    equal(await result.text(), `original at ${width}`)
  }
  equal(made, 2)
  equal([...files.keys()], [
    `album/blobs/.sizes/v1/${sha}/480-q82.webp`,
    `album/blobs/.sizes/v1/${sha}/960-q82.webp`,
  ])
})

test('a crop is measured, cut before the resize and kept apart from the whole', async () => {
  let files = new Map<string, Uint8Array<ArrayBuffer>>()
  let variant = imageVariant(
    app,
    at,
    {
      info: async (stream) => {
        equal(await new Response(stream).text(), 'original')
        return { width: 200, height: 100 }
      },
      input: (stream) => ({
        transform: ({ width, trim }) => ({
          output: async () => {
            await stream.cancel()
            return {
              response: () =>
                new Response(`${JSON.stringify(trim)} at ${width}`, {
                  headers: { 'content-type': 'image/webp' },
                }),
            }
          },
        }),
      }),
    },
    signer,
    undefined,
    undefined,
    { store: shelf(files), prefix: 'album/blobs/' },
  )
  let ask = async (query: string, size = 8) => {
    let answer = (await variant(
      request(query),
      sha,
      meta,
      () => Promise.resolve(photo('original', size)),
    ))!
    return [answer.status, await answer.text()]
  }
  let half = '?width=480&crop=0.5,0.1,0.5,0.8'
  let cut = '{"left":100,"top":10,"width":100,"height":80} at 480'
  equal(await ask(half), [200, cut])
  equal(await ask('?width=480'), [200, 'undefined at 480'])
  equal(files.size, 2)
  equal((await ask('?width=480&crop=0.5,0,0.6,1'))[0], 400)
  equal((await ask('?width=480&crop=0,0,0.5,1', 21_000_000))[0], 413)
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
    signer,
    async (url, { cf }) => {
      equal([url.pathname, cf.image.width], [at + sha, 640])
      let token = url.searchParams.get(sourceParam)!
      let outsider = await imageSource(
        new Request(url),
        '/blob/' + sha,
        token,
        mint(),
        signer,
        read,
      )
      equal(outsider.status, 404)
      equal(
        await sourceMime(token, app, sha, signer, Date.now() + 7_200_000),
        null,
      )
      let source = await imageSource(
        new Request(url),
        '/blob/' + sha,
        token,
        app,
        signer,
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
  let prefix = 'album/blobs/'
  let files = new Map([[prefix + sha, encode('video')]])
  let objects = shelf(files)
  let frames = 0
  let sizes = 0
  let poster = videoPoster(
    objects,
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
            let frame = await new Response(stream).text()
            return {
              response: () =>
                new Response(`${frame} at ${width}`, {
                  headers: { 'content-type': 'image/webp' },
                }),
            }
          },
        }),
      }),
    },
  )
  let variant = imageVariant(app, at, undefined, signer, undefined, poster)
  let video = { mime: 'video/mp4' }
  let read = () => Promise.resolve(photo('video', 5))
  let narrow = (await variant(request('?width=360'), sha, video, read))!
  let wide = (await variant(request('?width=960'), sha, video, read))!
  let again = (await variant(request('?width=360'), sha, video, read))!
  equal([await narrow.text(), await wide.text(), await again.text()], [
    'frame at 360',
    'frame at 960',
    'frame at 360',
  ])
  let conditional = request('?width=360', {
    headers: { 'if-none-match': narrow.headers.get('etag')! },
  })
  equal((await variant(conditional, sha, video, read))?.status, 304)
  files.set(posterKey(prefix, sha) + '/frame.jpg', encode('replacement'))
  let refreshed = (await variant(conditional, sha, video, read))!
  equal([refreshed.status, await refreshed.text()], [200, 'replacement at 360'])
  equal([frames, sizes], [1, 3])
  equal(await variant(request(''), sha, video, read), null)
  equal(
    await variant(request('?width=360&download'), sha, {
      ...video,
      download: true,
    }, read),
    null,
  )
})
