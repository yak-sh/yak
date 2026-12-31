/**
 * @yaks/api — an HTTP and WebSocket interface to a yaks graph, as a plain
 * request handler that runs in any JavaScript runtime.
 *
 * Given a {@link https://jsr.io/@yaks/graph | @yaks/graph} `Graph`, this
 * package serves the three endpoints a client needs and nothing more:
 *
 * - **`POST /apply`** — the request body is a JSON array of bundles, applied
 *   in one transaction; the response body is that array as applied.
 *   `?check=1` runs every phase and then rolls the transaction back, so a
 *   caller spreading one array over several graphs can ask each of them
 *   before any of them keeps it. `content-type: application/x-ndjson` is the
 *   same endpoint with one bundle per line, for an import too big to parse or
 *   commit whole ({@link pour}).
 * - **`GET /query?q=…`** (or `POST /query`) — a query string in, the bundles
 *   it selects out.
 * - **`/ws`** — subscriptions: a saved query whose result is pushed again
 *   whenever a committed transaction changes it.
 *
 * ```ts
 * import { api } from '@yaks/api'
 * // Deno.serve(api({ graph, authenticate }))
 * ```
 *
 * ## Attribution is decided here, not by the client
 * A client can put anything in the JSON it posts, including whose name is on
 * it. So every array that arrives has its `$actor` component replaced by the
 * identity {@link Authenticate} returned for that request. `authenticate`
 * runs on every request, and throwing {@link Unauthorized} from it answers
 * that request with a 401.
 *
 * ## Two callbacks the application supplies
 * {@link Authenticate} names the writer. {@link Upgrade} turns a request into
 * a WebSocket — the one step no web standard covers — and defaults to
 * {@link denoUpgrade}; on Cloudflare Workers you pass one built on
 * `WebSocketPair` (see the README). Everything else here is standard
 * `Request`, `Response` and `WebSocket`, so the same handler serves on Deno,
 * Node and a Worker.
 *
 * ## The WebSocket protocol
 * ```text
 * → { subscribe: "<query>" | true, id: "<id>" }   open (true = every commit)
 * → { unsubscribe: "<id>" }                       close
 * → { relay: Bundle[] }                           forward `sync: peers` values
 * ← { id, bundles: Bundle[], gone?: Eid[] }        the set, then every change
 * ← { id, relay: Bundle[] }                        peer values from a client
 * ← { id, refused: { error, message, … } }         the subscription was refused
 * ```
 * No durable write crosses the socket: bundles are applied with
 * `POST /apply`, and the socket is how every connected client learns about
 * them. A relayed value is the one exception: it is forwarded to the other
 * subscribers; components declaring `save` also keep periodic snapshots and
 * their last value on disconnect, as the authenticated writer.
 *
 * @module
 */

export {
  api,
  type Arrived,
  DOORS,
  type Filter,
  type Handler,
  type Offers,
  type Options,
  type Passing,
  type Route,
  routed,
  type Standing,
  type Told,
  whoDoor,
} from './route.ts'
export {
  asking,
  type Authenticate,
  type Caller,
  type Identify,
  signed,
  VIA,
} from './actor.ts'
export type { PeerWriter } from './save.ts'
export type { Timer } from './relay.ts'
export {
  type Applier,
  applier,
  type Applying,
  ask,
  CHUNK,
  type ListQuery,
  pour,
  poured,
  type Trusted,
  type WriteContext,
  writeOptions,
} from './doors.ts'
export { firstImport } from './import.ts'
export { published } from './publish.ts'
export { readBody, writeBytes, writeSize } from './body.ts'
export { applyBatches } from './batches.ts'
export { cutOf, finishes, reads, within } from './requests.ts'
export {
  fault,
  faults,
  FILED,
  json,
  type Refusal,
  refusal,
  refuse,
  type Reporter,
  type Tags,
  Unauthorized,
  waits,
} from './refuse.ts'
export {
  type Ask,
  type Frame,
  type Listening,
  type Opening,
  type RecoverableListening,
  type Revision,
  type Sink,
  type Subs,
  subscriptions,
} from './subs.ts'
export {
  attach,
  BEHIND,
  clockReply,
  decode,
  type Incoming,
  PATIENCE,
  queue,
  receive,
  sink,
  type Socket,
  type Upgrade,
} from './socket.ts'
export {
  agent,
  type Answered,
  type Report,
  requested,
  served,
  type Watch,
} from './request.ts'
export { timed } from './timing.ts'
export {
  type Addr,
  denoListen,
  denoUpgrade,
  type Listen,
  type Listener,
  rebuild,
} from './deno.ts'
