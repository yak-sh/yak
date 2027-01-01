// Browse streams a sequence of length-prefixed JSON headers. A header can
// name a byte count, followed by exactly that many raw file bytes. A visit
// ends with a result header, so even a clean EOF can be detected as a loss.
export let WIRE = 'application/vnd.yaks.browse'
// The client requests progress frames, and the browser echoes the header
// when it will keep the stream active. Either side can deploy first.
export let PROGRESS = 'x-yak-browse-progress'
export let BROWSE_ID = 'x-yak-browse-id'
export let BROWSE_BEAT = 2_000
/** Where the sign-in code a visit's caller sends it is kept until its code
 * step reads it: beside the kept replies, so their one-day lifecycle rule
 * removes it. */
export let codeKey = (id: string): string => `browse-replies/codes/${id}`
export let BROWSE_IDLE = 4 * BROWSE_BEAT
export let HTML_LIMIT = 4_000_000
export let HTML_BYTES = HTML_LIMIT * 3

export let browsePage = (url: string): string => {
  if (!URL.canParse(url)) return '(invalid address)'
  let { origin, pathname } = new URL(url)
  let path = pathname.replace(/\/(?:~[^/]+|_preview\/[^/]+).*$/, '/<preview>')
  return (origin + path).slice(0, 250)
}

type Bytes = ReadableStream<Uint8Array>
export type Frame<H> = { head: H; size?: number; body?: Bytes }
let MAX_HEAD = 4 * 1024 * 1024

export let header = (head: object, size = 0): Uint8Array<ArrayBuffer> => {
  let json = new TextEncoder().encode(JSON.stringify({ ...head, size }))
  if (json.length > MAX_HEAD) throw new Error('Browse header is too large')
  let bytes = new Uint8Array(4 + json.length)
  new DataView(bytes.buffer).setUint32(0, json.length)
  bytes.set(json, 4)
  return bytes
}

// A string past `most` characters, cut to them with a note of what is left.
export let clip = (text: string, most: number): string =>
  text.length > most
    ? `${text.slice(0, most)}… ${text.length - most} characters left out`
    : text

// `value` with every string cut to `most` characters and every list to its
// first `items`.
let clipped = (value: unknown, most: number, items: number): unknown =>
  typeof value == 'string'
    ? clip(value, most)
    : Array.isArray(value)
    ? value.slice(0, items).map((v) => clipped(v, most, items))
    : value && typeof value == 'object'
    ? Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, clipped(v, most, items)]),
    )
    : value

let bytes = (value: unknown) =>
  new TextEncoder().encode(JSON.stringify(value)).length

// Long text goes first; a result still too large after that is made of many
// short items (an audit's findings on a large page), so its lists go next.
let CUTS: [number, number][] = [
  [100_000, Infinity],
  [10_000, Infinity],
  [2_000, Infinity],
  [500, 10_000],
  [100, 1_000],
  [100, 100],
  [100, 10],
  [100, 0],
]

/** `head` cut to fit a header with room to spare for a note: past the wire's
 * limit, every string is cut, and then every list, to the longest of a few
 * lengths that fits. `cut` names the top-level fields that were shortened. */
export let fitted = <H extends object>(head: H): { head: H; cut: string[] } => {
  let room = MAX_HEAD - 64 * 1024
  if (bytes(head) <= room) return { head, cut: [] }
  let fit = head
  for (let [most, items] of CUTS) {
    fit = clipped(head, most, items) as H
    if (bytes(fit) <= room) break
  }
  let was = head as Record<string, unknown>
  let now = fit as Record<string, unknown>
  let cut = Object.keys(was).filter((k) =>
    JSON.stringify(was[k]) != JSON.stringify(now[k])
  )
  return { head: fit, cut }
}

export let streamed = <T>(
  source: AsyncGenerator<T>,
): ReadableStream<T> =>
  new ReadableStream<T>({
    async pull(c) {
      let { done, value } = await source.next()
      if (done) c.close()
      else c.enqueue(value)
    },
    async cancel() {
      await source.return(undefined)
    },
  }, { highWaterMark: 0 })

export let packet = <H extends object>({ head, size, body }: Frame<H>): Bytes =>
  streamed((async function* () {
    yield header(head, size)
    if (body) yield* body
  })())

export class IncompleteBrowse extends Error {}

type DeliveryEnd =
  | { outcome: 'complete' }
  | { outcome: 'cancelled'; waiting: 'upstream' | 'downstream' }
  | { outcome: 'failed'; error: unknown }

export type BrowseDelivery = DeliveryEnd & {
  bytes: number
  last_byte_ms?: number
  elapsed_ms: number
}

/** Relay the body on demand and account for the bytes the next hop was handed. */
export let relayBrowseBody = (
  body: Bytes,
  now: () => number,
  ended: (delivery: BrowseDelivery) => void,
): Bytes => {
  let reader = body.getReader()
  let start = now()
  let bytes = 0
  let last: number | undefined
  let reading = false
  let finished = false
  let finish = (end: DeliveryEnd) => {
    finished = true
    reader.releaseLock()
    ended({ ...end, bytes, last_byte_ms: last, elapsed_ms: now() - start })
  }
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      let part
      reading = true
      try {
        part = await reader.read()
      } catch (error) {
        if (finished) return
        controller.error(error)
        finish({ outcome: 'failed', error })
        return
      }
      reading = false
      if (finished) return
      if (part.done) {
        controller.close()
        finish({ outcome: 'complete' })
        return
      }
      bytes += part.value.byteLength
      last = now() - start
      controller.enqueue(part.value)
    },
    async cancel(reason) {
      // Cancel settles a read that was waiting on the upstream binding.
      let cancel = reader.cancel(reason)
      finish({
        outcome: 'cancelled',
        waiting: reading ? 'upstream' : 'downstream',
      })
      await cancel
    },
  }, { highWaterMark: 0 })
}

/** Pass the body on and read a copy of it whole on its own, so `kept` gets
 * every byte even after the next hop stops reading. A body over `limit`
 * bytes, or one that fails, is not kept. */
export let keeping = (
  body: Bytes,
  limit: number,
  kept: (bytes: Uint8Array) => Promise<void>,
): { body: Bytes; done: Promise<void> } => {
  let [out, copy] = body.tee()
  let done = (async () => {
    let parts: Uint8Array[] = []
    let size = 0
    for await (let part of copy) {
      size += part.byteLength
      if (size > limit) return
      parts.push(part)
    }
    let whole = new Uint8Array(size)
    parts.reduce((at, part) => (whole.set(part, at), at + part.byteLength), 0)
    await kept(whole)
  })().catch(() => {})
  return { body: out, done }
}

export let frames = async function* <H>(
  body: Bytes | null,
): AsyncGenerator<Frame<H>> {
  if (!body) throw new IncompleteBrowse('missing browse body')
  let reader = body.getReader()
  let pending = new Uint8Array(0) as Uint8Array
  let fill = async () => {
    while (!pending.length) {
      let read
      try {
        read = await reader.read()
      } catch (cause) {
        throw new IncompleteBrowse('interrupted browse body', { cause })
      }
      if (read.done) return false
      pending = read.value
    }
    return true
  }
  let take = async (count: number) => {
    if (!await fill()) throw new IncompleteBrowse('short browse frame')
    let part = pending.subarray(0, count)
    pending = pending.subarray(part.length)
    return part
  }
  let read = async (size: number) => {
    let bytes = new Uint8Array(size)
    for (let at = 0; at < size;) {
      let part = await take(size - at)
      bytes.set(part, at)
      at += part.length
    }
    return bytes
  }
  try {
    while (await fill()) {
      let length = new DataView((await read(4)).buffer).getUint32(0)
      if (length > MAX_HEAD) {
        throw new IncompleteBrowse('invalid browse header length')
      }
      let head: H & { size: number }
      try {
        head = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(
          await read(length),
        ))
      } catch (cause) {
        throw new IncompleteBrowse('invalid browse header', { cause })
      }
      let size = head?.size
      if (!Number.isSafeInteger(size) || size < 0) {
        throw new IncompleteBrowse('invalid browse file length')
      }
      let left = size
      let file = size
        ? streamed((async function* () {
          while (left) {
            let part = await take(left)
            left -= part.length
            yield part
          }
        })())
        : undefined
      yield { head, size, body: file }
      if (left) throw new IncompleteBrowse('unread browse file')
    }
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

/** Edit reply headers in flight. File bytes pass through unchanged and the
 * result finishes the reply. */
export let mapped = <H extends { kind: string }>(
  body: Bytes | null,
  map: (head: H) => H,
  failed?: (e: unknown) => void,
): Bytes =>
  streamed((async function* () {
    try {
      for await (let { head, size, body: file } of frames<H>(body)) {
        yield header(map(head), size)
        if (file) yield* file
        else if (head.kind == 'result') return
      }
      throw new IncompleteBrowse('browse stream ended before its result')
    } catch (e) {
      failed?.(e)
      throw e
    }
  })())

export let readAsk = async <H>(
  body: Bytes | null,
): Promise<Frame<H> & { close: () => Promise<unknown> }> => {
  let source = frames<H>(body)
  let first = await source.next()
  if (first.done) throw new IncompleteBrowse('missing browse request')
  let frame = first.value
  let close = () => source.return(undefined)
  let file = frame.body
  if (!file && !(await source.next()).done) {
    await close()
    throw new IncompleteBrowse('extra browse request frame')
  }
  return {
    ...frame,
    close,
    body: file && streamed((async function* () {
      try {
        yield* file
        if (!(await source.next()).done) {
          throw new IncompleteBrowse('extra browse request frame')
        }
      } finally {
        await close()
      }
    })()),
  }
}
