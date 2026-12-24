// Who is writing. A client can put anything in the JSON it posts — including
// whose name is on it — so the request handler is the only place that can
// know. Every array of bundles that arrives here has its `$actor` component
// discarded and replaced by the identity the application's `authenticate`
// returned for this request. A client that sends `$actor: { by: 'someone
// else' }` is not refused; it is simply overwritten, because there is nothing
// to argue about: the graph stamps what reached it, and what reaches it is
// what this handler decided.
//
// An unauthenticated request writes with no actor at all — the bundles are
// stored unattributed rather than attributed to a guess. An application that
// would rather refuse throws `Unauthorized` from its `authenticate`.

import type { Actor } from '@yaks/graph'

/**
 * How the application names the writer of a request: the actor making it, or
 * `null` for nobody. Throwing
 * {@link https://jsr.io/@yaks/api/doc/~/Unauthorized | Unauthorized} answers
 * the request with a 401.
 *
 * An actor is the pair a write is stamped with — `by` the identity it acts
 * for, and `via` whatever it came through: a session, a connector, or the
 * server itself. An application that knows only the identity returns only
 * `by`.
 *
 * It runs on every request the handler answers — a read, a write and a
 * WebSocket upgrade alike — so an application that restricts reads restricts
 * them here. A door that has already read the request's body hands what it
 * said as `message` (the MCP door's JSON-RPC message), so the caller a body
 * names is answered without reading it twice.
 *
 * ```ts
 * declare let memberOf: (key: string) => string
 *
 * let authenticate = (request: Request) => {
 *   let key = request.headers.get('authorization')
 *   return key ? { by: memberOf(key) } : null
 * }
 * ```
 */
export type Authenticate = (
  request: Request,
  message?: unknown,
) => Actor | null | Promise<Actor | null>

/** What names a caller: the headers it came with. A `Request` is one, and so
 * is a command line, which has no request to build. */
export type Caller = { headers: Pick<Headers, 'get'> }

/** An {@link Authenticate} that reads only headers, so it can name a caller
 * that made no request. */
export type Identify = (
  caller: Caller,
  message?: unknown,
) => Actor | null | Promise<Actor | null>

// The bundles signed by this handler: every bundle's `$actor` replaced by
// this writer, or removed when there is none. What a client sent is never
// kept. It is defined in @yaks/graph beside `land` — signing a write is a
// fact about a graph, not about HTTP — and re-exported here, where `/apply`
// reaches for it.
export { signed } from '@yaks/graph/provenance'

/** The header a request names the run behind it in: the fleet's own name
 * for the instrument behind a write, never a credential. */
export let VIA = 'x-via'

/**
 * Callers named by another graph's door: a request naming a run in `x-via` is
 * whoever the door at `url` says it is (its `GET /who`, read for its `by` and
 * `via` alone), so a graph that keeps no sessions of its own, such as the
 * box's tracker, signs a session's writes as the graph that keeps them does.
 * A request naming none is nobody here.
 *
 * ```ts
 * import { api, asking } from '@yaks/api'
 * import { graph } from '@yaks/graph'
 * import { ram } from '@yaks/ram'
 * import { loadVocab } from '@yaks/vocab'
 * import { assertEquals } from '@std/assert'
 *
 * const vocab = loadVocab({ $defs: {} })
 * const box = api({
 *   graph: graph({ vocab, storage: ram(vocab) }),
 *   authenticate: (r) => ({ by: 'agent', via: r.headers.get('x-via')! }),
 * })
 * const who = asking('http://box.test', async (url, init) =>
 *   box(new Request(url, init)))
 * const request = new Request('http://tracker.test/apply', {
 *   headers: { 'x-via': 'run' },
 * })
 * assertEquals(await who(request), { by: 'agent', via: 'run' })
 * assertEquals(await who(new Request('http://tracker.test/apply')), null)
 * ```
 */
export let asking = (url: string, go: typeof fetch = fetch): Identify => {
  let at = `${url.replace(/\/$/, '')}/who`
  return async (request) => {
    let via = request.headers.get(VIA)
    if (!via) return null
    let response = await go(at, { headers: { [VIA]: via } })
    if (!response.ok) {
      await response.body?.cancel()
      throw new Error(`${at} answered ${response.status}`)
    }
    // The door may say more of its caller than who they are (route.ts
    // `Standing`); only who they are signs a write here.
    let said = await response.json() as Actor | null
    return said?.by || said?.via
      ? {
        ...said.by ? { by: said.by } : {},
        ...said.via ? { via: said.via } : {},
      }
      : null
  }
}
