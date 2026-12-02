import type { Objects, Opened } from '@yaks/blob/object'
import { holding } from '@yaks/blob/stream'
import {
  IMAGE_INPUT_LIMIT,
  imageReply,
  type Images,
  transformImage,
} from './blob-images.ts'
import { json } from './refused.ts'

export const MEDIA_INPUT_LIMIT = 100_000_000

export type Media = {
  input(stream: ReadableStream<Uint8Array>): {
    transform(options: { width: number; height: number; fit: 'scale-down' }): {
      output(options: { mode: 'frame'; time: string; format: 'jpg' }): {
        response(): Promise<Response>
      }
    }
  }
}

export class PosterTooLarge extends Error {
  constructor(public size: number) {
    super('Video exceeds Cloudflare Media Transformations’ 100 MB input limit')
  }
}

export type PosterStore = Pick<Objects, 'open' | 'put'>
type Source = () => Promise<Pick<Opened, 'size' | 'read'> | null>
type Frame = () => Promise<Response>

let image = async (answer: Response, mime: string) => {
  let type = answer.headers.get('content-type')?.split(';')[0]
  if (!answer.ok || !answer.body || type != mime) {
    await answer.body?.cancel()
    throw new Error(
      `Expected a ${mime} poster, received ${answer.status} ${type ?? ''}`,
    )
  }
  return answer.body
}

let kept = async (
  store: PosterStore,
  key: string,
  mime: string,
  make: Frame,
) => {
  let old = await store.open(key)
  if (old) return old
  let stream = await image(await make(), mime)
  let bytes = await holding({ stream }, IMAGE_INPUT_LIMIT)
  if (!(bytes instanceof Uint8Array)) {
    await bytes.stream.cancel()
    throw new Error('Poster exceeded the image input limit')
  }
  await store.put(key, bytes)
  return {
    size: bytes.byteLength,
    read: () => Promise.resolve(new Blob([bytes]).stream()),
  }
}

// Under the upload's own prefix, so permanent erasure removes its derivatives too.
export let posterKey = (prefix: string, sha: string) =>
  `${prefix}.posters/v1/${sha}`

export let posterFrame = (
  store: PosterStore,
  key: string,
  media: Media,
  source: Source,
) =>
  kept(store, `${key}/frame.jpg`, 'image/jpeg', async () => {
    let video = await source()
    if (!video) throw new Error(`Missing source for ${key}`)
    if (video.size >= MEDIA_INPUT_LIMIT) throw new PosterTooLarge(video.size)
    return await media.input(await video.read()).transform({
      width: 2000,
      height: 2000,
      fit: 'scale-down',
    }).output({ mode: 'frame', time: '2s', format: 'jpg' }).response()
  })

export type Poster = (
  request: Request,
  sha: string,
  width: number,
) => Promise<Response>

export let videoPoster = (
  store: PosterStore,
  prefix: string,
  media: Media | undefined,
  images: Images | undefined,
): Poster =>
async (request, sha, width) => {
  let key = posterKey(prefix, sha)
  try {
    return await imageReply(request, width, `poster-v1-${sha}`, async () => {
      if (!images || !media) throw new Error('Missing video poster bindings')
      let resized = await kept(
        store,
        `${key}/${width}.webp`,
        'image/webp',
        async () => {
          let frame = await posterFrame(
            store,
            key,
            media,
            () => store.open(prefix + sha),
          )
          return await transformImage(await frame.read(), width, images)
        },
      )
      return new Response(await resized.read(), {
        headers: {
          'content-type': 'image/webp',
          'content-length': String(resized.size),
        },
      })
    })
  } catch (error) {
    if (!(error instanceof PosterTooLarge)) throw error
    return json(415, 'poster_size', error.message)
  }
}
