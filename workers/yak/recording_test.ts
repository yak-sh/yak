// A Store produces request activity for its reporter or an active observer.
import { assert, assertEquals } from '@std/assert'
import { channel, type Event, peek } from '@yaks/trace'
import { test } from '@yaks/testing'
import type { Bundle, Comp } from '@yaks/graph'
import { Store } from './graph.ts'
import { durable, state } from './testing.ts'

let storage = durable()
await storage.put?.('dormant', true)
let get = storage.get!.bind(storage)
let store: Store
let observed: boolean[] = []
storage.get = (key) => {
  observed.push(!!peek(store))
  return get(key)
}
let request = () => {
  store = new Store({
    storage,
    getWebSockets: () => [],
    acceptWebSocket: () => {},
  })
  return new Request('http://store/query')
}

test('a Store with no reporter or observer leaves request activity inactive', async () => {
  let incoming = request()
  observed = []
  let response = await store.fetch(incoming)
  assertEquals(response.status, 404)
  await response.body?.cancel()
  assert(observed.length > 0)
  assert(observed.every((active) => !active))
})

test('a Store observer receives request activity without a reporter', async () => {
  let incoming = request()
  let events: Event[] = []
  let stop = channel(store).subscribe((event) => events.push(event))
  try {
    observed = []
    let response = await store.fetch(incoming)
    assertEquals(response.status, 404)
    await response.body?.cancel()
    assert(observed.some(Boolean))
    assert(events.some((e) => e.kind == 'request' && e.stage == 'end'))
  } finally {
    stop()
  }
})

test('a Store reports a large read without recording normal requests', async () => {
  let ctx = state('probe/trace')
  using storage = ctx.storage
  let exec = storage.sql.exec.bind(storage.sql)
  let read = 0
  let batches: Bundle[][] = []
  storage.sql.exec = (sql, ...args) => {
    let cursor = exec(sql, ...args)
    return Object.assign(cursor, { rowsRead: read, rowsWritten: 0 })
  }
  let store = new Store(ctx, {
    ERRORS: { send: (batch) => Promise.resolve(void batches.push(batch)) },
  })
  let request = () =>
    store.fetch(
      new Request('http://store/query?q=.entity', {
        headers: { 'x-store': 'probe/trace', 'x-yak-space': 'probe' },
      }),
    )
  let ordinary = await request()
  assertEquals(ordinary.status, 200)
  await ordinary.body?.cancel()
  assertEquals(batches.length, 0)

  read = 10_001
  for (let i = 0; i < 2; i++) {
    let answer = await request()
    assertEquals(answer.status, 200)
    await answer.body?.cancel()
  }
  await ctx.settled()
  assertEquals(batches.length, 1)
  let rows = batches[0]
  assertEquals((rows[0].trace as Comp).name, 'GET /query')
  assert((rows[1].rows_read as { n: number }).n >= read)
  assert(rows.some((row) => (row.span as Comp | undefined)?.op == 'sql'))
})

test('a selected Store read answers while its trace delivery is pending', async () => {
  let ctx = state('probe/trace')
  using _storage = ctx.storage
  let sending = Promise.withResolvers<Bundle[]>()
  let delivered = Promise.withResolvers<void>()
  let store = new Store(ctx, {
    ERRORS: {
      send: (rows) => {
        sending.resolve(rows)
        return delivered.promise
      },
    },
  })
  let headers = {
    'x-store': 'probe/trace',
    'x-yak-space': 'probe',
    'x-yak-kernel': '1',
  }
  let control = await store.fetch(
    new Request('http://store/trace', {
      method: 'POST',
      headers,
      body: JSON.stringify({ next: 1 }),
    }),
  )
  assertEquals(control.status, 200)
  await ctx.settled()
  let request = store.fetch(
    new Request('http://store/query?q=.entity', {
      headers,
    }),
  )
  try {
    let rows = await sending.promise
    assertEquals((rows[0].trace as Comp).name, 'GET /query')
    // The send has started but hasn't finished. Let the queued microtasks
    // run before testing whether the request can answer independently.
    let answer = await Promise.race([
      request,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 0)),
    ])
    assertEquals(answer?.status, 200)
    await answer?.body?.cancel()
  } finally {
    delivered.resolve()
    await request
    await ctx.settled()
  }
})
