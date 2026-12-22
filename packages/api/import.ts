// NDJSON framing shared by the streaming apply door and its first-chunk check.
import { bodyChunks, WRITE_BYTES, writeSize } from './body.ts'
import { fault, refusal } from './refuse.ts'

/**
 * How many bundles go into one transaction when an import arrives one bundle
 * per line. It is the width the D1 adapter's round-trip limit counts — 50
 * bundles cost the same two round trips as one (packages/d1 `hops_test.ts`) —
 * so a chunk is as wide as the network carries for free.
 */
export let CHUNK = 50

let CHUNK_BYTES = 1024 * 1024

// The body's lines as they arrive, each with the 1-based number it was on.
// Nothing is held but the line being read and the tail of the last read, so a
// 10 MB import is never a 10 MB string and never one `JSON.parse`.
export let lines = async function* (
  request: Pick<Request, 'body' | 'signal'>,
  limit = WRITE_BYTES,
): AsyncGenerator<[number, string]> {
  let decoder = new TextDecoder()
  let held: string[] = []
  let length = 0
  let at = 0
  let parts = function* (text: string): Generator<[number, string]> {
    let from = 0
    while (from < text.length) {
      let end = text.indexOf('\n', from)
      let part = text.slice(from, end < 0 ? undefined : end)
      length += part.length
      if (2 * length > limit) {
        throw Object.assign(writeSize(), { line: at + 1 })
      }
      if (part) held.push(part)
      if (end < 0) break
      let line: [number, string] = [++at, held.join('')]
      held = []
      length = 0
      yield line
      from = end + 1
    }
  }
  for await (let bytes of bodyChunks(request)) {
    for (let i = 0; i < bytes.length; i += 64 * 1024) {
      yield* parts(decoder.decode(bytes.subarray(i, i + 64 * 1024), {
        stream: true,
      }))
    }
  }
  yield* parts(decoder.decode())
  if (length) yield [++at, held.join('')]
}

export let importType: string = 'application/x-ndjson'

export let overChunk = (size: number, line: string): boolean =>
  size + 2 * line.length > CHUNK_BYTES

export let filled = (count: number, size: number): boolean =>
  count == CHUNK || size >= CHUNK_BYTES

type Line = [number, string]

// Keep line numbers without buffering arbitrarily many blank lines. The
// initial BOM is removed by the receiving decoder, not by the line content.
let replay = async function* (rows: AsyncIterable<Line>) {
  let encoder = new TextEncoder()
  let at = 0
  yield encoder.encode('\ufeff')
  for await (let [n, line] of rows) {
    while (at + 8192 < n) {
      yield encoder.encode('\n'.repeat(8192))
      at += 8192
    }
    yield encoder.encode('\n'.repeat(n - at - 1) + line + '\n')
    at = n
  }
}

let stream = (rows: AsyncIterable<Line>) => {
  let next = replay(rows)
  return new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull: async (out) => {
      let row = await next.next()
      if (row.done) out.close()
      else out.enqueue(row.value)
    },
    cancel: async () => {
      await next.return(undefined)
    },
  }, { highWaterMark: 0 })
}

let answered = (line?: string) =>
  new Response(line ? line + '\n' : '', {
    headers: { 'content-type': importType },
  })

// A check returns the ordinary NDJSON wire. Its final line is a refusal if
// it has a string `error`; a returned bundle has only component values.
let checked = async (answer: Response, signal: AbortSignal) => {
  if (!answer.ok) return answer
  let last: string | undefined
  for await (let [, line] of lines({ body: answer.body, signal }, Infinity)) {
    last = line
  }
  if (last && typeof JSON.parse(last)?.error == 'string') return answered(last)
}

/** Check the first transaction of an NDJSON import before choosing its store.
 * The check keeps only one chunk plus one lookahead line. On success `commit`
 * receives the original line sequence and unread tail as a stream, so the
 * Store can commit and answer later chunks in order. Neither an empty import
 * nor a first-chunk refusal calls `commit`.
 */
export let firstImport = async (
  request: Request,
  check: (
    body: ReadableStream<Uint8Array<ArrayBuffer>> | null,
  ) => Promise<Response>,
  commit: (body: ReadableStream<Uint8Array<ArrayBuffer>>) => Promise<Response>,
): Promise<Response> => {
  if (!request.body) return check(null)
  let rest = lines(request)
  let held: Line[] = []
  let ahead: Line | undefined
  let size = 0, at = 0
  let sent = false
  try {
    try {
      while (true) {
        let next = await rest.next()
        if (next.done) break
        let [n, line] = next.value
        if (!line.trim()) continue
        if (held.length && overChunk(size, line)) {
          ahead = next.value
          break
        }
        at = n
        held.push(next.value)
        size += 2 * line.length
        if (filled(held.length, size)) break
      }
    } catch (error) {
      fault(error, 'POST /apply')
      let line = (error as { line?: number } | null)?.line ?? at
      return answered(JSON.stringify({ ...refusal(error), line, committed: 0 }))
    }
    if (!held.length) return answered()
    let prefix = async function* () {
      yield* held
    }
    let no = await checked(await check(stream(prefix())), request.signal)
    if (no) return no
    let replayed = async function* () {
      try {
        yield* held
        held.length = 0
        if (ahead) yield ahead
        yield* rest
      } finally {
        await rest.return(undefined)
      }
    }
    let body = stream(replayed())
    let answer = await commit(body)
    sent = answer.ok
    return answer
  } finally {
    if (!sent) await rest.return(undefined)
  }
}
