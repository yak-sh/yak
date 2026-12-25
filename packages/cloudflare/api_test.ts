// How many times the account API's fetch sends a call that Cloudflare answers
// with one status each time, or drops (`null`), and what the caller gets.
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import type { Observation } from '@yaks/outside'
import { answered, resent, Unavailable } from './api.ts'

type Call = [string, number | null, boolean?, string?, boolean?]

let sends = async ([method, status, idempotent, after, patient]: Call) => {
  let n = 0
  let pauses: number[] = []
  let wait = (ms: number) => {
    pauses.push(ms)
    return Promise.resolve()
  }
  let was = globalThis.fetch
  globalThis.fetch = (() => {
    n++
    return status == null
      ? Promise.reject(new TypeError('Network connection lost.'))
      : Promise.resolve(
        new Response(null, {
          status,
          headers: after == null ? {} : { 'retry-after': after },
        }),
      )
  }) as typeof fetch
  try {
    let got = await resent(
      'https://api.cloudflare.test/x',
      { method },
      { ...idempotent == null ? {} : { idempotent }, patient },
      wait,
    ).then((r) => r.status, (e: Error) => e.name)
    return [n, got, pauses]
  } finally {
    globalThis.fetch = was
  }
}

test("Cloudflare's own failures are sent again; a refusal once, a 429 after the wait it names, and a POST or a PATCH unless it only reads", async () => {
  let all = [500, 2_000, 6_000, 6_000]
  let calls: [Call, [number, number | string, number[]]][] = [
    [['GET', 500], [5, 500, all]],
    [['PUT', 503], [5, 503, all]],
    [['GET', null], [5, 'Unavailable', all]],
    [['GET', 200], [1, 200, []]],
    [['GET', 404], [1, 404, []]],
    [['PUT', 400], [1, 400, []]],
    [['DELETE', 403], [1, 403, []]],
    [['POST', 500], [1, 500, []]],
    [['PATCH', null], [1, 'Unavailable', []]],
    // A slower pace: sent again after the wait it names, and not at all
    // without one or past the longest pause.
    [['DELETE', 429, undefined, '1'], [4, 429, [1_000, 1_000, 1_000]]],
    [['DELETE', 429], [1, 429, []]],
    [['GET', 429, undefined, '300'], [1, 429, []]],
    // A query that only reads, as an analytics read is.
    [['POST', 500, true], [5, 500, all]],
    [['POST', null, true], [5, 'Unavailable', all]],
    [['POST', 403, true], [1, 403, []]],
    [['POST', 429, true], [1, 429, []]],
    // A deploy door waits out the five minutes Cloudflare blocks a token
    // that went over the limit, which names no wait or a long one.
    [['GET', 429, undefined, undefined, true], [5, 429, [
      30_000,
      60_000,
      120_000,
      180_000,
    ]]],
    [['GET', 429, undefined, '300', true], [2, 429, [300_000]]],
    [['PUT', 429, undefined, '1', true], [5, 429, Array(4).fill(1_000)]],
    [['POST', 429, undefined, undefined, true], [1, 429, []]],
  ]
  let got = []
  for (let [call] of calls) got.push(await sends(call))
  assertEquals(got, calls.map(([, want]) => want))
})

test('a replayable archive PUT recovers after the first four Cloudflare replies fail', async () => {
  let was = globalThis.fetch
  let bytes = new Blob(['module'])
  let sent: BodyInit[] = []
  globalThis.fetch = (_url, init) => {
    sent.push(init!.body!)
    return Promise.resolve(
      sent.length <= 4
        ? Response.json({
          success: false,
          errors: [{
            message: 'We encountered an internal error. Please try again.',
          }],
        }, { status: 500 })
        : Response.json({ success: true, result: 'stored' }),
    )
  }
  try {
    let response = await resent(
      'https://api.cloudflare.test/archive',
      { method: 'PUT', body: bytes },
      {},
      () => Promise.resolve(),
    )
    assertEquals(await answered(response), 'stored')
    assertEquals(sent, Array(5).fill(bytes))
  } finally {
    globalThis.fetch = was
  }
})

test('a send left unanswered past its timeout is sent again, as a dropped connection is', async () => {
  let was = globalThis.fetch
  let sends = 0
  // The first two sends never answer; each ends only when its signal does.
  globalThis.fetch = (_url, init) => {
    sends++
    if (sends > 2) return Promise.resolve(Response.json({ success: true }))
    return new Promise((_, reject) =>
      init!.signal!.addEventListener(
        'abort',
        () => reject(init!.signal!.reason),
      )
    )
  }
  try {
    let quick = () => Promise.resolve()
    let got = await resent('https://api.cloudflare.test/x', {}, {
      timeout: 1,
    }, quick)
    assertEquals([sends, got.status], [3, 200])
    sends = -10
    let failed = await resent('https://api.cloudflare.test/x', {}, {
      timeout: 1,
    }, quick).catch((e: Error) => e.name)
    assertEquals([sends, failed], [-5, 'Unavailable'])
  } finally {
    globalThis.fetch = was
  }
})

test('each failed send is counted under its operation, and the error it ends in is not counted again', async () => {
  let url =
    'https://api.cloudflare.com/client/v4/accounts/secret-account/d1/database/d/query'
  let run = async (statuses: number[], observed = true) => {
    let seen: Observation[] = []
    let error = await resent(url, {}, {
      fetch: () =>
        Promise.resolve(
          Response.json({ success: true, result: 1 }, {
            status: statuses.shift(),
          }),
        ),
      observe: observed ? (event) => void seen.push(event) : undefined,
    }, () => Promise.resolve()).then(answered).then(() => null, (e) => e)
    return { seen, error }
  }
  let hiccup = await run([500, 200])
  assertEquals(hiccup.error, null)
  assertEquals(hiccup.seen.map((e) => [e.kind, e.operation]), [
    ['attempt-failed', 'GET d1'],
    ['answered', 'GET d1'],
  ])
  assertEquals(JSON.stringify(hiccup.seen).includes('secret-account'), false)
  let lasting = await run(Array(5).fill(503))
  assertEquals(lasting.seen.length, 5)
  assertEquals([lasting.error instanceof Unavailable, lasting.error.counted], [
    true,
    true,
  ])
  assertEquals((await run(Array(5).fill(503), false)).error.counted, false)
  // A refusal is an answer: the service is up, and the error is reported.
  let refused = await run([403])
  assertEquals(refused.seen.map((e) => e.kind), ['answered'])
  assertEquals(refused.error instanceof Unavailable, false)
})
