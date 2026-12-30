/// <reference lib="deno.ns" />
// A congested relay sends the newest patch when the socket can take it.

import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { pair } from './testing.ts'
import { type Frame, wire } from './socket.ts'

test('waiting relay patches replace older motion and preserve clears', () => {
  let socket = pair().client
  let due: { ms: number; fn: () => void }[] = []
  let w = wire({
    url: 'http://box.test',
    connect: () => socket,
    timer: (fn, ms) => due.push({ ms, fn }),
    land: () => {},
    report: (err) => {
      throw err
    },
  })
  w.open()
  socket.emit('open')
  socket.bufferedAmount = 8192
  w.relay([{ entity: { eid: 'a' }, pointing: { x: 1, y: 2 } }])
  w.relay([{ entity: { eid: 'a' }, pointing: { x: 3 } }])
  w.relay([{ entity: { eid: 'b' }, motion: { yaw: 4 } }])
  w.relay([{ entity: { eid: 'a' }, pointing: null }])
  w.relay([{ entity: { eid: 'a' }, pointing: { x: 5 } }])
  assertEquals(socket.sent, [])
  let flushes = due.filter((t) => t.ms == 16)
  assertEquals(flushes.length, 1)

  socket.bufferedAmount = 0
  flushes[0].fn()
  assertEquals(socket.sent, [{
    relay: [
      { entity: { eid: 'a' }, pointing: null },
      { entity: { eid: 'a' }, pointing: { x: 5 } },
      { entity: { eid: 'b' }, motion: { yaw: 4 } },
    ],
  }])
  w.close()
})

test('a subscriber acknowledges only after landing a frame', async () => {
  let socket = pair().client
  let done: () => void = () => {}
  let settled = new Promise<void>((resolve) => done = resolve)
  let w = wire({
    url: 'http://box.test',
    connect: () => socket,
    land: () => settled,
    report: (err) => {
      throw err
    },
  })
  w.subscribe(true, 's')
  socket.emit('open')
  assertEquals(socket.sent, [{
    subscribe: true,
    id: 's',
    acks: true,
    frames: true,
  }])
  socket.emit('message', JSON.stringify({ id: 's', bundles: [], ack: 'token' }))
  assertEquals(socket.sent.length, 1)
  done()
  await settled
  await Promise.resolve()
  assertEquals(socket.sent.at(-1), { ack: 'token' })
  w.close()
})

test('an unacknowledged peer frame lands before the next durable frame', async () => {
  let socket = pair().client
  let done: () => void = () => {}
  let settled = new Promise<void>((resolve) => done = resolve)
  let seen: string[] = []
  let w = wire({
    url: 'http://box.test',
    connect: () => socket,
    land: (frame) => {
      seen.push(frame.relay ? 'peer' : 'durable')
      if (frame.relay) return settled
    },
    report: (err) => {
      throw err
    },
  })
  w.subscribe(true, 's')
  socket.emit('open')
  socket.emit(
    'message',
    JSON.stringify({
      id: 's',
      relay: [{ entity: { eid: 'a' }, pointing: { x: 1 } }],
    }),
  )
  socket.emit('message', JSON.stringify({ id: 's', gone: ['a'], ack: 'next' }))
  assertEquals(seen, ['peer'])
  assertEquals(socket.sent.length, 1)
  done()
  await settled
  await Promise.resolve()
  assertEquals(seen, ['peer', 'durable'])
  assertEquals(socket.sent.at(-1), { ack: 'next' })
  w.close()
})

test('a server without acknowledgements can send consecutive frames', () => {
  let sockets = pair()
  let seen: Frame[] = []
  let w = wire({
    url: 'http://box.test',
    connect: () => sockets.client,
    land: (frame) => {
      seen.push(frame)
    },
    report: (err) => {
      throw err
    },
  })
  w.subscribe('.recipe', 's')
  sockets.client.emit('open')
  sockets.server.send(JSON.stringify({ id: 's', bundles: [] }))
  sockets.server.send(JSON.stringify({
    id: 's',
    bundles: [{ entity: { eid: 'r1' }, recipe: {} }],
  }))
  assertEquals(seen.length, 2)
  assertEquals(seen[1].bundles?.[0].entity.eid, 'r1')
  assertEquals(sockets.client.sent, [{
    subscribe: '.recipe',
    id: 's',
    acks: true,
    frames: true,
  }])
  w.close()
})

test('a batched packet is applied in order before its ACK', async () => {
  let socket = pair().client
  let done: () => void = () => {}
  let settled = new Promise<void>((resolve) => done = resolve)
  let seen: string[] = []
  let w = wire({
    url: 'http://box.test',
    connect: () => socket,
    land: (frame) => {
      seen.push(frame.id)
      if (frame.id == 'a') return settled
    },
    report: (err) => {
      throw err
    },
  })
  w.subscribe(true, 'a')
  w.subscribe(true, 'b')
  socket.emit('open')
  socket.emit(
    'message',
    JSON.stringify({
      frames: [
        { id: 'a', bundles: [] },
        { id: 'b', bundles: [] },
      ],
      ack: 'group',
    }),
  )
  assertEquals(seen, ['a'])
  assertEquals(socket.sent.length, 2)
  done()
  await settled
  await Promise.resolve()
  assertEquals(seen, ['a', 'b'])
  assertEquals(socket.sent.at(-1), { ack: 'group' })
  w.close()
})

test('the first wire takes the socket its page opened ahead, and asks each query once', () => {
  let socket = pair().client
  let made: string[] = []
  let key = Symbol.for('yaks.sockets')
  let host = globalThis as unknown as Record<string | symbol, unknown>
  let was = host.WebSocket
  host.WebSocket = class {
    constructor(url: string) {
      made.push(url)
      return pair().client
    }
  }
  let start = () =>
    wire({
      url: 'http://box.test',
      land: () => {},
      report: (err) => {
        throw err
      },
    })
  try {
    socket.emit('open')
    host[key] = new Map([['ws://box.test/ws', socket]])
    let w = start()
    w.subscribe('.recipe', 'a')
    w.subscribe('.chore', 'b')
    assertEquals(
      socket.sent.map((m) => (m as { id?: string }).id),
      ['a', 'b'],
    )
    assertEquals(w.connected(), true)
    assertEquals(made, [])
    let other = start()
    other.subscribe('.recipe', 'a')
    assertEquals(made, ['ws://box.test/ws'])
    other.close()
    w.close()
    // One that closed before anyone took it is not taken.
    host[key] = new Map([['ws://box.test/ws', socket]])
    let late = start()
    late.open()
    assertEquals(made.length, 2)
    late.close()
  } finally {
    host.WebSocket = was
    delete host[key]
  }
})
