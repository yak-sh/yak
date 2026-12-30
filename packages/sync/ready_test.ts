/// <reference lib="deno.ns" />

import { assertEquals, assertThrows } from '@std/assert'
import { test, until } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { boxGraph, pair } from './testing.ts'
import { sync } from './sync.ts'

test('ready waits for apply, and an old completion cannot confirm a new ask', async () => {
  let graph = boxGraph(true)
  let socket = pair().client
  let finish!: (bundles: Bundle[]) => void
  graph.apply = () => new Promise<Bundle[]>((ok) => finish = ok)
  let s = sync(graph, { url: 'http://box.test', connect: () => socket })
  let heard: boolean[] = []
  s.onReady((_id, ready) => heard.push(ready))
  s.subscribe('.recipe', 'r')
  socket.emit('open')
  socket.emit(
    'message',
    JSON.stringify({
      id: 'r',
      bundles: [{ entity: { eid: 'r1' }, recipe: { serves: 4 } }],
    }),
  )
  assertEquals(s.ready('r'), false)
  s.unsubscribe('r')
  s.subscribe('.recipe', 'r')
  finish([])
  await Promise.resolve()
  assertEquals(s.ready('r'), false)
  assertEquals(heard, [])
  socket.emit('message', JSON.stringify({ id: 'r', bundles: [] }))
  await until(() => s.ready('r'))
  assertEquals(s.ready('r'), true)
  assertEquals(heard, [true])
  s.close()
  assertEquals(s.ready('r'), false)
  assertEquals(heard, [true, false])
  assertThrows(() => s.subscribe('.recipe'), Error, 'closed')
})

test('failed frame application reports failure without confirming readiness', async () => {
  let graph = boxGraph(true)
  let socket = pair().client
  let errors: unknown[] = []
  let reported = Promise.withResolvers<void>()
  graph.apply = () => Promise.reject(new Error('cannot apply'))
  let s = sync(graph, {
    url: 'http://box.test',
    connect: () => socket,
    report: (trouble) => {
      errors.push(trouble.error)
      reported.resolve()
    },
  })
  s.subscribe('.recipe', 'r')
  socket.emit('open')
  socket.emit(
    'message',
    JSON.stringify({
      id: 'r',
      bundles: [{ entity: { eid: 'r1' }, recipe: { serves: 4 } }],
    }),
  )
  await reported.promise
  assertEquals(s.ready('r'), false)
  assertEquals(errors.length, 1)
  s.close()
})

test('ready listeners detach and a successful apply confirms after completion', async () => {
  let graph = boxGraph(true)
  let socket = pair().client
  let finish!: (bundles: Bundle[]) => void
  graph.apply = () => new Promise<Bundle[]>((ok) => finish = ok)
  let s = sync(graph, { url: 'http://box.test', connect: () => socket })
  let heard: boolean[] = []
  let stop = s.onReady((_id, ready) => heard.push(ready))
  s.subscribe('.recipe', 'r')
  socket.emit('open')
  socket.emit(
    'message',
    JSON.stringify({
      id: 'r',
      bundles: [{ entity: { eid: 'r1' }, recipe: { serves: 4 } }],
    }),
  )
  assertEquals(s.ready('r'), false)
  finish([])
  await Promise.resolve()
  await Promise.resolve()
  assertEquals(s.ready('r'), true)
  assertEquals(heard, [true])
  stop()
  s.close()
  assertEquals(heard, [true])
})

test('a socket its page opened ahead answers the first subscription', async () => {
  let { client, server } = pair()
  client.emit('open')
  server.emit('open')
  let key = Symbol.for('yaks.sockets')
  let host = globalThis as unknown as Record<symbol, unknown>
  host[key] = new Map([['ws://box.test/ws', client]])
  let s = sync(boxGraph(true), { url: 'http://box.test' })
  try {
    s.subscribe('.recipe', 'r')
    assertEquals(
      client.sent.filter((m) => (m as { id?: string }).id == 'r').length,
      1,
    )
    server.send(JSON.stringify({ id: 'r', bundles: [] }))
    await until(() => s.ready('r'))
  } finally {
    s.close()
    delete host[key]
  }
})
