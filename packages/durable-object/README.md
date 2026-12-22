# @yaks/durable-object

SQLite storage and hibernatable WebSocket support for
[@yaks/graph](../graph/README.md) in a Cloudflare Durable Object. The
application supplies the vocabulary, plugins, and request authorization.

Graph data persists in the object's embedded SQLite database, and socket
subscriptions are saved in WebSocket attachments so they can be restored after
the object hibernates.

For graph write phases and adapter responsibilities, see the
[graph architecture](../graph/ARCHITECTURE.md).

## Install

```sh
deno add jsr:@yaks/durable-object jsr:@yaks/graph jsr:@yaks/vocab jsr:@yaks/api
```

## Terms

[Bundle, batch](../graph/README.md#data-model) and
[storage](../graph/README.md#data-model) are @yaks/graph's. This package adds:

- An **object** is one Durable Object: a named instance of a class, with its own
  SQLite database and alarm. A **stub** is a caller's handle on one.
- A **ceiling** is the rows an object may read and write in each **window**, a
  span of time.
- A **work** is a named job an object's alarm runs (`Work`).
- A **spec** is what differs between one kind of object and another (`Spec`).
- A **door** takes a request to an object and answers its response: the object's
  own `serve`, or a caller's `Door` to one.

## Storage and sockets

`storage(ctx.storage, vocab, base?)` adapts the object's SQLite API to an
[@yaks/sql](../sql/README.md) `Driver`, and [@yaks/sqlite](../sqlite/README.md)
over that driver creates the schema, reads components, and applies row changes.
`ctx.storage.transactionSync` provides the transaction. Storage operations are
synchronous; graph plugins can make an operation asynchronous, but code
executing inside `transactionSync` must remain synchronous: it commits when its
body returns, so a write that awaits inside it commits half way. Such a write is
reported to the store's `report` (an error named `Halfway`, its stack the
write's) and goes on as it was; the code that went async is the fix.

Pass an optional observer to `driver(ctx.storage, observe)` or as the fourth
argument to `storage(ctx.storage, vocab, base, observe)` to receive each drained
cursor's `rowsRead` and `rowsWritten` with a value-free SQL shape.
`profile(emit)` collects these samples in memory. `flush()` emits its first
nonempty summary immediately and subsequent summaries at most once per minute.

When a trace context is subscribed, the SQL driver emits one `sql` span per
statement. Its code name comes from the SQL AST, never rendered values. The
span's `rowsRead` and `rowsWritten` counts are the runtime cursor's billed
counts, not the number of returned rows; `statements` includes failed calls.
These measurements are charged inclusively to enclosing spans through
[@yaks/trace](../trace/README.md). Recording adds no SQL reads or writes.

Cloudflare bills every row a statement reads or writes and offers no cap on it,
so every driver counts its statements against its object's ceiling
(`./ceiling.ts`): the rows the object may read and write in a minute and in an
hour (`WINDOWS`). Two conditions are reported as they happen:

- `Scan` (warning): one statement read `SCAN` (100,000) rows or more and `FAR`
  (100) times what its answer represents or it wrote. A direct `COUNT(*)` answer
  represents its counted inputs, including each group's count in a tally, and an
  `ANALYZE` or a `CREATE INDEX` represents every row it reads, however few a
  partial index keeps. It is reported once an hour for each statement shape,
  with the shape; the ratio alone does not establish which indexes the engine
  used.
- `Runaway`: the object's statements together passed a window's rows. It is
  reported once for that window, with the costliest shapes. Its `fault` names
  the costliest statement, so a different one running away on the same object is
  a different bug; when statements too small or too many to name spent more, it
  names none.

A host names where the reports go once, before its first driver:
`bounded(ctx.storage, { report, refuse })`. Every driver over that storage
counts against the same ceiling, and so does `keys(ctx.storage)`, the object's
async key-value calls (`get`, `put`, `delete`, `list`): Cloudflare bills a key
read as a row read and a key put or deleted as a row written, and a `Durable`
object's `keys` are these. With `refuse`, a statement past a window is refused
as `Stopped` (status 429, `retry.after` in milliseconds, `retry.defer`) until
the window ends: past its written rows the object still reads, and past its read
rows it takes nothing. A host asks `stopped(writing)` (the wait in milliseconds,
0 when a statement is admitted) or `refusal(writing)` at its doors, so a stopped
object answers there rather than failing deep inside. Statements a stopped
object must still take, such as keeping a person's write for later or an effect
pool's word on how a run ended, run inside the ceiling's `free(body)`, which
holds across the awaits of an asynchronous body until it settles and not for the
timers it leaves; work that must not stop half way runs on
`freely(ctx.storage)`, a driver that counts and never refuses. What runs free
counts against windows of its own: it is told past them and stops nothing, so a
relocation's new object takes writes once it serves. Work whose cost is the
object's own size, once, runs inside `take(body)`: a deploy's schema install, or
an index over a table past what any window writes, which SQLite builds in one
statement. It stops nothing, counts against no window and is told only as a
scan, never as a runaway. Work that can wait asks
`under(share, written?, lane?)` how long until the object has spent under that
share of every window. Run as a lane's work (`lane(name, body)`, across awaits
like `free`), the share is of that lane's own rows, so two kinds of background
work each keep an allowance the other's backlog cannot spend. A lane includes
its free statements, such as an effect's completion write, and saves its tally
after it spends rows so the next instance resumes with the same share remaining.
An object whose stopping costs more than its rows is `spare()`d: told, never
refused.

An object whose rows someone pays for has a payer (`pays(payer)`, or the `pay`
option): past a window it goes on, and the rows its charged statements spend
past the windows are bought a step at a time (the smallest window's rows of a
kind), after they are spent. `payer(kind, rows)` answers `true` once they are
paid, or why not; only that refusal stops the object, as `refuse` does, until
the window ends, and its `Stopped` says the payer's reason. A payer that fails
is asked again at the next step, and stops nothing. A window passed and paid for
is no failure, so it is not told as a `Runaway`. Free and taken work is never
bought. What an instance owes under a step when it ends goes unbought.

The tallies outlive the instance, so an object evicted or restarted mid-window
goes on where it stood. `bounded` keeps them in one row of the object's
`ctx.storage.kv` as a window's rows pass half of what it may and as they pass
it, once the turn that passed it is over (a transaction its `Stopped` unwound
still read and wrote its rows), and a new instance reads that row at its first
statement. That costs no row a statement: at most two rows written a window for
reads and two for writes, none for an object spending under half. `ceiling`
takes the same as `kept()` and `keep(spent)`.

A `Stopped` that crosses a stub reaches its caller as a new error with the name,
message and own properties it was thrown with, never its class
([RPC error handling](https://developers.cloudflare.com/workers/runtime-apis/rpc/error-handling/),
enhanced error serialization, on from compatibility date 2026-04-21), so a
caller asks `stopped(error)`, which knows it by its name and its `retry.after`.
`crossed(error)` in `./testing.ts` hands an error over the same way.

This ceiling refuses past ten written rows a minute. Past its written rows it
still reads:

```ts
import { ceiling } from '@yaks/durable-object/ceiling'
import { equal } from '@yaks/testing'

let told: string[] = []
let rows = ceiling({
  windows: [{ ms: 60_000, read: 1_000_000, written: 10 }],
  now: () => 0,
  refuse: true,
  report: (error) => told.push(error.name),
})
rows.count({
  shape: () => 'insert into "book"',
  rowsRead: 0,
  rowsWritten: 11,
  returned: 0,
})
equal(told, ['Runaway'])
equal([rows.stopped(true), rows.stopped(false)], [60_000, 0])
```

`sockets(subs, ctx)` connects hibernatable WebSockets to
[@yaks/api](../api/README.md) subscriptions. The API registry re-evaluates saved
queries after committed changes; this adapter accepts sockets, dispatches
frames, and restores subscriptions after hibernation.

## The whole object

This example stores books with title, body, price, status, and an author
reference. `State` describes the subset of `DurableObjectState` used here, so
the example does not need Cloudflare's global types. The package also contains a
similar [example.ts](./example.ts).

```ts
import { api, type Handler, subscriptions } from '@yaks/api'
import { graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import {
  type DurableStorage,
  type Hibernation,
  type Sockets,
  sockets,
  storage,
  type Wire,
} from '@yaks/durable-object'

type State = Hibernation & { storage: DurableStorage }

let vocab = loadVocab({
  $defs: {
    entity: {
      component: true,
      type: 'object',
      wire: false,
      properties: { num: { type: 'number', stamped: true } },
    },
    doc: {
      component: true,
      type: 'object',
      kind: true,
      properties: {
        title: { type: 'string' },
        body: { type: 'string' },
      },
    },
    book: {
      component: true,
      type: 'object',
      kind: true,
      before: ['doc'],
      properties: {
        price: { type: 'number' },
        status: { type: 'string', enum: ['shelved', 'sold'] },
        author: { type: 'string', ref: 'entity', death: 'detach' },
      },
    },
  },
})

export class Bookshop {
  #live: Sockets
  #route: Handler

  constructor(ctx: State) {
    let store = storage(ctx.storage, vocab, { number: true })
    store.install() // initialize tables and indexes
    let shop = graph({ storage: store, vocab })
    let subs = subscriptions(shop) // shared by HTTP and WebSocket handlers
    this.#live = sockets(subs, ctx)
    this.#route = api({ graph: shop, subs })
  }

  fetch(request: Request): Response | Promise<Response> {
    this.#live.wake()
    return new URL(request.url).pathname == '/ws'
      ? this.#live.accept(request)
      : this.#route(request)
  }

  webSocketMessage(ws: Wire, data: string | ArrayBuffer): void {
    this.#live.message(ws, data)
  }

  webSocketClose(ws: Wire): void {
    this.#live.close(ws)
  }
}
```

Declare the class in your Worker's `wrangler.toml`:

```toml
[[durable_objects.bindings]]
name = "SHOP"
class_name = "Bookshop"

[[migrations]]
tag = "v1"
new_sqlite_classes = ["Bookshop"]
```

A Worker must forward requests to an object instance, for example using its
`SHOP.getByName('main').fetch(request)` binding. The class implements HTTP apply
and query routes and handles `/ws` itself:

```sh
curl -X POST https://shop.example/apply -H 'content-type: application/json' -d '[
  { "entity": { "eid": "b1" },
    "doc": { "title": "The Left Hand of Spring" },
    "book": { "price": 12, "status": "shelved" } }
]'

curl --get https://shop.example/query --data-urlencode 'q=.book.status=shelved&.book.price<20'
```

```ts ignore
// After opening a WebSocket to /ws:
socket.send(JSON.stringify({ subscribe: '.book.status=shelved', id: 'shelf' }))
// Response: { id: 'shelf', bundles: [{ entity: { eid: 'b1', num: 1 }, ... }] }
```

The example stores body text directly. A property declared `store: 'blob'`
requires the corresponding blob storage and graph plugin setup; this adapter
does not provide that automatically. Schema installation is repeatable, but
application schema migrations still require coordination.

## One class, one alarm

`Durable` is the object as a class, for every kind of object a Worker serves.
What differs between kinds is its spec, which a subclass hands to `super`, or
answers from `specify()` where the spec names the subclass's own members:

- `open(object)` composes what the object holds, once an instance, given the
  object (its `ctx`, `clock` and `ceiling`): its door (`serve`), the
  subscriptions its sockets serve (`subs`), and the works its alarm runs
  (`works`). An open that fails is tried again by the next entry. An object that
  holds nothing to open names none, and one with no door answers every
  request 404.
- `report(error, entry)` takes every failure the object catches.
- `ceiling` is the row ceiling's options, refusing by default; `version` is the
  deploy the object runs.
- `lag` times the object's event loop while it runs anything: an entry or an
  alarm work. The clock stands still while the isolate computes, so no entry's
  own measure sees compute; a timer set every `every` ms (`PROBE`, 100) that
  runs `over` ms late (`LAG`, 500) does. Deployed, the clock moves only on I/O
  and a timer's callback reads the time it was due, so the timer is also timed
  as each entry or work starts and ends, after an arrival or an answer moved the
  clock. It is `heard` with what the object was running meanwhile, each by how
  long it had run, and the entries and works that ended since, and logged as
  `yak durable lag` by default: the entry or work that held a request waiting.

Every entry opens first and wakes the sockets the object inherited: `fetch`,
`alarm`, a socket's frame, and the subclass's own, `enter(name, work)`, which
its RPC methods call. A failure is reported by its entry, and the alarm rings a
second on. A door's statement past the ceiling is answered `Stopped`, with how
long to wait; an RPC method throws it on, its wait with it, unreported. A socket
is the door's to accept, through `accept(request)`, after whatever the door
checks. The first entry on a new `version` arms the alarm, which takes up what
the object owes: a deploy restarts it idle.

A socket's frame or close is the object's to `admit` first: one it does not is
let go unanswered. A clock probe is answered next, before the sockets are asked.
An object that makes its own sockets, over subscriptions it remakes, answers
them from `live()`; none closes a frame's socket, for the page to open another.
`frame(ws, data, take)` reads a frame itself, or around `take`, the sockets' own
reading. A socket's error is its close.

`clock(ctx.storage, works, options?)` is the alarm loop the class runs. Each
ring gives every work one slice (`SLICE`, ten seconds), and each answers when it
is next owed; the alarm is set for the soonest. While a slice runs the alarm
stands at `BACKSTOP`, so an instance cut off mid-slice is rung again. A work
that fails is reported and tried again `RETRY` (a minute) on; one the ceiling
stopped waits for its window. A write that owes work calls `clock.arm(at)`,
which keeps an alarm already set sooner.

The runtime makes an object's calls at the depth of the newest event it took. A
step that calls out beside a request the last step sent back in goes one round
deeper each time, until the runtime refuses it (`looped`). `await object.turn()`
waits for the alarm's next ring, so a call made at once after it starts at the
object's own depth. It waits `TURN` (a second) at most.

```ts
import { clock } from '@yaks/durable-object'
import { equal } from '@yaks/testing'

let at: number | null = null
let alarm = clock(
  {
    getAlarm: async () => at,
    setAlarm: async (next) => void (at = next),
  },
  {},
  { now: () => 1000 },
)
await alarm.arm(5000)
await alarm.arm(9000)
equal(at, 5000)
```

```ts
import { Durable, type State } from '@yaks/durable-object'

class Counter extends Durable {
  constructor(ctx: State) {
    super(ctx, {
      open: async () => ({
        serve: () => new Response('ok'),
        works: { sweep: async (until) => null },
      }),
      report: (error, entry) => console.error(entry, error),
    })
  }
}
```

## An object from a config

An object whose graph is composed through [@yaks/host](../host/README.md)
differs from another only by its plugins, so its spec is data:
`composed(config, load, options?)` (`@yaks/durable-object/compose`).

- Its graph is the config's plugins, their facets taken from `load`, over the
  object's SQLite (`storage(ctx.storage, vocab, …)`), with schema and blobs
  installed as it opens. `options.roles` are the roles it serves (`ROLES`: its
  graph and effects); `options.words` the words it speaks, where it knows them
  before its facets do.
- Its door is `api({graph, subs})`, which hands `/ws` to its sockets.
- Its works are the wakes due (@yaks/wake `tick`) and the effects pool, and a
  write that moves a wake or owes a run arms the alarm.

`planned(config, load, roles?)` is the plan behind it: the facets imported once
an isolate (@yaks/host `prepare`), then assembled once a vocabulary
(`assemble`). An object that binds its plan to capabilities of its own asks it
and binds what it answers; `lent(me, blobs)` is what an object lends what it
composes, hosting no process.

```ts ignore
import { Durable, type State } from '@yaks/durable-object'
import { composed } from '@yaks/durable-object/compose'

export class Shelf extends Durable {
  constructor(ctx: State) {
    super(ctx, composed({ plugins: ['@yaks/wake', 'shelf'] }, load))
  }
}
```

## Hosting a server on yaks.app

Use `@yaks/durable-object/server` in the app worker. Each installation gets one
private SQLite graph. The server runs the configured plugins' hooks, rules and
effects there. The app's HTTP routes and its MCP commands reach that same graph.
The raw graph endpoints such as `/query` and `/apply` stay private.

Bundle the worker with its plugin modules and the config used locally. The
following entry point assumes the deployment supplies the worker bindings and
the app publishes `commands` in its [vocabulary](https://yaks.app/docs/code.md).

```ts ignore
import { mount, type Namespace, server } from '@yaks/durable-object/server'
import { commands, config } from './config.ts'
import * as vocab from './vocab.ts'
import * as graph from './graph.ts'
import * as effects from './effects.ts'
import * as tools from './tools.ts'
import * as routes from './routes.ts'

export const Server = server(config, {
  shelf: { vocab, graph, effects, tools, routes },
}, { commands })

export default {
  fetch(request: Request, env: { SERVER: Namespace }) {
    return mount(env.SERVER, request)
  },
}
```

Bind the exported class in the app's `wrangler.json`. The migration creates the
SQLite object class. Keep this entry on later deploys.

```json
{
  "main": "worker.js",
  "compatibility_flags": ["nodejs_compat"],
  "durable_objects": {
    "bindings": [{ "name": "SERVER", "class_name": "Server" }]
  },
  "migrations": [{ "tag": "v1", "new_sqlite_classes": ["Server"] }]
}
```

The server supplies facets for `@yaks/kernel`, `@yaks/provenance`,
`@yaks/tools`, `@yaks/effects`, `@yaks/api` and `@yaks/mcp` when the config
names them. Pass the remaining plugins by name. The API serves plugin routes
relative to the app's mount path. MCP uses yaks.app's authenticated endpoint.
Each command names its tool and declares a POST path in `worker`. That path
enforces the command's `floor` even on direct HTTP requests. Use `mount` behind
yaks.app's worker entry point, which verifies the caller and sets the identity
and role headers.

- `options(name, defaults, env)` supplies plugin options from object bindings.
  Use `artifacts: env => objectBlobs(env.FILES_BUCKET)` with an R2 bucket for
  binary files.
- `start(host, env)` runs whenever the object opens. To import existing data
  once, pass `seed: async () => data` to `mount` and
  `seed: async (host, data, env) => …` to `server`. The worker can read the
  app's files and store and send a JSON snapshot. The object records completion
  after the import succeeds. Make the import safe to repeat if interrupted.
- `work: { passes: 1, page: 10 }` limits each alarm to one pass over ten
  candidates. Pending effects run on another alarm.

## Hibernation, and why `wake()`

A socket accepted with `ctx.acceptWebSocket` can remain connected while the
runtime discards the object instance. Reconstructing the instance loses its
in-memory subscription registry. The adapter saves each socket's subscriptions
in its attachment and restores them when needed.

Call `wake()` before handling HTTP requests so a write that wakes the object
also reaches existing subscribers. Restoring a subscription sends its current
results. Forward `webSocketMessage` and `webSocketClose` to `message` and
`close`, returning the latter's promise so final saves finish before the handler
ends; the adapter restores inherited sockets when processing frames as well.
Ordinary event-listener attachment through `@yaks/api` does not handle this
hibernation lifecycle.

Attachments have a 2 KB runtime limit. Small subscription maps use the `subs`
field, preserving other application fields. When queries exceed that limit, the
adapter keeps them in the object's SQLite and holds their key in `subref`. The
socket holds its outstanding ACK and up to 16 temporary relay keys. Snapshot
proofs that outgrow the attachment go to SQLite under the outstanding ACK token.
They are released as the ACK advances or the socket closes. The subscription row
is removed when the socket closes. The relay values themselves remain in memory.
Components declaring `save` also keep a durable snapshot through the graph's
`apply()`. Pass the handshake's authenticated writer and vocabulary versions as
`accept`'s third argument; the attachment retains them across hibernation.
Unsaved values keep a timer until their save is due; a quiet saved value leaves
no timer. Legacy sockets reconnect before their first saved relay to obtain the
writer's vouch.

## What the runtime is strict about

The driver converts booleans to 0/1, bigints to numbers, and `Uint8Array` values
to `ArrayBuffer` slices. BLOB results become `Uint8Array` again. Bigint
conversion can lose precision outside JavaScript's safe-integer range.

The runtime rejects transaction SQL such as `BEGIN` and `SAVEPOINT`; the adapter
uses nested `transactionSync` calls through `Driver.tx`. It enables foreign-key
enforcement when creating the driver.

Cloudflare-owned tables may appear in the SQLite catalog but reject application
reads. `prohibited(name)` recognizes `_cf_` names regardless of case or leading
underscore count. `reserved(name)` also recognizes SQLite's `sqlite_` tables,
for code enumerating application-owned tables.

## Resets

The runtime moves an object to a new instance when it likes (a deploy, a runtime
update, another machine, a failure inside its own storage, a lost connection to
it), and the instance it moved fails its work in flight; whoever owns that work
runs it again. `moved(error)` recognizes those words, "Network connection lost."
among them: a caller meets it when its call is cut off, and an instance whose
own storage lost its connection refuses every statement in it.
`replaced(ctx.storage)` says whether this instance is the one that was moved: a
reset instance still answers a read but refuses every write, so it asks through
a transaction; one killed for its CPU or memory limit is replaced as well.
`vacating(run, ctx.storage)` is `run`'s answer, or those words as soon as
`replaced` turns true while `run` still waits, asked every `LOOK` ms: a request
its instance was reset under can wait on what never settles, and its caller
sends it again to the live instance. `evicted(error)` is a reset a caller should
send again for, and `killed(error)` a kill for the CPU or memory limit, which no
code of the object sees. `opaque(error)` is the runtime's own internal error,
which names only a reference: the work is tried again, and reported if it keeps
failing. `retried(send, replayable, retry, wait)` sends a call again while it
fails in words `retry` knows (`evicted` by default), pausing before each resend
as `backoff` says; `wait` waits a pause out, `jittered(clock)` by default (half
of it or more, on the runtime's clock unless given one), and a test hands its
own.

```ts
import { moved, replaced } from '@yaks/durable-object'
import { equal } from '@yaks/testing'

let error = new Error('Durable Object reset because its code was updated.')
let reset = {
  sql: { exec: () => [] },
  transactionSync: () => {
    throw error
  },
}
// This instance was reset: the next one runs the work again, so no report.
equal(moved(error) && replaced(reset), true)
```

## The door to an object

A caller reaches an object only by fetch, through a stub its namespace hands out
by name. `stubOf(ns, name, hint?)` is that stub, created where the location hint
says (`'enam'`, say): the runtime reads a hint only at an object's first get and
never moves an object. A stub is bound to the request that took it, so take one
per call; getting one costs nothing.

`doorOf(send, scrub?)` is a `Door`: a path, an init and the call's headers in,
the object's answer out (`consume(path, read, …)` reads it). It builds every
request from scratch, drops the init's headers named in `scrub` before setting
the call's own, and hands the request to `send`, which has the last word on its
headers. An init that is a `Request` carries its method, body and headers
across, which is how a socket upgrade reaches the object.

`coalesced(door, reads, {hold?, turn?, patience?, headStart?, clock?, beat?, wait?})`
shares GETs that `reads(request)` accepts and that arrive before `turn` sends
them, keyed by address and headers. Each caller gets its own response bytes. A
read already sent answers no later caller, since its snapshot may predate that
caller, so one read of a request travels at a time: callers who ask it meanwhile
share the next, sent once it lands, and the object answers a burst of one read
once a round trip. A write or an excluded request separates batches. Select only
finite read responses. `turn` defaults to a microtask; `hold` keeps the opener's
trip alive past its own request, as a Worker's `waitUntil` does.

A Worker settles a promise only in the request that made it, so no caller awaits
or settles another's (@yaks/fp `Scope`). The caller that opens a batch sends it
from its own request, and the answer lands on the batch as a value: the bytes,
or the failure. Every caller looks for it every `beat` ms (5 by default) on its
own clock (@yaks/fp `waitFor`). A caller unanswered for `patience` ms (15 s by
default, on `clock`) presumes its batch lost, as when its opener's request
ended, and boards once more. A second lost trip fails the read. With a shorter
`headStart`, a batch can send after that much time behind a pending trip, and a
caller sharing its first batch can join a fresh batch after the same wait. The
original sender keeps its own trip until it answers or reaches `patience`.
`wait` wraps the full wait so a host can name it. Wrap a resending door so
reading the shared body participates in its retries.

```ts
import { coalesced, doorOf } from '@yaks/durable-object/door'
import { equal } from '@yaks/testing'

let sends = 0
let door = coalesced(
  doorOf(async () => new Response(`answer ${++sends}`)),
  (request) => request.method == 'GET',
)
let [a, b] = await Promise.all([door('/list'), door('/list')])
equal([await a.text(), await b.text(), sends], ['answer 1', 'answer 1', 1])
```

`sharedReads()` answers every caller that asks one key while its read runs from
that one read, each with its own copy of the bytes:
`shared(key, read, signal?)`. An answered read answers nobody after it. A caller
whose signal aborts stops waiting, but the read runs to its answer, and a caller
asking meanwhile still shares it, so a request sent again while the first is
under way never runs the same work twice beside it.

```ts
import { sharedReads } from '@yaks/durable-object'
import { equal } from '@yaks/testing'

let shared = sharedReads(), runs = 0
let read = () => shared('page 3', async () => new Response(`read ${++runs}`))
let [a, b] = await Promise.all([read(), read()])
equal([await a.text(), await b.text(), runs], ['read 1', 'read 1', 1])
```

`resending(door, { report?, wait? })` sends a call again, as `retried` paces it,
when the runtime reset the object or lost the call: thrown, or answered as a
500's refusal body (`reset(response)`, `thrown(response)`). A call is sent again
only while that is safe: its request can be built again (no streamed body, and
not `replayable: false`), and every send carries one `IDEMPOTENCY` key, which a
caller may name, so an object that applied it before its answer was lost answers
the next send as it answered the first (@yaks/api receipts). An answer is read
whole inside the retry, so a restart that cuts off its body is sent again too; a
stream is handed on as it comes. A read that fails in the runtime's opaque words
is sent again, a write is not, and a kill for the object's limits or a refusal
for memory goes to `report` before anything else sees it.

```ts
import { doorOf, resending, stubOf } from '@yaks/durable-object/door'
import { equal } from '@yaks/testing'

let sends = 0
let ns = {
  idFromName: (name: string) => name,
  get: () => ({
    fetch: () =>
      Promise.resolve(
        ++sends == 1
          ? Response.json({ message: 'Network connection lost.' }, {
            status: 500,
          })
          : new Response('ok'),
      ),
  }),
}
let door = resending(
  doorOf((req) => stubOf(ns, 'ada', 'enam').fetch(req), ['x-who']),
  { wait: () => Promise.resolve() },
)
equal(await (await door('/query')).text(), 'ok')
equal(sends, 2)
```

What a call says beyond that is the caller's: yaks.app's kernel names the
headers only it may set as `scrub`, and its `send` stamps its deploy and the app
on every request (workers/yak/door.ts).

## API

`@yaks/durable-object` exports everything below. A reader of the object's
storage that holds no socket imports `@yaks/durable-object/sql` (`driver`),
`/store` (`storage`), `/resets` (the reset helpers), `/door` (the door to an
object), `/ceiling`, `/keys` or `/alarm` alone, without `sockets` and the
`@yaks/api` dispatch it brings:

| Export                                                  | Purpose                                             |
| ------------------------------------------------------- | --------------------------------------------------- |
| `storage(ctx.storage, vocab, base?)`                    | Creates an `@yaks/sqlite` `Store`                   |
| `driver(ctx.storage, observe?)`                         | Creates the underlying synchronous SQLite `Driver`  |
| `freely(ctx.storage, observe?)`                         | A `driver` the ceiling counts and never refuses     |
| `keys(ctx.storage)`                                     | The async key-value calls, counted by the ceiling   |
| `profile(emit)`                                         | Aggregates cursor costs into bounded summaries      |
| `bounded(ctx.storage, options?)`, `ceiling(options?)`   | Report a scan or a runaway, and stop the object     |
| `stopped(error)`                                        | Whether a failure is a stop, here or across a stub  |
| `Durable`, `Spec`, `Opened`, `State`                    | The object class and what makes one kind of object  |
| `clock(ctx.storage, works, options?)`, `Work`           | The one alarm loop, in slices                       |
| `composed(config, load, options?)`, `planned`, `lent`   | An object's spec, and its plan, from a config       |
| `sockets(subs, ctx)`                                    | Returns `accept`, `message`, `close`, and `wake`    |
| `stubOf(ns, name, hint?)`, `Namespace`, `Stub`          | An object's stub by name, placed by a hint          |
| `doorOf(send, scrub?)`, `Door`, `Send`, `Call`          | A request built from scratch for every call         |
| `resending(door, { report?, wait? })`, `IDEMPOTENCY`    | A door that sends a call again across a reset       |
| `reset(response)`, `thrown(response)`                   | A reset an object answered, read or thrown          |
| `prohibited`, `reserved`                                | Identify internal runtime tables                    |
| `moved`, `replaced`, `evicted`, `killed`, `opaque`      | Tell a reset of this instance from a failure        |
| `vacating(run, ctx.storage, clock?, every?)`, `LOOK`    | Fail a request whose instance was replaced          |
| `retried`, `backoff`, `jittered`                        | Send a call again when the object was reset or lost |
| `DurableStorage`, `DurableSql`, `SqlCursor`, `SqlValue` | Structural storage types                            |
| `Hibernation`, `Wire`, `Sockets`, `Store`               | Structural socket and store types                   |

The store exposes `ddl`, `grown`, `install`, `read`, `rows`, `get`, and `tx`.
Base options include derived expressions, SQL extensions, a fixed `now`, schema
text expressions, numbering, and identity adoption. See the
[SQLite API](../sqlite/README.md#api) for details.

For a regular Worker without Durable Object hibernation, use `@yaks/workerd`'s
`workerUpgrade` with the `@yaks/api` WebSocket route. Subscriptions in that
arrangement last only as long as the Worker isolate.

## Composition

This adapter shares the graph `Storage` interface with in-process `@yaks/sqlite`
and asynchronous `@yaks/d1`. The SQLite schema and write planners are shared;
the transaction implementation differs. Conformance tests compare this package
with the embedded SQLite adapter using the same sequence of graph operations.

## Compatibility

The adapter targets Cloudflare Durable Objects with SQLite storage and
hibernatable sockets. Its published code imports no Deno or Node globals and
uses structural types instead of importing Cloudflare runtime code. `conform.ts`
checks compatibility with `@cloudflare/workers-types` in the Workers program of
`deno task check:types`, apart from Deno's, to keep Workers globals out of
unrelated type-checks:

```sh
deno task check:types packages/durable-object/conform.ts
```

## Related packages

- [@yaks/query](../query/README.md): query parsing.
- [@yaks/vocab](../vocab/README.md): component and reference schema.
- [@yaks/graph](../graph/README.md): bundles, validation, plugins, and
  `apply()`.
- [@yaks/sqlite](../sqlite/README.md): schema, SQL reads, and writes.
- [@yaks/api](../api/README.md): HTTP routes and subscriptions.

## License

Apache-2.0
