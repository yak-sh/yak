// How many round trips a request made, counted where they are made and read
// where the request ends. A stage that is slow because it waited once on a
// slow service and a stage that is slow because it waited forty times on a
// fast one look identical in a duration (timing.ts) — and the second is the
// bug we keep writing. The count is the half that tells them apart.
//
// The counter is ambient rather than threaded because a round trip is made
// three or four layers below whoever holds the request: door.ts builds every
// request to a store, objects.ts every call to a bucket, db.ts every statement,
// and none of the three is handed the request they belong to. AsyncLocalStorage
// is exactly the thing that carries a request's own context down through its
// awaits without a parameter on forty call sites; workerd offers it under
// `nodejs_compat` (wrangler.toml) and Deno under the same import.
//
// A hop made outside any `tallying` is simply not counted: nothing here
// throws, nothing is global, and nothing outlives the request that opened it.
//
// And the round trip not made twice: a read this request already made is
// answered again from what came back (`recall`), until the request writes to
// the store it read — which is counted here too, at the one door every write
// passes (door.ts), so a write by any caller is seen by every reader.
import { AsyncLocalStorage } from 'node:async_hooks'
import { unwatched, waiting } from './waits.ts'

/** Round trips by name, for one request. Names are fine-grained on purpose —
 * `r2.get` and `r2.put` are separate lines a test can assert — and `counts`
 * is what rolls them up for the header. */
export type Tally = Map<string, number>

let here = new AsyncLocalStorage<Tally>()

// What each request in flight has already read (`recall`), keyed by its tally
// and kept only while its `work` runs: a finished request's tally can stay
// ambient for whatever runs next (Deno's test runner does this), and a read
// made then is an ordinary read.
type Held = { fresh: boolean; answer: Promise<unknown> }
let reads = new WeakMap<Tally, Map<string, Held>>()

// When each tally began counting, for the stages it reaches (`reached`).
let begun = new WeakMap<Tally, number>()

/** Run `work` with `tally` as the ambient count for everything it awaits. */
export let tallying = <T>(tally: Tally, work: () => T): T =>
  here.run(tally, () => {
    if (!begun.has(tally)) begun.set(tally, Date.now())
    let held = new Map<string, Held>()
    reads.set(tally, held)
    let close = () => reads.get(tally) == held && reads.delete(tally)
    let out = work()
    if (!(out instanceof Promise)) return close(), out
    return out.finally(close) as T
  })

/** How long ago `tally` began counting, if it has. */
export let since = (tally: Tally): number | undefined => {
  let at = begun.get(tally)
  return at == null ? undefined : Date.now() - at
}

/** `value`, noting on this request's tally when it first reached `stage`, in
 * ms from its start (`at_<stage>`): the waits a tally sums overlap, so these
 * say which stage a slow request waited on. */
export let reached = <T>(stage: string, value: T): T => {
  let tally = here.getStore()
  let ms = tally && since(tally)
  if (tally && ms != null && !tally.has(`at_${stage}`)) {
    tally.set(`at_${stage}`, ms)
  }
  return value
}

/** Each of `handlers`, its every run counted and remembered as a request is
 * (`tallying`): what one run reads is asked once, until it writes there.
 * `begin` sees each run's own tally before the run starts. */
// deno-lint-ignore no-explicit-any
export let counted = <H extends Record<string, (...args: any[]) => unknown>>(
  handlers: H,
  begin: (tally: Tally) => void = () => {},
): H =>
  Object.fromEntries(
    Object.entries(handlers).map(([name, handler]) => [
      name,
      (...args: unknown[]) => {
        let tally: Tally = new Map()
        begin(tally)
        return tallying(tally, () => handler(...args))
      },
    ]),
  ) as H

/** The tally the work running now counts on, if any. */
export let ambient = (): Tally | undefined => here.getStore()

/** Run `work` outside any request's count. What a store does on its own
 * after answering (its effect pool) is no request's round trip, though it
 * starts inside one. A run with no tally, not `exit`: Deno's `exit` holds
 * only until the work's first await, and the request's count came back after
 * it. */
export let apart = <T>(work: () => T): T =>
  here.run(undefined as unknown as Tally, () => unwatched(work))

/** One round trip, named. A no-op wherever nobody is counting.
 *
 * `tally` names one outright, for a caller holding the map itself — a test
 * driving a seam with no request around it (versions_test.ts). Left out, the
 * ambient one is used, which is the whole point of this module. */
export let hop = (
  name: string,
  n = 1,
  tally: Tally | undefined = here.getStore(),
): void => {
  if (tally) tally.set(name, (tally.get(name) ?? 0) + n)
}

// A write may change values without moving the routes through a store. Keep
// that distinction in the request that sends it, not in a global flag while
// other calls (possibly writes to the same store) run alongside it.
let values = new AsyncLocalStorage<string>()

/** A write known by its caller not to change routes or permissions in `store`.
 * Its values still invalidate ordinary read memos. */
export let valuesOnly = <T>(store: string, work: () => T): T =>
  values.run(store, work)

/** A write to a store, counted when it is sent and again when it is answered,
 * so this request can tell a read made before it from one made after — and
 * from one made while it was in flight, which could have seen either
 * ({@link recall}). */
export let writing = <T>(store: string, send: () => Promise<T>): Promise<T> => {
  let tally = here.getStore()
  let routes = values.getStore() != store
  let mark = () => {
    hop(`wrote:${store}`, 1, tally)
    if (routes) hop(`routed:${store}`, 1, tally)
  }
  mark()
  return send().finally(mark)
}

/** This request's readings of `store` answer nothing more: its next asking
 * reads again, as after its own write. For a request waiting on another's
 * write (versions.ts `waiting`), which its first reading would otherwise
 * answer for as long as it waits. */
export let forget = (store: string): void => {
  hop(`wrote:${store}`)
  hop(`routed:${store}`)
}

// How many times this request has marked a write to `store` (`writing`).
let written = (store: string, tally: Tally) => tally.get(`wrote:${store}`) ?? 0

/** Where the request now stands in its writes to `store`: equal at two
 * moments when it wrote nothing there between them, so what it read at the
 * first still answers at the second. Nothing outside a request, where no
 * write is counted and nothing can be said. */
export let wrote = (store: string): number | undefined => {
  let tally = here.getStore()
  return tally && reads.has(tally) ? written(store, tally) : undefined
}

/** Where the request stands in writes that could change the store's routes
 * or permissions. Like {@link wrote}, unavailable outside a live request. */
export let routed = (store: string): number | undefined => {
  let tally = here.getStore()
  return tally && reads.has(tally)
    ? tally.get(`routed:${store}`) ?? 0
    : undefined
}

// Where this request keeps its reading of `store` at `key` since its last
// write there, and what it holds there; nothing outside a request.
let slot = (store: string, key: string) => {
  let tally = here.getStore()
  let held = tally && reads.get(tally)
  let at = tally && held
    ? `${store} ${written(store, tally)} ${key}`
    : undefined
  return { held, at, hit: at ? held?.get(at) : undefined }
}

/** A read of `store`, made once per request: asking the same `key` again is
 * answered from the first asking, until this request writes to that store
 * ({@link writing}), and then it is read again. A `fresh` asking is answered
 * only by a fresh reading, and any reading answers an ordinary one, so an
 * answer never goes back in time within the request. Outside any request it
 * is simply read. A read that fails is forgotten, so the next asking tries.
 * An optional decoder gives each caller its own value; decoding failures
 * forget the corresponding transport answer too. */
export function recall<T>(
  store: string,
  key: string,
  read: () => Promise<T>,
  fresh?: boolean,
): Promise<T>
export function recall<T, R>(
  store: string,
  key: string,
  read: () => Promise<T>,
  fresh: boolean,
  decode: (value: T) => R | Promise<R>,
): Promise<R>
export function recall<T, R>(
  store: string,
  key: string,
  read: () => Promise<T>,
  fresh = false,
  decode?: (value: T) => R | Promise<R>,
): Promise<T | R> {
  let { held, at, hit } = slot(store, key)
  let answer = hit && (hit.fresh || !fresh) ? hit.answer as Promise<T> : read()
  if (held && at) held.set(at, { fresh: hit?.fresh || fresh, answer })
  // Decode each caller's value without caching it. A bad body is a failed
  // read too, and must not poison the request's next asking.
  let result = decode ? answer.then(decode) : answer
  if (held && at) {
    result.catch(() => held.get(at)?.answer == answer && held.delete(at))
  }
  return result
}

/** What this request already asked of `store` at `key` and would answer an
 * asking with ({@link recall}), or nothing: for a narrower question that a
 * broader answer already in hand answers, rather than a trip of its own. */
export let holding = <T>(
  store: string,
  key: string,
  fresh = false,
): Promise<T> | undefined => {
  let { hit } = slot(store, key)
  return hit && (hit.fresh || !fresh) ? hit.answer as Promise<T> : undefined
}

/** The two numbers a request reports: store hops, and bucket operations —
 * every `r2.*` verb summed, since what matters to a caller is how many times
 * the bucket was asked, not which verb asked it. */
export let counts = (tally: Tally): { hops: number; r2: number } => {
  let r2 = 0
  for (let [name, n] of tally) if (name.startsWith('r2.')) r2 += n
  return { hops: tally.get('hops') ?? 0, r2 }
}

/** How long a request waited for its object to start, noted on its tally:
 * only a request that arrived before the start finished has anything to say. */
export let waited = (
  tally: Tally,
  waking: boolean,
  since: number,
  now: number,
): void => {
  if (waking) tally.set('wake', now - since)
}

/** A statement that read many rows: how many, and its shape. */
export type Heavy = [rows: number, shape: string]

// The heavy statements behind each request, in the order they were heard:
// its own, and those its stores' answers named (`heard`).
let heavies = new WeakMap<Tally, Heavy[]>()

// Fewer rows than this is no statement worth naming.
let HEAVY = 512

/** Note a statement that read `rows`, whose shape `shape` says, on this
 * request's tally when it read enough to be worth naming. */
export let heavy = (
  rows: number,
  shape: () => string,
  tally: Tally | undefined = here.getStore(),
): void => {
  if (!tally || rows < HEAVY) return
  let held = heavies.get(tally)
  if (!held) heavies.set(tally, held = [])
  if (held.length < 256) held.push([rows, shape()])
}

/** The heavy statements `tally` heard, the first `from` of them skipped. */
export let heaviest = (tally: Tally, from = 0): Heavy | undefined =>
  (heavies.get(tally) ?? []).slice(from)
    .reduce<Heavy | undefined>((a, b) => !a || b[0] > a[0] ? b : a, undefined)

/** How many heavy statements `tally` has heard. */
export let heavyCount = (tally: Tally): number =>
  heavies.get(tally)?.length ?? 0

/** The headers a store's answer carries about the work behind it. */
export let reported = (tally: Tally): Record<string, string> => {
  let { hops, r2 } = counts(tally)
  let header = (name: string) =>
    tally.has(name) ? { [`x-yak-${name}`]: String(tally.get(name)) } : {}
  let waits = [...tally].filter(([name]) => name.endsWith('_wait'))
  let most = heaviest(tally)
  return {
    ...most ? { [HEAVIEST]: `${most[0]} ${printable(most[1])}` } : {},
    'x-yak-hops': String(hops),
    'x-yak-stmts': String(tally.get('stmts') ?? 0),
    ...header('rows'),
    'x-yak-r2': String(r2),
    ...header('wake'),
    ...waits.length
      ? { [WAITS]: waits.map(([name, ms]) => `${name}=${ms}`).join(',') }
      : {},
  }
}

/** The header a store's answer names its heaviest statement in, `rows
 * shape`. */
export let HEAVIEST = 'x-yak-heaviest'

/** A shape a header can carry, in a list a comma or semicolon separates:
 * printable ASCII with neither, double quotes made single, and not all of
 * it. */
export let printable = (text: string): string =>
  text.replace(/[^\x20-\x7e]|[,;\\]/g, ' ').replaceAll('"', "'").slice(0, 400)

/** The header a store's answer names its waits in, `name=ms,…`. */
export let WAITS = 'x-yak-waits'

/** The header a store's answer says how long it held the request in, how long
 * before that a write of its own was last unconfirmed, and how long the
 * request waited from its send to the store taking it, once the store had
 * started: `held,since,gate`. `held` and `since` are on the store's clock; `gate`
 * is the caller's send stamp read against it (`outside`). An answer from a
 * store that predates `gate` has two fields, and reads as no gate. */
export let HELD = 'x-yak-held'

/** The part of a round trip the store did not hold: the way there and back,
 * the wait for the store to take the request, its answer held for a write's
 * confirmation, and the wait for a caller busy computing to take the answer. */
export let REACH = 'reach_wait'

/** A {@link REACH} during which a write of the store was unconfirmed, so that
 * write may have held it: the most it can have, never a measure of how much. */
export let REACH_CONFIRMING = 'reach_confirming_wait'

/** The part of the way there that a store's gate held the request for: from the
 * send to the store taking it, once it had started, including any queue behind
 * its writes that its input gate kept it in. The store reports it as `gate` in
 * {@link HELD}, and the caller takes it out of {@link REACH}. */
export let GATE = 'gate_wait'

/**
 * The waits of a round trip of `trip` ms the store did not hold, from what its
 * answer's {@link HELD} says. The caller's clock and the store's can stand a
 * second apart, since each stands still while its isolate computes, so no
 * stamp of one is read against the other: each length is measured on one.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(outside('20,5000', 100), { reach_wait: 80 })
 * // 60 ms of the way there was the store's gate, and the rest is reach.
 * assertEquals(outside('20,5000,60', 100), { gate_wait: 60, reach_wait: 20 })
 * // A write was confirmed 30 ms before the store took the request.
 * assertEquals(outside('20,30', 100), { reach_wait: 80, reach_confirming_wait: 80 })
 * assertEquals(outside('100,0', 100), {})
 * assertEquals(outside(null, 100), {})
 * ```
 */
export let outside = (
  header: string | null,
  trip: number,
): Record<string, number> => {
  let [held, since, gate] = (header ?? '').split(',').map(Number)
  let ms = trip - held
  if (!header || !(ms > 0)) return {}
  let queued = Math.min(ms, gate > 0 ? gate : 0)
  return {
    ...queued ? { [GATE]: queued } : {},
    ...ms > queued ? { [REACH]: ms - queued } : {},
    ...since < ms ? { [REACH_CONFIRMING]: ms } : {},
  }
}

/** How long a directory's answer, already made, waited for its serving copy
 * to confirm the revision it answers at, up to the copy's limit (LOWERED). */
export let LOWER = 'lower_wait'

// The waits a store names that are traced as spans where they are heard, so a
// turn part's stages say them (operator-timing.ts `waitedSince`): the others
// are already inside the round trip's own span.
let TRACED = new Set([GATE, REACH, REACH_CONFIRMING, LOWER])

/** The waits a store's answer names, onto this request's tally, and those of
 * the round trip begun at `from` that it did not hold (`outside`). The waits
 * outside the store and for its copy are traced too, with `what` it asked, as
 * begun with the trip, so a stretch of the request counts them only where it
 * counts the trip. */
export let heard = (headers: Headers, from: number, what?: string): void => {
  let tally = here.getStore()
  let waits = (headers.get(WAITS) ?? '').split(',').flatMap((said) => {
    let [name, ms] = said.split('=')
    return name.endsWith('_wait') && /^\d+$/.test(ms ?? '')
      ? [[name, Number(ms)] as const]
      : []
  })
  let beyond = Object.entries(outside(headers.get(HELD), Date.now() - from))
  for (let [name, ms] of [...waits, ...beyond]) {
    hop(name, ms, tally)
    if (TRACED.has(name)) trace(tally, name, from, what, ms)
  }
}

/** One wait of a traced request: its name, when it began and how long it
 * took, in ms from the request's start, and what it asked, where said. */
export type Span = [name: string, at: number, ms: number, what?: string]

// The waits of each request whose waits are traced (`traced`), in the order
// they ended.
let spans = new WeakMap<Tally, Span[]>()

/** Trace each wait `tally` makes from now on (`spansOf`): where the sum of a
 * stage's waits says how long it waited, these say on what, and which waits
 * overlapped. */
export let traced = (tally: Tally): void => void spans.set(tally, [])

/** Trace `tally`'s waits from now on, where they are not traced already: a
 * caller timing one stretch of a request keeps what the request traced. */
export let tracing = (tally: Tally): void => {
  if (!spans.has(tally)) traced(tally)
}

/** The waits a traced request made, as they ended. */
export let spansOf = (tally: Tally): Span[] => spans.get(tally) ?? []

/** Waiting on internal I/O, accumulated on this request's own tally, and
 * traced with `what` it asked where the request is (`traced`). */
export let elapsed = async <T>(
  name: string,
  work: () => Promise<T>,
  what?: string,
): Promise<T> => {
  let tally = here.getStore()
  let at = Date.now()
  try {
    return await waiting(name, work, what)
  } finally {
    hop(name, Date.now() - at, tally)
    trace(tally, name, at, what)
  }
}

/** `work`, traced as `name` where the request is (`traced`) but summed
 * nowhere: a stretch that is part of a wait already counted, such as reading
 * the body of an answer whose headers ended its round trip. */
export let spanned = async <T>(
  name: string,
  work: () => Promise<T>,
  what?: string,
): Promise<T> => {
  let tally = here.getStore()
  let at = Date.now()
  try {
    return await work()
  } finally {
    trace(tally, name, at, what)
  }
}

let trace = (
  tally: Tally | undefined,
  name: string,
  at: number,
  what = '',
  ms = Date.now() - at,
) => {
  let now = Date.now()
  let begun = tally && since(tally)
  if (tally && begun != null) {
    spans.get(tally)?.push([
      name,
      at - (now - begun),
      ms,
      what || undefined,
    ])
  }
}
