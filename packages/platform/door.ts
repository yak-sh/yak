import { APP_ROLES, FRIEND_READER, PASSES } from '@yaks/platform/app-authority'
// The kernel's door onto one store: where its object stands, what the kernel
// alone may say to it, and `storeOf`, which builds every request the kernel
// makes to an object. The door itself — a stub by name, a request built from
// scratch, a call sent again across a reset — is @yaks/durable-object's
// (`stubOf`, `doorOf`, `resending`); this module says what yaks.app puts on it.
//
// It is its own module because two kinds of caller reach a store and only one
// of them may carry the kernel with it. The Worker's parts (apps.ts, tools.ts,
// directory.ts, …) hold the whole kernel; the Store object itself holds nothing
// but its bindings — it is checked against the runtime's own types with no Deno
// anywhere in its graph (conform.ts) — and it too has one question to ask the
// directory: what the space that just sent a letter has spent this month
// (metered.ts `metering`). This is why the door was lifted out of the store that
// graph.ts replaced: living beside that class dragged src/db.ts into the
// object's graph and failed that check. That class is gone (T-33807).
import { ARRIVED_HEADER } from './names.ts'
import type { Caller } from '@yaks/member/words'
import { type Clock, system } from '@yaks/fp'
import { sha256 } from '@yaks/graph/sha256'
import { drifts, maskPath, parse } from '@yaks/query'
import { answerBy } from '@yaks/workerd/fetch'
import { kept as keptRead, noStore, type Stored } from '@yaks/workerd/cache'
import type { Wait } from '@yaks/workerd/waits'
import {
  ambient,
  apart,
  elapsed,
  heard,
  HEAVIEST,
  heavy,
  hop,
  writing,
} from '@yaks/workerd/hops'
import {
  background,
  caught,
  defect,
  filed,
  reported,
} from '@yaks/workerd/defects'
import {
  behind,
  refuses,
  settled,
  stamp,
  type Version,
} from '@yaks/platform/worker-version'
import { confirmedRefusal } from '@yaks/platform/query-line'
import { borrows } from '@yaks/reach'
import type { ChildDoor, Children } from '@yaks/host/children'
import { type Refusal, refuse } from '@yaks/api'
import type { Vocab } from '@yaks/vocab'
import { FILED } from '@yaks/api/refuse'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { type Child, KIND } from '@yaks/durable-object/kind'
import { ROUTE_MEMORY, routedWrite } from '@yaks/platform/route-memory'
import {
  childOf,
  DEADLINE,
  KERNEL,
  SENT,
  WAKE,
} from '@yaks/platform/store-waking'
import {
  opaque,
  retried,
  stalled,
  unserved,
  untouched,
} from '@yaks/durable-object/resets'
import {
  type Call,
  type Door,
  doorOf as opened,
  IDEMPOTENCY,
  type Namespace,
  received,
  resending,
  stubOf,
  thrown,
} from '@yaks/durable-object/door'

export { DEADLINE, SENT, WAKE, WHOLE } from '@yaks/platform/store-waking'

// A store reports the statements it ran for this fetch, including any store
// it asked in turn, how long it waited to start when this fetch woke it, and
// what it waited on (`x-yak-waits`). Only the door sees every answer, so it is
// also where a parent request collects those costs, and times the round trip
// itself under `wait`: `directory_wait`, `store_wait` or `operator_wait`
// (timing.ts).
// What a request asked, for a trace (hops.ts `traced`) and a stalled
// request's pending waits (waits.ts): the store, its path and query, cut short.
// Both end in log lines, so the query keeps its shape and no values.
let asked = (name: string, req: Request) =>
  `${name} ${maskPath(new URL(req.url))}`.slice(0, 120)

let metered = async (
  wait: string,
  send: () => Promise<Response>,
  what?: string,
): Promise<Response> => {
  hop('hops')
  let from = Date.now()
  let res = await elapsed(wait, send, what)
  heard(res.headers, from, what)
  let most = res.headers.get(HEAVIEST)?.match(/^(\d+) (.*)$/)
  if (most) heavy(Number(most[1]), () => most[2])
  for (
    let [header, name] of [
      ['x-yak-hops', 'hops'],
      ['x-yak-stmts', 'stmts'],
      ['x-yak-rows', 'rows'],
      ['x-yak-r2', 'r2.child'],
      ['x-yak-wake', 'wake'],
    ]
  ) {
    let value = res.headers.get(header)
    if (value != null && /^\d+$/.test(value)) hop(name, Number(value))
  }
  return res
}

/** Anything a request can be handed to: a service binding, or a part of this
 * Worker called in-process (env.ts `bound`). */
export type Fetcher = import('@yaks/workerd/fetch').Bound

// The dispatch namespace binding, the slice we ask of it (env.ts): a name in,
// a fetcher out, and what its outbound Worker is handed for every fetch that
// script makes (wrangler.toml `outbound.parameters`). Every parameter the
// namespace declares is required: Cloudflare refuses a `get` that leaves one
// out ("Missing one or more required arguments to worker"). `get` throws for a
// script that is not there, and the docs give only the message's prefix to
// know it by
// (https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/configuration/dynamic-dispatch/).
//
// Here rather than in dispatch.ts, which is what uses it: a binding's slice is
// what env.ts is made of, and naming this one from dispatch.ts made the whole
// of that module — and everything it reaches — part of the type graph of
// anything that reads `Env`. That is the same reason `Fetcher` is here.
export type Dispatch = import('@yaks/workerd/app-runner').Dispatch<Calling>

/** What the dispatch namespace hands its outbound Worker for every fetch a
 * script makes: who calls out (@yaks/member `Caller`), and when the request
 * that ran the script stops waiting, in ms since the epoch, so a call back
 * into the platform is answered before then (app-outbound.ts `callerLeft`),
 * and the deploy that ran the script, so an older one its call reaches knows
 * it is behind (app-outbound.ts `lagging`). */
export type Calling = Caller & { until?: number; ran?: Version }

/** The store the git object graph lives in (git.ts, D-34943). One object for
 * the whole platform, because a git object is named by its own bytes: the same
 * blob deployed by two apps in two spaces is one row, and a graph that were
 * per-app or per-space could not say so. Refs are the directory's — access to
 * an app is decided there — so this object holds objects and nothing else. */
export let GIT_STORE = 'yak/git'

/** The git object graph as its parent opens it. */
export let GIT: Child = { kind: 'git', name: GIT_STORE }

/** Word names vouched for by a previously accepted immutable release. */
export let ACCEPTED = 'x-yak-accepted'
/** The header a door asks a store with to be answered across the homes of
 * the words its app borrows (graph.ts `#across`, homes.ts), as an app's own
 * pages and tools read and write it. Without it a store answers its own words
 * alone, as each member of a reach is asked. */
export let ACROSS = 'x-yak-across'
/** The header a store's read of a home's words names itself with, while its
 * pages watch them: the home tells it of each commit (graph.ts `#heed`). */
export let HEED = 'x-yak-heed'
/** The header a space's Operator's read of an app names its space with,
 * while a subscription of its watches the app: the app tells it of each
 * commit (graph.ts `#heed`, build.ts `HEARD`). */
export let HEED_OPERATOR = 'x-yak-heed-operator'
/** The store path a home tells a store that borrows from it of a commit at,
 * kernel only: 204 while its pages watch, 410 once none does. */
export let HEARD = '/heard'
/** The store path that only starts its object (graph.ts): the runtime makes
 * it and its plugins load, and nothing it holds is read or written, so an
 * object nobody goes on to use keeps nothing. A birth sends it while the
 * directory writes the app's row (tools.ts `warmed`, T-143307). */
export let WARM = '/warm'
/** Typed directory reads depend on stored data, never the clock or caller code. */
export let STATIC_QUERY = 'x-yak-static-query'

// The statement only the kernel may make, and therefore the set every request
// to a store is scrubbed of before the kernel makes it. An init that is a
// Request carries its headers across — that is how a socket upgrade reaches
// the object with its `Upgrade` header on it — so a visitor's own
// `x-yak-person` would ride along with it and the object would believe it
// (graph.ts `vouchOf`). Stripped here, at the one door onto a store, "the
// kernel builds every request from scratch" is a fact about this function
// rather than a hope about its callers.
//
// The idempotency key is among them because the store answers a key it has
// seen with the answer it gave (@yaks/api/log): only the kernel mints one.
let VOUCH = [
  IDEMPOTENCY,
  ACROSS,
  HEED,
  HEED_OPERATOR,
  ACCEPTED,
  STATIC_QUERY,
  'x-store',
  KIND,
  'x-yak-app',
  'x-yak-space',
  'x-yak-access',
  'x-yak-policy',
  ROUTE_MEMORY,
  'x-yak-mail',
  'x-yak-at',
  'x-yak-phone',
  'x-yak-bcc',
  'x-yak-release',
  'x-yak-speaks',
  'x-yak-base-release',
  'x-yak-person',
  'x-yak-browsers',
  'x-yak-actor',
  'x-yak-role',
  APP_ROLES,
  'x-yak-title',
  'x-yak-write',
  'x-yak-kernel',
  'x-yak-administrative',
  'x-yak-visit',
  PASSES,
  FRIEND_READER,
  'x-yak-observe',
  'x-via',
  'x-yak-via',
  ARRIVED_HEADER,
]

/** Which app this door serves, as the directory has it: the entity the
 * @yaks/member guard asks about, the access mode that is the last word on a
 * caller holding no level, and the address its letters leave from (post.ts
 * `mailFrom`). The store remembers all three (graph.ts `#learn`), so a door
 * that cannot name its app simply says nothing about it.
 *
 * The address is the directory's to derive rather than the store's, because
 * only the directory knows the app's current slug and whether it is the
 * space's home — a store is named at birth and never renamed (`storeName`). */
export type Served = {
  /** Directory authorization revision, checked independently by the Store. */
  policy?: number
  remembered?: number
  eid: string
  space?: string
  access: string
  mail?: string
  /** the app's address as the directory has it now, `<space>/<app>`: what
   * a store asleep in the trash names when it says how to bring it back
   * (graph.ts `#missing`) */
  at?: string
  /** the app's own number, empty when it has none (app-texts.ts) */
  phone?: string
  /** where the owner's copy of its mail goes, empty unless they turned it
   * on (graph.ts lends it @yaks/mail as `bcc`) */
  bcc?: string
  release?: string
  base?: string
  /** the store's branch a page reads and writes on, a draft's (preview.ts):
   * none for main */
  branch?: number
}

/** The header naming the branch a request is served on ({@link Served}). */
export let BRANCH = 'x-yak-branch'

/** Reading a branch and creating or dropping one may race a deploy.
 * None of those calls decides which release main serves. */
export let branchCall = (request: Request): boolean =>
  request.headers.has(BRANCH) ||
  (request.headers.get('x-yak-kernel') == '1' &&
    /^\/branches(?:\/\d+)?$/.test(new URL(request.url).pathname))

/** Count the branch operation separately from opening the branch. A release
 * can rebind the store between two calls in the same test. The overall
 * request still reports every statement. */
export let branchRun = async (
  run: () => Response | Promise<Response>,
): Promise<Response> => {
  let tally = ambient()
  if (!tally) return run()
  let statements = tally.get('stmts') ?? 0, rows = tally.get('rows') ?? 0
  let answer = await run()
  answer.headers.set(
    'x-yak-branch-stmts',
    String((tally.get('stmts') ?? 0) - statements),
  )
  answer.headers.set(
    'x-yak-branch-rows',
    String((tally.get('rows') ?? 0) - rows),
  )
  return answer
}

/** A branch operation's costs, falling back to the full request on older stores. */
export let branchCosts = (
  { headers }: Response,
): { statements: number; rows: number } => {
  let count = (key: string) =>
    Number(headers.get('x-yak-branch-' + key) ?? headers.get('x-yak-' + key)) ||
    0
  return { statements: count('stmts'), rows: count('rows') }
}

// What the kernel says on every request to a store, whatever the caller set:
// the deploy it runs, so a store still on older code answers a refusal as
// skew this door sends again (running.ts `skewed`), the store's name and the
// app. Its kind is said by the loan that opens it (@yaks/host/children).
let vouched = (req: Request, { name }: Child, app?: Served) => {
  stamp(req.headers)
  req.headers.set(SENT, String(Date.now()))
  req.headers.set('x-store', name)
  if (!app) return
  req.headers.set('x-yak-app', app.eid)
  if (app.space) req.headers.set('x-yak-space', app.space)
  req.headers.set('x-yak-access', app.access)
  if (app.policy != null) req.headers.set('x-yak-policy', String(app.policy))
  if (app.remembered != null) {
    req.headers.set(ROUTE_MEMORY, String(app.remembered))
  }
  if (app.mail) req.headers.set('x-yak-mail', app.mail)
  if (app.at) req.headers.set('x-yak-at', app.at)
  // Said even when empty, so a number taken away is heard.
  if (app.phone != null) req.headers.set('x-yak-phone', app.phone)
  if (app.bcc != null) req.headers.set('x-yak-bcc', app.bcc)
  if (app.release != null) req.headers.set('x-yak-release', app.release)
  if (app.base != null) req.headers.set('x-yak-base-release', app.base)
  if (app.branch != null) req.headers.set(BRANCH, String(app.branch))
  else req.headers.delete(BRANCH)
}

/** The kernel's door to one store (@yaks/durable-object `doorOf`), over
 * whatever answers it: the stub, or the object itself when the caller is that
 * object (graph.ts). It is on the object named for the app (directory.ts
 * storeName — the address it was born at, which a rename never moves), told
 * its name on every call (the object keeps the first). The kernel builds the
 * name; a client never names a store. Either way the request is the kernel's,
 * scrubbed of `VOUCH` and built here and nowhere else.
 *
 * And therefore the one place a hop to a store is counted (hops.ts): every
 * caller reaches an object through here — `storeOf` below is this function
 * with a stub behind it, and the store's own door onto the directory is this
 * function with the object behind it — so `hops;dur=<n>` on a request is
 * exact rather than a sample. A retry (`storeOf`) is two hops, which is what
 * it cost. It is also the one place a write to a store is seen, whichever
 * door made it: a read this request remembers is never answered from before
 * it (hops.ts `writing`, directory.ts `directory`). */
export let doorOf = (
  send: (req: Request) => Promise<Response>,
  child: string | Child,
  app?: Served,
): Door => {
  let store = childOf(child), { name } = store
  return opened((req) => {
    vouched(req, store, app)
    let read = req.method == 'GET' || req.method == 'HEAD'
    return metered(
      name == PLATFORM_STORE ? 'directory_wait' : STORE_WAIT,
      () => read ? send(req) : writing(name, () => send(req)),
      asked(name, req),
    )
  }, VOUCH)
}

/** A POST that only reads may also be retried on opaque runtime failures. */
export type FetchCall = Call

/** A request factory, not a spent Request: every send gets its own body.
 * Each carries the caller's deploy (running.ts `stamp`). Named an `as`, each
 * round trip is counted and timed under it, with the costs its answer
 * reports (`metered`). Finite read answers are received inside the retry; a
 * POST can opt in with `replayable: true`, or, if it only reads, with
 * `readOnly: true` to also retry opaque runtime failures. Other
 * POST bodies stay with their caller, since receiving their headers already
 * says their work may have applied. Such a POST carries no idempotency key, so
 * it is sent again only when the runtime says the object never ran it
 * (`untouched`), not on words an object can rethrow from a call of its own.
 * One that says `replayable: false` is never sent twice. */
export let fetchOf = (
  ns: Namespace,
  name: string,
  wait?: (ms: number) => Promise<void>,
  as?: string,
) => callOf({ fetch: (req) => stubOf(ns, name).fetch(req) }, wait, as)

/** The same calls through any door that finds its object again at each
 * request, as a child stack's does (@yaks/host/children). */
export let callOf = (
  door: ChildDoor,
  wait?: (ms: number) => Promise<void>,
  as?: string,
) =>
(make: () => Request, options: FetchCall = {}): Promise<Response> => {
  // A read, or a POST its caller says reads or is idempotent.
  let safe = false
  let send = () =>
    retried(
      async () => {
        let req = stamped(make())
        let read = req.method == 'GET' || req.method == 'HEAD'
        safe = options.replayable ?? (read || options.readOnly === true)
        let answer = await door.fetch(req)
        return safe ? received(await thrown(answer, options.readOnly)) : answer
      },
      options.replayable !== false,
      (e) =>
        safe
          ? unserved(e) || (options.readOnly === true && opaque(e))
          : untouched(e),
      wait,
    )
  return as ? metered(as, send) : send()
}

/**
 * A start sent ahead of what a caller will ask an object (`WARM`, `WAKE`), so
 * the object is up when it asks: a new object takes 150 to 500 ms to start
 * before any code of ours runs in it, and an isolate's first boot spends as
 * long again on CPU (T-149696). Nobody waits on its answer, so it is no trip
 * of the request's (hops.ts `apart`), and a failure is reported, never met.
 * `retain` holds it past the answer (the request's own `waitUntil` unless
 * named).
 */
export let ahead = (
  send: () => Promise<Response>,
  tags: Record<string, string>,
  retain: (work: Promise<void>) => void = background,
): void =>
  retain(
    apart(() =>
      send().then(
        (r) => r.body?.cancel(),
        (e) => caught(e, tags),
      )
    ),
  )

let stamped = (req: Request) => (stamp(req.headers), req)

/** What a store speaks, loaded only when a refusal must be checked against
 * it: the host composes it, from its config (the directory's) or an app's
 * declaration. */
export type QueryVocab = () => Promise<Vocab>

export let GRAPH_WAIT = 10_000

/** How long a write waits for its receipt. A write is never cancelled: its one
 * send commits whether or not anyone still listens. A Store that restarts onto
 * a deploy's code, or whose directory does, can hold a write's directory reads
 * for 15 s before it commits (checks/printbound-photo-proof, Dec 17). Waiting
 * out that restart answers the write with its receipt instead of a 504 that
 * says nothing was confirmed. */
let WRITE_WAIT = 30_000

/** How long any other call waits for a store's headers: a command, the
 * platform's own write, a wake or a socket's upgrade. A store answers every
 * request itself within 50 s, if only to say it timed out (defects-runtime.ts
 * `observed`), so a call past this met an object that is not running. */
let CALL_WAIT = 60_000

/** What a request waiting on an app's store waits as (`doorOf`), with what it
 * asked: `<store> <path>`. */
let STORE_WAIT = 'store_wait'

/** The fault a store that did not answer in time is filed under, whichever
 * caller waited on it: a stalled store is one bug, not one for each door
 * that met it. */
export let STORE_TIMEOUT = 'store graph timeout'

/** The fault a Store that restarted itself, because a call it waited on never
 * answered, is filed under: by the Store, which knows the call, and by the
 * door that met the restart, since the Store's own report can be stuck too. */
export let STORE_STALL = 'store stalled'

/** The fault a Store that held a wake (`WAKE`) past its caller's wait on a
 * fresh stub is filed under, with what it was waiting on then. */
export let STORE_WAKE_TIMEOUT = 'store wake timeout'

/** The fault a read answered from its kept answer is filed under, as a
 * warning: its store did not answer it in {@link KEPT_WAIT}. */
export let STORE_KEPT = 'store answered from kept copy'

/** How long a read anybody may make waits on its store before the answer
 * kept for it stands in. Cloudflare now and then stops running an object for
 * a minute or more (yourname/recipes, 2026-12-15 11:29 to 11:31 UTC: every
 * request cancelled with no CPU spent); five seconds is far past any read a
 * running store answers, and leaves a reader half the wait it had. */
export let KEPT_WAIT = 5_000

// What makes a read someone's, so that its answer may differ from anybody
// else's: who asks, with what standing, which vocabulary or branch, or the
// kernel, which reads past every policy.
let SOMEONE = [
  'x-yak-person',
  'x-yak-actor',
  'x-yak-via',
  'x-yak-browsers',
  'x-yak-role',
  APP_ROLES,
  'x-yak-administrative',
  FRIEND_READER,
  'x-yak-visit',
  PASSES,
  'x-yak-kernel',
  'x-yak-speaks',
  STATIC_QUERY,
  'x-yak-base-release',
  'authorization',
  'cookie',
]

// Keep these classes coarse so the tracker never carries the authority itself.
let admissionOf = (headers: Headers) => {
  if (headers.has(BRANCH)) return 'draft'
  if (headers.has('x-yak-kernel')) return 'kernel'
  if (headers.has('x-yak-person')) return 'signed-in'
  return SOMEONE.some((header) => headers.has(header)) ? 'scoped' : 'anonymous'
}

// What a reader holds that only adds to what it is shown: the browser whose
// own rows it reads (`via`), the visit it stands on, and its level
// (@yaks/member `personal`, `privacy`). An answer drawn without them is part
// of what such a reader may see, so the kept one may stand in for theirs. Their
// own answer is never kept, since it can hold their browser's rows: the door
// keeps the read drawn without them instead (`anonymously`).
let INSTRUMENT = ['x-yak-via', 'x-yak-visit', 'x-yak-role']

/** Whether a read whose answer may be kept carries a reader's instrument, so
 * that what is kept must be drawn without it ({@link anonymously}). */
let instrumented = (req: Request) =>
  INSTRUMENT.some((header) => req.headers.has(header))

/** The read as anybody makes it: the reader's instrument taken off. */
let anonymously = (req: Request) => {
  let headers = new Headers(req.headers)
  for (let header of INSTRUMENT) headers.delete(header)
  return new Request(req.url, { method: req.method, headers })
}

/// keptKey('jeff/recipes', new Request('http://store/query?q=.recipe', { headers: { 'x-yak-release': '7' } }))?.url -> 'https://yaks.app/_kept/public/jeff%2Frecipes?q=.recipe&release=7&across='
/// keptKey('jeff/recipes', new Request('http://store/query?q=.recipe', { headers: { 'x-yak-release': '7', 'x-yak-via': 'v', 'x-yak-visit': '1', 'x-yak-role': 'viewer' } }))?.url -> 'https://yaks.app/_kept/public/jeff%2Frecipes?q=.recipe&release=7&across='
/// keptKey('jeff/recipes', new Request('http://store/query?q=.recipe', { headers: { 'x-yak-person': 'p' } })) -> undefined
/// keptKey('jeff/recipes', new Request('http://store/query?q=.recipe&branch=1', { headers: { 'x-yak-branch': '2' } })) -> undefined
/** Where the answer to a read of store `name` is kept (`storeOf`'s `kept`),
 * or nothing when the read is someone's: only the answer a read anybody may
 * make gets is kept, so a kept answer standing in can show nobody what another
 * may not see. A read that carries only a browser's instrument (an app's
 * worker serving a signed-out visitor) shares the key, since what anybody sees
 * is part of what it sees; a kept answer standing in for it can lack a write
 * its browser made, and `live=1` asks for none. The release is in the key, as
 * what a query means is the release's. */
export let keptKey = (name: string, req: Request): Request | undefined => {
  let url = new URL(req.url)
  if (
    req.method != 'GET' || url.pathname != '/query' ||
    url.searchParams.get('live') == '1' || noStore(req)
  ) return
  if (
    [...SOMEONE, BRANCH].some((header) =>
      !INSTRUMENT.includes(header) && req.headers.has(header)
    )
  ) return
  // The former keys could hold answers to a browser instrument's queries.
  let key = new URL(`https://yaks.app/_kept/public/${encodeURIComponent(name)}`)
  key.search = url.search
  key.searchParams.set('release', req.headers.get('x-yak-release') ?? '')
  key.searchParams.set('across', req.headers.get(ACROSS) ?? '')
  return new Request(key)
}

/** A signed query's address inside its Store's private serving copy. */
export type SignedQuery = { key: string; person: string; role: string | null }

// A time-limited pass or a friend, visitor, instrument delegation, draft or
// administrative scope has its own admission beyond the ordinary app grant.
let OTHER_SCOPES = [
  BRANCH,
  FRIEND_READER,
  PASSES,
  'x-yak-actor',
  'x-yak-administrative',
  'x-yak-base-release',
  'x-yak-kernel',
  'x-yak-observe',
  'x-yak-visit',
  APP_ROLES,
  'authorization',
  'cookie',
]

/** The exact finite signed query, excluding scopes that need additional
 * admission. The copy key contains no readable identity or query text. */
export let signedQuery = (
  store: string,
  req: Request,
): SignedQuery | undefined => {
  let url = new URL(req.url)
  let headers = req.headers
  if (
    req.method != 'GET' || url.pathname != '/query' ||
    url.searchParams.get('live') == '1' ||
    url.searchParams.has('trusted') ||
    OTHER_SCOPES.some((name) => headers.has(name))
  ) return
  let person = headers.get('x-yak-person')
  let app = headers.get('x-yak-app')
  let release = headers.get('x-yak-release')
  let policy = headers.get('x-yak-policy')
  if (
    !person || !app || person == app || !release || !policy ||
    !/^\d+$/.test(policy)
  ) return
  if (!Number.isSafeInteger(Number(policy))) return
  let role = headers.get('x-yak-role')
  try {
    if (drifts(parse(url.searchParams.get('q') ?? ''), () => 'time')) return
  } catch {
    return
  }
  let standing = [
    'x-yak-space',
    'x-yak-access',
    'x-yak-browsers',
    'x-yak-via',
    'x-yak-speaks',
    ACROSS,
  ].map((name) => headers.get(name))
  return {
    person,
    role,
    key: sha256(JSON.stringify([
      store,
      app,
      release,
      person,
      role,
      standing,
      url.search,
    ])),
  }
}

/** A private fallback supplies its own authority and data validation. */
export type SignedRead = (at: SignedQuery) => Promise<Response | null>

let signedRead = (
  primary: (signal: AbortSignal) => Promise<Response>,
  copy: () => Promise<Response | null>,
  stood: () => void,
  failed: (error: unknown) => void,
  clock: Clock = system,
): Promise<Response> => {
  let stop = new AbortController()
  let answered = false
  let cancel = () => {}
  let standIn = new Promise<Response>((resolve) => {
    cancel = clock.after(KEPT_WAIT, async () => {
      if (answered) return
      let answer = await Promise.resolve().then(copy).catch((error) => {
        if (!answered) failed(error)
        return null
      })
      if (!answer || answered) return void answer?.body?.cancel()
      answered = true
      stood()
      resolve(answer)
      stop.abort()
    })
  })
  let normal = primary(stop.signal).then(
    (answer) => {
      if (answered) {
        void answer.body?.cancel()
        return standIn
      }
      answered = true
      return answer
    },
    (error) => {
      if (answered) return standIn
      answered = true
      throw error
    },
  ).finally(() => cancel())
  return Promise.race([normal, standIn])
}

/** The fault a directory request held a second or more is filed under: the
 * directory is one object every request of the platform waits on, so a
 * second there is a second for whoever asked (graph.ts `#slow`). */
export let DIRECTORY_STALL = 'directory stall'

/// stalledOn([{ name: 'store_wait', ms: 9787, what: 'peterson/ancestry /storage' }], 10000) -> 'peterson/ancestry'
/// stalledOn([{ name: 'preview_target', ms: 9944 }, { name: 'store_wait', ms: 580 }], 10000) -> undefined
/// stalledOn([{ name: 'store_wait', ms: 584, what: 'yourname/recipes /query' }], 20000) -> undefined
/// stalledOn([], 10000) -> undefined
/// stalledOn([{ name: 'store_wait', ms: 0, what: 'checks/printbound /apply' }], 0) -> undefined
/** The store a request that ran out of time stalled on: every wait it has
 * pending is an app store's, and that store has held most of the request's
 * `elapsed` ms, and at least {@link HELD}. A store asked late, after the
 * request spent its time elsewhere (a directory moving with a deploy, or a
 * caller that sent it with no time left), is not what held it. */
export let stalledOn = (waits: Wait[], elapsed: number): string | undefined =>
  waits.length &&
    waits.every(({ name, ms }) =>
      name == STORE_WAIT && ms >= HELD && ms * 2 >= elapsed
    )
    ? waits[0].what?.split(' ')[0] ?? 'unknown'
    : undefined

/** The least a wait holds a request before the request's timeout is that
 * wait's stall. A request whose caller sent it with under its margin left
 * times out at once, standing on whatever it had just begun (bug 73244693,
 * 2026-12-17 15:28 UTC: an app's write arrived after a 17 s read had spent
 * its time, and its 0 ms directory turn was filed as the directory's stall). */
export const HELD = 1000

/** The fault a request is filed under when its event loop was held: a wait
 * for the next turn (`*_turn_wait`, a setImmediate) that took a second or
 * more and most of the request's time. A turn waits on nothing but the loop,
 * so what held it was synchronous work in the isolate, never the directory or
 * a store it went on to ask (bug a3aabb6b, 2026-12-20 04:30 UTC: a 16 s
 * `directory_batch_turn_wait` filed as a plain request timeout). */
export let LOOP_HELD = 'loop held'

/// loopHeld([], [{ name: 'directory_batch_turn_wait', ms: 16183 }, { name: 'copy_wait', ms: 2265 }], 20000) -> { name: 'directory_batch_turn_wait', ms: 16183 }
/// loopHeld([{ name: 'fence_turn_wait', ms: 12000 }], [], 20000) -> { name: 'fence_turn_wait', ms: 12000 }
/// loopHeld([], [{ name: 'directory_batch_turn_wait', ms: 0 }], 20000) -> undefined
/// loopHeld([], [{ name: 'directory_batch_turn_wait', ms: 4000 }], 20000) -> undefined
/// loopHeld([{ name: 'directory_wait', ms: 19000 }], [], 20000) -> undefined
/// loopHeld([], [], 0) -> undefined
/** The turn wait, pending or finished, that held a request which ran out of
 * time: at least {@link HELD} and most of its `elapsed` ms. */
export let loopHeld = (
  waits: Wait[],
  waited: Wait[],
  elapsed: number,
): Wait | undefined =>
  [...waits, ...waited]
    .filter(({ name, ms }) =>
      name.endsWith(TURN_WAIT) && ms >= HELD && ms * 2 >= elapsed
    )
    .map(({ name, ms }) => ({ name, ms }))
    .sort((a, b) => b.ms - a.ms)[0]

let TURN_WAIT = '_turn_wait'

/// directoryStalled([{ name: 'directory_batch_send_wait', ms: 19991 }, { name: 'directory_wait', ms: 19741, what: 'yak/platform /query' }], 20000) -> true
/// directoryStalled([{ name: 'directory_wait', ms: 900 }], 20000) -> false
/// directoryStalled([{ name: 'directory_wait', ms: 19000 }, { name: 'vault_wait', ms: 19000 }], 20000) -> false
/// directoryStalled([], 20000) -> false
/// directoryStalled([{ name: 'directory_batch_turn_wait', ms: 19000 }], 20000) -> false
/// directoryStalled([{ name: 'directory_batch_turn_wait', ms: 0 }, { name: 'directory_wait', ms: 19000 }], 20000) -> true
/// directoryStalled([{ name: 'directory_batch_turn_wait', ms: 0 }], 0) -> false
/** Whether a request that ran out of time stood only on the directory, which
 * held it most of its `elapsed` ms and at least {@link HELD}: the directory's
 * stall, filed under {@link DIRECTORY_STALL} with the directory's own reports
 * of it, never as the request's own timeout. */
export let directoryStalled = (waits: Wait[], elapsed: number): boolean => {
  // A turn wait waits on the loop, not the directory (`loopHeld`).
  let asked = waits.filter(({ name }) => !name.endsWith(TURN_WAIT))
  let most = Math.max(0, ...asked.map(({ ms }) => ms))
  return asked.length > 0 &&
    asked.every(({ name }) => name.startsWith('directory_')) &&
    most >= HELD && most * 2 >= elapsed
}

// Slack for the caller's clock and the store's, on separate machines.
let SKEW = 1000

/**
 * Watch a graph request the store is answering for its caller giving up on it
 * at its {@link DEADLINE}. Then `report` hears how long the request took to
 * arrive from when it was sent (unknown without {@link SENT}) and how long the
 * store has held it, so a timeout says whether the store's own work held it
 * or it waited to arrive. A caller that leaves before its deadline did not
 * time out: it stopped, failed or was reset, and says so itself. The returned
 * function forgets the request once it is answered.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let leaving = async (at: number) => {
 *   let now = 9_000, heard: unknown[] = []
 *   let caller = new AbortController()
 *   let req = new Request('http://store/query', {
 *     headers: { [SENT]: '1000', [DEADLINE]: '11000' },
 *     signal: caller.signal,
 *   })
 *   left(req, () => now, (arrived, held) => heard.push([arrived, held]))
 *   now = at
 *   caller.abort()
 *   await new Promise((r) => setTimeout(r, 0))
 *   return heard
 * }
 * assertEquals(await leaving(11_000), [[8_000, 2_000]])
 * assertEquals(await leaving(9_500), [])
 * ```
 */
export let left = (
  request: Request,
  now: () => number,
  report: (arrived: number | undefined, held: number) => void,
): () => void => {
  let deadline = Number(request.headers.get(DEADLINE) ?? NaN)
  if (!Number.isFinite(deadline)) return () => {}
  let received = now()
  let sent = Number(request.headers.get(SENT) ?? NaN)
  let arrived = Number.isFinite(sent) ? Math.max(0, received - sent) : undefined
  // After the read's own abort handlers, so the waits they end are counted.
  let leave = () =>
    setTimeout(() => {
      let at = now()
      if (at >= deadline - SKEW) report(arrived, at - received)
    }, 0)
  if (request.signal.aborted) leave()
  else request.signal.addEventListener('abort', leave, { once: true })
  return () => request.signal.removeEventListener('abort', leave)
}

let queryVocab = async (name: string, req: Request, load?: QueryVocab) => {
  if (name == PLATFORM_STORE) return await load?.()
  if (req.headers.has(BRANCH) || req.headers.has('x-yak-speaks')) return
  try {
    return await load?.()
  } catch (e) {
    caught(e, { request: 'store query vocabulary', store: name })
  }
}

let storeAnswer = async (
  name: string,
  req: Request,
  answer: Response,
  vocab?: QueryVocab,
  uses?: () => Promise<Record<string, string> | undefined>,
): Promise<Response> => {
  if (answer.status != 503) return answer
  let url = new URL(req.url)
  let said = await answer.clone().json().catch(() => null) as {
    error?: string
    refusal?: { status?: number; body?: Partial<Refusal> }
  } | null
  if (said?.error != 'Skewed') return answer
  let { status, body: old } = said.refusal ?? {}
  // An older Store could wrap any refusal in a skew response. Return ordinary
  // refusals and stale-write conflicts before the door resends the call.
  if (
    old && status != null && status >= 400 && status < 500 &&
    !refuses(status, old)
  ) {
    return Response.json(old, { status })
  }
  if (url.pathname != '/query' || status != 400) return answer
  if (old?.error != 'Unknown' && old?.error != 'Unsupported') return answer
  let speaks = await queryVocab(name, req, vocab)
  if (!speaks) return answer
  let line = url.searchParams.get('q') ?? ''
  let current = confirmedRefusal(line, speaks, old)
  if (!current) return answer
  // Use the same release's routing as the Store. An across query that
  // names only local words is compiled by the store's own vocabulary.
  if (name != PLATFORM_STORE && req.headers.get(ACROSS) == '1') {
    let routes = await uses?.()
    if (!routes || borrows(line, routes)) return answer
  }
  return refuse(current)
}

/** The kernel's door to one store, sent again when the runtime resets it or
 * loses the call (@yaks/durable-object `resending`). Data calls come through
 * here, so this is the one place a deploy's move is
 * answered: no caller handles a reset, and none can miss one. The stub is
 * taken per call (@yaks/host/children), since a door memoized for the isolate (meta.ts
 * `doors`) is reused on later requests and a stub is bound to the request
 * that took it ("cannot perform I/O on behalf of a different request"). A
 * kill for the store's limits or a refusal for memory is a defect, reported
 * before anything retries. A caller that will send a write again itself (a
 * page resending after a 202) names the idempotency key, and the door keeps
 * it. `wait` waits out each pause before a resend. `vocab` is what the store
 * speaks, which a refusal an older store gave mid-deploy is checked against;
 * without it, that refusal is answered as the skew it came in. `kept` is
 * where an app's reads anybody may make keep their answers (`keptKey`): one
 * its store has not answered in {@link KEPT_WAIT} is answered from there. */
export let storeOf = (
  children: Children,
  store: string | Child,
  app?: Served,
  wait?: (ms: number) => Promise<void>,
  vocab?: QueryVocab,
  clock?: Clock,
  kept?: () => Promise<Stored>,
  signed?: SignedRead,
): Door => {
  let child = childOf(store), { name } = child
  let send = (req: Request) => {
    let stub = children.child(child.kind, name)
    return req.method == 'GET' && new URL(req.url).pathname == '/query'
      ? stub.fetch(req, { signal: req.signal })
      : stub.fetch(req)
  }
  let uses = () =>
    doorOf(send, child, app).consume<Record<string, string> | undefined>(
      '/uses',
      async (answer) => {
        if (answer.ok) return await answer.json()
        await answer.body?.cancel()
      },
      {},
      KERNEL,
    ).catch((e) => {
      caught(e, { request: 'store query routing', store: name })
      return undefined
    })
  // A write to the directory moves routes this isolate remembers (apps.ts
  // `page`), whoever sent it: an app's access set through graph_apply is
  // heard on the next request, not up to 30 s later.
  let open = (req: Request) =>
    name == PLATFORM_STORE
      ? routedWrite(children, req, () => reached(req))
      : reached(req)
  let reached = (req: Request): Promise<Response> => {
    let answer = async (req: Request, received?: () => void) => {
      let response = await send(req)
      received?.()
      return storeAnswer(name, req, response, vocab, uses)
    }
    let path = new URL(req.url).pathname
    // Every call is answered by a deadline: a read by GRAPH_WAIT whatever its
    // path, the directory's included, an app's write by WRITE_WAIT, and all
    // else by CALL_WAIT, past any wait of its own (store-wake.ts).
    let upgrade = req.headers.has('upgrade')
    let asks = req.method == 'GET' || req.method == 'HEAD'
    let read = !upgrade && (path == '/query' ||
      asks && ![WAKE, WARM, '/apply'].includes(path))
    // A queued Durable Object fetch can outlast the gateway even before the
    // object starts. Cancel a late read. Any other call may still commit after
    // this answer, so keep its one send alive.
    let write = !read
    let wait = read
      ? GRAPH_WAIT
      : path == '/apply' && app
      ? WRITE_WAIT
      : CALL_WAIT
    let cancelled = (req: Request, signal: AbortSignal) => {
      let read = new Request(req, { signal })
      read.headers.set(DEADLINE, String(Date.now() + GRAPH_WAIT))
      return read
    }
    let headers: number | undefined
    let now = () => clock?.now() ?? Date.now()
    let sent: Promise<Response>
    let bounded = (req: Request) =>
      answerBy(
        (signal) => {
          let started = now()
          sent = answer(write ? req : cancelled(req, signal), () => {
            headers = now() - started
          })
          return sent
        },
        wait,
        (ms) => {
          let error = Error(
            'The Store did not answer its graph request in time',
          )
          let tags = {
            request: `store ${path}`,
            store: name,
            admission: admissionOf(req.headers),
            elapsed_ms: String(ms),
            headers_ms: headers == null ? undefined : String(headers),
          }
          let occurrence = filed(error, tags, { fault: STORE_TIMEOUT })
          if (occurrence) {
            // Workers Logs attaches the runtime trace to this line. Use the
            // retained tracker occurrence to find its invocation without logging
            // the Store name or query.
            console.error({
              message: STORE_TIMEOUT,
              occurrence: occurrence.entity.eid,
              admission: tags.admission,
              elapsed_ms: tags.elapsed_ms,
              headers_ms: tags.headers_ms,
            })
          }
          if (write) {
            background(apart(() =>
              sent.then(
                () => {},
                (error) =>
                  caught(error, { request: `store ${path}`, store: name }),
              )
            ))
          }
          return Response.json({
            error: 'StoreTimeout',
            message: write && !asks
              ? 'The Store has not confirmed the write. Check its state before trying again.'
              : 'The Store is taking longer than usual. Try again shortly.',
          }, {
            status: 504,
            headers: {
              'cache-control': 'no-store',
              ...occurrence ? { [FILED]: '1' } : {},
            },
          })
        },
        clock,
        write ? undefined : req.signal,
      )
    let protectedQuery = !write && signed ? signedQuery(name, req) : undefined
    if (protectedQuery && signed) {
      return signedRead(
        (stop) =>
          bounded(
            new Request(req, {
              signal: AbortSignal.any([stop, req.signal]),
            }),
          ),
        () => signed(protectedQuery),
        () =>
          filed(
            Error(
              'The Store did not answer a read in time; its serving copy answered',
            ),
            { request: 'store /query', store: name, admission: 'signed-in' },
            { fault: STORE_KEPT, level: 'warning' },
          ),
        (error) =>
          caught(error, { request: 'signed app copy read', store: name }),
        clock,
      )
    }
    let key = !write && kept && app?.access == 'public'
      ? keptKey(name, req)
      : undefined
    if (key && kept) {
      return keptRead(
        kept,
        key,
        (stop) =>
          bounded(
            new Request(req, { signal: AbortSignal.any([stop, req.signal]) }),
          ),
        {
          wait: KEPT_WAIT,
          clock,
          hold: background,
          // A reader's own answer can hold its browser's rows: keep the read
          // as anybody makes it, drawn behind the answer.
          ...instrumented(req)
            ? {
              fill: () =>
                answer(
                  cancelled(anonymously(req), AbortSignal.timeout(GRAPH_WAIT)),
                ),
            }
            : {},
          failed: (error) =>
            caught(error, { request: 'kept answers', store: name }),
          stood: (age) =>
            filed(
              Error(
                'The Store did not answer a read in time; its kept answer stood in',
              ),
              {
                request: `store ${path}`,
                store: name,
                admission: admissionOf(req.headers),
                kept_age_ms: String(age),
              },
              { fault: STORE_KEPT, level: 'warning' },
            ),
        },
      )
    }
    return bounded(req)
  }
  return relaying(resending(doorOf(open, child, app), {
    report: (e, path) =>
      defect(
        e,
        { request: `store ${path.split('?')[0]}`, store: name },
        stalled(e) ? { fault: STORE_STALL } : {},
      ),
    // Report a store still behind under the word it refused. A resend the
    // newer code answered reports nothing.
    settled: (failure, path) => {
      let answer = settled(
        failure,
        name == PLATFORM_STORE && path.split('?')[0] == '/query',
      )
      if (answer) {
        defect(
          failure,
          { request: `store ${path.split('?')[0]}`, store: name },
          {
            fault: behind(failure, path),
          },
        )
        if (answer.status >= 500) answer.headers.set(FILED, '1')
      }
      return answer
    },
    wait,
  }))
}

/** A store's answer it filed where it failed (@yaks/api `FILED`) is that one
 * occurrence: whatever a caller's reader throws on it relays it, and no
 * caller's catch files it again (defects.ts `reported`, meta.ts `answered`). */
let relaying = (door: Door): Door =>
  Object.assign(
    (...args: Parameters<Door>) => door(...args),
    {
      consume: <T>(
        path: string,
        read: (response: Response) => T | Promise<T>,
        init?: RequestInit | Request,
        headers?: Record<string, string>,
        options?: Call,
      ) =>
        door.consume(
          path,
          async (answer) => {
            try {
              return await read(answer)
            } catch (error) {
              if (answer.headers.has(FILED)) reported(error)
              throw error
            }
          },
          init,
          headers,
          options,
        ),
    },
  )
