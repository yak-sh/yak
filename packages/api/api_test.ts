/// <reference lib="deno.ns" />
// The route table, end to end: a batch in and back out, a query answered, the
// door's own actor on every write, and each refusal at its own status.

import { test } from '@yaks/testing'
import { BINARY } from '@yaks/vocab/wire'
import { assert, assertEquals } from '@std/assert'
import { stub } from '@std/testing/mock'
import type { Bundle } from '@yaks/graph'
import { sha256, token } from '@yaks/graph'
import { asking, type Authenticate } from './actor.ts'
import { api } from './route.ts'
import { faults, Unauthorized } from './refuse.ts'
import { type Frame, subscriptions } from './subs.ts'
import { comp, post, req, shopGraph } from './testing.ts'

let ada = { eid: 'm1' }
// The same person as the door names her: an actor is `by` whoever is writing.
let hers = { by: ada.eid }

// A handler over a fresh shop, with `ada` at the keyboard unless told
// otherwise, and the member she is already in the graph.
let shop = (authenticate: Authenticate = () => hers) => {
  let graph = shopGraph()
  graph.apply([{ entity: ada, doc: { title: 'Ada Card' } }])
  return api({ graph, authenticate })
}

// The server failures reported while it is held. The newest reporter installed
// is the one told, whatever a file run earlier in this runtime left installed.
let hearing = () => {
  let told: [unknown, string][] = []
  let off = faults((error, where) => void told.push([error, where]))
  return { told, [Symbol.dispose]: off }
}

let body = async (r: Response) => await r.json()
let ask = (line: string) => req(`/query?q=${encodeURIComponent(line)}`)

let paging = shopGraph()
// These two hashes share their first six digits.
let anchor = sha256('4163')
let later = sha256('8864')
paging.apply([
  { entity: { eid: 'earlier' }, book: { price: 5 } },
  { entity: { eid: anchor }, book: { price: 10 } },
  { entity: { eid: later }, book: { price: 20 } },
])
let page = (cursor: string) =>
  `.book.price!=10 .order=book.price .limit=1 .after=${cursor}`
let handler = api({ graph: paging })
let subs = subscriptions(paging)
let watched = async (q: string) => {
  let frames: Frame[] = []
  let sink = (frame: Frame) => {
    frames.push(frame)
  }
  try {
    await subs.open(sink, 'page', q)
    assertEquals(frames.length, 1)
    return frames[0]
  } finally {
    subs.drop(sink)
  }
}
let eids = (rows: Bundle[]) => rows.map((row) => row.entity.eid)

test('HTTP and subscriptions continue past the same anchor in the requested order', async () => {
  let [{ entity: { num } }] = await paging.get([anchor])
  for (
    let cursor of [
      anchor,
      anchor.slice(0, 8),
      `#${anchor.slice(0, 8)}`,
      String(num),
      `X-${num}`,
    ]
  ) {
    let q = page(cursor)
    let response = await handler(ask(q))
    assertEquals(response.status, 200)
    assertEquals(eids(await body(response)), [later])
    assertEquals(eids((await watched(q)).bundles ?? []), [later])
  }
})

test('live queries retain cursor anchors outside their durable candidates', async () => {
  let q = `(.browsing|.book) ${page(anchor.slice(0, 8))}`
  let response = await handler(req(`/query?live=1&q=${encodeURIComponent(q)}`))
  assertEquals(response.status, 200)
  assertEquals(eids(await body(response)), [later])
  assertEquals(eids((await watched(q)).bundles ?? []), [later])
})

test('HTTP and subscriptions refuse cursors that name no single anchor', async () => {
  let examples: [string, string[]][] = [
    ['invalid?', ['entity number', 'full eid']],
    [sha256('absent').slice(0, 8), ['names nothing', 'full eid']],
    [sha256('absent'), ['names nothing', 'full eid']],
    ['999999', ['names nothing', 'full eid']],
    [`#${anchor.slice(0, 6)}`, [anchor, later, 'full eid']],
  ]
  for (let [cursor, hints] of examples) {
    let q = page(cursor)
    let response = await handler(ask(q))
    assertEquals(response.status, 400)
    let { message } = await body(response)
    for (let hint of hints) assert(message.includes(hint), message)
    assertEquals((await watched(q)).refused?.message, message)
  }
})

test('a count ignores a cursor and counts the whole selection', async () => {
  let response = await handler(ask(`${page('absent')} .count`))
  assertEquals(response.status, 200)
  assertEquals(await body(response), { count: 2 })
})

for (let async of [false, true]) {
  for (let method of ['GET', 'POST']) {
    test(`${method} /query logs, with its request id, ${async ? 'async' : 'sync'} failures with door context`, async () => {
      let graph = shopGraph()
      let error = new Error('too many terms in compound SELECT')
      graph.read = () => {
        if (async) return Promise.reject(error)
        throw error
      }
      let handler = api({ graph })
      using logged = hearing()
      let response = await handler(
        method == 'GET'
          ? ask('.doc.title=private-query-value')
          : post('/query', { q: '.doc.title=private-query-value' }),
      )
      assertEquals(response.status, 500)
      assertEquals(await response.json(), {
        error: 'Error',
        message: error.message,
      })
      let id = response.headers.get('x-request-id')
      assertEquals(logged.told, [
        [error, `${method} /query (request ${id})`],
      ])
    })
  }
}

test('expected client refusals do not log server errors', async () => {
  using logged = hearing()
  assertEquals(
    (await shop(() => {
      throw new Unauthorized()
    })(ask(''))).status,
    401,
  )
  assertEquals(
    (await shop()(req('/query', { method: 'POST', body: '{' }))).status,
    400,
  )
  assertEquals(logged.told, [])
})

test('an interrupted request body is refused before reading or applying the graph', async () => {
  for (
    let error of [
      new DOMException('request cancelled', 'AbortError'),
      new TypeError(
        "Can't read from request stream because client disconnected.",
      ),
      new Error('connection closed'),
    ]
  ) {
    for (let path of ['/apply', '/query']) {
      let graph = shopGraph()
      let handler = api({ graph })
      let stream = new ReadableStream<Uint8Array>({
        start: (c) => c.error(error),
      })
      let controller = new AbortController()
      if (error.name == 'Error') controller.abort()
      using logged = hearing()
      let response = await handler(req(path, {
        method: 'POST',
        body: stream,
        signal: controller.signal,
      }))
      assertEquals(response.status, 400)
      assertEquals((await response.json()).error, 'Refused')
      assertEquals(await graph.read('.book'), [])
      assertEquals(logged.told, [])
    }
  }
})

test('unrelated stream and graph TypeErrors retain their server failure reports', async () => {
  for (let source of ['body', 'graph']) {
    let graph = shopGraph()
    let error = new TypeError('server read failed')
    if (source == 'graph') {
      graph.apply = () => {
        throw error
      }
    }
    let stream = new ReadableStream<Uint8Array>({
      start: (c) => c.error(error),
    })
    using logged = hearing()
    let response = await api({ graph })(
      source == 'body'
        ? req('/apply', { method: 'POST', body: stream })
        : post('/apply', [{ entity: { eid: 'b1' }, book: { price: 12 } }]),
    )
    assertEquals(response.status, 500)
    assertEquals((await response.json()).error, 'TypeError')
    assertEquals(logged.told.map(([e]) => e), [error])
  }
})

test('/apply logs failed post-commit effects while preserving its successful response', async () => {
  let graph = shopGraph()
  let error = new Error('observer failed')
  graph.use({
    name: 'shelf',
    hooks: {
      effect: () => {
        throw error
      },
    },
  })
  let handler = api({ graph })
  using logged = stub(console, 'error')
  let response = await handler(post('/apply', [{
    entity: { eid: 'b1' },
    book: { price: 12 },
  }]))
  assertEquals(response.status, 200)
  assertEquals(comp((await response.json())[0], 'book'), { price: 12 })
  assertEquals(logged.calls.map((c) => c.args), [
    ['shelf failed at effect —', error],
  ])
  assertEquals((await graph.read('.book.price=12')).length, 1)
})

test('a batch applied comes back as it landed, and reads back', async () => {
  let handler = shop()
  let wrote = await handler(post('/apply', [
    { entity: { eid: 'b1' }, doc: { title: 'Spring' }, book: { price: 12 } },
  ]))
  assertEquals(wrote.status, 200)
  let applied: Bundle[] = await body(wrote)
  // One bundle for the one entity: its patch, its number and the stamp the
  // door's own actor made — and nothing the pipeline said (T-34294).
  assertEquals(applied.length, 1)
  assertEquals(applied[0].entity.eid, 'b1')
  assertEquals(typeof applied[0].entity.num, 'number')
  assertEquals(comp(applied[0], 'book'), { price: 12 })
  assertEquals(comp(applied[0], 'doc'), { title: 'Spring' })
  assertEquals(comp(applied[0], 'created').by, 'm1')
  assertEquals(applied[0].$actor, undefined)

  let read = await handler(ask('.book.price<20&?doc'))
  assertEquals(read.status, 200)
  let found: Bundle[] = await body(read)
  assertEquals(found.map((b) => b.entity.eid), ['b1'])
  assertEquals(comp(found[0], 'doc').title, 'Spring')
})

test('/query sends a selection larger than one piece of its stream, whole', async () => {
  let graph = shopGraph()
  let books = Array.from({ length: 300 }, (_, i) => ({
    entity: { eid: `b${i}` },
    doc: { title: 'x'.repeat(400) },
    book: { price: i },
  }))
  await graph.apply(books)
  let r = await api({ graph })(ask('.book&?doc'))
  assertEquals(r.headers.get('content-type'), 'application/json')
  let text = await r.text()
  assertEquals(text, JSON.stringify(await graph.read('.book&?doc')))
  assertEquals((JSON.parse(text) as Bundle[]).length, 300)
  assertEquals(
    await (await api({ graph })(ask('.book&.book.price>999'))).text(),
    '[]',
  )
})

let postedQuery = await (async () => {
  let handler = shop()
  await handler(
    post('/apply', [{ entity: { eid: 'b1' }, book: { price: 12 } }]),
  )
  return { handler }
})()

test('/query answers a batch with one answer per bundle', async () => {
  let line = '$b .book.price=10; $b .book .count; .book.price=20'
  let answer = await body(await handler(ask(line)))
  assertEquals(
    answer.map((one: Bundle[] | { count: number }) =>
      Array.isArray(one) ? eids(one) : one
    ),
    [[anchor], { count: 1 }, [later]],
  )
})

test('POST /query reads the same line', async () => {
  let { handler } = postedQuery
  let found: Bundle[] = await body(
    await handler(post('/query', { q: '.book.price<20' })),
  )
  assertEquals(found.map((b) => b.entity.eid), ['b1'])
})

test('/vocab is what a client loads to read the graph as it does', async () => {
  let graph = shopGraph()
  let handler = api({ graph })
  let got = await body(await handler(req('/vocab')))
  let { docs, keywords } = graph.vocab
  assertEquals(got, JSON.parse(JSON.stringify({ docs, keywords })))
  assertEquals((await handler(post('/vocab', {}))).status, 405)
})

let signedDoor = shop()
test('the door signs the batch, never the client', async () => {
  let handler = signedDoor
  await handler(post('/apply', [
    // the client claims someone else wrote this
    { entity: { eid: 'b1' }, book: { price: 12 }, $actor: { by: 'villain' } },
  ]))
  let found: Bundle[] = await body(
    await handler(ask('.book.price=12&?created')),
  )
  assertEquals(comp(found[0], 'created').by, 'm1')
})

let unattributedDoor = shop(() => null)
test('an unattributed door leaves the actor off', async () => {
  let handler = unattributedDoor
  await handler(post('/apply', [
    { entity: { eid: 'b1' }, book: { price: 12 }, $actor: { by: 'villain' } },
  ]))
  let found: Bundle[] = await body(
    await handler(ask('.book.price=12&?created')),
  )
  assertEquals(comp(found[0], 'created').by ?? null, null)
})

test('a refused property answers 400 in the shape apply threw', async () => {
  let handler = shop()
  let r = await handler(post('/apply', [
    { entity: { eid: 'b1' }, book: { colour: 'red' } },
  ]))
  assertEquals(r.status, 400)
  let said = await body(r)
  assertEquals(said.error, 'Refused')
  assert(said.message.includes('book.colour'))
})

let staleWrite = await (async () => {
  let handler = shop()
  await handler(
    post('/apply', [{ entity: { eid: 'b1' }, book: { price: 12 } }]),
  )
  return { handler }
})()

test('a moved precondition answers 409, naming what it holds now', async () => {
  let { handler } = staleWrite
  let r = await handler(post('/apply', [{
    entity: { eid: 'b1' },
    book: { price: 20 },
    $was: { book: { price: token(99) } },
  }]))
  assertEquals(r.status, 409)
  assertEquals(await body(r), {
    error: 'Stale',
    message:
      `book.price of b1 has moved since it was read\ncurrent: 12\ncurrent token: ${
        token(12)
      }`,
    eid: 'b1',
    comp: 'book',
    prop: 'price',
    current: 12,
    was: token(12),
  })
})

let checkedWrite = shop()
let checkedBatch = post('/apply?check=1', [
  { entity: { eid: 'b1' }, doc: { title: 'Spring' }, book: { price: 12 } },
])
let checkedAbsence = shop()
await checkedAbsence(post('/apply?check=1', [
  { entity: { eid: 'b1' }, doc: { title: 'Spring' }, book: { price: 12 } },
]))

test('/apply?check=1 answers the batch it would take, and keeps none of it', async () => {
  let handler = checkedWrite
  let asked = await handler(checkedBatch)
  assertEquals(asked.status, 200)
  let applied: Bundle[] = await body(asked)
  assertEquals(comp(applied[0], 'book'), { price: 12 })
})

test('/apply?check=1 keeps none of the checked batch', async () => {
  assertEquals(await body(await checkedAbsence(ask('.book.price<20'))), [])
})

let refusedCheck = shop()
await refusedCheck(
  post('/apply', [{ entity: { eid: 'b1' }, book: { price: 12 } }]),
)

test('/apply?check=1 refuses a conflicting batch at the commit status', async () => {
  let no = await refusedCheck(post('/apply?check=1', [{
    entity: { eid: 'b1' },
    book: { price: 20 },
    $was: { book: { price: token(99) } },
  }]))
  assertEquals(no.status, 409)
})

test('a body that is not a batch is refused', async () => {
  let r = await shop()(post('/apply', { entity: { eid: 'b1' } }))
  assertEquals(r.status, 400)
  assertEquals((await body(r)).error, 'Refused')
})

test('/query needs a query', async () => {
  let r = await shop()(req('/query'))
  assertEquals(r.status, 400)
})

test('the route table refuses what it does not serve', async () => {
  let handler = shop()
  assertEquals((await handler(req('/apply'))).status, 405)
  assertEquals((await handler(req('/query', { method: 'DELETE' }))).status, 405)
  assertEquals((await handler(req('/ws'))).status, 405)
  let missing = await handler(req('/books'))
  assertEquals(missing.status, 404)
  assertEquals((await body(missing)).error, 'NotFound')
})

test('/who answers the actor, and beside it what the host says of the caller', async () => {
  let graph = shopGraph()
  let standing = (_: Request, actor: { by?: string } | null) => ({
    writes: actor?.by == ada.eid,
  })
  let who = async (authenticate: Authenticate) =>
    await body(await api({ graph, authenticate, standing })(req('/who')))
  assertEquals(await who(() => hers), { ...hers, writes: true })
  assertEquals(await who(() => null), { writes: false })
  assertEquals(await body(await shop()(req('/who'))), hers)
  assertEquals(await body(await shop(() => null)(req('/who'))), null)
  assertEquals((await shop()(req('/who', { method: 'POST' }))).status, 405)
})

test('a graph asking another door who is calling is told only who it is', async () => {
  let graph = shopGraph()
  let box = api({
    graph,
    authenticate: () => ({ by: ada.eid, via: 'run' }),
    standing: () => ({ by: 'someone else', writes: true }),
  })
  let named = asking(
    'http://box.test',
    async (url, init) => await box(new Request(url, init)),
  )
  let asked = new Request('http://tracker.test/apply', {
    headers: { 'x-via': 'run' },
  })
  assertEquals(await (await box(req('/who'))).json(), {
    by: ada.eid,
    via: 'run',
    writes: true,
  })
  assertEquals(await named(asked), { by: ada.eid, via: 'run' })
})

test('a door that refuses to name a writer answers 401', async () => {
  let handler = shop(() => {
    throw new Unauthorized('sign in first')
  })
  let r = await handler(post('/apply', [{ entity: { eid: 'b1' } }]))
  assertEquals(r.status, 401)
  assertEquals(await body(r), {
    error: 'Unauthorized',
    message: 'sign in first',
  })
})

// The route answers a prepared shop; graph writes have their own tests above.
let aggregateGraph = shopGraph()
aggregateGraph.apply([
  { entity: { eid: 'b1' }, book: { price: 12, status: 'shelved' } },
  { entity: { eid: 'b2' }, book: { price: 30, status: 'shelved' } },
  { entity: { eid: 'b3' }, book: { price: 9, status: 'sold' } },
])
let aggregateHandler = api({ graph: aggregateGraph, authenticate: () => hers })
for (
  let [query, expected] of [
    ['.book&.count', { count: 3 }],
    ['.book&.book.price<20&.count', { count: 2 }],
    ['.distinct=book.status', { distinct: ['shelved', 'sold'] }],
    ['.tally=book.status', { tally: { shelved: 2, sold: 1 } }],
  ] as const
) {
  test(
    query == '.book&.count'
      ? '/query answers an aggregate with its value, not a row set'
      : `/query answers ${query} with its value, not a row set`,
    async () => {
      assertEquals(await body(await aggregateHandler(ask(query))), expected)
    },
  )
}

test('/query without an aggregate still answers its members', async () => {
  let found: Bundle[] = await body(
    await aggregateHandler(ask('.book&.book.price<20')),
  )
  assertEquals(found.map((b) => b.entity.eid).sort(), ['b1', 'b3'])
})

let projectedQuery = await (async () => {
  let handler = shop()
  await handler(post('/apply', [
    { entity: { eid: 'b1' }, doc: { title: 'Dune' }, book: { price: 12 } },
    { entity: { eid: 'r1' }, review: { stars: 5, book: 'b1' } },
  ]))
  return { handler }
})()

test('/query answers a projection as bundles, with what its paths reach', async () => {
  let { handler } = projectedQuery
  assertEquals(
    await body(await handler(ask('.review&.fields=review.book.doc.title'))),
    [
      { entity: { eid: 'r1' }, review: { book: 'b1' } },
      { entity: { eid: 'b1' }, doc: { title: 'Dune' } },
    ],
  )
})

test('a count over nothing is zero, never an empty list', async () => {
  assertEquals(await body(await shop()(ask('.book&.count'))), { count: 0 })
})

test('HTTP refuses stamped properties atomically, including dry runs', async () => {
  let graph = shopGraph()
  let handler = api({ graph })
  for (let path of ['/apply', '/apply?check=1']) {
    let r = await handler(post(path, [
      { entity: { eid: 'b1' }, book: { price: 12 } },
      { entity: { eid: 'b2' }, created: { at: null } },
    ]))
    assertEquals(r.status, 400)
    let said = await body(r)
    assertEquals(said.error, 'Refused')
    assert(said.message.includes('created.at is server-owned'))
    assert(said.message.includes('only trusted writers'))
    assertEquals(await graph.get(['b1', 'b2']), [])
  }
})

for (
  let type of [
    'application/json',
    'application/x-ndjson',
    BINARY,
  ]
) {
  test(`/apply refuses unknown options before reading ${type}`, async () => {
    let graph = shopGraph()
    let calls = 0
    graph.apply = () => {
      calls++
      return []
    }
    let handler = api({ graph })
    let response = await handler(req('/apply?dry=1', {
      method: 'POST',
      body: '{',
      headers: { 'content-type': type },
    }))
    assertEquals(response.status, 400)
    assertEquals(await response.json(), {
      error: 'Refused',
      message: 'unknown option "dry"; options: check',
    })
    assertEquals(calls, 0)
  })
}
