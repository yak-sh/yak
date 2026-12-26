// Split source chunks without copying their unused tails, and pull restored
// parts only as the consumer reads. Gzip is applied to one bounded part at a time.
import { PART_BYTES } from './objects.ts'
import type { Bytes, Compression } from './types.ts'

export let parts = async function* (
  stream: Bytes,
  limit: number,
): AsyncGenerator<Uint8Array> {
  let reader = stream.getReader(), done = false
  try {
    let part: Uint8Array | undefined, used = 0
    while (true) {
      let chunk = await reader.read()
      done = chunk.done
      if (chunk.done) break
      let at = 0
      while (at < chunk.value.length) {
        let take = Math.min(limit - used, chunk.value.length - at)
        if (!part && take === limit) {
          yield chunk.value.subarray(at, at + take)
          at += take
          continue
        }
        if (!part || part.length < used + take) {
          let grown = new Uint8Array(
            Math.min(limit, Math.max((part?.length ?? 0) * 2, used + take)),
          )
          if (part) grown.set(part)
          part = grown
        }
        part.set(chunk.value.subarray(at, at + take), used)
        used += take
        at += take
        if (used === limit) {
          yield part
          part = undefined
          used = 0
        }
      }
    }
    if (part && used) yield part.subarray(0, used)
  } finally {
    try {
      if (!done) await reader.cancel()
    } finally {
      reader.releaseLock()
    }
  }
}

// Leave room for gzip framing and incompressible blocks.
export let inputLimit = (compression: Compression): number =>
  compression === 'gzip' ? PART_BYTES - 64 * 1024 : PART_BYTES

/** A stream's bytes in one array; past `limit` it throws what `over` makes. */
export let collect = async (
  stream: Bytes,
  limit: number = PART_BYTES,
  over: () => Error = () => new Error('backup compression exceeded part limit'),
): Promise<Uint8Array> => {
  let chunks: Uint8Array[] = [], bytes = 0
  let reader = stream.getReader()
  try {
    while (true) {
      let chunk = await reader.read()
      if (chunk.done) break
      bytes += chunk.value.length
      if (bytes > limit) {
        await reader.cancel()
        throw over()
      }
      chunks.push(chunk.value)
    }
  } finally {
    reader.releaseLock()
  }
  let out = new Uint8Array(bytes), offset = 0
  for (let chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

let flowing = (bytes: Uint8Array): ReadableStream<BufferSource> =>
  new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(bytes))
      controller.close()
    },
  })

export let compress = (
  compression: Compression,
  bytes: Uint8Array,
): Promise<Uint8Array> =>
  compression === 'gzip'
    ? collect(flowing(bytes).pipeThrough(new CompressionStream('gzip')))
    : Promise.resolve(bytes)

export let decompress = (
  compression: Compression,
  bytes: Uint8Array,
): Promise<Uint8Array> =>
  compression === 'gzip'
    ? collect(flowing(bytes).pipeThrough(new DecompressionStream('gzip')))
    : Promise.resolve(bytes)

export let restoring = (
  chunks: AsyncGenerator<Uint8Array>,
  expectedBytes: number,
): { body: Bytes; complete(): boolean; close(): Promise<void> } => {
  let bytes = 0, complete = false, closed = false
  let close = async () => {
    if (closed) return
    closed = true
    await chunks.return(undefined)
  }
  let body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (closed) throw new Error('backup entry stream closed')
      let chunk = await chunks.next()
      if (chunk.done) {
        if (bytes !== expectedBytes) {
          throw new Error('backup entry byte count mismatch')
        }
        complete = true
        controller.close()
        return
      }
      bytes += chunk.value.length
      if (bytes > expectedBytes) {
        await close()
        throw new Error('backup entry byte count mismatch')
      }
      controller.enqueue(chunk.value)
    },
    cancel: close,
  }, { highWaterMark: 0 })
  return { body, complete: () => complete, close }
}
