import { fixed } from './fixed.ts'
import { type Bucket, patient } from './object.ts'
import { type Multipart, sized } from './parts.ts'
import { gathered, PIECE, type Streamed } from './stream.ts'

type Writer = Pick<Bucket, 'put'> & Partial<Multipart>
type Pause = Parameters<typeof patient>[1]
export type Discard = (remove: () => Promise<void>) => Promise<void>

// A fourth piece can be filled while three are in flight.
let PARALLEL = 3

async function* pieces(stream: ReadableStream<Uint8Array>, size: number) {
  let piece = new Uint8Array(size), at = 0
  for await (let chunk of stream) {
    for (let from = 0; from < chunk.byteLength;) {
      let n = Math.min(size - at, chunk.byteLength - from)
      piece.set(chunk.subarray(from, from + n), at)
      at += n
      from += n
      if (at == size) {
        yield piece
        piece = new Uint8Array(size)
        at = 0
      }
    }
  }
  if (at) yield piece.subarray(0, at)
}

export let discardNow: Discard = (remove) => remove()

/** Write the stream, letting `check` inspect what arrived before the object
 * becomes visible. With multipart, only `complete` publishes the bytes. */
export let publishing =
  (bucket: Writer, pause: Pause, discard: Discard) =>
  async <T>(
    key: string,
    sent: Streamed,
    check: () => Promise<T>,
  ): Promise<T> => {
    let { createMultipartUpload, resumeMultipartUpload } = bucket
    if (
      !createMultipartUpload || !resumeMultipartUpload ||
      (sent.size != null && sent.size <= PIECE)
    ) {
      let bytes = await gathered(sent)
      let checked = await check()
      await patient(() => bucket.put(key, bytes), pause)
      return checked
    }

    let size = sized(sent.size ?? 0, PIECE)
    let next = pieces(sent.stream, size)
    let first = (await next.next()).value ?? new Uint8Array()
    if (first.byteLength < size) {
      let checked = await check()
      await patient(() => bucket.put(key, first), pause)
      return checked
    }

    let up = await patient(() => createMultipartUpload.call(bucket, key), pause)
      .then(({ uploadId }) => resumeMultipartUpload.call(bucket, key, uploadId))
      .catch(async (error) => {
        await next.return(undefined)
        throw error
      })
    let pending: ReturnType<typeof up.uploadPart>[] = []
    let complete: Awaited<ReturnType<typeof up.uploadPart>>[] = []
    let part = 0
    let send = (bytes: Uint8Array<ArrayBuffer>) => {
      let n = ++part
      let sent = patient(() => up.uploadPart(n, bytes), pause)
      sent.catch(() => {})
      pending.push(sent)
    }
    try {
      send(first)
      for await (let piece of next) {
        if (pending.length == PARALLEL) complete.push(await pending.shift()!)
        send(piece)
      }
      let [checked, last] = await Promise.all([check(), Promise.all(pending)])
      await patient(() => up.complete([...complete, ...last]), pause)
      return checked
    } catch (error) {
      await discard(async () => {
        await Promise.allSettled(pending)
        await up.abort()
      }).catch(() => {})
      throw error
    }
  }

/** An unchecked write. A small stream of known length can go straight into
 * one PUT. Larger streams and streams of unknown length use `publishing`. */
export let streaming =
  (bucket: Writer, pause: Pause, discard: Discard) =>
  async (key: string, sent: Streamed) => {
    if (
      sent.size == null ||
      (sent.size > PIECE && bucket.createMultipartUpload &&
        bucket.resumeMultipartUpload)
    ) return await publishing(bucket, pause, discard)(key, sent, async () => {})

    let upload = fixed(sent.stream, sent.size)
    try {
      await bucket.put(key, upload.body)
      await upload.done
    } catch (error) {
      await upload.cancel(error)
      throw error
    }
  }
