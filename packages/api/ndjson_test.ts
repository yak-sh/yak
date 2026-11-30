/// <reference lib="deno.ns" />
// The line-at-a-time door: a load too big to hold, applied in chunks through
// the same `apply()`, answered as each one commits — and a refusal that names
// the line its bundle was on and what had already landed.

import { test } from '@yaks/testing'
import { assert, assertEquals } from '@std/assert'
import { stub } from '@std/testing/mock'
import type { Bundle } from '@yaks/graph/bundle'
import { derivedEid } from '@yaks/graph/identity'
import { CHUNK } from './doors.ts'
import { requests } from './requests.ts'
import { api } from './route.ts'
import { comp, req, shopGraph } from './testing.ts'

let MEMBER = derivedEid('fixture:m1')

let ada = { by: MEMBER }

/** A handler over a fresh shop, the width of every batch that reached the
 * graph, and a hook to hold the nth one open. */
let shop = (hold: (nth: number) => Promise<void> | void = () => {}) => {
  let graph = shopGraph()
  let widths: number[] = []
  let apply = graph.apply
  graph.apply = async (bundles, opts) => {
    widths.push(bundles.length)
    await hold(widths.length)
    return await apply(bundles, opts)
  }
  return { handler: api({ graph, authenticate: () => ada }), widths }
}

let ndjson = (path: string, body: string) =>
  req(path, {
    method: 'POST',
    body,
    headers: { 'content-type': 'application/x-ndjson' },
  })

// deno-lint-ignore no-explicit-any
let rows = async (r: Response): Promise<any[]> =>
  (await r.text()).split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l))

test('an interrupted import keeps committed chunks and refuses its unfinished chunk quietly', async () => {
  let graph = shopGraph()
  let sent = false
  let stream = new ReadableStream<Uint8Array>({
    pull: (c) => {
      if (!sent) {
        sent = true
        c.enqueue(new TextEncoder().encode(`${load(CHUNK + 1).join('\n')}\n`))
      } else {
        c.error(
          new TypeError(
            "Can't read from request stream because client disconnected.",
          ),
        )
      }
    },
  })
  using logged = stub(console, 'error')
  let response = await api({ graph })(req('/apply', {
    method: 'POST',
    body: stream,
    headers: { 'content-type': 'application/x-ndjson' },
  }))
  let answered = await rows(response)
  assertEquals(answered.length, CHUNK + 1)
  assertEquals(answered.at(-1).error, 'Refused')
  assertEquals(answered.at(-1).committed, CHUNK)
  assertEquals((await graph.read('.book')).length, CHUNK)
  assertEquals(logged.calls, [])
})

test('a streaming import commits large lines in separate batches', async () => {
  let { handler, widths } = shop()
  let bundle = (n: number) =>
    JSON.stringify({
      entity: { eid: derivedEid(`large-book:${n}`) },
      book: { price: n },
      doc: { body: 'a'.repeat(300_000) },
    })
  let answer = await rows(
    await handler(ndjson(
      '/apply',
      [
        bundle(1),
        bundle(2),
        'invalid JSON',
      ].join('\n'),
    )),
  )
  assertEquals(answer.length, 2)
  assertEquals(answer.at(-1).line, 3)
  assertEquals(answer.at(-1).committed, 1)
  assertEquals(widths, [1])
})

// The answer as it arrives: `take(n)` reads until n lines are in, and no
// further — which is what makes "the body started before the load finished"
// something a test can wait on.
let taking = (r: Response) => {
  let reader = r.body!.getReader()
  let decoder = new TextDecoder()
  let held = ''
  let out: unknown[] = []
  return async (n: number) => {
    while (out.length < n) {
      let { done, value } = await reader.read()
      if (done) break
      let parts = (held + decoder.decode(value, { stream: true })).split('\n')
      held = parts.pop()!
      for (let p of parts) if (p.trim()) out.push(JSON.parse(p))
    }
    return out
  }
}

/** n bundles, one per line. */
let load = (n: number, from = 1) =>
  Array.from(
    { length: n },
    (_, i) =>
      JSON.stringify({
        entity: { eid: `b${from + i}` },
        book: { price: from + i },
      }),
  )

let ask = (line: string) => req(`/query?q=${encodeURIComponent(line)}`)

test('a load lands in chunks, and a blank line is not a bundle', async () => {
  let { handler, widths } = shop()
  // A blank line between every bundle, and no newline at the end.
  let r = await handler(ndjson('/apply', load(120).join('\n\n')))
  assertEquals(r.status, 200)
  assertEquals(r.headers.get('content-type'), 'application/x-ndjson')
  let answered = await rows(r)
  assertEquals(answered.length, 120)
  assertEquals(widths, [CHUNK, CHUNK, 20])
  assertEquals(comp(answered[0] as Bundle, 'book'), { price: 1 })
  assertEquals(typeof answered[0].entity.num, 'number')
  assertEquals((await (await handler(ask('.book.price>0'))).json()).length, 120)
})

test('the answer is line for line: bookkeeping stays out of it', async () => {
  let graph = shopGraph()
  let apply = graph.apply
  // A plugin that lands a descriptor beside every batch, the way archetypes do.
  graph.apply = async (bundles, opts) => [
    ...await apply(bundles, opts),
    { entity: { eid: 'meta' }, book: { price: 0 } },
  ]
  let handler = api({ graph, authenticate: () => ada })
  let answered = await rows(await handler(ndjson('/apply', load(3).join('\n'))))
  assertEquals(answered.map((b) => b.entity.eid), ['b1', 'b2', 'b3'])
})

test('a refusal is the last line: which line, and what landed', async () => {
  for (let patch of [{ book: { colour: 'red' } }, { created: { at: null } }]) {
    let { handler } = shop()
    let r = await handler(ndjson(
      '/apply',
      [
        ...load(CHUNK), // lines 1…50 — one whole chunk, and it commits
        JSON.stringify({ entity: { eid: 'x1' }, book: { price: 1 } }),
        JSON.stringify({ entity: { eid: 'x2' }, ...patch }),
        JSON.stringify({ entity: { eid: 'x3' }, book: { price: 3 } }),
      ].join('\n'),
    ))
    // A 200 with the refusal in the body: the first bundles were on the wire
    // before the bad line was read, so there is no status left to say it in.
    assertEquals(r.status, 200)
    let answered = await rows(r)
    assertEquals(answered.length, CHUNK + 1)
    let no = answered.at(-1)
    assertEquals(no.error, 'Refused')
    assert(
      no.message.includes(
        'book' in patch ? 'book.colour' : 'created.at is server-owned',
      ),
      no.message,
    )
    assertEquals(no.line, CHUNK + 2)
    assertEquals(no.committed, CHUNK)
    // Its chunk rolled back whole, and nothing after it was read.
    assertEquals(
      (await (await handler(ask('.book.price>0'))).json()).length,
      CHUNK,
    )
  }
})

test('a line that is not JSON names itself', async () => {
  let { handler } = shop()
  let r = await handler(ndjson('/apply', `${load(1)[0]}\nnot json\n`))
  let no = (await rows(r)).at(-1)
  assertEquals(no.error, 'SyntaxError')
  assertEquals(no.line, 2)
  assertEquals(no.committed, 0)
})

test('each chunk is answered as it commits, not at the end', async () => {
  let third = Promise.withResolvers<void>()
  let { handler } = shop((nth) => (nth == 3 ? third.promise : undefined))
  let take = taking(await handler(ndjson('/apply', load(120).join('\n'))))
  // The third chunk is held open, so a door that answered at the end would
  // never reach this line: the body would not start until the whole load did.
  assertEquals((await take(100)).length, 100)
  third.resolve()
  assertEquals((await take(120)).length, 120)
})

test('an alias resolves within its own chunk and nowhere else', async () => {
  let { handler } = shop()
  let near = await handler(ndjson(
    '/apply',
    [
      JSON.stringify({ entity: { eid: '$ada' }, doc: { title: 'Ada' } }),
      JSON.stringify({
        entity: { eid: 'b1' },
        book: { price: 1, author: '$ada' },
      }),
    ].join('\n'),
  ))
  let answered = await rows(near)
  assertEquals(answered.length, 2)
  assertEquals(
    comp(answered[1] as Bundle, 'book').author,
    answered[0].entity.eid,
  )

  // The same two bundles a chunk apart: the second one's batch never mints it.
  let far = await handler(ndjson(
    '/apply',
    [
      JSON.stringify({ entity: { eid: '$zoe' }, doc: { title: 'Zoe' } }),
      ...load(CHUNK - 1, 100),
      JSON.stringify({
        entity: { eid: 'b2' },
        book: { price: 2, author: '$zoe' },
      }),
    ].join('\n'),
  ))
  let no = (await rows(far)).at(-1)
  assertEquals(no.error, 'Refused')
  assert(no.message.includes('$zoe'), no.message)
  assertEquals(no.line, CHUNK + 1)
  assertEquals(no.committed, CHUNK)
})

// Run the retained import to completion before timing its captured outcomes.
// This still cancels the response while the graph's real apply is held open.
let disconnected = await (async () => {
  let graph = shopGraph()
  let started = Promise.withResolvers<void>()
  let commit = Promise.withResolvers<void>()
  let apply = graph.apply
  graph.apply = async (bundles, opts) => {
    started.resolve()
    await commit.promise
    return apply(bundles, opts)
  }
  let active = requests(api({ graph }))
  let response = await active.handle(
    ndjson('/apply', load(CHUNK + 1).join('\n')),
  )
  await started.promise
  await response.body!.cancel()
  active.cancel()
  let drained = false
  let ending = active.drain().then(() => drained = true)
  let beforeCommit: boolean
  try {
    await Promise.resolve()
    beforeCommit = drained
  } finally {
    commit.resolve()
    await ending
  }
  let book = (await graph.get([`b${CHUNK + 1}`], ['book']))[0].book
  return { beforeCommit, book }
})()

test('a disconnected streaming import remains owned until its received draft lands', () => {
  assertEquals(disconnected.beforeCommit, false)
  assertEquals(disconnected.book, { price: CHUNK + 1 })
})
