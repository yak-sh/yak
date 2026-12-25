// How a refusal reaches the caller. Every endpoint in this package answers a
// thrown error the same way: the error's own name, its message, and whatever
// fields it carries, as JSON — so a client reads the same shape `apply()`
// threw, not a prose translation of it. A stale precondition still reports
// which property moved and what the graph holds now; a refused property still
// names itself, and a write that did not fit the vocabulary says
// `misfit: true` (@yaks/graph `Misfit`).
//
// The HTTP status is @yaks/tools' `statusOf`: a `CallError`'s by its code, and
// any other error's by its `name`, in @yaks/graph's `status`, the one table
// every door reads to tell a caller's refusal from a defect, which any
// package's error joins by setting its own `name`.

import { filled, used } from '@yaks/fp/fills'
import { stringify } from '@yaks/vocab/wire'
import { type Stale, STATUS } from '@yaks/graph/errors'
import { statusOf } from '@yaks/tools/errors'
import { FILED } from './headers.ts'

/** A refusal, as a client reads it: the error's name, its message, and any
 * fields the error carried (a {@link https://jsr.io/@yaks/graph | Stale}
 * precondition's `eid`, `comp`, `prop` and `current`, say). */
export type Refusal = {
  /** the error's name — `Refused`, `Stale`, `Unsupported`, `Unknown`,
   * `Unauthorized`, `Denied` */
  error: string
  /** what was wrong, in the error's own words */
  message: string
  /** whatever else the error carried */
  [detail: string]: unknown
}

/** A graph precondition conflict carries the value the caller can retry on. */
export let staleRefusal = (
  code: number,
  body: unknown,
): body is Refusal & Pick<Stale, 'eid' | 'comp' | 'prop' | 'current'> =>
  code == STATUS.Stale && (body as Partial<Refusal> | null)?.error == 'Stale'

/** The request could not be authenticated. Throw this from an
 * {@link https://jsr.io/@yaks/api/doc/~/Authenticate | Authenticate} to answer
 * a request with a 401. */
export class Unauthorized extends Error {
  /** @param message what the caller is missing (default: `not authenticated`) */
  constructor(message = 'not authenticated') {
    super(message)
    this.name = 'Unauthorized'
  }
}

// What was thrown, as an error: a refusal another door answered, relayed as
// it was said, is the error it names, with what else it carried.
let errorOf = (err: unknown): Error => {
  if (err instanceof Error) return err
  if (
    err && typeof err == 'object' &&
    typeof (err as Refusal).error == 'string' &&
    typeof (err as Refusal).message == 'string'
  ) {
    let { error, message, ...rest } = err as Refusal
    return Object.assign(new Error(message), rest, { name: error })
  }
  return new Error(String(err))
}

/** An error as the body a client reads: its name as `error`, its message, and
 * every other field it carries. A refusal relayed from another door is said
 * as that door said it. */
export let refusal = (err: unknown): Refusal => {
  let e = errorOf(err)
  let out: Refusal = { error: e.name, message: e.message }
  for (let [k, v] of Object.entries(e)) {
    if (k != 'name' && k != 'message' && k != 'stack') out[k] = v
  }
  return out
}

/** What a host adds to the failures a door of its reports (`{store: 'x'}`):
 * the door's own words for where they happened, beside `where`. */
export type Tags = Record<string, string>

/** A host's reporter ({@link faults}): a failure, where it was caught, and
 * the tags the door that caught it was given (none: `{}`). */
export type Reporter = (err: unknown, where: string, tags: Tags) => void

// Where a server failure goes: the reporter its host installed last, else the
// console, so a failure met before any host installs one is still said.
let reporters: Reporter[] = []
let said = (err: unknown, where: string) =>
  console.error(`${where} failed —`, err)

/** Report every server failure this package catches to `report`, with where
 * it was caught and its door's tags: the host's own reporter, which tells its
 * tracker. A failure answered to its caller and one with no caller at all (a
 * socket's message, a subscription's refresh, a page body that did not build)
 * go the same way. The newest installed is the one told; the function
 * returned removes it. */
export let faults = (report: Reporter): () => void => {
  reporters.push(filled(report))
  return () => {
    let at = reporters.lastIndexOf(report)
    if (at >= 0) reporters.splice(at, 1)
  }
}

/** The header on an answer whose failure was reported where it was caught:
 * a caller that relays the answer files it no second time. */
export { FILED }

/** Whether a host's reporter hears this package's failures ({@link faults}). */
export let reporting = (): boolean => !!used(reporters.at(-1))

/** A server failure, reported with where it happened and its door's tags to
 * the host's reporter ({@link faults}), or said on the console while none is
 * installed; a refusal (below 500) is the caller's and says nothing. A
 * refusal relayed from another door is judged and reported as the error it
 * names. */
export let fault = (err: unknown, where: string, tags: Tags = {}): void => {
  if (!(err instanceof Error)) err = errorOf(err)
  if (statusOf(err) < 500) return
  let report = used(reporters.at(-1)) ?? said
  try {
    report(err, where, tags)
  } catch (why) {
    said(err, where)
    said(why, `reporting ${where}`)
  }
}

// The requests a watch is answering (./request.ts `served`), each with the
// failure `refuse` answered it with: the watch reports that failure once, with
// its request. A failure answered where nothing watches is reported here.
let watched = new WeakMap<Request, unknown>()
export let watch = (request: Request): void =>
  void watched.set(request, undefined)
export let cause = (request: Request): unknown => watched.get(request)

/** A JSON response. */
export let json = (body: unknown, code = 200): Response =>
  new Response(stringify(body), {
    status: code,
    headers: { 'content-type': 'application/json' },
  })

/** The seconds an error asks its caller to wait (`retry.after`, in
 * milliseconds, as @yaks/effects reads it), for an answer's `retry-after`. */
export let waits = (err: unknown): number | null => {
  let after = (err as { retry?: { after?: unknown } } | null)?.retry?.after
  return typeof after == 'number' && after > 0 ? Math.ceil(after / 1000) : null
}

/** A thrown error as its response: the refusal body, at its HTTP status, with
 * a `retry-after` when the error asks for a wait (`retry.after`). A
 * server failure is reported once: by the watch the request is answered under
 * (`served`), with its request, or else here ({@link fault}), with the method
 * and path when a request is supplied, never the query string, headers or
 * body, and the `tags` of the door that answered it, and its answer says so
 * ({@link FILED}) while a host's reporter hears it. An expected client
 * refusal is not reported at all. */
export let refuse = (
  err: unknown,
  request?: Request,
  tags?: Tags,
): Response => {
  let code = statusOf(err)
  let answer = json(refusal(err), code)
  let wait = waits(err)
  if (wait != null) answer.headers.set('retry-after', String(wait))
  if (request && watched.has(request)) {
    if (code >= 500) watched.set(request, err)
  } else {
    fault(
      err,
      request
        ? `${request.method} ${new URL(request.url).pathname}`
        : 'request',
      tags,
    )
    if (code >= 500 && reporting()) answer.headers.set(FILED, '1')
  }
  return answer
}
