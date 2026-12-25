import { servedOpen } from '@yaks/blob/serve'
import { sha256 } from '@yaks/graph/sha256'
import { opened, signed } from '@yaks/secrets/signed'
import {
  beyondMedia,
  keepPosterFrame,
  type Media,
  mediaTimedOut,
  posterFrame,
  type PosterStore,
  uploadKey,
} from './blob-posters.ts'
import { PLATFORM } from './names.ts'

export const POSTER_SOURCE = '/api/video-poster-source'
export type PosterInput = { key: string; mime: string }
export type PosterJobs = {
  createBatch(
    options: { instances: { id: string; params: PosterInput }[] },
  ): Promise<{
    errors: { code: number; message: string }[]
  }>
}

export let queuePoster = (jobs: PosterJobs | undefined):
  | ((params: PosterInput) => Promise<void>)
  | undefined =>
  jobs && (async (params: PosterInput) => {
    let { errors } = await jobs.createBatch({
      instances: [{ id: sha256(params.key), params }],
    })
    let failed = errors.find(({ code }) => code != 10405)
    if (failed) throw new Error(failed.message)
  })

let label = 'video-poster-source'

let sourceUrl = async (
  input: PosterInput,
  secret: string,
  apex: string,
) => {
  let until = Date.now() + 60 * 60_000
  let ticket = await signed(label, { ...input, until }, secret)
  let at = new URL(POSTER_SOURCE, `https://${apex}`)
  at.searchParams.set('ticket', ticket)
  return at.href
}

export let posterSource = async (
  request: Request,
  store: PosterStore,
  secret: string | undefined,
): Promise<Response> => {
  let ticket = new URL(request.url).searchParams.get('ticket')
  let claim = ticket && secret &&
    await opened<PosterInput & { until: number }>(label, ticket, secret)
  if (
    !claim || claim.until <= Date.now() || !uploadKey.test(claim.key) ||
    !claim.mime.startsWith('video/') ||
    !['GET', 'HEAD'].includes(request.method)
  ) return new Response(null, { status: 404 })

  let video = await store.open(claim.key)
  if (!video) return new Response(null, { status: 404 })
  let answer = await servedOpen(video, { mime: claim.mime }, request)
  if (request.method == 'HEAD' && answer.status == 200) {
    answer.headers.set(
      'content-range',
      `bytes 0-${video.size - 1}/${video.size}`,
    )
  }
  answer.headers.set('cache-control', 'private, no-store')
  return answer
}

type StreamStatus = {
  state: string
  pctComplete?: string
  errorReasonCode?: string
}

type StreamVideo = {
  id: string
  thumbnail: string
  duration?: number
  readyToStream: boolean
  status: StreamStatus
}

export type Stream = {
  upload(
    url: string,
    options: { requireSignedURLs: true; scheduledDeletion: string },
  ): Promise<StreamVideo>
  video(id: string): {
    details(): Promise<StreamVideo>
    generateToken(): Promise<string>
    delete(): Promise<void>
  }
}

type StreamPoll = StreamStatus & { thumbnail?: string; duration?: number }

export type PosterStep = {
  do<T extends string | boolean | StreamPoll>(
    name: string,
    settings: {
      retries: {
        limit: number
        delay: number
        backoff: 'exponential'
      }
    },
    run: () => Promise<T>,
  ): Promise<T>
  sleep(name: string, duration: number): Promise<void>
}

let retry = (limit: number, delay: number) => ({
  retries: { limit, delay, backoff: 'exponential' as const },
})

let still = (url: string, token: string, duration?: number) => {
  let target = new URL(url)
  target.pathname = `/${token}/thumbnails/thumbnail.jpg`
  // Long films can open on a fade or a dark title card.
  let second = duration && duration > 0
    ? Math.max(0, Math.min(6, Math.ceil(duration) - 1))
    : 2
  target.search = new URLSearchParams({
    time: `${second}s`,
    width: '1920',
    height: '1920',
    fit: 'clip',
  }).toString()
  return target
}

const STALL_POLLS = 8
const INGEST_ATTEMPTS = 3
const ENCODE_POLLS = 36
const FETCH_ERROR = 'ERR_FETCH_ORIGIN_ERROR'

// Saved poll results reconstruct the stall count if the workflow resumes.
let waitForVideo = async (
  step: PosterStep,
  video: ReturnType<Stream['video']>,
  attempt: number,
) => {
  let same = 0
  let seen: StreamStatus | undefined
  for (let poll = 1; poll <= ENCODE_POLLS; poll++) {
    let status = await step.do(
      `Check video ${attempt}.${poll}`,
      retry(2, 5_000),
      async () => {
        let details = await video.details()
        return {
          ...details.status,
          thumbnail: details.readyToStream ? details.thumbnail : undefined,
          duration: details.duration,
        }
      },
    )
    if (status.thumbnail) {
      return { thumbnail: status.thumbnail, duration: status.duration }
    }
    if (status.state == 'error') {
      return { error: status.errorReasonCode ?? 'unknown' }
    }
    same = status.state == seen?.state &&
        status.pctComplete == seen?.pctComplete
      ? same + 1
      : 1
    seen = status
    if (status.state == 'downloading' && same >= STALL_POLLS) {
      return { error: FETCH_ERROR }
    }
    if (poll < ENCODE_POLLS) {
      await step.sleep(`Wait for video ${attempt}.${poll}`, poll * 5_000)
    }
  }
  throw new Error(`Stream video did not become ready (last ${seen?.state})`)
}

/**
 * Stream copies the video from a signed URL. An ingest whose percent stops
 * moving is stalled: it is deleted and started again, and when every attempt
 * stalls the poster fails loudly so the workflow's failure reports it.
 */
export let streamPoster = async (
  step: PosterStep,
  stream: Stream,
  store: PosterStore,
  input: PosterInput,
  secret: string,
  apex: string = PLATFORM,
  failed?: (error: Error, id: string) => Promise<void>,
) => {
  for (let attempt = 1; attempt <= INGEST_ATTEMPTS; attempt++) {
    let id = await step.do(
      `Ingest private video ${attempt}`,
      retry(2, 5_000),
      async () => {
        let url = await sourceUrl(input, secret, apex)
        let video = await stream.upload(url, {
          requireSignedURLs: true,
          scheduledDeletion: new Date(Date.now() + 31 * 86400_000)
            .toISOString(),
        })
        return video.id
      },
    )
    let video = stream.video(id)
    try {
      let outcome = await waitForVideo(step, video, attempt)
      if (outcome.thumbnail) {
        let { thumbnail, duration } = outcome
        await step.do(
          `Keep video frame ${attempt}`,
          retry(5, 5_000),
          async () => {
            await keepPosterFrame(
              store,
              input.key,
              async () =>
                await fetch(
                  still(thumbnail, await video.generateToken(), duration),
                ),
            )
            return true
          },
        )
        return
      }
      if (outcome.error !== FETCH_ERROR) {
        throw new Error(`Stream could not encode the video (${outcome.error})`)
      }
      if (failed && attempt < INGEST_ATTEMPTS) {
        await step.do(
          `Report failed ingest ${attempt}`,
          retry(2, 5_000),
          async () => {
            await failed(
              new Error('Stream video poster download failed or stalled'),
              id,
            )
            return true
          },
        )
      }
    } finally {
      await step.do(
        `Remove temporary video ${attempt}`,
        retry(5, 5_000),
        async () => {
          await video.delete()
          return true
        },
      )
    }
  }
  throw new Error(
    `Stream video poster download failed after ${INGEST_ATTEMPTS} attempts`,
  )
}

/**
 * A queued video's poster: Media's frame when it can make one, else Stream's.
 * The backfill queues every video without a frame here, so a page of them
 * never waits on Media inside one request.
 */
export let workPoster = async (
  step: PosterStep,
  media: Media,
  stream: Stream,
  store: PosterStore,
  input: PosterInput,
  secret: string,
  apex: string = PLATFORM,
  failed?: (error: Error, id: string) => Promise<void>,
): Promise<void> => {
  let framed = await step.do('Frame with Media', retry(2, 5_000), async () => {
    try {
      await posterFrame(store, input, media)
      return true
    } catch (error) {
      if (beyondMedia(error)) return false
      throw error
    }
  }).catch((error) => {
    if (mediaTimedOut(error)) return false
    throw error
  })
  if (!framed) {
    await streamPoster(step, stream, store, input, secret, apex, failed)
  }
}
