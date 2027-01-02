// A WebSocket a Worker opens to an outside service, and a socket's events run
// in the invocation it belongs to.
import { bound } from './defects.ts'
import { paired as pair } from './upgrade.ts'

/** What a socket's event carries: a message's `data`, or the `code` and
 * `reason` it closed or failed with, `status` the HTTP status answered in
 * place of opening. */
export type Fired = {
  data?: unknown
  code?: number
  reason?: string
  status?: number
}

/** A socket, by what is used of it. */
export type Socket = {
  send: (data: string | Uint8Array) => void
  close: (code?: number, reason?: string) => void
  addEventListener: (
    type: 'open' | 'message' | 'close' | 'error',
    listener: (event: Fired) => void,
  ) => void
}

/** Opens a socket to `url`, its key sent as the Authorization header, or as
 * the `header` its service names. */
export type Open = (
  url: string,
  key: { authorization: string; header?: string },
) => Socket

type Tags = Record<string, string>
type Ask = (url: string, init: RequestInit) => Promise<Response>

/** A socket the runtime hands a Worker, which carries frames once accepted. */
export type Upgraded = Socket & { accept: () => void }

/** `socket`, each of its listeners run, and reporting with `tags`, in the
 * invocation that opened it: its events come from the runtime after the
 * request was answered. */
export let tied = (socket: Socket, tags: Tags): Socket => ({
  send: (data) => socket.send(data),
  close: (code, reason) => socket.close(code, reason),
  addEventListener: (type, f) => socket.addEventListener(type, bound(f, tags)),
})

/**
 * An outside service's stream as Workers open one: a fetch with `Upgrade`, which also
 * carries the key in a header of the request rather than subprotocols,
 * its events tied to the invocation with `tags`. What is sent before it opens
 * is dropped, so its user holds it until `open`. A service that answers the
 * upgrade with anything else fires `error` with its `status` and words.
 */
export let upgrading =
  (tags: Tags, ask: Ask = (url, init) => fetch(url, init)): Open =>
  (url, { authorization, header = 'authorization' }) => {
    let on: Record<string, ((event: Fired) => void)[]> = {}
    let fire = (type: string, event: Fired = {}) =>
      on[type]?.forEach((f) => f(event))
    let ws: Upgraded | undefined
    // Closed before it opened: closed as it opens.
    let closed: [number?, string?] | undefined
    ask(url.replace(/^wss:/, 'https:'), {
      headers: { upgrade: 'websocket', [header]: authorization },
    }).then(async (res) => {
      let socket = (res as Response & { webSocket?: Upgraded }).webSocket
      if (!socket) {
        let said = await res.text().catch(() => '')
        return fire('error', {
          status: res.status,
          reason: `it answered ${res.status} ${said.slice(0, 300)}`.trim(),
        })
      }
      socket.accept()
      if (closed) return socket.close(...closed)
      ws = socket
      for (let type of ['message', 'close', 'error'] as const) {
        socket.addEventListener(
          type,
          (event) => fire(type, event as Fired),
        )
      }
      fire('open')
    }).catch(() => fire('error'))
    return tied({
      send: (data) => ws?.send(data),
      close: (code, reason) =>
        ws ? ws.close(code, reason) : void (closed = [code, reason]),
      addEventListener: (type, f) => void (on[type] ??= []).push(f),
    }, tags)
  }

// `socket`, its events held until `free`, then told in the order they came.
let holding = (socket: Socket): { wire: Socket; free: () => void } => {
  let on: Record<string, ((event: Fired) => void)[]> = {}
  let fire = (type: string, event: Fired) => on[type]?.forEach((f) => f(event))
  let waiting: [string, Fired][] | undefined = []
  for (let type of ['message', 'close', 'error'] as const) {
    socket.addEventListener(
      type,
      (event) => waiting ? void waiting.push([type, event]) : fire(type, event),
    )
  }
  return {
    wire: {
      send: (data) => socket.send(data),
      close: (code, reason) => socket.close(code, reason),
      addEventListener: (type, f) => void (on[type] ??= []).push(f),
    },
    free: () => {
      let held = waiting ?? []
      waiting = undefined
      for (let [type, event] of held) fire(type, event)
    },
  }
}

/** The 101 that hands a client its half of a new socket pair at once, for a
 * client that gives up on a slow answer. `start` has the other half, whose
 * events wait until it is done. One it fails on is closed, the failure
 * reported with `tags`. */
export let accepted = (
  start: (wire: Socket) => void | Promise<void>,
  tags: Tags,
): Response => {
  let { socket, response } = pair()
  let { wire, free } = holding(socket as unknown as Socket)
  bound(async () => {
    await start(wire)
    free()
  }, tags)().catch(() => {
    free()
    wire.close(1011)
  })
  return response
}

/** The 101 that hands a client its half of a new socket pair, once `start`
 * has the other half, already accepted. One `start` fails on is closed. */
export let paired = async (
  start: (wire: Socket) => void | Promise<void>,
): Promise<Response> => {
  let { socket, response } = pair()
  let wire = socket as unknown as Socket
  try {
    await start(wire)
  } catch (error) {
    wire.close(1011)
    throw error
  }
  return response
}
