// Read a whole request before acting on it. A cancelled upload is the
// caller's refusal; failures elsewhere keep their original error identity.
import { Refused } from '@yaks/graph/errors'

// The runtime's words for a body nobody waits for any more: its caller hung
// up, or the request was answered while its handler still ran, as a deadline
// answers a request that outlasts it (@yaks/workerd/waits `watching`), which
// files that stall where it answers.
let GONE = [
  "Can't read from request stream because client disconnected.",
  "Can't read from request stream after response has been sent.",
]

/** Receive body bytes, distinguishing cancellation from a server failure. */
export let receiveBody = async <T>(
  request: Request,
  read: () => Promise<T>,
): Promise<T> => {
  try {
    return await read()
  } catch (error) {
    if (
      request.signal.aborted ||
      error instanceof Error && error.name == 'AbortError' ||
      error instanceof TypeError && GONE.includes(error.message)
    ) throw new Refused('request body was interrupted')
    throw error
  }
}

/** Receive the complete body, refusing an upload its client interrupted. */
export let readBody = (request: Request): Promise<string> =>
  receiveBody(request, () => request.text())

/** An atomic write is read whole. Larger imports use the streaming wire. */
export let WRITE_BYTES: number = 4 * 1024 * 1024

/** Whether a request carries a newline-delimited bulk import. */
export let poured = (request: Request): boolean =>
  (request.headers.get('content-type') ?? '').toLowerCase().includes('ndjson')

/** A write whose input needs the streaming wire or a smaller batch. */
export let writeSize = (): Refused =>
  new Refused(
    'Write exceeds the Store batch size. Send smaller batches or use NDJSON for a bulk import.',
  )

/** Read request chunks with their upload cancellation semantics. */
export let bodyChunks = async function* (
  request: Request,
): AsyncGenerator<Uint8Array> {
  if (!request.body) return
  let reader = request.body.getReader()
  let finished = false
  try {
    while (true) {
      let { done, value } = await receiveBody(request, () => reader.read())
      if (done || !value) {
        finished = true
        return
      }
      yield value
    }
  } finally {
    if (!finished) void reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

let bounded = async (request: Request, limit: number) => {
  let parts: Uint8Array[] = []
  let length = 0
  for await (let bytes of bodyChunks(request)) {
    length += bytes.byteLength
    if (length > limit) return null
    if (bytes.byteLength) parts.push(bytes)
  }
  let out = new Uint8Array(length)
  let at = 0
  for (let bytes of parts) {
    out.set(bytes, at)
    at += bytes.byteLength
  }
  return out
}

/** Read one atomic JSON or binary batch, rejecting before buffering it whole
 * if it exceeds the limit. */
export let writeBytes = async (
  request: Request,
): Promise<Uint8Array<ArrayBuffer>> => {
  let bytes = await bounded(request, WRITE_BYTES)
  if (!bytes) throw writeSize()
  return bytes
}

/** Whether a native form supplied the request's fields. */
export let urlencoded = (request: Request): boolean =>
  request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ==
    'application/x-www-form-urlencoded'

/** A submitted object, native fields in their original order, or a refusal. */
export type Submission =
  | { json: Record<string, unknown> }
  | { fields: URLSearchParams }
  | { error: 'bad_request' | 'too_large' }

/** Read a native form or JSON object. An empty body has no fields. When
 * supplied, the byte limit applies to both the declared and streamed size. */
export let submission = async (
  request: Request,
  limit?: number,
): Promise<Submission> => {
  let text: string
  if (limit == null) text = await readBody(request)
  else {
    if (Number(request.headers.get('content-length')) > limit) {
      return { error: 'too_large' }
    }
    let bytes = await bounded(request, limit)
    if (!bytes) return { error: 'too_large' }
    text = new TextDecoder().decode(bytes)
  }
  if (urlencoded(request)) return { fields: new URLSearchParams(text) }
  try {
    let json = JSON.parse(text || '{}')
    if (json && typeof json == 'object' && !Array.isArray(json)) return { json }
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
  }
  return { error: 'bad_request' }
}
