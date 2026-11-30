// Read a whole request before acting on it. A cancelled upload is the
// caller's refusal; failures elsewhere keep their original error identity.
import { Refused } from '@yaks/graph/errors'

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
      error instanceof TypeError &&
        error.message ==
          "Can't read from request stream because client disconnected."
    ) throw new Refused('request body was interrupted')
    throw error
  }
}

/** Receive the complete body, refusing an upload its client interrupted. */
export let readBody = (request: Request): Promise<string> =>
  receiveBody(request, () => request.text())

/** An atomic write is read whole. Larger imports use the streaming wire. */
export let WRITE_BYTES = 4 * 1024 * 1024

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

/** Read one atomic JSON or binary batch, rejecting before buffering it whole
 * if it exceeds the limit. */
export let writeBytes = async (
  request: Request,
): Promise<Uint8Array<ArrayBuffer>> => {
  let parts: Uint8Array[] = []
  let length = 0
  for await (let bytes of bodyChunks(request)) {
    length += bytes.byteLength
    if (length > WRITE_BYTES) throw writeSize()
    parts.push(bytes)
  }
  let out = new Uint8Array(length)
  let at = 0
  for (let bytes of parts) {
    out.set(bytes, at)
    at += bytes.byteLength
  }
  return out
}

/** Account for a body as it is received, leaving it lazy until it is read. */
export let pricedBody = (
  request: Request,
  spend: (bytes: number) => void,
): Request => {
  if (!request.body) return request
  let body = request.body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(bytes, out) {
        spend(bytes.byteLength)
        out.enqueue(bytes)
      },
    }),
  )
  return new Request(request, { body })
}
