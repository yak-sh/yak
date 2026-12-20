/// <reference lib="deno.ns" />
// The socket half: the two verbs a client sends, the frames that come back,
// and the `/ws` route that wires one to a graph through the host's upgrade.

import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { fake, req, shopGraph } from './testing.ts'
import { api } from './route.ts'
import {
  attach,
  BEHIND,
  OPENING,
  PATIENCE,
  queue,
  sink,
  WAITING,
} from './socket.ts'
import { type Subs, subscriptions } from './subs.ts'

let ids = (frames: { bundles?: { entity: { eid: string } }[] }[]) =>
  frames.flatMap((f) => (f.bundles ?? []).map((b) => b.entity.eid))

let ws = () => req('/ws', { headers: { upgrade: 'websocket' } })

test('clock replies echo finite tokens with epoch receipt and send times without subscriptions', () => {
  let socket = fake()
  let epoch = 1_800_000_000_000
  let now = () => epoch += 7
  let untouched = new Proxy({} as Subs, {
    get: () => {
      throw new Error('clock exchange touched subscriptions')
    },
  })
  attach(untouched, socket, undefined, now)
  for (let clock of [0, -10, 12.5]) {
    let received = epoch + 7
    socket.emit('message', JSON.stringify({ clock }))
    assertEquals<unknown>(socket.taken(), [{
      clock,
      received,
      sent: received + 7,
    }])
  }
})

test('clock replies bypass a held subscription acknowledgement without releasing it', () => {
  let graph = shopGraph()
  let socket = fake()
  attach(subscriptions(graph), socket, undefined, () => 1_800_000_000_000)
  socket.emit(
    'message',
    JSON.stringify({ subscribe: '.book', id: 'b', acks: true }),
  )
  let [first] = socket.taken()
  assertEquals(typeof first.ack, 'string')
  graph.apply([{ entity: { eid: 'b1' }, book: { price: 1 } }])
  assertEquals(socket.sent, [])
  socket.emit('message', JSON.stringify({ clock: 123.5 }))
  assertEquals<unknown>(socket.taken(), [{
    clock: 123.5,
    received: 1_800_000_000_000,
    sent: 1_800_000_000_000,
  }])
  socket.emit('message', JSON.stringify({ ack: first.ack }))
  assertEquals(ids(socket.taken()), ['b1'])
})

test('a clock request must carry a finite number', () => {
  let socket = fake()
  attach(subscriptions(shopGraph()), socket)
  for (
    let raw of [
      '{"clock":"123"}',
      '{"clock":null}',
      '{"clock":true}',
      '{"clock":{}}',
      '{"clock":1e999}',
      '{"clock":-1e999}',
      '{"clock":NaN}',
    ]
  ) {
    socket.emit('message', raw)
    let [frame] = socket.taken()
    assert(frame.refused, raw)
    assertEquals('clock' in frame, false)
  }
})

test('subscriber queue stops when the socket closes during a flush', () => {
  let open = false
  let sent: string[] = []
  let q = queue(
    {
      send: (data) => {
        if (!open) {
          throw new TypeError(
            "Can't call WebSocket send() after close().",
          )
        }
        sent.push(data)
        open = false
      },
    },
    undefined,
    () => open,
  )
  q.send({ id: 'one', bundles: [] })
  q.send({ id: 'two', bundles: [] })

  open = true
  q.flush()
  assertEquals(sent.map((data) => JSON.parse(data).id), ['one'])
})

test('subscriber queue folds relay patches without crossing a data frame', () => {
  let socket = fake()
  let due: (() => void)[] = []
  let to = sink(socket, (fn) => {
    due.push(fn)
  })
  socket.bufferedAmount = 8192
  to({ id: 's', relay: [{ entity: { eid: 'a' }, browsing: { x: 1 } }] })
  to({ id: 's', relay: [{ entity: { eid: 'a' }, browsing: { y: 2 } }] })
  to({ id: 's', relay: [{ entity: { eid: 'b' }, browsing: { x: 3 } }] })
  to({ id: 's', bundles: [{ entity: { eid: 'a' }, book: { price: 4 } }] })
  to({ id: 's', relay: [{ entity: { eid: 'a' }, browsing: null }] })
  to({ id: 's', relay: [{ entity: { eid: 'a' }, browsing: { x: 5 } }] })
  assertEquals(socket.sent, [])
  assertEquals(due.length, 1)

  socket.bufferedAmount = 0
  due.shift()!()
  assertEquals(socket.taken(), [
    {
      id: 's',
      relay: [
        { entity: { eid: 'a' }, browsing: { x: 1, y: 2 } },
        { entity: { eid: 'b' }, browsing: { x: 3 } },
      ],
    },
    {
      id: 's',
      bundles: [
        { entity: { eid: 'a' }, book: { price: 4 } },
      ],
    },
    {
      id: 's',
      relay: [
        { entity: { eid: 'a' }, browsing: null },
        { entity: { eid: 'a' }, browsing: { x: 5 } },
      ],
    },
  ])
})

test('acknowledged subscriber sends coalesced peer relays without ACKs', () => {
  let socket = fake()
  let due: (() => void)[] = []
  let q = queue(socket, (fn) => due.push(fn))
  q.enable()
  q.send({ id: 's', relay: [{ entity: { eid: 'a' }, pointing: { x: 1 } }] })
  assertEquals(socket.sent, [])
  due.shift()!()
  let [first] = socket.taken()
  assertEquals(first.ack, undefined)
  q.send({ id: 's', relay: [{ entity: { eid: 'a' }, pointing: { x: 2 } }] })
  q.send({ id: 's', relay: [{ entity: { eid: 'b' }, pointing: { x: 3 } }] })
  q.send({ id: 's', relay: [{ entity: { eid: 'a' }, pointing: null }] })
  q.send({ id: 's', relay: [{ entity: { eid: 'a' }, pointing: { x: 4 } }] })
  assertEquals(socket.sent, [])
  q.ack('old-token')
  assertEquals(socket.sent, [])
  due.shift()!()
  let [second] = socket.taken()
  assertEquals(second.ack, undefined)
  assertEquals(second.relay, [
    { entity: { eid: 'a' }, pointing: null },
    { entity: { eid: 'a' }, pointing: { x: 4 } },
    { entity: { eid: 'b' }, pointing: { x: 3 } },
  ])
  assertEquals(socket.sent, [])
})

test('crowded peer movement sends one current frame per tick', () => {
  let socket = fake()
  let due: (() => void)[] = []
  let q = queue(socket, (fn) => due.push(fn))
  for (let tick = 0; tick < 10; tick++) {
    for (let peer = 0; peer < 100; peer++) {
      q.send({
        id: 'players',
        relay: [{ entity: { eid: `p${peer}` }, browsing: { x: tick } }],
      })
    }
  }
  assertEquals(socket.sent, [])
  assertEquals(due.length, 1)
  due.shift()!()
  let [frame] = socket.taken()
  assertEquals(frame.relay?.length, 100)
  assertEquals(
    frame.relay?.map((b) => b.browsing),
    Array.from({ length: 100 }, () => ({ x: 9 })),
  )
  assertEquals(socket.sent, [])
})

test('membership and durable frames keep their place among peer relays', () => {
  let socket = fake()
  let due: (() => void)[] = []
  let q = queue(socket, (fn) => due.push(fn))
  q.send({ id: 's', relay: [{ entity: { eid: 'a' }, browsing: { x: 1 } }] })
  q.send({ id: 's', gone: ['a'] })
  q.send({ id: 's', bundles: [{ entity: { eid: 'b' }, book: { price: 2 } }] })
  q.send({ id: 's', relay: [{ entity: { eid: 'b' }, browsing: { x: 3 } }] })
  assertEquals(socket.taken(), [
    { id: 's', relay: [{ entity: { eid: 'a' }, browsing: { x: 1 } }] },
    { id: 's', gone: ['a'] },
    { id: 's', bundles: [{ entity: { eid: 'b' }, book: { price: 2 } }] },
  ])
  assertEquals(due.length, 1)
  due.shift()!()
  assertEquals(socket.taken(), [
    { id: 's', relay: [{ entity: { eid: 'b' }, browsing: { x: 3 } }] },
  ])
})

test('a resumed socket sends peers without changing its owed durable frame', () => {
  let socket = fake()
  let due: (() => void)[] = []
  let sent: unknown[] = []
  let q = queue(socket, (fn) => due.push(fn), () => true, {
    owed: 'before-hibernation',
    sent: (frame) => sent.push(frame),
  })
  q.enable()
  q.send({ id: 's', relay: [{ entity: { eid: 'a' }, browsing: { x: 1 } }] })
  q.send({ id: 's', relay: [{ entity: { eid: 'a' }, browsing: { x: 2 } }] })
  q.send({ id: 's', gone: ['a'] })
  due.shift()!()
  let [relay] = socket.taken()
  assertEquals(relay.relay, [{ entity: { eid: 'a' }, browsing: { x: 2 } }])
  assertEquals(relay.ack, undefined)
  assertEquals(sent, [])
  assertEquals(socket.sent, [])
  q.ack('before-hibernation')
  let [gone] = socket.taken()
  assertEquals(gone.gone, ['a'])
  assert(typeof gone.ack == 'string')
  assertEquals(sent, [[{ id: 's', gone: ['a'] }]])
})

test('an ACK received during send releases the next durable frame', () => {
  let seen: { id: string; ack?: string }[] = []
  let q: ReturnType<typeof queue>
  q = queue({
    send: (data) => {
      let frame = JSON.parse(data)
      seen.push(frame)
      q.ack(frame.ack)
    },
  })
  q.enable()
  q.send({ id: 'first', bundles: [] })
  q.send({ id: 'second', bundles: [] })
  assertEquals(seen.map((f) => f.id), ['first', 'second'])
})

test('a pending membership frame stays ahead of later peer relays', () => {
  let socket = fake()
  let due: (() => void)[] = []
  let sent: unknown[] = []
  let q = queue(socket, (fn) => due.push(fn), () => true, {
    sent: (frame) => sent.push(frame),
  })
  q.enable()
  q.send({ id: 's', bundles: [{ entity: { eid: 'a' }, book: {} }] })
  let [snapshot] = socket.taken()
  q.send({ id: 's', gone: ['a'] })
  q.send({ id: 's', relay: [{ entity: { eid: 'a' }, browsing: null }] })
  due.shift()!()
  assertEquals(socket.sent, [])
  q.ack(snapshot.ack!)
  let [gone, relay] = socket.taken()
  assertEquals(gone.gone, ['a'])
  assert(typeof gone.ack == 'string')
  assertEquals(relay.relay, [{ entity: { eid: 'a' }, browsing: null }])
  assertEquals(relay.ack, undefined)
  assertEquals(sent, [
    [{ id: 's', bundles: [{ entity: { eid: 'a' }, book: {} }] }],
    [{ id: 's', gone: ['a'] }],
  ])
})

test('a batched subscriber lands adjacent frames under one ACK', () => {
  let sent: Record<string, unknown>[] = []
  let take = () => sent.splice(0, sent.length)
  let q = queue({ send: (data) => void sent.push(JSON.parse(data)) })
  q.enable(true)
  q.send({ id: 's', bundles: [] })
  let [initial] = take()
  assertEquals(initial.frames, [{ id: 's', bundles: [] }])
  q.send({ id: 's', gone: ['a'] })
  q.send({ id: 't', bundles: [{ entity: { eid: 'b' } }] })
  q.send({ id: 's', relay: [{ entity: { eid: 'a' }, pointing: { x: 1 } }] })
  q.send({ id: 's', gone: ['b'] })
  q.ack(String(initial.ack))
  let [group, relay] = take()
  assertEquals(group.frames, [
    { id: 's', gone: ['a'] },
    { id: 't', bundles: [{ entity: { eid: 'b' } }] },
  ])
  assertEquals(relay.relay, [
    { entity: { eid: 'a' }, pointing: { x: 1 } },
  ])
  assertEquals(relay.ack, undefined)
  assertEquals(sent, [])
  q.ack(String(group.ack))
  assertEquals(take()[0].frames, [{ id: 's', gone: ['b'] }])
})

test('large adjacent answers travel as complete packets under separate ACKs', () => {
  let sent: string[] = []
  let q = queue({ send: (data) => void sent.push(data) })
  let answer = (id: string) => ({
    id,
    bundles: [{
      entity: { eid: id },
      doc: { body: '🌳'.repeat(150_000) },
    }],
  })
  let first = answer('first')
  let second = answer('second')
  q.enable(true)
  q.send({ id: 'start', bundles: [] })
  let start = JSON.parse(sent.shift()!)
  q.send(first)
  q.send(second)
  q.ack(start.ack)
  let one = JSON.parse(sent.shift()!)
  assertEquals(one.frames.map((f: { id: string }) => f.id), ['first'])
  assertEquals(one.frames, [first])
  assertEquals(sent, [])
  q.ack(one.ack)
  let two = JSON.parse(sent.shift()!)
  assertEquals(two.frames, [second])
  assert(typeof two.ack == 'string' && two.ack != one.ack)
})

test('peer movement remains bounded behind an unacknowledged frame', () => {
  let graph = shopGraph()
  graph.apply([{ entity: { eid: 'b1' }, book: { price: 12 } }])
  let socket = fake()
  let due: (() => void)[] = []
  let q = queue(socket, (fn) => due.push(fn))
  q.enable()
  let subs = subscriptions(graph)
  subs.open(q.send, 'near', '.book&.browsing.x<10')
  let [snapshot] = socket.taken()
  assert(typeof snapshot.ack == 'string')
  q.ack(snapshot.ack)

  let writer = () => {}
  subs.relay(writer, [{ entity: { eid: 'b1' }, browsing: { x: 1 } }])
  let [joined] = socket.taken()
  assertEquals(joined.bundles?.map((b) => b.entity.eid), ['b1'])
  assert(typeof joined.ack == 'string')
  for (let x = 2; x <= 201; x++) {
    subs.relay(writer, [{ entity: { eid: 'b1' }, browsing: { x: x % 9 } }])
  }
  assertEquals(socket.sent, [])
  due.shift()!()
  let [newest] = socket.taken()
  assertEquals(newest.relay, [
    { entity: { eid: 'b1' }, browsing: { x: 201 % 9 } },
  ])
  assertEquals(newest.bundles, undefined)
  assertEquals(newest.ack, undefined)
  q.ack(joined.ack)
  assertEquals(socket.sent, [])
})

test('a subscriber opts into acknowledgements through the socket', () => {
  let graph = shopGraph()
  let socket = fake()
  attach(subscriptions(graph), socket)
  socket.emit(
    'message',
    JSON.stringify({ subscribe: '.book.price<20', id: 's', acks: true }),
  )
  let [first] = socket.taken()
  assert(typeof first.ack == 'string')
  assertEquals(Object.hasOwn(first, 'frames'), false)
  graph.apply([{ entity: { eid: 'b1' }, book: { price: 1 } }])
  assertEquals(socket.sent, [])
  socket.emit('message', JSON.stringify({ ack: first.ack }))
  assertEquals(ids(socket.taken()), ['b1'])
})

// A socket subscribed to cheap books, over a shop holding one.
let subscribing = () => {
  let graph = shopGraph()
  graph.apply([{ entity: { eid: 'b1' }, book: { price: 12 } }])
  let socket = fake()
  attach(subscriptions(graph), socket)
  let subscribe = () =>
    socket.emit(
      'message',
      JSON.stringify({ subscribe: '.book.price<20', id: 'c' }),
    )
  return { graph, socket, subscribe }
}

let opening = subscribing()
test('a socket subscribes and hears its set', () => {
  let { socket, subscribe } = opening
  subscribe()
  assertEquals(ids(socket.taken()), ['b1'])
})

let hearing = subscribing()
hearing.subscribe()
hearing.socket.taken()
test('a socket hears every change its subscription selects, and no other', () => {
  let { graph, socket } = hearing
  graph.apply([{ entity: { eid: 'b2' }, book: { price: 9 } }])
  assertEquals(ids(socket.taken()), ['b2'])
  graph.apply([{ entity: { eid: 'b3' }, book: { price: 99 } }])
  assertEquals(socket.taken(), [])
})

test('unsubscribe stops one, closing stops them all', () => {
  let graph = shopGraph()
  let socket = fake()
  attach(subscriptions(graph), socket)

  socket.emit(
    'message',
    JSON.stringify({ subscribe: '.book.price<20', id: 'c' }),
  )
  socket.emit('message', JSON.stringify({ subscribe: true, id: 'all' }))
  socket.taken()

  socket.emit('message', JSON.stringify({ unsubscribe: 'c' }))
  graph.apply([{ entity: { eid: 'b1' }, book: { price: 12 } }])
  assertEquals(socket.taken().map((f) => f.id), ['all'])

  socket.emit('close')
  graph.apply([{ entity: { eid: 'b2' }, book: { price: 9 } }])
  assertEquals(socket.taken(), [])
})

test('frames sent before the socket opens are held for it', () => {
  let graph = shopGraph()
  graph.apply([{ entity: { eid: 'b1' }, book: { price: 12 } }])
  let socket = fake()
  socket.readyState = 0
  attach(subscriptions(graph), socket)

  socket.emit(
    'message',
    JSON.stringify({ subscribe: '.book.price<20', id: 'c' }),
  )
  assertEquals(socket.sent, [])

  socket.readyState = 1
  socket.emit('open')
  assertEquals(ids(socket.taken()), ['b1'])
})

test('a frame the server cannot read is refused', () => {
  let graph = shopGraph()
  let socket = fake()
  attach(subscriptions(graph), socket)

  socket.emit('message', 'not json')
  socket.emit('message', JSON.stringify({ hello: true, id: 'x' }))
  let said = socket.taken()
  assertEquals(said.map((f) => f.id), ['', 'x'])
  assert(said.every((f) => f.refused))
})

test('oversized and malformed requests are refused without closing other subscriptions', () => {
  let graph = shopGraph()
  let socket = fake()
  let closed = 0
  socket.close = () => void closed++
  attach(subscriptions(graph), socket)
  socket.emit('message', JSON.stringify({ subscribe: '.book', id: 'good' }))
  socket.taken()

  // The id follows the oversized payload, as sync serializes it.
  let large = JSON.stringify({
    subscribe: '.doc.title=' + 'x'.repeat(65536),
    id: 'large',
  })
  socket.emit('message', large)
  socket.emit(
    'message',
    JSON.stringify({ subscribe: 'é'.repeat(40000), id: 'utf8' }),
  )
  socket.emit('message', '{"id":"broken","subscribe":')
  socket.emit('message', new ArrayBuffer(65537))
  socket.emit('message', new Blob(['x'.repeat(65537)]))
  socket.emit(
    'message',
    JSON.stringify({ ack: 'token', padding: 'x'.repeat(65536), id: 'ack' }),
  )
  let said = socket.taken()
  assertEquals(said.map((f) => f.id), [
    'large',
    'utf8',
    'broken',
    '',
    '',
    'ack',
  ])
  assert(said.every((f) => f.refused))
  assertEquals(closed, 0)

  graph.apply([{ entity: { eid: 'new' }, book: { price: 3 } }])
  assertEquals(ids(socket.taken()), ['new'])
  socket.emit('message', JSON.stringify({ subscribe: '.book', id: 'next' }))
  assertEquals(ids(socket.taken()), ['new'])
})

test('a flooding relay socket closes without affecting another socket', () => {
  let graph = shopGraph()
  let subs = subscriptions(graph)
  let writer = fake(), peer = fake()
  let closed: number[] = []
  writer.close = (code) => void closed.push(code ?? 0)
  // The writer's time stands still, so its pace never refills.
  attach(subs, writer, undefined, () => 0)
  attach(subs, peer)
  peer.emit('message', JSON.stringify({ subscribe: '.book', id: 'books' }))
  peer.taken()

  for (let x = 0; x < 32; x++) {
    writer.emit(
      'message',
      JSON.stringify({
        relay: [{ entity: { eid: 'b1' }, browsing: { x } }],
      }),
    )
  }
  assertEquals(closed, [1008])
  graph.apply([{ entity: { eid: 'b1' }, book: { price: 12 } }])
  assertEquals(ids(peer.taken()), ['b1'])
})

test('/ws upgrades through the host and serves that socket', async () => {
  let graph = shopGraph()
  let socket = fake()
  let handler = api({
    graph,
    upgrade: () => ({ socket, response: new Response(null, { status: 101 }) }),
  })

  let r = await handler(ws())
  assertEquals(r.status, 101)

  socket.emit(
    'message',
    JSON.stringify({ subscribe: '.book.price<20', id: 'c' }),
  )
  assertEquals(ids(socket.taken()), [])

  await handler(req('/apply', {
    method: 'POST',
    body: JSON.stringify([{ entity: { eid: 'b1' }, book: { price: 12 } }]),
  }))
  assertEquals(ids(socket.taken()), ['b1'])
})

test('an upgraded /ws socket answers clock probes with epoch timestamps', async () => {
  let socket = fake()
  let handler = api({
    graph: shopGraph(),
    upgrade: () => ({ socket, response: new Response(null, { status: 101 }) }),
  })
  await handler(ws())
  let before = Date.now()
  socket.emit('message', JSON.stringify({ clock: 12.5 }))
  let [reply] = socket.taken() as unknown as Record<string, unknown>[]
  assertEquals(Object.keys(reply).sort(), ['clock', 'received', 'sent'])
  assertEquals(reply.clock, 12.5)
  assert(typeof reply.received == 'number' && reply.received >= before)
  assert(typeof reply.sent == 'number' && reply.sent >= reply.received)
  assert(reply.sent <= Date.now())
})

test('a socket whose page stops acknowledging is closed and its frames let go', () => {
  let behind = (waits: number, after: number, acks = false) => {
    let t = 0, sent: string[] = [], closed: unknown[] = []
    let q = queue(
      {
        send: (data) => void sent.push(data),
        close: (...why) => void closed.push(why),
      },
      () => {},
      () => true,
      { now: () => t },
    )
    q.enable()
    q.send({ id: 's', bundles: [] })
    for (let i = 0; i < waits; i++) {
      t += after
      if (acks) q.ack(JSON.parse(sent.at(-1)!).ack)
      q.send({ id: 's', gone: [String(i)] })
    }
    return { sent: sent.length, closed }
  }
  let shut = [[BEHIND, 'fell behind']]
  assertEquals(behind(2, PATIENCE / 2), { sent: 1, closed: [] })
  assertEquals(behind(3, PATIENCE / 2), { sent: 1, closed: shut })
  assertEquals(behind(WAITING + 1, 0), { sent: 1, closed: shut })
  assertEquals(behind(5, PATIENCE, true), { sent: 6, closed: [] })
})

test('one socket reads OPENING subscriptions at once, the rest in the order asked', async () => {
  let reads: { id: string; done: () => void }[] = []
  let said: string[] = []
  let subs = {
    open: (_: unknown, id: string) =>
      new Promise<void>((done) => void reads.push({ id, done })),
    close: (_: unknown, id: string) => void said.push(`close ${id}`),
    drop: () => {},
  } as unknown as Subs
  let socket = fake()
  attach(subs, socket)
  let ask = (msg: object) => socket.emit('message', JSON.stringify(msg))
  for (let i = 0; i < OPENING + 2; i++) ask({ subscribe: '.book', id: `s${i}` })
  ask({ unsubscribe: 's0' })
  let opened = () => reads.map((r) => r.id)
  assertEquals(opened().length, OPENING)
  reads[0].done()
  await Promise.resolve()
  await Promise.resolve()
  assertEquals(opened().at(-1), `s${OPENING}`)
  for (let r of reads) r.done()
  for (let i = 0; i < 6; i++) await Promise.resolve()
  assertEquals([opened().length, said], [OPENING + 2, ['close s0']])
})
