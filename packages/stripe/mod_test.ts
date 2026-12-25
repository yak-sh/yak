// The Stripe client (mod.ts): what goes on the wire, and a call asked
// again when it did not get through, against a Stripe lent as `fetch`.
import { type Clock, clock, test } from '@yaks/testing'
import { assert, assertEquals, assertRejects } from '@std/assert'
import { CallFailed, type Observation } from '@yaks/outside'
import { ask, form, StripeError } from './mod.ts'

// --- what goes on the wire to Stripe -------------------------------------

test('form encoding nests the way Stripe reads it', () => {
  assertEquals(
    form({
      mode: 'subscription',
      line_items: { 0: { price: 'price_1', quantity: 1 } },
      managed_payments: { enabled: true },
      metadata: { space: 'e1' },
      customer: null,
    }),
    [
      ['mode', 'subscription'],
      ['line_items[0][price]', 'price_1'],
      ['line_items[0][quantity]', '1'],
      ['managed_payments[enabled]', 'true'],
      ['metadata[space]', 'e1'],
    ],
  )
})

// --- one call, asked again when it did not get through --------------------

// Stripe as the answers it gives, one per call: a Response, or an Error the
// connection threw. `heard` is the headers each call carried.
let stripe = (...answers: (Response | Error)[]) => {
  let heard: Headers[] = []
  // As a Worker's fetch does, refuse a call that hands it a `this`.
  let fetch = function (this: unknown, _url: unknown, init?: RequestInit) {
    if (this !== undefined) throw new TypeError('Illegal invocation')
    heard.push(new Headers(init?.headers))
    let a = answers.shift()!
    return a instanceof Error ? Promise.reject(a) : Promise.resolve(a)
  } as typeof globalThis.fetch
  return { heard, at: { key: 'sk_test_1', fetch } }
}
let made = () => Response.json({ id: 'cus_1' })
let held = () =>
  Response.json({ error: { message: 'held' } }, {
    status: 409,
    headers: { 'stripe-should-retry': 'true' },
  })
let lost = () => new TypeError('Network connection lost.')

// `p`, with its clock moved on a second at a time until it settles, however
// many waits it takes on the way.
let settled = async <T>(time: Clock, p: Promise<T>) => {
  let done = false
  p.then(() => done = true, () => done = true)
  while (!done) await time.advance(1000)
  return p
}

test('a write that did not get through is asked again, as one write', async () => {
  for (let first of [lost(), held()]) {
    let time = clock()
    let s = stripe(first, made())
    let out = ask({ ...s.at, clock: time }, '/v1/customers', {
      email: 'ana@books.example',
    })
    assertEquals(await settled(time, out), { id: 'cus_1' })
    assertEquals(s.heard.length, 2)
    let [a, b] = s.heard.map((h) => h.get('idempotency-key'))
    assert(a && a == b, 'one idempotency key for both tries')
  }
})

test('a refusal is said once, and a call never answered fails', async () => {
  {
    let s = stripe(
      Response.json({ error: { message: 'No such customer' } }, {
        status: 400,
      }),
    )
    await assertRejects(() => ask(s.at, '/v1/customers/cus_x'), 'No such')
    assertEquals(s.heard.length, 1)
  }
  let time = clock()
  let s = stripe(lost(), lost(), lost(), lost())
  await assertRejects(
    () => settled(time, ask({ ...s.at, clock: time }, '/v1/customers/cus_1')),
    CallFailed,
    'stripe failed GET /v1/customers/:id',
  )
  assertEquals(s.heard.length, 3)
})

let down = (retry?: string) =>
  Response.json({ error: { message: 'down' } }, {
    status: 500,
    headers: retry ? { 'stripe-should-retry': retry } : {},
  })

test('a charge Stripe keeps failing is sent three times under its one key, and counted', async () => {
  let time = clock(), told: Observation[] = []
  let s = stripe(down(), down(), down(), down())
  let error = await assertRejects(
    () =>
      settled(
        time,
        ask(
          { ...s.at, clock: time, observe: (event) => void told.push(event) },
          '/v1/refunds',
          { amount: 100 },
          undefined,
          'POST',
          'refund-1',
        ),
      ),
    StripeError,
    'stripe: down',
  )
  assertEquals(
    s.heard.map((h) => h.get('idempotency-key')),
    ['refund-1', 'refund-1', 'refund-1'],
  )
  assertEquals([error.counted, error.name], [true, 'Unanswered'])
  assertEquals(told.map((event) => [event.kind, event.operation]), [
    ['attempt-failed', 'POST /v1/refunds'],
    ['attempt-failed', 'POST /v1/refunds'],
    ['attempt-failed', 'POST /v1/refunds'],
  ])
})

test('a call Stripe says not to retry is sent once', async () => {
  let s = stripe(down('false'), made())
  await assertRejects(
    () => ask(s.at, '/v1/customers', { email: 'ana@books.example' }),
    StripeError,
    'stripe: down',
  )
  assertEquals(s.heard.length, 1)
})

test('a write that takes no idempotency key is sent once', async () => {
  for (let first of [lost(), down()]) {
    let s = stripe(first, made())
    await assertRejects(() =>
      ask(s.at, 'https://connect.stripe.com/oauth/token', { code: 'ac_1' })
    )
    assertEquals(s.heard.map((h) => h.get('idempotency-key')), [null])
  }
})
