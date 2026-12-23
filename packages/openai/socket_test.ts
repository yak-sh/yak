import { clock, equal, test } from '@yaks/testing'
import { assertRejects } from '@std/assert'
import { type ResponseEvent, transport } from './transport.ts'
import { IDLE } from './socket.ts'

let completed = {
  type: 'response.completed',
  response: { status: 'completed', model: 'gpt-6.2-sol', id: 'resp_new' },
}
let ask = {
  model: 'gpt-6.2-sol',
  input: [],
  previous_response_id: 'resp_old',
}

class Socket extends EventTarget {
  readyState = 0
  sent: Record<string, unknown>[] = []
  constructor(readonly sendTo: (socket: Socket) => void) {
    super()
  }
  accept() {
    this.readyState = 1
  }
  send(wire: string) {
    this.sent.push(JSON.parse(wire))
    this.sendTo(this)
  }
  hear(frame: ResponseEvent) {
    this.dispatchEvent(
      new MessageEvent('message', { data: JSON.stringify(frame) }),
    )
  }
  close() {
    this.readyState = 3
    this.dispatchEvent(new Event('close'))
  }
}

let client = (fetch: typeof globalThis.fetch, now = clock()) =>
  transport({
    credentials: { get: () => ({ token: 'test-bearer' }) },
    store: true,
    socket: ['gpt-6.2-sol'],
    fetch,
    clock: now,
  })
let upgrade = (socket: Socket) =>
  Object.assign(new Response(), { webSocket: socket })

test('a warming connection sends nothing until the first continuation uses it', async () => {
  let opened = Promise.withResolvers<void>()
  let handshake = Promise.withResolvers<Response>()
  let socket = new Socket((s) => s.hear(completed))
  let upgrades = 0
  let api = client(() => {
    upgrades++
    opened.resolve()
    return handshake.promise
  })
  let warm = api.warm(ask.model)
  await opened.promise
  let generation = api.run(ask, { conversation: 'chat' })
  equal(socket.sent, [])
  handshake.resolve(upgrade(socket))
  await warm
  let reply = await generation
  equal(reply.transport, 'websocket')
  equal(upgrades, 1)
  equal(socket.sent.length, 1)
})

test('saved continuations reuse a socket without changing the stored response or frame hooks', async () => {
  let opened = 0
  let beforeSend = 0
  let socket = new Socket((s) => {
    equal(beforeSend, s.sent.length)
    s.hear({ type: 'response.output_text.delta', delta: 'hello' })
    s.hear(completed)
  })
  let now = clock()
  let api = client((_url, init) => {
    equal(new Headers(init?.headers).get('upgrade'), 'websocket')
    equal(
      new Headers(init?.headers).get('authorization'),
      'Bearer test-bearer',
    )
    opened++
    return Promise.resolve(upgrade(socket))
  }, now)
  let frames: ResponseEvent[] = []
  let opts = {
    conversation: 'chat',
    submit: () => beforeSend++,
    event: (frame: ResponseEvent) => frames.push(frame),
  }
  let first = await api.run(ask, opts)
  let second = await api.run({
    ...ask,
    previous_response_id: first.response.id,
  }, opts)
  equal(opened, 1)
  equal(second.transport, 'websocket')
  equal(
    socket.sent.map((r) => [r.type, r.store, r.previous_response_id, r.stream]),
    [
      ['response.create', true, 'resp_old', undefined],
      ['response.create', true, 'resp_new', undefined],
    ],
  )
  equal(frames.map((f) => f.type), [
    'response.output_text.delta',
    'response.completed',
    'response.output_text.delta',
    'response.completed',
  ])
  await now.advance(IDLE)
  equal(socket.readyState, 3)
})

test('a socket continuation encodes its input only for the frame it sends', async () => {
  let encoded = 0
  let input = [{ role: 'user', content: 'continue' }]
  let socket = new Socket((s) => s.hear(completed))
  let api = client(() => Promise.resolve(upgrade(socket)))
  let reply = await api.run({
    ...ask,
    input: {
      toJSON: () => {
        encoded++
        return input
      },
    },
  }, { conversation: 'chat' })
  equal(reply.transport, 'websocket')
  equal(socket.sent.map((frame) => frame.input), [input])
  equal(encoded, 1)
})

test('a rejected upgrade leaves the generation to HTTP under one durable submission', async () => {
  let methods: ('upgrade' | 'post')[] = []
  let submitted = 0
  let api = client((_url, init) => {
    if (new Headers(init?.headers).has('upgrade')) {
      methods.push('upgrade')
      return Promise.resolve(new Response(null, { status: 426 }))
    }
    equal(submitted, 1)
    methods.push('post')
    return Promise.resolve(
      new Response(`data: ${JSON.stringify(completed)}\n\n`),
    )
  })
  let reply = await api.run(ask, {
    conversation: 'chat',
    submit: () => submitted++,
  })
  equal(methods, ['upgrade', 'post'])
  equal(reply.transport, undefined)
  equal(reply.response.id, 'resp_new')
})

test('a disconnect after a socket send never submits the same generation over HTTP', async () => {
  let socket = new Socket((s) => s.close())
  let fetches = 0
  let api = client((_url, init) => {
    fetches++
    equal(new Headers(init?.headers).get('upgrade'), 'websocket')
    return Promise.resolve(upgrade(socket))
  })
  await assertRejects(
    () => api.run(ask, { conversation: 'chat' }),
    Error,
    'socket closed',
  )
  equal(fetches, 1)
  equal(socket.sent.length, 1)
})
