# @yaks/workerd

Cloudflare Workers integration. It makes a Worker from a plugin config: its
routes, letters and queue batches, and the Durable Object and entrypoint classes
it defines, each loaded on its first call. For [@yaks/api](../api/README.md) it
provides a Worker fetch entrypoint, WebSocket upgrades through `WebSocketPair`,
request authentication helpers, and request forwarding to Durable Objects. For
an entrypoint behind Cloudflare's cache it asks it through its binding and
purges it by tag. Applications provide the graph, storage adapter, and
authorization policy, and what their caches may keep.

This package creates no database, component tables, or persistent records.
`worker()` caches API handlers in memory; each graph's storage adapter
determines where its data is kept. For example, [@yaks/d1](../d1/README.md) uses
D1 and [@yaks/durable-object](../durable-object/README.md) uses a Durable
Object's SQLite storage.

## Install

```sh
deno add jsr:@yaks/workerd
# or: npx jsr add @yaks/workerd
```

## Terms

A **config** is the list of
[plugins](../graph/README.md#plugins-and-transactions) a Worker is made from,
each with its options, in the shape `yak` reads from `yak.json`. A
[facet](../host/README.md#assembly) is one of a plugin's subpaths; the
**`./worker` facet** (`WorkerFacet`) is what a plugin adds to a Worker. An
**invocation** is one entry into the Worker: a request, a letter, a queue batch
or a call on one of its classes. A **door** here is the function that
authenticates a request (`door()`, type `Door`). A
[bundle](../graph/README.md#data-model) is one entity's components as a JSON
object.

## Exports

All exports are available from `@yaks/workerd`:

| Exports                                         | Purpose                                                     |
| ----------------------------------------------- | ----------------------------------------------------------- |
| `compose`, `WorkerFacet`, `Deferred`, `Entry`   | Make a Worker module from a config's `./worker` facets      |
| `deferred`, `Made`, `Around`                    | A class made at once whose object loads on its first call   |
| `VERSION`                                       | The path a composed Worker says its deploy at               |
| `worker`, `Options`, `Worker`, `Env`, `Context` | Build and type a Worker fetch entrypoint                    |
| `door`, `Door`                                  | Build an authentication callback from a credential verifier |
| `cookies`, `bearer`                             | Read cookies or a bearer token from a request               |
| `workerUpgrade`, `Accepting`                    | Accept a Workers WebSocket and return the upgrade response  |
| `forward`, `Namespace`, `Stub`                  | Forward a request to a named Durable Object                 |

These subpaths serve a Worker made from a config:

| Subpath                     | Purpose                                                                                                                                                                                                                                                                         |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@yaks/workerd/compose`     | `compose` alone, importing nothing of `@yaks/api` but its route matching                                                                                                                                                                                                        |
| `@yaks/workerd/worker`      | this package's own `./worker` facet: the deploy's version route                                                                                                                                                                                                                 |
| `@yaks/workerd/gen`         | `written`, the module of a config and its plugins' facets; `loader` and `imports`, the module its stores load their facets from; `words`, the module of their vocabularies alone                                                                                                |
| `@yaks/workerd/rate`        | `within`, `source`, `tooMany`: a door's per-source ceiling, a Rate Limiting binding                                                                                                                                                                                             |
| `@yaks/workerd/cache`       | `stored`: local Cache API reads with detached fills, read around past 500 ms; `kept`: an origin's last whole answer, standing in once it has not answered in time; `through`, `hit`, `purging`: a cached entrypoint's service hop, bounded fallback, cache status and tag purge |
| `@yaks/workerd/purge`       | `purge`, `Purger`, `purger`, `SPREAD`: purges by tag through one Durable Object that keeps the account's purge bucket, and how long one takes to reach every colo                                                                                                               |
| `@yaks/workerd/defects`     | `within`, `caught`, `defect`, `refusing`, `responding`: an invocation's failures reported where they are caught, into the tracker's `ERRORS` queue (@yaks/tracker/report), each once                                                                                            |
| `@yaks/workerd/hops`        | `tallying`, `hop`, `recall`, `writing`: a request's round trips to stores, counted where they are made, and a read it already made answered again until it writes there                                                                                                         |
| `@yaks/workerd/fetch`       | deadlines, resends and fallbacks for a call to a service binding                                                                                                                                                                                                                |
| `@yaks/workerd/gzip`        | `gzipped`: an answer encoded as it streams                                                                                                                                                                                                                                      |
| `@yaks/workerd/upgrade`     | `workerUpgrade`, `headed`, `rehandshake`: WebSocket upgrade answers                                                                                                                                                                                                             |
| `@yaks/workerd/shared`      | `inFlight`, `sharing`, `refreshing`: a read under way shared within its invocation, and its answer kept as a value after                                                                                                                                                        |
| `@yaks/workerd/timing`      | `clock`, `timed`: a request's stopwatch, and its stages on the answer as `Server-Timing`                                                                                                                                                                                        |
| `@yaks/workerd/waits`       | `waiting`, `watching`: what a request stands on now and what it waited on, so a stalled answer names where it stands                                                                                                                                                            |
| `@yaks/workerd/socket`      | `upgrading`: opens a WebSocket to an outside service; `tied`: runs a socket's events in the invocation that opened it; `accepted`: answers an upgrade at once, holding its events until the host is ready                                                                       |
| `@yaks/workerd/stalls`      | `answering`, `stalled`: an invocation's bindings, each call of which answers within its wait or fails with its stall filed in the tracker                                                                                                                                       |
| `@yaks/workerd/bounded-env` | `boundedEnv`: a Worker's bindings, each bucket and queue call bounded, once however often it is asked                                                                                                                                                                           |

## A Worker from a config

`compose(config, facets)` returns the Worker module: its default export, and its
classes by name. Each plugin's `./worker` facet may give:

- `routes(options, env)`: the paths it answers. The router asks the plugins in
  the config's order, and a request takes the first route that matches it and
  answers. A route that answers `null` passes the request to the next one, so a
  route can serve one hostname and leave the others. A request no route answers
  is answered 404.
- `wrap(options, env)`: what stands around the plugin's own routes and every
  later plugin's. It is handed the request and `next`, which asks those routes,
  and may hand `next` another request or answer without asking.
- `email(options, env)` and `queue(options, env)`: what handles a letter Email
  Routing hands the Worker, and a batch a queue delivers. At most one plugin
  gives each.
- `classes`: the Durable Object and entrypoint classes it defines, by the name
  `wrangler.toml` binds. Each is made at once and loads its code on its first
  call, so a cold isolate evaluates only what woke it. If an alarm reaches its
  last runtime retry and the object still cannot load, the entry logs the
  failure and sets the alarm a minute out rather than losing it. A class marked
  `entered` runs each call inside the Worker's entry as `<Name> <method>`.
- `hold`: whether an env holds the Worker, and what it still answers. A held
  Worker answers requests with the hold's own `fetch`, and refuses every letter,
  queue batch and class call the hold does not admit. An object's alarm is put
  off a minute at a time instead, so it still rings once the hold is lifted.
- `entry`: the boundary every invocation enters (a tracker's), loaded with the
  first. At most one plugin gives it.

Options are read from the Worker's env the way a host reads them:
`{"binding":
"AI"}` is the binding and `{"secret": "KEY"}` the secret, read each
time they are accessed. What a factory builds from one env object is kept for as
long as that object is.

A Worker resolves no module at run time, so a build step writes the facets'
imports out (`@yaks/workerd/gen` `written`), with the config beside them as
data, and the entry hands both to `compose`:

```ts
import { compose } from '@yaks/workerd'
import { equal } from '@yaks/testing'

let yak = compose({ plugins: ['hello'] }, {
  hello: {
    routes: () => [{
      method: 'GET',
      path: '/',
      handle: () => new Response('hello'),
    }],
  },
})
let at = (path: string) =>
  yak.default.fetch(new Request(`https://x.test${path}`), {})
equal(await (await at('/')).text(), 'hello')
equal((await at('/missing')).status, 404)
```

The entry a deploy builds imports the generated module, so it does not run as a
test:

```ts ignore
// worker.ts
import { compose } from '@yaks/workerd/compose'
import { config, facets } from './worker-facets.ts' // written from the config

let shop = compose(config, facets)
export default shop.default
export let { Shop } = shop.classes
```

A class is made at once and its code loads on its first call. `entry` is what
each invocation passes through, and a `queue` or `email` handler is the
Worker's:

```ts
import { compose } from '@yaks/workerd/compose'
import { equal } from '@yaks/testing'

class Till {
  total() {
    return 12
  }
}
let seen: string[] = []
let shop = compose({ plugins: ['shop'] }, {
  shop: {
    classes: {
      Till: {
        base: Object,
        load: async () => () => new Till(),
        methods: ['total'],
        entered: true,
      },
    },
    queue: () => async () => {},
    entry: async () => (_env, name, run) => (seen.push(name), run()),
  },
})
let till = new shop.classes.Till({}, {}) as Till
equal(await till.total(), 12)
await shop.default.queue!({}, {}, { waitUntil: () => {} })
equal(seen, ['Till total', 'gateway queue'])
```

`deferred(base, load, methods)` makes one such class on its own.

`written(config)` returns that module's text:

```ts
import { written } from '@yaks/workerd/gen'
import { equal } from '@yaks/testing'

let text = written({ plugins: ['@acme/shop'] })
equal(text.includes('import * as worker0 from "@acme/shop/worker"'), true)
equal(text.includes('export let facets'), true)
```

A config naming this package first answers `/_yak/version` with the deploy
before any other plugin loads:

```json
{
  "plugins": [
    {
      "use": "@yaks/workerd",
      "with": {
        "name": "shop",
        "version": { "binding": "CF_VERSION_METADATA" }
      }
    },
    "@acme/shop"
  ]
}
```

```ts
import { compose, VERSION } from '@yaks/workerd'
import * as deploy from '@yaks/workerd/worker'
import { equal } from '@yaks/testing'

let shop = compose({
  plugins: [{
    use: '@yaks/workerd',
    with: { name: 'shop', version: { binding: 'CF_VERSION_METADATA' } },
  }],
}, { '@yaks/workerd': deploy })
let res = await shop.default.fetch(
  new Request('https://shop.example' + VERSION),
  { CF_VERSION_METADATA: { id: 'v7' } },
)
equal(await res.json(), { shop: 'v7' })
```

## Worker entrypoint

`worker({ api })` builds the handler from the bindings on the first request:

```ts
import { worker } from '@yaks/workerd'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab({
  $defs: {
    book: { component: true, properties: { title: { type: 'string' } } },
  },
})
let builds = 0
let shop = worker({
  api: () => (builds++, { graph: graph({ storage: ram(vocab), vocab }) }),
})
let env = {}
let ask = (path: string, init?: RequestInit) =>
  shop.fetch(new Request('https://shop.example' + path, init), env)

await ask('/apply', {
  method: 'POST',
  body: JSON.stringify([{ entity: { eid: 'b1' }, book: { title: 'Dune' } }]),
})
let [book] = await (await ask('/query?q=.book')).json()
equal([book.book, builds], [{ title: 'Dune' }, 1])
```

This assumes `shop.ts` initializes a graph from the Worker's bindings and
verifies a token, returning an actor or `null`:

```ts ignore
// shop.ts is the application's own, so this does not run here.
import { door, worker } from '@yaks/workerd'
import { memberFor, shopGraph } from './shop.ts'

type Env = { SHOP: unknown; SHOP_SECRET: string }

export default worker({
  api: async (env: Env) => ({
    graph: await shopGraph(env.SHOP),
    authenticate: door({
      cookie: 'shop_session',
      verify: (token) => memberFor(token, env.SHOP_SECRET),
      required: true,
    }),
  }),
})
```

This serves `POST /apply`, `GET|POST /query`, and `/ws` with the behavior and
errors described by [@yaks/api](../api/README.md). The `api` callback accepts
bindings and may return its options synchronously or asynchronously.

The handler is cached by the identity of the `env` object. Concurrent requests
using that object share initialization and the same subscription registry. A
different bindings object gets a different handler. Failed initialization is not
retained, so later requests can retry. This cache is local to a Worker isolate;
it does not coordinate subscriptions between isolates.

For a D1-backed application, the binding configuration might be:

```toml
# wrangler.toml
name = "shop"
main = "worker.ts"
compatibility_date = "2025-05-08"

[[d1_databases]]
binding = "SHOP"
database_name = "shop"
database_id = "replace-with-your-database-id"
```

`shopGraph` is application code that opens the corresponding storage adapter;
`worker()` does not open D1 or install a schema. Supply `SHOP_SECRET` through
your Worker's secret configuration.

## Request authentication

`door()` reads a configured cookie, or a bearer token when that cookie is
absent, and passes the credential and request to `verify`:

```ts
import { door } from '@yaks/workerd'
import { equal } from '@yaks/testing'

let authenticate = door({
  cookie: 'shop_session',
  verify: (token) => token == 'good' ? { by: 'ada' } : null,
  required: true,
})
let asks = (cookie: string) =>
  new Request('https://shop.example', { headers: { cookie } })
equal(await authenticate(asks('shop_session=good')), { by: 'ada' })
let refused = false
try {
  await authenticate(asks('shop_session=bad'))
} catch {
  refused = true
}
equal(refused, true)
```

`verify` must return an actor such as `{ by: memberId, via: sessionId }`, or
`null`. The bearer token is not retried if a present cookie is empty or fails
verification. Omit `cookie` to read only the bearer token. Bearer scheme
matching is case-insensitive; cookie values are percent-decoded where possible.

With `required: true`, missing or rejected credentials result in HTTP 401.
Without it, requests with no verified actor are allowed and writes are
unattributed. `@yaks/api` invokes the callback for reads, writes, and socket
upgrades and replaces client-supplied `$actor` values with the verified actor.
The application and graph plugins still need to enforce authorization.

Use the separate `cookies(request)` and `bearer(request)` helpers to implement a
different credential-selection policy:

```ts
import { bearer, cookies } from '@yaks/workerd'
import { equal } from '@yaks/testing'

let request = new Request('https://shop.example', {
  headers: { cookie: 'a=one%20two', authorization: 'bearer t' },
})
equal(cookies(request), { a: 'one two' })
equal(bearer(request), 't')
```

## WebSocket upgrades

`worker()` supplies `workerUpgrade` unless the API options include another
`upgrade`. When building a handler directly, pass it explicitly:

`WebSocketPair` exists only in the Workers runtime, so this puts a stand-in on
the global object:

```ts
import { workerUpgrade } from '@yaks/workerd/upgrade'
import { equal } from '@yaks/testing'
import { installPair, made } from './testing.ts'

let remove = installPair()
try {
  let { socket, response } = workerUpgrade(
    new Request('https://shop.example/ws', {
      headers: { upgrade: 'websocket' },
    }),
  )
  equal([response.status, socket == made[0][1]], [101, true])
  equal(made[0][1].accepted, true)
} finally {
  remove()
}
```

It creates a `WebSocketPair`, accepts the server half, and returns
`{ socket, response }`, with HTTP 101 and the client half on the response. It
throws if the runtime does not provide `WebSocketPair`.

## Opening a WebSocket to a service

`upgrading(tags)`, from `@yaks/workerd/socket`, answers a function that opens a
socket to a URL through `fetch` with `Upgrade`, which can send an
`authorization` header where `new WebSocket` cannot. A service that refuses the
upgrade fires `error` with its `status` and words. The socket's events run in
the invocation that opened it, and their failures report with `tags`;
`tied(socket, tags)` does the same for a socket already open. Hold what you send
until `open`: earlier frames are dropped.

## When the graph lives in a Durable Object

A Durable Object can keep a graph's SQLite storage and subscriptions in one
instance. The outer Worker selects an object and forwards the request:

```ts
import { forward, type Namespace } from '@yaks/workerd'
import { equal } from '@yaks/testing'

type Env = { SHOPS: Namespace }

let worker = {
  fetch: (request: Request, env: Env) => {
    let shop = new URL(request.url).hostname.split('.')[0]
    return forward(env.SHOPS, shop, request)
  },
}

// A stand-in for the binding, which answers with the object's name.
let env: Env = {
  SHOPS: {
    idFromName: (name) => name,
    get: (id) => ({ fetch: async () => new Response(String(id)) }),
  },
}
let res = await worker.fetch(new Request('https://ada.shop.example/query'), env)
equal(await res.text(), 'ada')
```

`forward(namespace, name, request)` calls `idFromName(name)`, gets the object's
stub, and passes the original request to `stub.fetch()`. It does not read the
body, change the path, or remove the upgrade header. The object implements its
own fetch handler, typically `api()` with `workerUpgrade` over its graph.

The application must implement and export the Durable Object class. A binding
for an application class named `Shop` might be:

```toml
# wrangler.toml
name = "shops"
main = "worker.ts"
compatibility_date = "2025-05-08"

[[durable_objects.bindings]]
name = "SHOPS"
class_name = "Shop"

[[migrations]]
tag = "v1"
new_sqlite_classes = ["Shop"]
```

The same name selects the same object within the namespace. Validate the
selected name and authorize the caller's access to that graph. A subdomain, path
segment, or client header identifies a destination; it does not prove access
rights.

## Rate limiting

`@yaks/workerd/rate` bounds how often one source may ask, over a
[Rate Limiting binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/).
`source(request)` is the caller's address (`cf-connecting-ip`), and
`within(limiter, key, failed)` answers whether this call is admitted. With no
binding or no key it admits, and a binding that throws is told to `failed` and
admits too. `tooMany()` is the 429 answer.

```ts
import { source, tooMany, within } from '@yaks/workerd/rate'
import { equal } from '@yaks/testing'

let left = 1
let limiter = { limit: async () => ({ success: left-- > 0 }) }
let request = new Request('https://shop.example', {
  headers: { 'cf-connecting-ip': '203.0.113.7' },
})
let admit = () => within(limiter, source(request), console.error)
equal([await admit(), await admit()], [true, false])
equal(tooMany().status, 429)
equal(tooMany().headers.get('retry-after'), '60')
```

## Caching

`@yaks/workerd/cache` reads through caches.
`stored(cache, request, draw,
options)` answers from the local Cache API, or
draws the answer and fills the cache behind it. It stores only a whole `GET`
answer marked `public`, and reads around a cache that has not answered within
`patience` ms (500).

```ts
import { stored } from '@yaks/workerd/cache'
import { equal } from '@yaks/testing'

let shelf = new Map<string, Response>(), fills: Promise<unknown>[] = []
let cache = {
  match: async (req: Request) => shelf.get(req.url)?.clone(),
  put: async (req: Request, res: Response) => void shelf.set(req.url, res),
}
let drawn = 0
let ask = () =>
  stored(
    cache,
    new Request('https://shop.example/list'),
    async () => {
      drawn++
      return new Response('books', {
        headers: { 'cache-control': 'public, max-age=60' },
      })
    },
    { hold: (work) => void fills.push(work), failed: console.error },
  )
equal(await (await ask()).text(), 'books')
await Promise.all(fills)
equal(await (await ask()).text(), 'books')
equal(drawn, 1)
```

`storedBytes` does the same for immutable bytes under a key. `kept` keeps an
origin's last whole answer and serves it when the origin has not answered in
time:

```ts
import { kept } from '@yaks/workerd/cache'
import { equal } from '@yaks/testing'

let shelf = new Map<string, Response>(), held: Promise<void>[] = []
let cache = {
  match: async (req: Request) => shelf.get(req.url)?.clone(),
  put: async (req: Request, res: Response) => void shelf.set(req.url, res),
}
let key = new Request('https://kept.invalid/books')
let keeping = {
  wait: 10,
  hold: (work: Promise<void>) => void held.push(work),
  failed: console.error,
}
await kept(cache, key, async () => new Response('rows'), keeping)
await Promise.all(held)
let paused = (signal: AbortSignal) =>
  new Promise<Response>((_, fail) => signal.onabort = () => fail(signal.reason))
equal(await (await kept(cache, key, paused, keeping)).text(), 'rows')
```

`through` asks an entrypoint behind Cloudflare's cache and falls back to
answering in-process, `hit` says whether the cache answered, and `purging` is
the `purge(tags)` that such an entrypoint answers:

```ts
import { hit, purging, through } from '@yaks/workerd/cache'
import { equal } from '@yaks/testing'

let cache = {
  fetch: async () =>
    new Response('kept', { headers: { 'cf-cache-status': 'HIT' } }),
}
let draw = async () => new Response('drawn')
let asked = new Request('https://files.invalid/app/style.css')
equal(hit(await through(cache, asked, draw)), true)
equal(await (await through(undefined, asked, draw)).text(), 'drawn')

let purged: string[] = []
let purge = purging({
  purge: async ({ tags }) => {
    purged.push(...tags)
    return { success: true, errors: [] }
  },
})
await purge(['app:a'])
equal(purged, ['app:a'])
```

`@yaks/workerd/purge` sends purges through one Durable Object, `Purger`, which
keeps the account's purge allowance, or the `share` of it given to one of
several deployments on the account. `purger(site)` sends one purge at a time and
collects the tags asked for meanwhile into the next one.
`purge(purgers,
tags, spread?)` calls the `Purger` through its binding, and with
`spread` waits `SPREAD` (2.5 s) past the send, for the purge to reach every
colo. `promptly` returns as soon as a purge has to wait for the allowance.

```ts
import { purger } from '@yaks/workerd/purge'
import { equal } from '@yaks/testing'

let sent: string[][] = []
let purge = purger({
  purge: async (tags: string[]) => {
    sent.push(tags)
    return { success: true, errors: [] }
  },
})
await purge(['app:a'])
equal(sent, [['app:a']])
```

## Calling another Worker

`@yaks/workerd/fetch` bounds a call to a service binding (`Bound`). A call can
be lost without answering or throwing: `resending` sends an unanswered read once
more, `hedged` adds a second send after a grace period, once its caller's
`again` agrees, and `retrying` sends again while the runtime refuses the read.
`answerBy` and `before` end a wait at a deadline, `readWithFallback` gives a
primary read a head start over a fallback, and `budgeted` and `timeLeft` tell
the next hop how long its caller still waits. A write or an upgrade is sent
once.

```ts
import {
  answerBy,
  budgeted,
  readable,
  resending,
  timeLeft,
} from '@yaks/workerd/fetch'
import { clock } from '@yaks/testing'
import { equal } from '@yaks/testing'

let time = clock(), sends = 0, left: number | undefined
let service = {
  fetch: (req: Request) => {
    left = timeLeft(req)
    // The first send is lost: it never answers.
    return ++sends == 1
      ? new Promise<Response>(() => {})
      : Promise.resolve(new Response('books'))
  },
}
let read = new Request('https://shop.example/list')
let answer = resending(budgeted(service, 30_000, time), read, time)
await time.advance(5000)
equal([await (await answer).text(), sends, left], ['books', 2, 25_000])
equal(readable(new Request(read, { method: 'POST' })), false)

let slow = answerBy(
  () => new Promise<Response>(() => {}),
  1000,
  (elapsed) => new Response(`gave up after ${elapsed} ms`, { status: 504 }),
  time,
)
await time.advance(1000)
equal(await (await slow).text(), 'gave up after 1000 ms')
```

## Compression

`gzipped(request, response)` from `@yaks/workerd/gzip` encodes an answer as it
streams, when the request accepts gzip:

```ts
import { gzipped } from '@yaks/workerd/gzip'
import { equal } from '@yaks/testing'

let res = gzipped(
  new Request('https://shop.example', {
    headers: { 'accept-encoding': 'gzip' },
  }),
  new Response('books '.repeat(100)),
)
equal(res.headers.get('content-encoding'), 'gzip')
let plain = res.body!.pipeThrough(new DecompressionStream('gzip'))
equal(await new Response(plain).text(), 'books '.repeat(100))
```

## Counting and timing a request

`@yaks/workerd/hops` counts the round trips a request makes:
`tallying(tally,
work)` runs `work` with a `Map` as its tally, and `hop(name)`
adds to it wherever the trip is made.

```ts
import { hop, tallying } from '@yaks/workerd/hops'
import { equal } from '@yaks/testing'

let tally = new Map<string, number>()
await tallying(tally, async () => {
  hop('store')
  hop('store')
})
equal(tally.get('store'), 2)
```

`@yaks/workerd/waits` says what a slow request is waiting on.
`waiting(name,
run)` names a wait, and `watching(run, ms, expired)` answers
`expired(elapsed,
waits, waited)` when `run` has not answered within `ms`,
`waits` being those still pending.

```ts
import { waiting, watching } from '@yaks/workerd/waits'
import { equal } from '@yaks/testing'

let res = await watching(
  async () => {
    await waiting('store', () => new Promise<void>(() => {}))
    return new Response('ok')
  },
  1,
  (_elapsed, waits) =>
    new Response(waits.map((w) => w.name).join(), { status: 503 }),
)
equal([res.status, await res.text()], [503, 'store'])
```

## Reporting failures

`@yaks/workerd/defects` reports an invocation's failures into the queue bound as
`ERRORS`, for the [tracker](../tracker/README.md) to read.
`within(env, tags,
run)` sets the invocation's context. `caught(error, tags)`
reports a failure where it is caught, one thrown object once, and reports
nothing for a refusal of the caller's own input. `refusing` and `responding` are
a door's catch-all: `refusing(error, tags)` returns the status a refusal keeps
and throws on anything else, and `responding(run, tags)` answers a failure as a
JSON response.

An invocation answers once its reports are sent. A send the queue has not taken
in 10 s (`QUEUE_WAITS`, `@yaks/durable-object/binding-waits`) is given up, and
the answer goes out. The report is then posted to the tracker's signed door,
over the service binding `TRACKER` with the secret `TRACKER_SECRET`, which does
not use the queue. The tracker keeps an occurrence once by its eid, so a queue
that takes the report late files it no second time. A Worker without both
bindings writes the report to the console, as does one whose door fails too.

A failure that crosses Workers is one occurrence. The Worker that files it puts
the occurrence's id and fault on the error as `filed`, and a Worker it is thrown
to adds itself to that occurrence's trail and files nothing. The runtime carries
the property only when the throwing Worker has the compatibility flag
`enhanced_error_serialization`, on by default from 2026-04-21; without it, both
Workers file. An error with no `filed` was never reported, so the caller files
it. An object killed for its limits, or stalled as it started, may have lost its
report, so its caller files the whole failure under the same id and fault, and
the tracker keeps one.

```ts
import { caught, within } from '@yaks/workerd/defects'
import type { Bundle } from '@yaks/graph'
import { equal } from '@yaks/testing'

let queued: Bundle[] = [], pending: Promise<void>[] = []
let env = {
  ERRORS: { send: async (rows: Bundle[]) => void queued.push(...rows) },
}
within(
  env,
  { step: 'checkout' },
  () => caught(new Error('no till'), {}),
  undefined,
  { retain: (work) => void pending.push(work) },
)
await Promise.all(pending)
equal(queued.some((row) => !!row.error), true)
```

`observed` is the `observe` of a call through [@yaks/outside](../outside). It
sends what the tracker needs to count an outside service's failures, behind the
answer, and an error those failures end in is not reported again.

## Compatibility

The WebSocket integration requires Cloudflare Workers APIs. Other interfaces are
structurally typed, so importing the package does not require a Cloudflare
global or package import. `conform.ts` checks those interfaces against
`@cloudflare/workers-types`. Runtime dependencies are `@yaks/api`, `@yaks/graph`
and `@yaks/host`.

## A request's deadline and an object's runtime

`@yaks/workerd/defects-runtime` answers a request before its caller gives up and
files what held it (`observed`, given the host's answer to a request past its
deadline), keeps reports alive with the invocation, and bounds what a Durable
Object reads and writes (`instrument`). `@yaks/workerd/worker-version` says
which deploy a caller runs, so an object still on an older one answers a failure
the caller sends again.

## App worker runner

`@yaks/workerd/app-runner` adapts a Workers for Platforms dispatch namespace to
`AppRunner`. The namespace hands each invocation's caller to the outbound Worker
and applies the requested CPU and subrequest limits.

## Related packages

[@yaks/api](../api/README.md) defines routes, errors, and subscriptions;
[@yaks/graph](../graph/README.md) defines entities and write processing. Storage
adapters include [@yaks/durable-object](../durable-object/README.md),
[@yaks/d1](../d1/README.md), and [@yaks/ram](../ram/README.md). See the
[graph architecture](../graph/ARCHITECTURE.md) for adapter responsibilities.

## License

Apache-2.0
