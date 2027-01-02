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

## Directory serving copy and store relocation

`@yaks/durable-object/public-directory` exports `PublicDirectoryStore`, an
object that persists its revision ceiling and regional route answers in SQLite.
`@yaks/durable-object/directory-copy` provides the client transport and fence
turns. The host supplies request scope, timing and background work; the HTTP
batch wire is handled by [@yaks/api](../api/README.md#batched-reads).

`@yaks/durable-object/relocate` exports `relocation(options)`. Call its handler
before opening a Store. It answers migration requests, forwards requests after
relocation, and returns `null` for a Store serving from its existing address.
The host supplies storage, the destination object's fetch door, and the SQLite
key-value table that holds the Store's name and copy origin.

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

The examples here run on `durable()` from [`testing.ts`](./testing.ts), a
stand-in for `ctx.storage` over an in-memory SQLite that refuses what workerd
refuses.

```ts
import { graph } from '@yaks/graph'
import { prohibited, reserved } from '@yaks/durable-object/sql'
import { storage } from '@yaks/durable-object/store'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { durable } from './testing.ts'

let vocab = loadVocab({
  $defs: {
    book: {
      component: true,
      kind: true,
      properties: { title: { type: 'string' } },
    },
  },
})
let store = storage(durable(), vocab)
store.install()
let shop = graph({ storage: store, vocab })
await shop.apply([{ entity: { eid: 'b1' }, book: { title: 'Dune' } }])
equal((await shop.read('.book')).map((row) => row.book), [{ title: 'Dune' }])

// Cloudflare's tables and SQLite's own are not the application's.
equal([prohibited('_cf_KV'), reserved('sqlite_sequence')], [true, true])
```

Pass an optional observer to `driver(ctx.storage, observe)` or as the fourth
argument to `storage(ctx.storage, vocab, base, observe)` to receive each drained
cursor's `rowsRead` and `rowsWritten` with a value-free SQL shape.
`profile(emit)` collects these samples in memory. `flush()` emits its first
nonempty summary immediately and subsequent summaries at most once per minute.

```ts
import { profile } from '@yaks/durable-object'
import { driver } from '@yaks/durable-object/sql'
import { col, select, table } from '@yaks/sql'
import { equal } from '@yaks/testing'
import { durable } from './testing.ts'

// The stand-in's cursors report no row counts, so this adds the runtime's.
let object = durable()
let billed = {
  ...object,
  sql: {
    exec: (query: string, ...bindings: (string | number)[]) => ({
      ...object.sql.exec(query, ...bindings),
      rowsRead: 3,
      rowsWritten: 0,
    }),
  },
}

let read: number[] = []
let cost = profile((summary) => read.push(summary.total.rowsRead))
let db = driver(billed, cost.observe)
cost.run(
  'list tables',
  () => db.query(select({ cols: [col('name')], from: table('sqlite_master') })),
)
cost.flush()
equal(read.length, 1) // one summary of every statement so far
equal(read[0] >= 3, true)
```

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

```ts
import { bounded } from '@yaks/durable-object/ceiling'
import { keys } from '@yaks/durable-object/keys'
import { equal } from '@yaks/testing'
import { durable } from './testing.ts'

let storage = durable()
let rows = bounded(storage, {
  windows: [{ ms: 60_000, read: 100, written: 1 }],
  refuse: true,
  report: () => {},
})
let kept = keys(storage) // counted against the same ceiling
await kept.put('seen', 1)
await kept.put('seen', 2) // past one written row a minute
equal((await kept.put('seen', 3).catch((e) => e)).status, 429)
equal(await kept.get('seen'), 2) // reads go on
equal(rows.stopped(true) > 0, true)
```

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

```ts
import { subscriptions } from '@yaks/api'
import { graph } from '@yaks/graph'
import { sockets, storage, type Wire } from '@yaks/durable-object'
import { equal } from '@yaks/testing'
import { durable, shop as vocab } from './testing.ts'

let ctx = {
  storage: durable(),
  acceptWebSocket() {},
  getWebSockets: (): Wire[] => [ws],
}
let store = storage(ctx.storage, vocab)
store.install()

// The runtime's end of one accepted socket.
let sent: { id: string; bundles: unknown[] }[] = []
let attached: unknown = null
let ws: Wire = {
  readyState: 1,
  send: (data) => sent.push(JSON.parse(data)),
  serializeAttachment: (value) => attached = structuredClone(value),
  deserializeAttachment: () => attached,
}

let live = sockets(subscriptions(graph({ storage: store, vocab })), ctx)
await live.message(ws, JSON.stringify({ subscribe: '.doc', id: 'shelf' }))
equal([sent[0].id, sent[0].bundles], ['shelf', []])
```

`@yaks/durable-object/branch-sockets` exposes `socketsOn(ctx, id)` for a
branch's sockets. Pass `null` for main. `branchOfSocket(ctx, ws)` reads the
branch from the attachment even after the runtime has removed the socket's tags.

`@yaks/durable-object/store-visits` coordinates concurrent visits with an
exclusive draft binding. Entering a draft waits for current visits to finish and
blocks new visits until the draft restores the serving binding.

`@yaks/durable-object/restore-sockets` restores inherited subscriptions. On a
cold wake it attaches watches immediately, then refreshes static snapshots only
if the same graph is still serving after any exclusive draft finishes.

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
// In a page: this needs a deployed Worker to connect to.
socket.send(JSON.stringify({ subscribe: '.book.status=shelved', id: 'shelf' }))
// Response: { id: 'shelf', bundles: [{ entity: { eid: 'b1', num: 1 }, ... }] }
```

The example stores body text directly. A property declared `store: 'blob'`
requires the corresponding blob storage and graph plugin setup; this adapter
does not provide that automatically. Schema installation is repeatable, but
application schema migrations still require coordination.

## One class, one alarm

`Durable` is the object as a class, for every kind of object a Worker serves.
What differs between kinds is its spec, which a subclass hands to `super`, as
data or made from the object (`(object) => spec`), or answers from `specify()`
where the spec names the subclass's own members:

- `open(object)` composes what the object holds, once an instance, given the
  object (its `ctx`, `clock` and `ceiling`): its door (`serve`), the
  subscriptions its sockets serve (`subs`), and the works its alarm runs
  (`works`). An open that fails is tried again by the next entry. An object that
  holds nothing to open names none, and one with no door answers every
  request 404.
- `front(request)` answers every request in the door's place without opening the
  object, for one asked things it answers unopened, such as to be emptied. It
  opens the object itself (`object.open()`) where an answer needs that.
- `kind` is the kind of every object of the spec, where no parent says one.
- `alarm.gate(ring)` rings an alarm the runtime set off, or drops it.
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
  long it had run, the estimated bytes its statements had answered and the
  statements that brought in the most of them (`loads`), and the entries and
  works that ended since, and logged as "yak durable lag" by default: the entry
  or work that held a request waiting. `lag.asked(from, to)` adds the queries
  that ran meanwhile, values hidden, with the rows each read.
- `unconfirmed(held)` hears an alarm change the runtime took `LAG` or longer to
  make durable, and is logged as "yak durable unconfirmed" by default. Until
  then the runtime holds the object's answers and calls while its timers go on,
  so a call can time out before it is sent. `began` names the entries that
  started meanwhile and when: an object that stood still starts none until the
  end.
- `billed(bill)` hears what the object's written rows were spent on, each time
  they pass a thousand (`./bill.ts` `EVERY`): the entries and works that wrote
  the most, and the statements of each by shape, with no values. It is logged as
  "yak durable writes" by default. A subclass names work of its own with
  `this.billed(name, work)`; rows go to the innermost name.
- `started(start)` hears each instance start, at its first entry, and is logged
  as "yak durable start" by default. The runtime can restart an object and say
  nothing, so the line gives the time its `isolate` began, which tells a new
  isolate from an old one, and in `cut` the work an earlier instance in the same
  isolate never finished.

`measuring(() => object.ceiling)` (`./measured.ts`) runs a piece of work and
logs it by name when it took half a second or read `HEAVY` rows, with the
statements that read the most. The clock moves only on I/O, so work that only
computed over the object's SQLite is found by its rows. `phases()` sums the rows
of many light phases and names them when they are heavy together.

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
which keeps an alarm already set sooner. An object put to sleep calls
`clock.clear()`, and a ring already under way arms nothing when it ends.

The runtime makes an object's calls at the depth of its newest event still
running. A step that calls out beside an open request the last step sent back in
goes one round deeper each time, until the runtime refuses it (`looped`).
`await object.turn()` waits for the alarm's next ring, so a call made at once
after it starts at the object's own depth. It waits `TURN` (a second) at most.

```ts
import { clock } from '@yaks/durable-object/alarm'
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
equal(at, 5000) // the sooner alarm stands
```

```ts
import { Durable, type State } from '@yaks/durable-object/object'
import { equal } from '@yaks/testing'
import { durable } from './testing.ts'

let swept = 0
class Counter extends Durable {
  constructor(ctx: State) {
    super(ctx, {
      open: async () => ({
        serve: () => new Response('ok'),
        works: {
          sweep: () => {
            swept++
            return null // nothing more is owed
          },
        },
      }),
      report: (error, entry) => console.error(entry, error),
    })
  }
}

let counter = new Counter({
  storage: durable(),
  acceptWebSocket() {},
  getWebSockets: () => [],
})
equal(await (await counter.fetch(new Request('https://do/'))).text(), 'ok')
await counter.alarm()
equal(swept, 1)
```

## Jobs

`job(kv, key, arm, run, failed, retry, {keep, attempts?, time?})` is one
replayable piece of work kept under `key` in the object's key-value storage.
`ask(input, wait, after?)` records it and waits up to `wait` ms for its answer,
running it in the call; `work()` is its alarm work, which takes up a job an
instance was cut off in. `run` is tried up to `attempts` times (3) while
`retry(error)` answers a delay, then `failed` makes the answer. An answer is
kept `keep` ms, unless `passing(answer)` says it was true only when made, such
as one saying the input moved on: the callers then asking hear it, and the next
ask runs the job again. `jobs`, over the same arguments, holds many jobs, each
asked by name.

```ts
import { job } from '@yaks/durable-object'
import { equal } from '@yaks/testing'
import { durable } from './testing.ts'

let runs = 0
let cover = job(
  durable().kv,
  'cover',
  async () => {}, // arm the object's alarm
  async (title: string) => ({ url: `/covers/${title}-${++runs}` }),
  (_title, reason) => ({ url: reason }),
  () => undefined, // no failure is worth another try
  { keep: 60_000 },
)
equal(await cover.ask('dune', 1000), { url: '/covers/dune-1' })
equal(await cover.ask('dune', 0), { url: '/covers/dune-1' })
```

## Large reads

`queryMemory(connection, hold, {page?, store?})` bounds what one object's reads
hold in memory: `page` bytes for one read (12 MiB) and `store` for every read in
flight (24 MiB). `value(read, opts)` runs a read with a `spend(bytes)` to charge
what it assembles; rows drawn from the SQL cursor are charged as they arrive. A
read past its allowance throws `QueryPage`, a refusal saying how to ask for
less. Called directly, it does the same for a read answering a `Response`, and
`hold` keeps the allowance until the body ends.

```ts
import { queryMemory, QueryPage } from '@yaks/durable-object'
import { equal } from '@yaks/testing'

let connection = {}
let reads = queryMemory(() => connection, (answer) => answer, {
  page: 1024,
  store: 2048,
})
equal(await reads.value((spend) => (spend(500), 'read'), {}), 'read')
let refused = await reads.value((spend) => spend(2000), {}).catch((e) => e)
equal(refused instanceof QueryPage, true)
```

## Copying a database

Cloudflare moves no Durable Object, so an object that belongs somewhere else is
a new one holding the same rows. `plan(driver)` lists the tables, views, indexes
and full-text indexes; `copied` makes the empty tables at the far end; `page`
reads rows and `arrived` writes them; `ending` makes the rest and analyzes.
While the source still serves, `chunks` digests its rows, `stale` finds the runs
the far end holds differently, and `reread` and `overwritten` send those again.
`readCopy(driver, ask)` answers one request for the plan or for pages.

```ts
import {
  arrived,
  chunks,
  copied,
  ending,
  first,
  overwritten,
  page,
  plan,
  raised,
  readCopy,
  reread,
  stale,
} from '@yaks/durable-object'
import { driver } from '@yaks/durable-object/sql'
import { col, select, table, val } from '@yaks/sql'
import { equal } from '@yaks/testing'
import { durable } from './testing.ts'

let from = driver(durable()), to = driver(durable())
from.query({ t: 'create table', name: 'note', cols: [{ name: 'body' }] })
let add = (body: string) =>
  from.query({
    t: 'insert',
    into: 'note',
    cols: ['body'],
    rows: [[val(body)]],
  })
add('first')

let made = plan(from)
equal(readCopy(from, { table: 'note' }), {
  rows: [[1, 'first']],
  cols: ['body'],
  last: 1,
  ended: true,
})
copied(to, made)
for (let t of made.tables) {
  arrived(to, t, page(from, t, first(t), raised()).rows) // one page holds it
}

add('second') // written while the copy ran
for (let chunk of stale(to, made, chunks(from, made))) {
  overwritten(to, made, chunk, reread(from, made, chunk))
}
ending(to, made)
equal(to.query(select({ cols: [col('body')], from: table('note') })), [
  { body: 'first' },
  { body: 'second' },
])
```

`copying(sql, asked)` (`@yaks/durable-object/copy-door`) is an object's answer
at `COPY`: the plan or the page a copy asks for. The object checks who asks.

## Snapshots

A **snapshot** is a database as it stood at one instant, read as a stream of
bytes while the object goes on taking writes. `snapshot(driver, options)`
(`@yaks/durable-object/snapshot`) resolves to `{ at, body }`, or `{ refused }`
with the reason none was started. `restored(driver, body)` makes an empty
database from the stream.

```ts
import { driver } from '@yaks/durable-object/sql'
import { restored, snapshot } from '@yaks/durable-object/snapshot'
import { col, select, table, val } from '@yaks/sql'
import { equal } from '@yaks/testing'
import { durable } from './testing.ts'

let live = driver(durable()), copy = driver(durable())
live.query({ t: 'create table', name: 'note', cols: [{ name: 'body' }] })
let add = (body: string) =>
  live.query({ t: 'insert', into: 'note', rows: [[val(body)]] })
add('before')

let taken = await snapshot(live, { beside: () => ({ mark: 1 }) })
if (taken.refused != null) throw new Error(taken.refused)
add('after')

equal((await restored(copy, taken.body)).beside, { mark: 1 })
equal(copy.query(select({ cols: [col('body')], from: table('note') })), [
  { body: 'before' },
])
```

`beside` is read in the same transaction as the tables. Pass what the object
keeps outside them, such as its synchronous key-value storage. Asynchronous
storage and the alarm cannot be read there.

A database up to `whole` bytes is read in the turn that asks. A larger one is
read a page at a time: triggers keep the original of each row a write changes,
in the same database, until the stream ends. The triggers are made a few tables
a turn, on the tables that hold rows, and `at` is when the last were made.
`BOUNDS` holds the defaults and `bounds` overrides them.

- A database without room for the most its originals may take, and `spare` bytes
  more, is refused, as is one whose triggers cannot follow every write.
- A snapshot whose originals pass `originals` bytes or `rows` rows, that takes
  longer than `ms`, or whose schema changes is abandoned. The write that ended
  it lands, and the stream fails with `Abandoned`, whose `why` says which.
- A stream that fails or stops before its last line is not a copy. `restored`
  throws for one.

An object that takes snapshots calls `swept(driver)` as it starts, which removes
what an interrupted one left, and `expired(driver)` from its alarm, which
removes one whose time has passed and answers when to look again.

## Rewind pages

`bookmarks(storage, request, tell, before?, notes?)`
(`@yaks/durable-object/bookmarks`) reads recovery bookmarks or schedules a
restore on the next storage session. The caller authorizes the request and
handles the restart separately, after the requester has received the undo
bookmark.

`notes(storage, { report, clock?, keeps? })` (`@yaks/durable-object/notes`)
keeps an object's own bookmarks with the times of the writes each covers, since
`getBookmarkForTime` may answer one from before the moment asked for. A
`Durable` whose spec has `noting` keeps them as it writes and offers them as
`object.notes`; `bookmarks` answers the one for a moment as `noted`.

`handoff(bucket, name)` (`@yaks/durable-object/rewind`) keeps pages of rows in a
bucket, outside the database being rewound, so a restart finds them: `save`
writes them and a pointer, `read` finds the pointer, `replay` applies each page
and `clear` removes them.

```ts
import { memoryBucket } from '@yaks/blob/memory'
import { handoff } from '@yaks/durable-object/rewind'
import { equal } from '@yaks/testing'

let rewind = handoff(memoryBucket().bucket, 'shelf')
let held = await rewind.save(
  'monday',
  (async function* () {
    yield { rows: ['a', 'b'], count: 2 }
    yield { rows: ['c'], count: 1 }
  })(),
)
equal(held, { id: 'monday', pages: 2, count: 3 })

let rows: string[] = []
await rewind.replay<string>(
  (await rewind.read())!,
  async (page) => void rows.push(...page),
)
equal(rows, ['a', 'b', 'c'])
await rewind.clear(held)
equal(await rewind.read(), null)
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
- `options.door` serves routes and sockets of the object's own instead. One that
  answers `works` works its graph itself, in place of the wakes and the pool.
- `options.keeping` is how a stack binds its plan to the object's SQLite beside
  what every object's has (`kept`), such as how its file is fitted.

A config whose `stacks` name kinds of child makes each object of one kind. The
parent says the kind on the request that opens the child, in the `KIND` header
(`@yaks/durable-object/kind`), and the object keeps the first it is told. It
composes that kind's config from then on, whatever it is named and whoever wakes
it.

`planned(config, load, roles?)` is the plan behind it: the facets imported once
an isolate (@yaks/host `prepare`), then assembled once a vocabulary
(`assemble`). An object that binds its plan to capabilities of its own asks it
and binds what it answers; `lent(me, blobs)` is what an object lends what it
composes, hosting no process.

`load` answers a plugin's facet by its name and the facet's, here from a module
in memory.

```ts
import { composed } from '@yaks/durable-object/compose'
import { Durable } from '@yaks/durable-object/object'
import { equal } from '@yaks/testing'
import { durable } from './testing.ts'

let docs = [{
  $defs: {
    book: { component: true, properties: { title: { type: 'string' } } },
  },
}]
let load = async (_plugin: string, facet: string) =>
  facet == 'vocab' ? { docs } : null

let shelf = new Durable(
  { storage: durable(), acceptWebSocket() {}, getWebSockets: () => [] },
  composed({ plugins: ['shelf'] }, load),
)
await shelf.fetch(
  new Request('https://do/apply', {
    method: 'POST',
    body: JSON.stringify([{ entity: { eid: 'b1' }, book: { title: 'Dune' } }]),
  }),
)
let read = await shelf.fetch(new Request('https://do/query?q=.book'))
equal((await read.json())[0].book, { title: 'Dune' })
```

## Hosting a server on yaks.app

Use `@yaks/durable-object/server` in the app worker. Each installation gets one
private SQLite graph. The server runs the configured plugins' hooks, rules and
effects there. The app's HTTP routes and its MCP commands reach that same graph.
The raw graph endpoints such as `/query` and `/apply` stay private.

Here a command adds a book to the graph, a route lists the books, and the object
and its namespace are stand-ins:

```ts
import { mount, server } from '@yaks/durable-object/server'
import { mint } from '@yaks/graph'
import { equal } from '@yaks/testing'
import { valuedRuns } from '@yaks/tools/routes'
import { durable } from './testing.ts'

let Server = server({
  plugins: ['@yaks/api', '@yaks/tools', '@yaks/mcp', 'shelf'],
}, {
  shelf: {
    vocab: {
      docs: [{
        $defs: {
          book: { component: true, properties: { title: { type: 'string' } } },
          book_add: {
            tool: true,
            applied: true,
            description: 'Shelve a book',
            input: { title: { type: 'string' } },
            required: ['title'],
            outputSchema: { type: 'object' },
          },
        },
      }],
    },
    tools: {
      runs: () =>
        valuedRuns({
          book_add: async (g, { title }: { title: string }) => {
            await g.apply([{ entity: { eid: mint() }, book: { title } }])
            return { added: title }
          },
        }),
    },
    routes: {
      routes: (host) => [{
        method: 'GET',
        path: '/titles',
        handle: async () =>
          Response.json(
            (await host.graph.read('.book')).map((row) => row.book),
          ),
      }],
    },
  },
}, { commands: { book_add: { worker: '/add', floor: 'editor' } } })

let object = new Server(
  { storage: durable(), acceptWebSocket() {}, getWebSockets: () => [] },
  {},
)
let namespace = { idFromName: (name: string) => name, get: () => object }
let call = (path: string, init?: RequestInit) =>
  mount(namespace, new Request('https://space.test/shop/' + path, init))
let add = (role: string) =>
  call('add', {
    method: 'POST',
    body: JSON.stringify({ title: 'Dune' }),
    headers: {
      'x-yak-app': 'shop',
      'x-yak-person': mint(),
      'x-yak-role': role,
    },
  })

equal((await add('viewer')).status, 403)
equal(await (await add('editor')).json(), { added: 'Dune' })
let listed = await call('titles', { headers: { 'x-yak-app': 'shop' } })
equal(await listed.json(), [{ title: 'Dune' }])
```

In a deployed app the same call takes the app's own modules. The following is
the worker's entry; it assumes the deployment supplies the worker bindings and
the app publishes `commands` in its [vocabulary](https://yaks.app/docs/code.md).
It runs only as a Worker with those modules beside it:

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

## What held a request

An object runs one piece of work at a time, and its clock stands still while
that work computes, so a request that waited says so only by arriving late.

- `./held`: `held()` keeps what the object ran lately and the rows each piece
  read, so a late request names the work that held it. `lateness` is how late a
  request arrived, and `filled` whether the rows read account for the wait.
- `./at-work`: `atWork(host)` runs each piece of an object's work, counts the
  rows it reads to it, and says which one a call runs within
- `./object-state`: `ObjectState`, what the runtime gives a store's object;
  `Time`, the time it keeps, with `clockOf` and `timeOf`; and `yielded`, which
  lets waiting requests in between pieces of a long run
- `./stage`: `once()` runs a start once and holds every caller that arrives
  before it finishes. `timed` reports a start, settle or replay that was slow.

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
send again for, and `killed(error)` a kill for the CPU or memory limit.
`striking(hear)` tells `hear` of each such kill a statement of the object meets,
as it is met, since the code that ran the statement may answer the failure
itself; it answers what stops it. `opaque(error)` is the runtime's own internal
error, which names only a reference: the work is tried again, and reported if it
keeps failing. `retried(send, replayable, retry, wait)` sends a call again while
it fails in words `retry` knows (`evicted` by default), pausing before each
resend as `backoff` says; `wait` waits a pause out, `jittered(clock)` by default
(half of it or more, on the runtime's clock unless given one), and a test hands
its own.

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

```ts
import { evicted, retried } from '@yaks/durable-object/resets'
import { equal } from '@yaks/testing'

let sends = 0
let answer = await retried(
  async () => {
    if (++sends == 1) {
      throw new Error('Durable Object reset because its code was updated.')
    }
    return 'ok'
  },
  true,
  evicted,
  () => Promise.resolve(), // no pause here
)
equal([answer, sends], ['ok', 2])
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

## Child stacks

The graph facet lends the children named `durable-object`
([@yaks/host](../host/README.md#child-stacks)): each child of a meta-stack is an
object of a namespace, named by the child's name.

```json
{
  "use": "@yaks/durable-object",
  "with": {
    "binding": { "binding": "STORE" },
    "at": "enam",
    "objects": { "home": "home/ord" },
    "kinds": { "space": { "binding": { "binding": "SPACES" } } }
  }
}
```

`at` is the location hint a new object is created with. `objects` names the
object of a child that stands under another name: an object never moves, so a
child that moved has a new one. `kinds` places a kind in a namespace of its own,
with its own `at` and `objects`, for objects of another class.
`children(options)` (`@yaks/durable-object/children`) is the same loan without a
config.

## Workers beside an object

The graph facet also lends the bell of a stack's
[workers](../host/README.md#workers), each a Worker bound as a service:

```json
{
  "use": "@yaks/durable-object",
  "with": { "workers": { "letters": { "binding": "LETTERS" } } }
}
```

`rung(name, config, load, given)` (`@yaks/durable-object/rung`) is that Worker's
default export. It answers a ring at once, then takes the ringing object's runs
in `waitUntil`, through the children loan. Cloudflare cuts such work after 30
seconds, so it stops taking runs after 15.

A worker whose runs take minutes works in **rooms**: Durable Objects of its own,
of the class `rung(...).Room`, which the Worker exports and `given` hands back
as `rooms`, their namespace. The ring starts a room's alarm, which the runtime
gives 15 minutes; it takes runs for the first 5, or for `staying` ms where
`given` says so, which leaves a long run more of the 15. A room takes `max` runs
at once, what one isolate should hold, and when full rings the next room. So as
many rooms work as there is work for, each in an isolate of its own, and no
total is configured. Give the Worker a deferred `code_update_strategy`, so a
deploy waits for the runs a room holds.

The bell can also be a Queue's producer, its consumer the same export's `queue`.
It acknowledges every message: a run left undone is still a row, and its store
rings again. A Queue delivers a ring sent during a long run only as a batch
finishes, however early the message is acknowledged, so a long run belongs in a
room.

```ts ignore
export default rung('letters', config, load, (env) => ({
  children: children({ binding: env.STORE }),
  headers: { 'x-yak-kernel': '1' },
}))
```

A worker that serves many objects, each with a sender or options of its own,
hands back `of(ring)`: what it is lent for the object that rang, by the ring's
`name` and `about`, over the rest. The worker is composed anew for each such
ring; where `of` answers nothing, one composition serves the whole kind.

A deploy can reset the object partway through a call. The Worker sends a claim
or a read again, as `retried` paces it; a run's writes are not repeated by the
door, since they may have landed.

The object serves claims only to requests it trusts, which `composed` is told by
`trust(request, graph)`. The object's alarm rings again for what is still ready
(its `workers` work).

## API

`@yaks/durable-object` exports everything below. A reader of the object's
storage that holds no socket imports `@yaks/durable-object/sql` (`driver`),
`/store` (`storage`), `/resets` (the reset helpers), `/binding-waits` (how long
a bucket call or queue send may take), `/door` (the door to an object),
`/ceiling`, `/measured`, `/keys` or `/alarm` alone, without `sockets` and the
`@yaks/api` dispatch it brings:

| Export                                                  | Purpose                                              |
| ------------------------------------------------------- | ---------------------------------------------------- |
| `storage(ctx.storage, vocab, base?)`                    | Creates an `@yaks/sqlite` `Store`                    |
| `driver(ctx.storage, observe?)`                         | Creates the underlying synchronous SQLite `Driver`   |
| `freely(ctx.storage, observe?)`                         | A `driver` the ceiling counts and never refuses      |
| `keys(ctx.storage)`                                     | The async key-value calls, counted by the ceiling    |
| `profile(emit)`                                         | Aggregates cursor costs into bounded summaries       |
| `job`, `jobs`                                           | Replayable work, run by a caller or the alarm        |
| `queryMemory`, `queryJson`, `QueryPage`                 | Bounds the memory an object's reads hold             |
| `plan`, `page`, `copied`, `arrived`, `ending`, `chunks` | Copy a database into another object                  |
| `snapshot`, `restored`, `swept`, `expired`              | Read a database at one instant while it serves       |
| `readCopy(driver, ask)`                                 | Answers one request of a copy                        |
| `handoff(bucket, name)` (`/rewind`)                     | Pages of a rewind, kept outside the database         |
| `notes(storage, options)` (`/notes`)                    | An object's own bookmarks, by the time of its writes |
| `bounded(ctx.storage, options?)`, `ceiling(options?)`   | Report a scan or a runaway, and stop the object      |
| `stopped(error)`                                        | Whether a failure is a stop, here or across a stub   |
| `Durable`, `Spec`, `Opened`, `State`                    | The object class and what makes one kind of object   |
| `clock(ctx.storage, works, options?)`, `Work`           | The one alarm loop, in slices                        |
| `composed(config, load, options?)`, `planned`, `lent`   | An object's spec, and its plan, from a config        |
| `sockets(subs, ctx)`                                    | Returns `accept`, `message`, `close`, and `wake`     |
| `seated(subs, ctx, report, seats)` (`/seats`)           | Sockets that close when their person's seat is lost  |
| `stubOf(ns, name, hint?)`, `Namespace`, `Stub`          | An object's stub by name, placed by a hint           |
| `doorOf(send, scrub?)`, `Door`, `Send`, `Call`          | A request built from scratch for every call          |
| `resending(door, { report?, wait? })`, `IDEMPOTENCY`    | A door that sends a call again across a reset        |
| `reset(response)`, `thrown(response)`                   | A reset an object answered, read or thrown           |
| `prohibited`, `reserved`                                | Identify internal runtime tables                     |
| `moved`, `replaced`, `evicted`, `killed`, `opaque`      | Tell a reset of this instance from a failure         |
| `striking(hear)`                                        | Hear of each kill a statement meets                  |
| `vacating(run, ctx.storage, clock?, every?)`, `LOOK`    | Fail a request whose instance was replaced           |
| `retried`, `backoff`, `jittered`                        | Send a call again when the object was reset or lost  |
| `DurableStorage`, `DurableSql`, `SqlCursor`, `SqlValue` | Structural storage types                             |
| `Hibernation`, `Wire`, `Sockets`, `Store`               | Structural socket and store types                    |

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

## Object storage export

`objectBackup(storage, ask)` in `@yaks/durable-object/backup` returns a physical
snapshot stream or a refusal. It does not open the app graph or schedule alarms.
The snapshot's `beside` contains the shared SQLite KV keyspace and the alarm
time sampled in the same synchronous cut, including values written through the
async KV API. `backupState(beside)` decodes these values and returns
`{ kv, alarm }`; apply them to empty storage, and arm the alarm only when
restored effects are allowed to run. An export refuses a KV encoding larger than
2 MiB or a value it cannot encode. Its SQL pages and cleanup follow the snapshot
bounds above.

A host may supply a bookmark implementation that samples the current committed
state at invocation and changes whenever SQL, KV or alarms change. With that
contract, the closing line carries a post-cleanup bookmark only when the
bookmarks at the cut and immediately before cleanup agree. A host with no proof
of that contract must leave bookmarks disabled. Metering reports the runtime SQL
cursor counters where available, KV keys read, one request, and elapsed time.
Use Workers Observability for actual CPU and provider billing; elapsed time
reported by the method is not CPU time.

## Object storage restore

`restoreObject(storage, body)` (`@yaks/durable-object/backup`) imports a
verified snapshot stream into an empty, unbooted object. It refuses existing SQL
tables, KV entries or an alarm. The importer recreates SQL definitions and rows,
then writes KV. It returns `{ at, alarm }` without setting the alarm. A failed
streamed import can leave partial data; discard the isolated object or namespace
rather than opening it or retrying into it.

`snapshot(driver, { isolated: true, beside })` streams a staged database without
adding snapshot triggers. Use it only when the caller holds exclusive access and
does not write until the stream closes.
