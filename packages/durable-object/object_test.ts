/// <reference lib="deno.ns" />
// The one object class: it opens once an instance and again after a failed
// open, answers a stopped door with how long to wait, rings its works from
// its alarm, and arms the alarm at the first entry on a new deploy.

import { clock, test } from '@yaks/testing'
import { assertEquals, assertRejects } from '@std/assert'
import { as, select, val } from '@yaks/sql'
import { tick } from './alarm.ts'
import {
  beside,
  Durable,
  ended,
  type Lag,
  type Opened,
  running,
  type Spec,
  type Start,
  type Unconfirmed,
} from './object.ts'
import type { Bill } from './bill.ts'
import { LOAD, Stopped } from './ceiling.ts'
import { driver } from './sql.ts'
import { durable, state } from './testing.ts'

// An object at instant 1000 over the stand-in's storage, whose spec is
// `spec` with what it reported kept.
let object = (spec: Partial<Spec>) => {
  let storage = durable(), reported: string[] = []
  let ctx = { storage, acceptWebSocket() {}, getWebSockets: () => [] }
  let made = new Durable(ctx, {
    report: (_e, entry) => void reported.push(entry),
    ...spec,
    alarm: { now: () => 1000, ...spec.alarm },
  })
  return { made, storage, reported }
}
let ok: Opened = { serve: () => new Response('ok') }
let get = (o: Durable) => o.fetch(new Request('https://do/'))

test('an object opens once, and again after an open that failed', async () => {
  let opens = 0
  let { made, reported } = object({
    open: () =>
      ++opens == 1 ? Promise.reject(Error('no')) : Promise.resolve(ok),
  })
  assertEquals((await get(made)).status, 503)
  assertEquals(await (await get(made)).text(), 'ok')
  await get(made)
  assertEquals([opens, reported], [2, ['fetch']])
})

test('a door stopped by the ceiling says how long to wait', async () => {
  let { made } = object({
    open: () =>
      Promise.resolve({
        serve: () => {
          throw new Stopped(5000, 'written')
        },
      }),
  })
  let answer = await get(made)
  assertEquals([answer.status, answer.headers.has('retry-after')], [429, true])
})

test('the alarm rings the works the object opened', async () => {
  let rang: number[] = []
  let { made, storage } = object({
    open: () =>
      Promise.resolve({
        ...ok,
        works: { a: (until) => (rang.push(until), 9000) },
      }),
    alarm: { slice: 50 },
  })
  await made.alarm()
  assertEquals([rang, await storage.getAlarm()], [[1050], 9000])
})

test('a turn is taken in the alarm’s next ring, before what it awaits', async () => {
  let event = 'request', took: string[] = []
  let { made, storage } = object({ open: () => Promise.resolve(ok) })
  let turn = made.turn(1000, clock()).then(() => took.push(event))
  await tick()
  assertEquals([took, await storage.getAlarm()], [[], 1000])
  event = 'alarm'
  let rang = made.alarm()
  await turn
  event = 'later'
  await rang
  assertEquals(took, ['alarm'])
})

test('a turn whose alarm does not ring is waited for no longer than asked', async () => {
  let { made } = object({ open: () => Promise.resolve(ok) })
  let time = clock(), took = false
  let turn = made.turn(50, time).then(() => took = true)
  await time.advance(49)
  assertEquals(took, false)
  await time.advance(1)
  await turn
  assertEquals([took, time.pending()], [true, 0])
})

test('an alarm whose open failed is reported and rings again a minute on', async () => {
  let { made, storage, reported } = object({
    open: () => Promise.reject(Error('no')),
  })
  await made.alarm()
  assertEquals([reported, await storage.getAlarm()], [['alarm'], 61_000])
})

test('the first entry on a new deploy arms the alarm, once', async () => {
  let deploy = (version: string, storage = durable()) => {
    let ctx = { storage, acceptWebSocket() {}, getWebSockets: () => [] }
    return new Durable(ctx, {
      open: () => Promise.resolve(ok),
      report: () => {},
      version,
      alarm: { now: () => 1000 },
    })
  }
  let storage = durable()
  await get(deploy('a', storage))
  assertEquals(await storage.getAlarm(), 1000)
  await storage.deleteAlarm()
  await get(deploy('a', storage))
  assertEquals(await storage.getAlarm(), null)
  await get(deploy('b', storage))
  assertEquals(await storage.getAlarm(), 1000)
})

test('an object with no door opens nothing and answers a request 404', async () => {
  let { made } = object({})
  assertEquals((await get(made)).status, 404)
})

// An object answering an RPC method of its own, `call`, which runs `work`.
class Called extends Durable {
  call<T>(work: () => T) {
    return this.enter('call', work)
  }
}

test('an entry of its own opens first, and throws on a failure, reporting all but a stop', async () => {
  let opens = 0, reported: string[] = []
  let ctx = {
    storage: durable(),
    acceptWebSocket() {},
    getWebSockets: () => [],
  }
  let made = new Called(ctx, {
    open: () => (opens++, Promise.resolve({})),
    report: (e, entry) => void reported.push(`${entry} ${e}`),
    alarm: { now: () => 1000 },
  })
  assertEquals(await made.call(() => 'ok'), 'ok')
  await assertRejects(() =>
    made.call(() => {
      throw new Stopped(5000, 'read')
    }), Stopped)
  await assertRejects(
    () =>
      made.call(() => {
        throw Error('no')
      }),
    Error,
    'no',
  )
  assertEquals([opens, reported], [1, ['call Error: no']])
  assertEquals(await ctx.storage.getAlarm(), 2000)
})

// A socket at the object, with what it was sent and how it was closed.
let socket = () => {
  let sent: string[] = [], closed: number[] = []
  let ws = {
    readyState: 1,
    send: (raw: string) => void sent.push(raw),
    close: (code: number) => void closed.push(code),
    serializeAttachment() {},
    deserializeAttachment: () => null,
  }
  return { ws, sent, closed }
}

// Sockets that keep what they were asked.
let heard = (asked: string[]) => ({
  accept: () => new Response(null),
  message: (_ws: unknown, data: unknown) => void asked.push(`frame ${data}`),
  close: () => void asked.push('close'),
  wake: () => {},
})

test('a socket the object does not admit is let go, its clock probe unanswered', async () => {
  let admitted = false, asked: string[] = []
  let { made } = object({
    open: () =>
      Promise.resolve({
        ...ok,
        admit: () => admitted,
        live: () => heard(asked),
      }),
  })
  let { ws, sent } = socket()
  await made.webSocketMessage(ws, '{"clock":5}')
  await made.webSocketMessage(ws, '{}')
  await made.webSocketError(ws, Error('gone'))
  assertEquals([sent, asked], [[], []])
  admitted = true
  await made.webSocketMessage(ws, '{"clock":5}')
  await made.webSocketMessage(ws, '{}')
  await made.webSocketError(ws, Error('gone'))
  assertEquals([sent.length, asked], [1, ['frame {}', 'close']])
})

test('a frame no sockets serve hangs its socket up, and the object reads around the rest', async () => {
  let live: ReturnType<typeof heard> | undefined, asked: string[] = []
  let { made } = object({
    open: () =>
      Promise.resolve({
        ...ok,
        live: () => live,
        frame: async (_ws, data, take) =>
          void asked.push(`${data} taken ${await take()}`),
      }),
  })
  let { ws, closed } = socket()
  await made.webSocketMessage(ws, '1')
  live = heard(asked)
  await made.webSocketMessage(ws, '2')
  assertEquals(closed, [1012])
  assertEquals(asked, ['1 taken false', 'frame 2', '2 taken true'])
})

test('a socket gone is told to the object even where its sockets fail to close it', async () => {
  let gone: unknown[] = []
  let { made, reported } = object({
    open: () =>
      Promise.resolve({
        ...ok,
        live: () => ({
          ...heard([]),
          close: () => Promise.reject(Error('no')),
        }),
        closed: (ws) => void gone.push(ws),
      }),
  })
  let { ws } = socket()
  await made.webSocketClose(ws)
  assertEquals([gone.length, gone[0] == ws, reported], [1, true, [
    'webSocketClose',
  ]])
})

test('a hold the timer never saw is heard as the next entry starts, with what ended meanwhile', async () => {
  // Deployed, the clock moves only on I/O: the alarm's work computes and
  // reads 1000 throughout, and the next request arrives at 3000.
  let clock = 1000, heard: [number, string[], string[]][] = []
  let release = () => {}
  let held = new Promise<void>((r) => release = r)
  let entries = 0
  let { made } = object({
    open: () =>
      Promise.resolve({
        serve: async () => {
          if (!entries++) await held
          return new Response('ok')
        },
        works: { a: () => null },
      }),
    lag: {
      over: 40,
      every: 5,
      now: () => clock,
      heard: (ms, during, ended) =>
        void heard.push([ms, during.map((d) => d.name), ended]),
    },
  })
  let turn = get(made)
  await made.alarm()
  clock = 3000
  assertEquals(await (await get(made)).text(), 'ok')
  release()
  await turn
  assertEquals(heard, [[1995, ['GET /'], ['alarm a', 'alarm']]])
})

test('a timer held late by compute is heard with what the object was running', async () => {
  let heard: [number, string[]][] = []
  let { made } = object({
    open: () =>
      Promise.resolve({
        serve: async () => {
          await new Promise((r) => setTimeout(r, 0))
          let end = Date.now() + 80
          while (Date.now() < end) { /* compute holding the loop */ }
          await new Promise((r) => setTimeout(r, 0))
          return new Response('ok')
        },
      }),
    lag: {
      over: 40,
      every: 5,
      heard: (ms, during) => void heard.push([ms, during.map((d) => d.name)]),
    },
  })
  assertEquals(await (await get(made)).text(), 'ok')
  assertEquals(heard.length, 1)
  assertEquals(heard[0][1], ['GET /'])
  assertEquals(heard[0][0] >= 40, true)
})

test('an alarm change slow to be confirmed is heard with what began meanwhile', async () => {
  let now = 1000, heard: Unconfirmed[] = [], confirm = () => {}
  let storage = {
    ...durable(),
    sync: () => new Promise<void>((r) => confirm = r),
  }
  let made = new Durable({
    id: { name: 'pat', toString: () => 'pat' },
    storage,
    acceptWebSocket() {},
    getWebSockets: () => [],
  }, {
    report: () => {},
    open: () => Promise.resolve(ok),
    alarm: { now: () => now },
    lag: { now: () => now, heard: () => {} },
    unconfirmed: (held) => void heard.push(held),
  })
  await made.clock.arm(5000)
  now += 1700
  await get(made)
  now += 9300
  confirm()
  await new Promise((r) => setTimeout(r, 0))
  assertEquals(heard, [{
    object: 'pat',
    ms: 11_000,
    began: [{ name: 'GET /', after: 1700 }],
  }])
  // One confirmed at once says nothing.
  await made.clock.arm(4000)
  confirm()
  await new Promise((r) => setTimeout(r, 0))
  assertEquals(heard.length, 1)
})

test('what the isolate runs names each object’s entry until it ends', async () => {
  let release = () => {}
  let held = new Promise<void>((r) => release = r)
  let storage = durable()
  let ctx = {
    id: { name: 'jeff' },
    storage,
    acceptWebSocket() {},
    getWebSockets: () => [],
  }
  let made = new Durable(ctx, {
    report: () => {},
    open: () =>
      Promise.resolve({
        serve: async () => {
          await held
          return new Response('ok')
        },
      }),
    alarm: { now: () => 1000 },
    lag: { now: () => 1000 },
  })
  let answer = get(made)
  await new Promise((r) => setTimeout(r, 0))
  assertEquals(
    running().filter((r) => r.object == 'jeff').map((r) => r.name),
    ['GET /'],
  )
  release()
  await answer
  assertEquals(running().filter((r) => r.object == 'jeff'), [])
  // What ended is told a while longer, then no more.
  let over = (now: number) => ended(now).filter((r) => r.object == 'jeff')
  assertEquals(over(3000), [
    { object: 'jeff', name: 'GET /', ms: 0, bytes: 0, ago: 2000 },
  ])
  assertEquals(over(60_000), [])
})

test("work of the isolate's other objects is told by the window it ran in", async () => {
  let now = 500_000
  let one = (name: string) =>
    new Durable({
      id: { name, toString: () => name },
      storage: durable(),
      acceptWebSocket() {},
      getWebSockets: () => [],
    }, {
      report: () => {},
      open: () =>
        Promise.resolve({
          serve: () => {
            if (name == 'neighbour') now += 1000
            return new Response('ok')
          },
        }),
      alarm: { now: () => now },
      lag: { now: () => now, heard: () => {} },
    })
  await get(one('neighbour'))
  // A busy object's own works don't push the neighbour's out.
  let busy = one('busy')
  for (let i = 0; i < 100; i++) await get(busy)
  let work = {
    object: 'neighbour',
    name: 'GET /',
    at: 500_000,
    ms: 1000,
    rows: 0,
    bytes: 0,
  }
  assertEquals(beside('busy', 500_500, 501_500), [work])
  assertEquals(beside('busy', 501_001, 502_000), [])
  assertEquals(
    beside('neighbour', 499_000, 502_000).every((w) => w.object == 'busy'),
    true,
  )
})

test('an instance says it started, and what the one before it left', async () => {
  let said: Start[] = [], storage = durable()
  let release = () => {}
  let held = new Promise<void>((r) => release = r)
  // An instance of the object `id` names, over the same storage.
  let instance = (id: string, serve: Opened['serve'], now: number) =>
    new Durable({
      id: { name: 'pat', toString: () => id },
      storage,
      acceptWebSocket() {},
      getWebSockets: () => [],
    }, {
      report: () => {},
      open: () => Promise.resolve({ serve }),
      alarm: { now: () => 1000 },
      lag: { now: () => now },
      started: (start) => void said.push(start),
    })
  let first = instance('one', async () => {
    await held
    return new Response('late')
  }, 1000)
  let cut = get(first)
  await new Promise((r) => setTimeout(r, 0))
  // Another object of the same name is not the one that was reset.
  await get(instance('two', ok.serve, 2000))
  let next = instance('one', ok.serve, 3000)
  await get(next)
  await get(next)
  assertEquals(said.map((s) => [s.entry, s.cut]), [
    ['GET /', []],
    ['GET /', []],
    ['GET /', [{ name: 'GET /', ms: 2000, bytes: 0 }]],
  ])
  assertEquals(said.map((s) => s.nth - said[0].nth), [0, 1, 2])
  assertEquals(new Set(said.map((s) => s.isolate)).size, 1)
  // A kill reported after the restart still names the work it cut off.
  let left = () => running().filter((r) => r.object == 'pat').length
  assertEquals(left(), 1)
  release()
  await cut
  assertEquals(left(), 0)
})

test('what the isolate runs says what each work’s statements loaded', async () => {
  let release = () => {}
  let held = new Promise<void>((r) => release = r)
  let storage = durable(), exec = storage.sql.exec
  // The runtime's cursor counts its rows; the stand-in's does not.
  storage.sql.exec = (q, ...bindings) => ({
    ...exec(q, ...bindings),
    rowsRead: 1,
    rowsWritten: 0,
  })
  let ctx = {
    id: { name: 'loads' },
    storage,
    acceptWebSocket() {},
    getWebSockets: () => [],
  }
  let made = new Durable(ctx, {
    report: () => {},
    open: (o) =>
      Promise.resolve({
        serve: async (request) => {
          if (request.url.endsWith('/big')) {
            driver(o.ctx.storage).query(
              select({ cols: [as(val('x'.repeat(1000)), 'body')] }),
            )
          }
          await held
          return new Response('ok')
        },
      }),
    alarm: { now: () => 1000 },
  })
  let answers = ['big', 'small'].map((path) =>
    made.fetch(new Request(`https://do/${path}`))
  )
  await new Promise((r) => setTimeout(r, 0))
  let loaded = Object.fromEntries(
    running().filter((r) => r.object == 'loads').map((r) => [r.name, r.bytes]),
  )
  release()
  await Promise.all(answers)
  // A row, its one column, and two bytes a character.
  assertEquals(loaded, { 'GET /big': 64 + 16 + 2000, 'GET /small': 0 })
})

test('a late timer names the statements that loaded the most', async () => {
  let clock = 1000, heard: Parameters<NonNullable<Lag['heard']>>[1][] = []
  let { made, storage } = object({
    open: (o) =>
      Promise.resolve({
        serve: async () => {
          driver(o.ctx.storage).query(
            select({ cols: [as(val('x'.repeat(LOAD)), 'body')] }),
          )
          clock = 3000
          await new Promise((r) => setTimeout(r, 20))
          return new Response('ok')
        },
      }),
    lag: {
      over: 40,
      every: 5,
      now: () => clock,
      heard: (_ms, during) => void heard.push(during),
    },
  })
  // The runtime's cursor counts its rows; the stand-in's does not.
  let exec = storage.sql.exec
  storage.sql.exec = (q, ...bindings) => ({
    ...exec(q, ...bindings),
    rowsRead: 1,
    rowsWritten: 0,
  })
  await get(made)
  let [[{ name, bytes, loads }]] = heard
  assertEquals([heard.length, name, loads?.length], [1, 'GET /', 1])
  assertEquals(loads![0].bytes, bytes)
  assertEquals(loads![0].shape.startsWith('select'), true)
  // Once it has ended, a kill's report still names them.
  let over = ended(clock).filter((r) => r.bytes == bytes && r.loads)
  assertEquals(over.map((r) => [r.name, r.loads]), [['GET /', loads]])
})

test('an object says which work and statement wrote its rows', async () => {
  let said: Bill[] = []
  let { made } = object({
    open: (o) =>
      Promise.resolve({
        serve: () => {
          o.ceiling.count({
            shape: () => 'insert "note"',
            rowsRead: 0,
            rowsWritten: 600,
            returned: 0,
          })
          return new Response('ok')
        },
      }),
    billed: (bill) => said.push(bill),
  })
  await get(made)
  assertEquals(said, [])
  await get(made)
  assertEquals(said, [{
    rowsWritten: 1200,
    work: [{
      name: 'GET /',
      rowsWritten: 1200,
      statements: [{ shape: 'insert "note"', calls: 2, rowsWritten: 1200 }],
    }],
  }])
})

test('a socket yet to acknowledge its snapshot holds up only its own watches', async () => {
  let { promise: held, resolve: ack } = Promise.withResolvers<void>()
  let { promise: waiting, resolve: entered } = Promise.withResolvers<void>()
  let messages: string[] = []
  let { ws } = socket()
  let live = {
    ...heard([]),
    drained: (from: unknown) => from == ws ? (entered(), held) : undefined,
    message: (_ws: unknown, data: unknown) => {
      messages.push(JSON.parse(String(data)).id)
      if (JSON.parse(String(data)).ack) ack()
    },
  }
  let { made } = object({
    socketOpenings: 1,
    open: () => Promise.resolve({ live: () => live }),
  })
  let first = made.webSocketMessage(ws, '{"subscribe":".book","id":"open"}')
  await waiting
  let second = made.webSocketMessage(ws, '{"unsubscribe":"open","id":"close"}')
  let other = made.webSocketMessage(
    socket().ws,
    '{"subscribe":".book","id":"other"}',
  )
  // The other page is answered while the first still owes its ACK.
  await new Promise((done) => setTimeout(done, 0))
  let early = [...messages]
  await made.webSocketMessage(ws, '{"ack":"snapshot","id":"ack"}')
  await Promise.all([first, second, other])
  assertEquals(early, ['other'])
  assertEquals(messages, ['other', 'ack', 'open', 'close'])
})

test('a front answers unopened, and opens only when it asks to', async () => {
  let opens = 0
  let made = new Durable(state(), (object) => ({
    kind: 'space',
    report: () => {},
    open: () => {
      opens++
      return Promise.resolve({})
    },
    front: async (request) => {
      if (new URL(request.url).pathname == '/open') await object.open()
      return new Response(object.kind)
    },
  }))
  let ask = async (
    path: string,
  ) => [
    await (await made.fetch(new Request(`https://do${path}`))).text(),
    opens,
  ]
  assertEquals(await ask('/shut'), ['space', 0])
  assertEquals(await ask('/open'), ['space', 1])
  made.reopen()
  assertEquals(await ask('/open'), ['space', 2])
})

for (let rings of [true, false]) {
  test(`a gated alarm ${rings ? 'rings' : 'is dropped unopened'}`, async () => {
    let worked = 0
    let made = new Durable(state(), {
      report: () => {},
      open: () => Promise.resolve({ works: { one: () => (worked++, null) } }),
      alarm: { gate: (ring) => rings ? ring() : Promise.resolve() },
    })
    await made.alarm()
    assertEquals(worked, rings ? 1 : 0)
  })
}
