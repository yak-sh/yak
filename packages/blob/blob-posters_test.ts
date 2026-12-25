import { sha256 } from '@yaks/graph/sha256'
import { equal, test } from '@yaks/testing'
import {
  keepPosterFrame,
  type Media,
  type PosterStore,
  videoPoster,
} from './blob-posters.ts'

let sha = sha256('large movie')
let prefix = 'cinema/blobs/'
let key = prefix + sha
let mime = 'video/mp4'
let request = new Request(
  'https://space.example/cinema/api/blob/' + sha + '?width=480',
)

test('an oversized video queues Stream and serves its stored poster after processing', async () => {
  let files = new Map<string, Blob>()
  let store: PosterStore = {
    open: (name) => {
      let file = files.get(name)
      return Promise.resolve(
        file
          ? {
            size: file.size,
            version: '',
            read: () => Promise.resolve(file.stream()),
          }
          : name == key
          ? {
            size: 416_597_390,
            version: '',
            read: () => {
              throw new Error('Do not stream an oversized input through Media')
            },
          }
          : null,
      )
    },
    put: (name, body) =>
      Promise.resolve(
        void files.set(name, new Blob([body as Uint8Array<ArrayBuffer>])),
      ),
  }
  let media: Media = {
    input: () => {
      throw new Error('The larger file goes through Stream')
    },
  }
  let jobs: { key: string; mime: string }[] = []
  let poster = videoPoster(store, prefix, media, {
    input: (body) => ({
      transform: () => ({
        output: async () => {
          equal(await new Response(body).text(), 'still')
          return {
            response: () =>
              new Response('resized still', {
                headers: { 'content-type': 'image/webp' },
              }),
          }
        },
      }),
    }),
  }, (job) => Promise.resolve(void jobs.push(job)))
  let pending = await poster(request, sha, 480, mime)
  equal([pending.status, pending.headers.get('cache-control')], [
    503,
    'private, no-store',
  ])
  equal(jobs, [{ key, mime }])
  await keepPosterFrame(
    store,
    key,
    () =>
      Promise.resolve(
        new Response('still', { headers: { 'content-type': 'image/jpeg' } }),
      ),
  )
  equal(await (await poster(request, sha, 480, mime)).text(), 'resized still')
  equal(jobs.length, 1)
})
