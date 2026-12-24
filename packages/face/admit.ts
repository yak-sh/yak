import { bodyOf, holding } from '@yaks/blob/stream'
import { backoff, type Clock, sleep, system } from '@yaks/fp'
import type { Fetch } from './client.ts'
import {
  COPY_LIMIT,
  INFERENCE_TIMEOUT,
  PHOTO_BYTES,
  PHOTO_LIMIT,
  PHOTO_OBJECT,
  PHOTO_SOURCE,
  withPhoto,
} from './protocol.ts'

/** Retry a container proxy failure by reopening the stored photo. Keep one
 * service call for the caller and leave busy replies to its durable queue. */
export let photoRequests = (
  read: Parameters<typeof withPhoto>[0],
  send: Fetch,
  clock: Clock = system,
): Fetch => {
  let run = withPhoto(read, send)
  return async (request) => {
    if (!request.headers.has(PHOTO_OBJECT)) return await run(request)
    for (let attempt = 1;; attempt++) {
      request.signal.throwIfAborted()
      let response = await run(request)
      if (attempt >= 3 || ![500, 502, 504].includes(response.status)) {
        return response
      }
      await response.body?.cancel()
      await sleep(backoff(attempt), request.signal, clock)
    }
  }
}

type Resize = {
  limit: number
  stream: (bytes: ReadableStream<Uint8Array>) => Promise<Response>
  remote: (source: URL) => Promise<Response>
}

// Images code 9412 means these bytes are not an image. Let the native
// decoder inspect the original, like the other unsupported-image responses.
let invalid = (code: unknown) =>
  code == 9412 || code == 9520 || code == 9523 || code == 9413
let unreadable = () =>
  new Response(
    'The photo could not be resized. Export a smaller JPEG or WebP and upload it again.',
    {
      status: 422,
    },
  )

let released = (body: ReadableStream<Uint8Array>, release: () => void) => {
  let reader = body.getReader()
  return new ReadableStream<Uint8Array>({
    async pull(out) {
      try {
        let part = await reader.read()
        if (!part.done) return void out.enqueue(part.value)
        release()
        out.close()
      } catch (error) {
        release()
        out.error(error)
      }
    },
    async cancel(why) {
      try {
        await reader.cancel(why)
      } finally {
        release()
      }
    },
  }, { highWaterMark: 0 })
}

/** Feed inference only a scaled copy when Images can decode the source.
 * The native decoder also bounds its input and can read other formats. */
export let resized =
  (send: Fetch, resize: Resize): Fetch => async (request) => {
    if (request.method != 'POST') return await send(request)
    let source = request.headers.get(PHOTO_SOURCE)
    let length = Number(request.headers.get(PHOTO_BYTES))
    let original: Request | undefined
    let copy: Response
    try {
      if (source) {
        if (request.body) {
          let headers = new Headers(request.headers)
          headers.delete(PHOTO_SOURCE)
          original = new Request(request, { headers })
        }
        copy = await resize.remote(new URL(source))
      } else if (request.body && length > 0 && length <= resize.limit) {
        let input = request.clone()
        original = request
        copy = await resize.stream(input.body!)
      } else return await send(request)
    } catch (error) {
      if (invalid((error as { code?: number } | null)?.code)) {
        if (original && length <= PHOTO_LIMIT) return await send(original)
        void original?.body?.cancel()
        return unreadable()
      }
      void original?.body?.cancel()
      throw error
    }
    if (
      !copy.ok || !copy.body || copy.headers.get('content-type') != 'image/webp'
    ) {
      await copy.body?.cancel()
      let code = /err=(\d+)/.exec(copy.headers.get('cf-resized') ?? '')?.[1]
      if (invalid(code) && original && length <= PHOTO_LIMIT) {
        return await send(original)
      }
      void original?.body?.cancel()
      if (invalid(code)) return unreadable()
      throw Error(`Photo transformation returned ${copy.status}`)
    }
    void original?.body?.cancel()
    let bytes = await holding(bodyOf(copy), COPY_LIMIT)
    if (!(bytes instanceof Uint8Array)) {
      await bytes.stream.cancel()
      throw Error('Resized face input exceeds its byte limit')
    }
    let headers = new Headers(request.headers)
    headers.delete(PHOTO_SOURCE)
    headers.set(PHOTO_BYTES, String(bytes.byteLength))
    headers.delete('content-length')
    return await send(
      new Request(request.url, {
        method: 'POST',
        headers,
        body: bytes,
        signal: request.signal,
      }),
    )
  }

/** Hold the container's one slot through the last streamed portrait. An idle
 * shutdown and an admitted inference request cannot overlap. */
export let admitted = (
  send: Fetch,
  clock: Pick<Clock, 'now'> = system,
): { fetch: Fetch; idle: (stop: () => Promise<void>) => Promise<void> } => {
  let active: { until: number } | undefined
  let stopping: Promise<void> | undefined
  let current = (now: number) => active && active.until > now
  let idle = (stop: () => Promise<void>) => {
    if (stopping) return stopping
    if (current(clock.now())) return Promise.resolve()
    return stopping = Promise.resolve().then(stop).finally(() => {
      stopping = undefined
    })
  }
  let fetch: Fetch = async (request) => {
    if (request.method != 'POST') {
      if (stopping) await stopping
      return await send(request)
    }
    let now = clock.now()
    if (current(now)) {
      return new Response(null, {
        status: 503,
        headers: { 'retry-after': '2' },
      })
    }
    // The caller can disappear without canceling its response across the
    // service boundary. A slot expires with the inference request.
    let slot = active = { until: now + INFERENCE_TIMEOUT }
    let signal = AbortSignal.any([
      request.signal,
      AbortSignal.timeout(INFERENCE_TIMEOUT),
    ])
    let release = () => {
      signal.removeEventListener('abort', release)
      if (active == slot) active = undefined
    }
    signal.addEventListener('abort', release, { once: true })
    try {
      if (stopping) await stopping
      signal.throwIfAborted()
      let response = await send(new Request(request, { signal }))
      if (!response.body) {
        release()
        return response
      }
      return new Response(released(response.body, release), response)
    } catch (error) {
      release()
      throw error
    }
  }
  return { fetch, idle }
}
