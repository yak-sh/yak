/// <reference lib="deno.ns" />
// A resending door answers a reset by taking a fresh stub and sending again,
// only while that is safe; anything else it throws through untouched.
import { test } from '@yaks/testing'
import { assertEquals, assertRejects } from '@std/assert'
import {
  doorOf,
  IDEMPOTENCY,
  received,
  resending,
  stubOf,
  WHOLE,
} from './door.ts'
import { RESTORING } from './bookmarks.ts'
import { backoff, STALLED } from './resets.ts'
import { type Answer, namespace } from './testing.ts'

// Every door here records the pauses between a call's sends and the failures
// it reports, never sleeps.
let door = (answers: Answer[]) => {
  let ns = namespace(answers)
  let paused: number[] = []
  let reported: string[] = []
  let store = resending(doorOf((req) => stubOf(ns, 'jeff').fetch(req)), {
    report: (e, path) => reported.push(`${path} ${(e as Error).message}`),
    wait: (ms) => Promise.resolve(void paused.push(ms)),
  })
  let bodies = () => ns.sent.map((s) => s.body)
  return { store, ns, paused, reported, bodies }
}

let gone = () =>
  new Error(
    'Connection closed: this Durable Object instance is no longer active. Reconnect or retry the request.',
  )
let flagged = () => Object.assign(new Error('reset'), { retryable: true })
let dropped = () => new Error('Network connection lost.')
let storageTimeout = () =>
  new Error(
    'Durable Object storage operation exceeded timeout which caused object to be reset.',
  )
let said = (message: string) =>
  Response.json({ error: 'Error', message }, { status: 500 })
let post = { method: 'POST', body: '[1]' }

// A body that sends some bytes, then fails in `error`.
let broken = (error: Error) => {
  let sent = false
  return new Response(
    new ReadableStream({
      pull(c) {
        if (sent) c.error(error)
        else {
          sent = true
          c.enqueue(new TextEncoder().encode('{"partial":'))
        }
      },
    }),
  )
}
// A 200 a restart cuts off.
let cut = () =>
  broken(Error('Durable Object reset because a newer deploy reached it: b'))

test('a reset POST, thrown or answered, is sent again with its body intact', async () => {
  for (let reset of [gone(), storageTimeout(), dropped()]) {
    for (let answer of [reset, said(reset.message)]) {
      let d = door([answer, 'ok'])
      assertEquals(await (await d.store('/apply', post)).text(), 'ok')
      assertEquals(d.bodies(), ['[1]', '[1]'])
    }
  }
})

test('a call in flight when its object restarts for a restore is sent again', async () => {
  // As the runtime throws it: an object's own abort is never `retryable`.
  let restored = () =>
    Object.assign(new Error(RESTORING), {
      remote: true,
      durableObjectReset: true,
    })
  let read = door([restored(), 'ok'])
  assertEquals(await (await read.store('/query')).text(), 'ok')
  let write = door([restored(), 'ok'])
  assertEquals(await (await write.store('/apply', post)).text(), 'ok')
  assertEquals(write.bodies(), ['[1]', '[1]'])
  assertEquals([read.reported, write.reported], [[], []])
})

test('a GET is sent again once per pause at most; other errors throw', async () => {
  let d = door([flagged(), gone(), 'ok'])
  assertEquals(await (await d.store('/query')).text(), 'ok')
  assertEquals([d.ns.sent.length, d.paused], [3, backoff.pauses.slice(0, 2)])
  let sends = backoff.pauses.length + 1
  let evicting = door([...Array.from({ length: sends }, gone), 'retried'])
  await assertRejects(() => evicting.store('/query'))
  assertEquals(evicting.ns.sent.length, sends)
  let other = door([new Error('boot failed')])
  await assertRejects(() => other.store('/query'), Error, 'boot')
  assertEquals(other.ns.sent.length, 1)
})

test('a call an overloaded object dropped, a write too, is sent again a second and more apart', async () => {
  let crowded = () =>
    Object.assign(
      new Error('Durable Object is overloaded. Requests queued for too long.'),
      { overloaded: true },
    )
  let d = door([crowded(), crowded(), 'ok'])
  assertEquals(await (await d.store('/apply', post)).text(), 'ok')
  assertEquals([d.bodies(), d.paused], [
    ['[1]', '[1]', '[1]'],
    backoff.crowded.slice(0, 2),
  ])
  let sends = backoff.crowded.length + 1
  let full = door([...Array.from({ length: sends }, crowded), 'retried'])
  await assertRejects(() => full.store('/query'), Error, 'overloaded')
  assertEquals(full.ns.sent.length, sends)
})

test('another 500 is the answer, not a reset', async () => {
  let d = door([said('boot failed'), 'retried'])
  let no = await d.store('/query')
  assertEquals([no.status, (await no.json()).message], [500, 'boot failed'])
  assertEquals(d.ns.sent.length, 1)
})

test('a streamed init or a Request with a body is not sent again', async () => {
  for (let request of [false, true]) {
    let init = { method: 'POST', body: new Blob(['body']).stream() }
    let d = door([flagged(), 'retried'])
    await assertRejects(() =>
      d.store('/apply', request ? new Request('http://x/apply', init) : init)
    )
    assertEquals(d.bodies(), ['body'])
  }
})

test('a read whose body fails opaquely is sent again; a write is not', async () => {
  let opaque = () => broken(new Error('internal error; reference = abc123'))
  let read = door([opaque(), Response.json(['kept'])])
  assertEquals(await read.store.consume('/query', (r) => r.json()), ['kept'])
  assertEquals(read.paused, backoff.pauses.slice(0, 1))
  let write = door([opaque(), 'retried'])
  await assertRejects(() =>
    write.store.consume('/apply', (r) => r.json(), post)
  )
  assertEquals(write.ns.sent.length, 1)
})

test('an explicitly read-only call can resend an opaque transport failure', async () => {
  let message = 'internal error; reference = abc123'
  for (let failure of [new Error(message), said(message)]) {
    let d = door([failure, 'ok'])
    assertEquals(
      await (await d.store('/ws', {}, {}, { readOnly: true })).text(),
      'ok',
    )
    assertEquals(d.ns.gets.length, 2)
  }
  let write = door([new Error(message), 'retried'])
  await assertRejects(() => write.store('/apply', post), Error, message)
  assertEquals(write.ns.sent.length, 1)
})

test('a write is sent again under one key, kept when the caller names it', async () => {
  let keys = (d: ReturnType<typeof door>) =>
    d.ns.sent.map((s) => s.headers.get(IDEMPOTENCY))
  let d = door([broken(flagged()), Response.json({ saved: true })])
  assertEquals(await d.store.consume('/apply', (r) => r.json(), post), {
    saved: true,
  })
  assertEquals([d.bodies(), new Set(keys(d)).size], [['[1]', '[1]'], 1])
  let named = door([flagged(), 'ok'])
  await named.store('/apply', post, { [IDEMPOTENCY]: 'mine' })
  assertEquals(keys(named), ['mine', 'mine'])
})

test('a refusal for memory or a kill is reported, and memory is never asked again', async () => {
  let d = door([said('out of memory: SQLITE_NOMEM'), 'retried'])
  await assertRejects(() => d.store.consume('/query?q=.doc', (r) => r.json()))
  let killed = door([
    new Error('Durable Object exceeded its CPU time limit and was reset.'),
  ])
  await assertRejects(() => killed.store('/apply', post))
  assertEquals([d.ns.sent.length, d.reported, killed.reported], [
    1,
    ['/query?q=.doc out of memory: SQLITE_NOMEM'],
    ['/apply Durable Object exceeded its CPU time limit and was reset.'],
  ])
})

test('a kill for memory the runtime flags is reported, and its write sent again', async () => {
  let words =
    "Durable Object's isolate exceeded its memory limit and was reset."
  let kill = Object.assign(new Error(words), {
    overloaded: true,
    durableObjectReset: true,
    remote: true,
  })
  let d = door([kill, 'answered'])
  assertEquals(await (await d.store('/apply', post)).text(), 'answered')
  assertEquals([d.reported, d.bodies()], [[`/apply ${words}`], ['[1]', '[1]']])
})

test('a start that stalled is reported, and its call sent again', async () => {
  for (let failure of [new Error(STALLED), said(STALLED)]) {
    let d = door([failure, 'answered'])
    assertEquals(await (await d.store('/apply', post)).text(), 'answered')
    assertEquals(d.reported, [`/apply ${STALLED}`])
  }
})

test('an answer a restart cuts off is sent again, read or handed on', async () => {
  for (let init of [{}, post]) {
    let d = door([
      cut(),
      new Response('kept', { status: 201, headers: { 'x-said': 'yes' } }),
    ])
    let r = await d.store('/query', init)
    assertEquals(
      [r.status, r.headers.get('x-said'), await r.text(), d.ns.sent.length],
      [201, 'yes', 'kept', 2],
    )
  }
  let empty = door([new Response(null, { status: 204 })])
  assertEquals((await empty.store('/storage')).status, 204)
})

test('a stream, or a call that cannot be sent again, is handed on as it comes', async () => {
  let pour = () =>
    new Response(cut().body, {
      headers: { 'content-type': 'application/x-ndjson' },
    })
  for (
    let [answer, init, options] of [
      [pour(), { method: 'POST', body: new Blob(['[]']).stream() }, {}],
      [cut(), {}, { replayable: false }],
      [pour(), {}, {}],
    ] as [Response, RequestInit, { replayable?: boolean }][]
  ) {
    let d = door([answer])
    let r = await d.store('/query', init, {}, options)
    await assertRejects(() => r.text(), Error, 'newer deploy')
    assertEquals(d.ns.sent.length, 1)
  }
})

test('a finite answer is read whole, a file is handed on as it comes', async () => {
  let pulls = 0
  let answer = (length: number) =>
    new Response(
      new ReadableStream({
        pull: (c) => {
          pulls++
          c.enqueue(new Uint8Array(1))
          c.close()
        },
      }, { highWaterMark: 0 }),
      { headers: { 'content-length': String(length) } },
    )
  pulls = 0
  await received(answer(WHOLE))
  assertEquals(pulls, 1)
  pulls = 0
  let file = await received(answer(WHOLE + 1))
  assertEquals(pulls, 0)
  await file.body?.cancel()
})

test('callers asking one read while it runs share it, each with its own bytes', async () => {
  let { sharedReads } = await import('./door.ts')
  let shared = sharedReads()
  let runs = 0
  let gate = Promise.withResolvers<void>()
  let read = () =>
    shared('page', async () => {
      runs++
      await gate.promise
      return new Response('drawn')
    })
  let first = read(),
    second = read(),
    other = shared('else', () => {
      runs++
      return Promise.resolve(new Response('else'))
    })
  gate.resolve()
  assertEquals(
    [await (await first).text(), await (await second).text()],
    ['drawn', 'drawn'],
  )
  assertEquals([await (await other).text(), runs], ['else', 2])
  // Answered, it answers nobody after it.
  await (await read()).text()
  assertEquals(runs, 3)
})

test('a caller who leaves stops waiting, and the read it began answers whoever asks next', async () => {
  let { sharedReads } = await import('./door.ts')
  let shared = sharedReads()
  let runs = 0
  let gate = Promise.withResolvers<void>()
  let read = (signal?: AbortSignal) =>
    shared('page', async () => {
      runs++
      await gate.promise
      return new Response('drawn')
    }, signal)
  let leaving = new AbortController()
  let first = read(leaving.signal)
  leaving.abort(new Error('resent'))
  await assertRejects(() => first, Error, 'resent')
  let again = read()
  gate.resolve()
  assertEquals([await (await again).text(), runs], ['drawn', 1])
})

test('a failed shared read fails every caller and the next caller reads again', async () => {
  let { sharedReads } = await import('./door.ts')
  let shared = sharedReads()
  let runs = 0
  let failing = () =>
    shared('page', () => {
      runs++
      return Promise.reject(new Error('too large'))
    })
  await Promise.all([
    assertRejects(failing, Error, 'too large'),
    assertRejects(failing, Error, 'too large'),
  ])
  assertEquals(runs, 1)
  await assertRejects(failing, Error, 'too large')
  assertEquals(runs, 2)
})
