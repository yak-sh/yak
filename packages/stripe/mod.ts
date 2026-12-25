// One call to Stripe, over fetch: the whole Stripe client. It reads no
// environment; whoever calls it lends the key, the clock its retries wait on,
// and the observer told how Stripe fares (@yaks/outside).
//
// No SDK: the whole surface used is a few form-encoded POSTs and GETs, and an
// SDK would be a build step for less code than this.
import type { Clock } from '@yaks/fp'
import {
  AttemptFailure,
  call,
  CallFailed,
  type Observe,
  type Operation,
} from '@yaks/outside'

let API = 'https://api.stripe.com'

// Stripe's form encoding: nested keys are `a[b][c]`, and everything is a
// string. Undefined and null are left out rather than sent empty — an empty
// `customer` is not the same ask as no customer at all.
export let form = (
  fields: Record<string, unknown>,
  prefix = '',
): [string, string][] => {
  let out: [string, string][] = []
  for (let [k, v] of Object.entries(fields)) {
    let at = prefix ? `${prefix}[${k}]` : k
    if (v == null) continue
    if (typeof v == 'object') {
      out.push(...form(v as Record<string, unknown>, at))
    } else out.push([at, String(v)])
  }
  return out
}

// A Stripe error as the sentence it gave us. Its own `message` is written for
// a person to read, so it is the one worth keeping; the code is what a log
// needs and rides beside it, and what a caller tells one refusal from another
// by (`code`). One an observer already heard of, as a 500 on every try, is
// `counted` and named as @yaks/outside names it, so it is not reported again.
export class StripeError extends Error {
  code?: string
  counted: boolean
  constructor(body: unknown, status: number, cause?: CallFailed) {
    let said = body as {
      error?: string | { message?: string; code?: string }
      error_description?: string
    }
    // Connect's OAuth endpoints say it the OAuth way: the code in `error`,
    // the sentence beside it.
    let e = typeof said?.error == 'string'
      ? { code: said.error, message: said.error_description }
      : said?.error
    super(
      e?.message
        ? `stripe: ${e.message}${e.code ? ` (${e.code})` : ''}`
        : `stripe: HTTP ${status}`,
      { cause },
    )
    this.code = e?.code
    this.counted = !!cause?.counted
    if (this.counted) this.name = 'Unanswered'
  }
}

/** The least Stripe charges in a currency, in its smallest unit; 0 where
 * none is known here. */
export let minimum = (currency: string): number =>
  currency.toUpperCase() == 'USD' ? 50 : 0

/** The id of an object Stripe names by id or expanded whole. */
export let idOf = (
  v: string | { id?: string } | null | undefined,
): string => typeof v == 'string' ? v : v?.id ?? ''

/** What Stripe holds at `path`, on account `on` where one is named; null
 * where it holds nothing by that name, which Stripe says as a refusal. */
export let found = (
  at: Keyed,
  path: string,
  on?: string,
): Promise<Record<string, unknown> | null> =>
  ask(at, path, undefined, on).catch((e) => {
    if (e instanceof StripeError && e.code == 'resource_missing') return null
    throw e
  })

/** Rows from a Stripe list, including every page. */
export let list = async function* <T extends { id: string }>(
  at: Keyed,
  path: string,
  fields: Record<string, string>,
  on?: string,
): AsyncGenerator<T> {
  let next: string | undefined
  do {
    let query = new URLSearchParams({
      ...fields,
      limit: '100',
      ...next ? { starting_after: next } : {},
    })
    let page = await ask(at, `${path}?${query}`, undefined, on) as {
      data: T[]
      has_more: boolean
    }
    for (let row of page.data) yield row
    next = page.has_more ? page.data.at(-1)?.id : undefined
  } while (next)
}

// One call. A GET has no body; a POST is form-encoded, which is the only shape
// Stripe's v1 API takes. `path` is on the API's host unless it names another
// of Stripe's own, as Connect's OAuth endpoints do (connect.stripe.com).
//
// `on` is a connected account: the platform key acting on somebody
// else's account, which Stripe reads off the `Stripe-Account` header and
// nothing else — the same key, the same path, a different merchant. It is one
// header rather than a second client because it is one header: a direct charge
// differs from our own only in whose books it lands on.
//
// A call that did not get through (the connection lost, a 429 or a 5xx, or
// Stripe saying another request held the object, `Stripe-Should-Retry: true`)
// is asked again unless Stripe says not to, as Stripe's own libraries do. A
// write is asked again under one `Idempotency-Key`, so asked twice it is one
// write. {@link TRIES} times in all, a half second and then a second apart on
// the lent clock: a person is waiting on the answer. The key is the API's:
// Connect's OAuth endpoints take none, and revoke what a code gave when it is
// traded twice, so a write there goes once.
export let TRIES = 3

/** What a call is made with: the secret key, the clock retries wait on, who
 * hears how Stripe fares, and the `fetch` it leaves by, the runtime's own by
 * default. */
export type Keyed = {
  key?: string
  clock?: Clock
  observe?: Observe
  fetch?: typeof fetch
}

/** A call's name, the same whatever it asks about: what follows a plural in
 * Stripe's paths is an id, and is left out. */
/// operationOf('GET', '/v1/invoices/in_1/lines?limit=100') -> 'GET /v1/invoices/:id/lines'
/// operationOf('POST', '/v1/checkout/sessions/cs_1s/expire') -> 'POST /v1/checkout/sessions/:id/expire'
export let operationOf = (method: string, path: string): string =>
  `${method} ${
    new URL(path, API).pathname.split('/').reduce<string[]>(
      (at, part) => [...at, at.at(-1)?.endsWith('s') ? ':id' : part],
      [],
    ).join('/')
  }`

let told = (r: unknown) =>
  r instanceof Response ? r.headers.get('stripe-should-retry') : null
let passing = (r: Response) =>
  r.status == 429 || r.status >= 500 || told(r) == 'true'

// What every call shares. A try has as long as Stripe's libraries give one.
let POLICY = {
  service: 'stripe',
  attempts: TRIES,
  attemptTimeout: 80_000,
  transient: () => true,
  retryDelay: ({ response }, retry) =>
    told(response) == 'false' ? undefined : 500 * retry,
} satisfies Partial<Operation>

export let ask = async (
  at: Keyed,
  path: string,
  fields?: Record<string, unknown>,
  on?: string,
  method = fields ? 'POST' : 'GET',
  key?: string,
): Promise<Record<string, unknown>> => {
  if (!at.key) throw new Error('stripe: no key was lent')
  // Called bare: a Worker's fetch refuses `at` as its `this`.
  let send = at.fetch ?? fetch
  let url = new URL(path, API)
  let once = method == 'POST' && url.origin == API
    ? key ?? crypto.randomUUID()
    : undefined
  let body = fields ? new URLSearchParams(form(fields)).toString() : undefined
  let headers = {
    authorization: `Bearer ${at.key}`,
    ...(on ? { 'stripe-account': on } : {}),
    ...(once ? { 'idempotency-key': once } : {}),
    ...(body == null
      ? {}
      : { 'content-type': 'application/x-www-form-urlencoded' }),
  }
  let operation: Operation = {
    ...POLICY,
    name: operationOf(method, path),
    replay: method == 'GET'
      ? { kind: 'read' }
      : once
      ? { kind: 'idempotency', key: once, supported: true }
      : { kind: 'never' },
  }
  let said = (r: Response) => r.json().catch(() => null)
  try {
    let { r, out } = await call(operation, async (signal) => {
      let r = await send(url, { method, headers, body, signal })
      if (passing(r)) {
        throw new AttemptFailure({
          response: r,
          cancel: () => r.body?.cancel(),
        })
      }
      return { r, out: r.ok ? await r.json() : await said(r) }
    }, { clock: at.clock, observe: at.observe })
    if (!r.ok) throw new StripeError(out, r.status)
    return out as Record<string, unknown>
  } catch (e) {
    if (!(e instanceof CallFailed && e.raw instanceof Response)) throw e
    throw new StripeError(await said(e.raw), e.raw.status, e)
  }
}
