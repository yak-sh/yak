// A Worker's outbound socket: what its user hears as it opens, is refused or is
// closed early, and which invocation its events report in.
import { clock, equal, test, until } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { caught, within } from './defects.ts'
import { accepted, type Fired, type Socket, tied, upgrading } from './socket.ts'

let wired = () => {
  let on: Record<string, ((e: Fired) => void)[]> = {}
  let sent: unknown[] = [], closed: unknown[] = []
  let accepted = 0
  let socket: Socket & { accept: () => void } = {
    accept: () => void accepted++,
    send: (data) => void sent.push(data),
    close: (...why) => void closed.push(why),
    addEventListener: (type, f) => void (on[type] ??= []).push(f),
  }
  return {
    socket,
    sent,
    closed,
    accepted: () => accepted,
    fire: (type: string, event: Fired = {}) =>
      on[type]?.forEach((f) => f(event)),
  }
}

// Opens a socket whose service gives `answer`, in an invocation of its own.
let opening = (answer: Response) => {
  let asked: [string, RequestInit][] = []
  let events: [string, Fired][] = []
  let socket = within(
    {},
    {},
    () =>
      upgrading({ request: 'a stream' }, (url, init) => {
        asked.push([url, init])
        return Promise.resolve(answer)
      })('wss://speech.example/live', { authorization: 'Bearer k' }),
    clock(),
  )
  for (let type of ['open', 'message', 'close', 'error'] as const) {
    socket.addEventListener(type, (event) => void events.push([type, event]))
  }
  return { socket, asked, events }
}

test('a socket opens through an upgrade carrying its key, then carries messages both ways', async () => {
  let far = wired()
  let { socket, asked, events } = opening(
    Object.assign(new Response(null), { webSocket: far.socket }),
  )
  await until(() => events.length == 1)
  equal(asked, [['https://speech.example/live', {
    headers: { upgrade: 'websocket', authorization: 'Bearer k' },
  }]])
  socket.send('hello')
  far.fire('message', { data: 'hi' })
  equal([far.accepted(), far.sent], [1, ['hello']])
  equal(events, [['open', {}], ['message', { data: 'hi' }]])
})

test('a service that refuses the upgrade is an error with its status and words', async () => {
  let { events } = opening(new Response('no key', { status: 401 }))
  await until(() => events.length == 1)
  equal(events, [['error', {
    status: 401,
    reason: 'it answered 401 no key',
  }]])
})

test('a socket closed before it opens is closed as it opens, and never says it opened', async () => {
  let far = wired()
  let { socket, events } = opening(
    Object.assign(new Response(null), { webSocket: far.socket }),
  )
  socket.close(1000, 'done')
  await until(() => far.closed.length == 1)
  equal([far.closed, events], [[[1000, 'done']], []])
})

test("a tied socket's events report in the invocation that opened it, after it answered", async () => {
  let rows: Bundle[] = []
  let env = {
    ERRORS: {
      send: (sent: Bundle[]) => Promise.resolve(void rows.push(...sent)),
    },
  }
  let far = wired()
  await within(env, {}, () => {
    tied(far.socket, { request: 'a call' }).addEventListener(
      'message',
      () => caught(new Error('It was lost'), {}),
    )
    return Promise.resolve()
  }, clock())
  equal(rows, [])
  far.fire('message')
  await until(() => rows.some((row) => row.error))
  let failure = rows.find((row) => row.error)!
  equal((failure.exception as { value: string }).value, 'It was lost')
  equal((failure.error as { tags: unknown }).tags, { request: 'a call' })
})

// The Workers runtime's socket pair, and its 101, stood in for while `run`
// answers an upgrade.
let pairing = <T>(socket: Socket, run: () => T): T => {
  let runtime = globalThis as { WebSocketPair?: unknown; Response: unknown }
  let real = runtime.Response
  runtime.WebSocketPair = function () {
    return { 0: {}, 1: socket }
  }
  runtime.Response = function (_: null, { status }: { status: number }) {
    return { status }
  }
  try {
    return run()
  } finally {
    delete runtime.WebSocketPair
    runtime.Response = real
  }
}

test('an upgrade is answered before its host is ready, which then hears what came meanwhile in order', async () => {
  let far = wired(), ready = Promise.withResolvers<void>()
  let heard: unknown[] = []
  let answer = pairing(far.socket, () =>
    accepted(async (wire) => {
      await ready.promise
      wire.addEventListener('message', ({ data }) => void heard.push(data))
      wire.addEventListener('close', ({ code }) => void heard.push(code))
    }, {}))
  equal([answer.status, far.accepted()], [101, 1])
  far.fire('message', { data: 'one' })
  far.fire('message', { data: 'two' })
  equal(heard, [])
  ready.resolve()
  await until(() => heard.length == 2)
  far.fire('close', { code: 1006 })
  equal(heard, ['one', 'two', 1006])
})

test('an accepted socket whose host fails is closed, and the failure reported', async () => {
  let rows: Bundle[] = []
  let env = {
    ERRORS: {
      send: (sent: Bundle[]) => Promise.resolve(void rows.push(...sent)),
    },
  }
  let far = wired()
  within(
    env,
    {},
    () =>
      pairing(
        far.socket,
        () =>
          accepted(() => Promise.reject(new Error('No store')), {
            request: 'a call',
          }),
      ),
    clock(),
  )
  await until(() => far.closed.length == 1)
  equal(far.closed, [[1011, undefined]])
  await until(() => rows.some((row) => row.error))
})
