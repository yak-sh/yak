/**
 * The server-sent events a provider streams a reply as, each `data:` field
 * read as one JSON object. Providers frame them alike and fail differently, so
 * the caller names its own errors: `fault` makes one for a dropped connection,
 * a stream that went quiet (a body read through `@yaks/model/stall`) or a
 * frame that is not JSON, and `check` may throw one for an event the provider
 * sends to say it failed.
 *
 * @module
 */

import { Stalled } from './stall.ts'

/** JSON SSE frames across arbitrary byte chunks, CRLF and a final frame with
 * no blank line after it; `done` hears a `[DONE]` sentinel. The reader is
 * released even if a consumer stops early or throws. */
export let jsonFrames = async function* (
  body: ReadableStream<Uint8Array>,
  fault: (
    kind: 'transport' | 'stalled' | 'malformed_stream',
    message: string,
  ) => Error,
  check?: (value: Record<string, unknown>) => void,
  done?: () => void,
): AsyncGenerator<Record<string, unknown>> {
  let reader = body.getReader()
  let frame = (block: string) => {
    let data = block.split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart()).join('\n')
    if (!data) return
    if (data == '[DONE]') {
      done?.()
      return
    }
    let value: unknown
    try {
      value = JSON.parse(data)
    } catch {
      throw fault('malformed_stream', 'malformed SSE data')
    }
    if (!value || typeof value != 'object' || Array.isArray(value)) {
      throw fault('malformed_stream', 'SSE data is not an object')
    }
    let parsed = value as Record<string, unknown>
    check?.(parsed)
    return parsed
  }
  try {
    let decoder = new TextDecoder()
    let pending = ''
    let boundary = /\r?\n\r?\n/
    while (true) {
      let part: ReadableStreamReadResult<Uint8Array>
      try {
        part = await reader.read()
      } catch (error) {
        // The caller's own stop, or its deadline: neither is the connection.
        let { name } = (error ?? {}) as Error
        if (name == 'AbortError' || name == 'TimeoutError') throw error
        if (error instanceof Stalled) {
          throw fault('stalled', `stream stalled — ${error.message}`)
        }
        throw fault('transport', 'error reading a body from connection')
      }
      pending += decoder.decode(part.value, { stream: !part.done })
      let end: RegExpExecArray | null
      while ((end = boundary.exec(pending))) {
        let block = pending.slice(0, end.index)
        pending = pending.slice(end.index + end[0].length)
        let value = frame(block)
        if (value) yield value
      }
      if (part.done) break
    }
    if (pending.trim()) {
      let value = frame(pending)
      if (value) yield value
    }
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
