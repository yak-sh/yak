import { clock, test } from '@yaks/testing'
import { assert, assertEquals, assertRejects } from '@std/assert'
import {
  type Bound,
  budgeted,
  hedged,
  readWithFallback,
  resending,
  retrying,
  TIME_LEFT,
} from './fetch.ts'

let request = (method = 'GET', headers = {}) =>
  new Request('https://service.invalid/mcp', { method, headers })
let door = (...answers: (() => Promise<Response>)[]) => {
  let sent: Request[] = []
  let bound: Bound = {
    fetch: (req) => {
      sent.push(req)
      return answers[sent.length - 1]()
    },
  }
  return { bound, sent }
}
let answer = () => Promise.resolve(new Response(null, { status: 401 }))

test('a primary read can still answer after the backup transport fails', async () => {
  let time = clock(), reading = Promise.withResolvers<Response>()
  let copies = 0
  let result = readWithFallback(
    () => reading.promise,
    () => {
      copies++
      return Promise.reject(new Error('backup transport failed'))
    },
    2_000,
    new AbortController().signal,
    () => {},
    time,
  )
  // Keep both the rejection and the answer observable across the fake clock.
  let outcome = result.then((answer) => answer.primary, () => false)
  await time.advance(2_000)
  assertEquals(copies, 1)
  reading.resolve(new Response('from the primary'))
  assertEquals(await outcome, true)
})

test('an unanswered service read resends once and aborts the lost hop', async () => {
  let time = clock(), lost = Promise.withResolvers<Response>()
  let d = door(() => lost.promise, answer)
  let result = resending(d.bound, request(), time)
  await time.advance(4999)
  assertEquals(d.sent.length, 1)
  await time.advance(1)
  assertEquals((await result).status, 401)
  assertEquals(d.sent.length, 2)
  assertEquals(d.sent[0].signal.aborted, true)
  // A binding that ignores cancellation can still return late; its body is
  // discarded rather than leaked or allowed to replace the retry's answer.
  let canceled = false
  lost.resolve(
    new Response(
      new ReadableStream({
        cancel: () => void (canceled = true),
      }),
    ),
  )
  await time.advance(0)
  assertEquals(canceled, true)
})

test('an answering service keeps its stream and never resends it', async () => {
  let time = clock(), stream = new ReadableStream()
  let d = door(() => Promise.resolve(new Response(stream)))
  let result = await resending(d.bound, request(), time)
  await time.advance(60_000)
  assertEquals(d.sent.length, 1)
  assertEquals(d.sent[0].signal.aborted, false)
  assertEquals(result.body, stream)
  await stream.cancel()
})

test('a slow second read is left running rather than resent again', async () => {
  let time = clock(), first = Promise.withResolvers<Response>()
  let final = Promise.withResolvers<Response>()
  let d = door(() => first.promise, () => final.promise)
  let result = resending(d.bound, request('HEAD'), time)
  await time.advance(5000)
  await time.advance(55_000)
  assertEquals(d.sent.length, 2)
  final.resolve(new Response(null, { status: 503 }))
  assertEquals((await result).status, 503)
  first.reject(new DOMException('aborted', 'AbortError'))
})

test('writes and upgrades keep one send even when unanswered', async () => {
  for (let req of [request('POST'), request('GET', { upgrade: 'websocket' })]) {
    let time = clock(), held = Promise.withResolvers<Response>()
    let d = door(() => held.promise)
    let result = resending(d.bound, req, time)
    await time.advance(60_000)
    assertEquals(d.sent.length, 1)
    assertEquals(d.sent[0], req)
    held.resolve(await answer())
    assertEquals((await result).status, 401)
  }
})

test('a thrown service failure and an answered error propagate', async () => {
  let time = clock()
  let broken = door(() => Promise.reject(new Error('broken')))
  await assertRejects(
    () => resending(broken.bound, request(), time),
    Error,
    'broken',
  )
  await time.advance(60_000)
  assertEquals(broken.sent.length, 1)
  let failed = door(() => Promise.resolve(new Response(null, { status: 500 })))
  assertEquals((await resending(failed.bound, request(), time)).status, 500)
  await time.advance(60_000)
  assertEquals(failed.sent.length, 1)
})

test('a canceled caller starts no resend', async () => {
  let time = clock(), stop = new AbortController()
  let d = door(() => Promise.reject(stop.signal.reason))
  stop.abort()
  await assertRejects(() =>
    resending(d.bound, new Request(request(), { signal: stop.signal }), time)
  )
  await time.advance(60_000)
  assertEquals(d.sent.length, 1)
})

test('a budgeted hop and its resend say how long the caller still waits', async () => {
  let time = clock(), lost = Promise.withResolvers<Response>()
  let d = door(() => lost.promise, answer)
  let hop = budgeted(d.bound, time.now() + 55_000, time)
  let result = resending(
    hop,
    request('GET', { [TIME_LEFT]: '1' }),
    time,
    15_000,
  )
  await time.advance(15_000)
  assertEquals((await result).status, 401)
  assertEquals(d.sent.map((r) => r.headers.get(TIME_LEFT)), ['55000', '40000'])
  assertEquals(d.sent[0].signal.aborted, true)
  lost.resolve(new Response(null))
})

// The runtime's refusal of a call made inside it, naming only a reference.
let refusal = () => new Error('internal error; reference = jotmorsa6pc6fm1')

// A clock whose pauses are recorded, and which moves on by each one, as a
// retry's wait does.
let paced = () => {
  let time = clock(), paused: number[] = []
  return {
    time,
    paused,
    clock: {
      ...time,
      pause: (ms: number) => {
        paused.push(ms)
        return time.advance(ms)
      },
    },
  }
}

test('a read refused twice is sent until one answers', async () => {
  let { time, paused, clock: pacing } = paced()
  let sent = 0, reported: Error[] = []
  let send = () => {
    sent++
    return sent <= 2
      ? Promise.reject(refusal())
      : Promise.resolve(new Response('icon'))
  }
  let served = await retrying(
    send,
    request(),
    pacing,
    time.now() + 60_000,
    (e) => reported.push(e),
  )
  assertEquals(await served.text(), 'icon')
  assertEquals([sent, paused.length, reported.length], [3, 2, 2])
  // Each pause falls between half and all of its backoff step (`jittered`).
  assert(paused[0] >= 50 && paused[0] < 100)
  assert(paused[1] >= 250 && paused[1] < 500)
})

test('a read with no room for another pause answers its refusal', async () => {
  let { time, paused, clock: pacing } = paced()
  let sent = 0, reported: Error[] = []
  let refused = refusal()
  let send = () => {
    sent++
    return Promise.reject(refused)
  }
  let failed = await retrying(
    send,
    request(),
    pacing,
    time.now() + 50,
    (e) => reported.push(e),
  ).then(() => null, (e: unknown) => e)
  assertEquals(failed, refused)
  assertEquals([sent, paused.length, reported.length], [1, 0, 0])
})

test('a write refused by the runtime is sent once and thrown to its caller', async () => {
  let { time, paused, clock: pacing } = paced()
  let sent = 0, reported: Error[] = []
  let refused = refusal()
  let send = () => {
    sent++
    return Promise.reject(refused)
  }
  let failed = await retrying(
    send,
    request('POST'),
    pacing,
    time.now() + 60_000,
    (e) => reported.push(e),
  ).then(() => null, (e: unknown) => e)
  assertEquals(failed, refused)
  assertEquals([sent, paused.length, reported.length], [1, 0, 0])
})

test('a hedged read that fails both times throws its first error', async () => {
  let time = clock()
  let fails: ((e: Error) => void)[] = []
  let door = {
    fetch: () => new Promise<Response>((_, reject) => fails.push(reject)),
  }
  let answer = hedged(door, new Request('https://k/'), 2_000, time)
  let refused = assertRejects(() => answer, Error, 'first')
  await time.advance(2_000)
  await time.advance(0)
  assertEquals(fails.length, 2)
  fails[1](Error('second'))
  fails[0](Error('first'))
  await refused
})
