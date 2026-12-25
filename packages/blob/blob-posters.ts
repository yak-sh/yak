import type { Opened } from './object.ts'
import { sha256 } from '@yaks/graph/sha256'
import { imageReply, type ImageStore, kept } from './blob-images.ts'
import { asked, type Operation } from '@yaks/outside'
import {
  faultCode,
  type Images,
  type Outside,
  PASSING,
  passing,
  transformImage,
} from './transform.ts'
import type { PosterInput } from './stream-posters.ts'
import { json } from './answer.ts'

export const MEDIA_INPUT_LIMIT = 100_000_000

export const uploadKey = /^.+\/blobs\/[0-9a-f]{64}$/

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
    super('This video is over 100 MB, too large for a preview picture')
  }
}

export type PosterStore = ImageStore
type Source = () => Promise<Pick<Opened, 'size' | 'read'> | null>
type Frame = () => Promise<Response>

// Under the upload's own prefix, so permanent erasure removes its derivatives too.
export let posterKey = (prefix: string, sha: string) =>
  `${prefix}.posters/v1/${sha}`

let frameKey = (key: string) =>
  posterKey(key.slice(0, -64), key.slice(-64)) + '/frame.jpg'

export let keepPosterFrame = (
  store: PosterStore,
  key: string,
  make: Frame,
): Promise<Opened> => kept(store, frameKey(key), 'image/jpeg', make)

export let hasPosterFrame = async (
  store: PosterStore,
  key: string,
): Promise<boolean> => !!await store.open(frameKey(key))

export class PosterPending extends Error {}

export type QueuePoster = (input: PosterInput) => Promise<void>

// Asked once: a workflow's step repeats it, and a page's request queues the
// video instead. Media's 9523 is an internal error, where Images' is not.
let FRAME: Operation = {
  service: 'cloudflare media',
  name: 'frame',
  transient: passing([...PASSING, 9523]),
}

export let mediaTimedOut = (error: unknown): boolean => faultCode(error) == 9504

let frameAt = async (
  video: NonNullable<Awaited<ReturnType<Source>>>,
  media: Media,
  time: string,
  options?: Outside,
) => {
  let body = await video.read()
  return await asked(FRAME, async () => {
    let frame = await media.input(body).transform({
      width: 2000,
      height: 2000,
      fit: 'scale-down',
    }).output({ mode: 'frame', time, format: 'jpg' }).response()
    if (frame.ok) return frame
    await frame.body?.cancel()
    let code = faultCode(frame), { status } = frame
    // The words carry the number past a workflow's step, which keeps no more.
    throw Object.assign(
      new Error(
        `${
          code ? `MEDIA_TRANSFORMATION_ERROR ${code}: ` : ''
        }Media returned ${status}`,
      ),
      { code, status },
    )
  }, options)
}

let extract = async (
  video: NonNullable<Awaited<ReturnType<Source>>>,
  media: Media,
  options?: Outside,
) => {
  if (video.size >= MEDIA_INPUT_LIMIT) throw new PosterTooLarge(video.size)

  for (let time of ['2s', '1s']) {
    try {
      return await frameAt(video, media, time, options)
    } catch (error) {
      if (
        faultCode(error) != 9401 ||
        !String(error).includes('Seek time exceeds media duration')
      ) {
        throw error
      }
    }
  }
  return await frameAt(video, media, '0s', options)
}

/** Whether Media refused the video and Stream can try it instead. */
export let beyondMedia = (error: unknown): boolean =>
  error instanceof PosterTooLarge ||
  [9401, 9402, 9412].includes(faultCode(error))

export let posterFrame = (
  store: PosterStore,
  input: PosterInput,
  media: Media,
  queue?: QueuePoster,
  options?: Outside,
): Promise<Opened> =>
  keepPosterFrame(store, input.key, async () => {
    let video = await store.open(input.key)
    if (!video) throw new Error(`Missing source for ${input.key}`)
    try {
      return await extract(video, media, options)
    } catch (error) {
      if (!queue || !(beyondMedia(error) || mediaTimedOut(error))) throw error
      await queue(input)
      throw new PosterPending('The preview picture is still being made')
    }
  })

export type Poster = (
  request: Request,
  sha: string,
  width: number,
  mime: string,
) => Promise<Response>

export let videoPoster = (
  store: PosterStore,
  prefix: string,
  media: Media | undefined,
  images: Images | undefined,
  queue?: QueuePoster,
  options?: Outside,
): Poster =>
async (request, sha, width, mime) => {
  let key = posterKey(prefix, sha)
  try {
    if (!images || !media) throw new Error('Missing video poster bindings')
    let frame = await posterFrame(
      store,
      { key: prefix + sha, mime },
      media,
      queue,
      options,
    )
    let version = sha256(frame.version)
    // The frame can be replaced independently of the video and its address.
    return await imageReply(
      request,
      width,
      `poster-${sha}-${version}`,
      async () => {
        let resized = await kept(
          store,
          `${key}/${version}/${width}.webp`,
          'image/webp',
          async () =>
            await transformImage(
              () => frame.read(),
              width,
              images,
              undefined,
              undefined,
              options,
            ),
        )
        return new Response(await resized.read(), {
          headers: {
            'content-type': 'image/webp',
            'content-length': String(resized.size),
          },
        })
      },
      'private, no-cache',
    )
  } catch (error) {
    if (error instanceof PosterTooLarge) {
      return json(415, 'poster_size', error.message)
    }
    if (!(error instanceof PosterPending)) throw error
    let reply = json(503, 'poster_pending', error.message)
    reply.headers.set('cache-control', 'private, no-store')
    reply.headers.set('retry-after', '5')
    return reply
  }
}
