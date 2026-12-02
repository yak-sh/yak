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

export let queuePoster = (jobs: PosterJobs | undefined) =>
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
) => {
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

type StreamVideo = {
  id: string
  thumbnail: string
  readyToStream: boolean
  status: { state: string; pctComplete?: string; errorReasonCode?: string }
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

export type PosterStep = {
  do<T extends string | boolean>(
    name: string,
    settings: {
      retries: {
        limit: number
        delay: number
        backoff: 'exponential' | 'linear'
      }
    },
    run: () => Promise<T>,
  ): Promise<T>
}

let retry = (
  limit: number,
  delay: number,
  backoff: 'exponential' | 'linear' = 'exponential',
) => ({
  retries: { limit, delay, backoff },
})

let still = (url: string, token: string) => {
  let target = new URL(url)
  target.pathname = `/${token}/thumbnails/thumbnail.jpg`
  target.search = new URLSearchParams({
    time: '2s',
    width: '1920',
    height: '1920',
    fit: 'clip',
  }).toString()
  return target
}

const STALL_POLLS = 8
const INGEST_ATTEMPTS = 3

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
) => {
  let last = ''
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
    let same = 0
    let seen = ''
    last = ''
    try {
      let outcome = await step.do(
        `Keep video frame ${attempt}`,
        retry(36, 5_000, 'linear'),
        async () => {
          let details = await video.details()
          let { state, pctComplete, errorReasonCode } = details.status
          if (state == 'error') return errorReasonCode ?? 'unknown'
          if (!details.readyToStream) {
            let progress = pctComplete == null ? '' : ` at ${pctComplete}%`
            last = `${state}${progress}`
            same = last == seen ? same + 1 : 0
            seen = last
            if (state == 'downloading' && same >= STALL_POLLS) {
              return 'stalled'
            }
            throw new Error(`Stream is ${last}`)
          }
          await keepPosterFrame(
            store,
            input.key,
            async () =>
              await fetch(
                still(details.thumbnail, await video.generateToken()),
              ),
          )
          return true
        },
      )
      if (outcome === true) return
      if (outcome !== 'stalled') {
        throw new Error(`Stream could not encode the video (${outcome})`)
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
    `Stream ingest stalled ${INGEST_ATTEMPTS} times (last ${last}) for ${input.key}`,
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
) => {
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
  if (!framed) await streamPoster(step, stream, store, input, secret, apex)
}
