// One idle Responses connection per transport. An active exchange never
// shares the connection with another response, and a failed stream is closed.
import type { Clock } from '@yaks/fp'
import type { ResponseEvent } from './transport.ts'

type Socket = WebSocket & { accept(): void }
type Held = { socket: Socket; bearer: string | null; headers: Headers }
type Exchange = {
  headers: Headers
  events: (
    request: Record<string, unknown>,
    signal: AbortSignal | undefined,
    sent?: (payload: string) => Promise<void>,
  ) => AsyncIterable<ResponseEvent>
  release: (reuse: boolean) => void
}

let ended = new Set([
  'response.completed',
  'response.incomplete',
  'response.failed',
  'error',
])

let eventsFrom = (
  socket: Socket,
  request: Record<string, unknown>,
  signal: AbortSignal | undefined,
  sent?: (payload: string) => Promise<void>,
): AsyncIterable<ResponseEvent> => {
  let clean = () => {}
  return new ReadableStream<ResponseEvent>({
    start: async (stream) => {
      let finished = false
      let end = () => {
        if (finished) return
        finished = true
        clean()
        stream.close()
      }
      let fail = () => {
        if (finished) return
        finished = true
        clean()
        stream.error(new Error('Responses socket closed during generation'))
      }
      let message = ({ data }: MessageEvent) => {
        try {
          if (typeof data != 'string') throw new Error()
          let event = JSON.parse(data) as ResponseEvent
          if (typeof event?.type != 'string') throw new Error()
          stream.enqueue(event)
          if (ended.has(event.type)) end()
        } catch {
          fail()
        }
      }
      clean = () => {
        socket.removeEventListener('message', message)
        socket.removeEventListener('error', fail)
        socket.removeEventListener('close', fail)
        signal?.removeEventListener('abort', fail)
      }
      socket.addEventListener('message', message)
      socket.addEventListener('error', fail)
      socket.addEventListener('close', fail)
      signal?.addEventListener('abort', fail, { once: true })
      if (signal?.aborted) return fail()
      let { stream: _, background: __, ...input } = request
      try {
        let payload = JSON.stringify({ ...input, type: 'response.create' })
        if (sent) await sent(payload)
        if (!finished) socket.send(payload)
      } catch {
        fail()
      }
    },
    cancel: () => clean(),
  })
}

/** How long an idle connection is kept for the next request. In `checks`, a
 * visit's first message on a fresh connection waited 1.6-1.9 s for first
 * text, and one on a connection still held about 1.2 s (T-6437). Five
 * minutes covers a person pausing between messages. */
export let IDLE = 5 * 60_000

/** Take a socket for a request, or leave it to HTTP when the upgrade fails
 * or another generation holds it. No generation is sent by this function. */
export let responsesSocket = (clock: Clock) => {
  let held: Held | undefined
  let busy = false
  let idle: (() => void) | undefined
  let close = () => {
    idle?.()
    let socket = held?.socket
    held = undefined
    socket?.close()
  }
  return async (
    fetcher: typeof fetch,
    endpoint: string,
    headers: Headers,
    signal?: AbortSignal,
  ): Promise<Exchange | undefined> => {
    if (busy) return
    busy = true
    idle?.()
    let bearer = headers.get('authorization')
    try {
      if (held?.socket.readyState != 1 || held.bearer != bearer) close()
      if (!held) {
        let upgrade = new Headers(headers)
        upgrade.set('upgrade', 'websocket')
        upgrade.delete('content-type')
        upgrade.delete('accept')
        let reply = await fetcher(endpoint + '/responses', {
          headers: upgrade,
          redirect: 'manual',
          signal,
        })
        let socket = (reply as Response & { webSocket?: Socket }).webSocket
        if (!socket) {
          await reply.body?.cancel()
          busy = false
          return
        }
        socket.accept()
        held = { socket, bearer, headers: reply.headers }
      }
      let { socket, headers: received } = held
      return {
        headers: received,
        events: (request, signal, sent) =>
          eventsFrom(socket, request, signal, sent),
        release: (reuse) => {
          busy = false
          if (reuse && socket.readyState == 1) idle = clock.after(IDLE, close)
          else close()
        },
      }
    } catch {
      busy = false
      close()
      return
    }
  }
}
