# @yaks/api

Serves graph writes, queries, and live query subscriptions through an HTTP and
WebSocket request handler. Your application supplies the
[graph](../graph/README.md#data-model), authentication policy, and server
runtime.

A **handler** takes a `Request` and returns a `Response`, synchronously or
asynchronously (`Handler`). A **route** gives a handler an HTTP method and path
(`Route`): `{ method: 'GET', path: '/health', handle }`. A **filter** checks
each request before a route answers it, refusing the request by throwing
(`Filter`).

A **subscription** holds a [query](../query/README.md#query-model) and pushes
its answer to one client when a committed [batch](../graph/README.md#data-model)
affects it. A **frame** is one subscription message (`Frame`), such as
`{ id: 'books', bundles: [...] }`. A **sink** receives frames (`Sink`). The
**subscription registry** keeps subscriptions for sinks (`Subs`). It lives in
memory; keep it, or its handler, between requests.

## Install

```sh
deno add jsr:@yaks/api
# or: npx jsr add @yaks/api
```

## Use

The handler can be called directly, without binding a port:

```ts
import { api } from '@yaks/api'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

const vocab = loadVocab({
  $defs: {
    book: {
      component: true,
      type: 'object',
      properties: {
        title: { type: 'string' },
        price: { type: 'number' },
      },
    },
  },
})
const g = graph({ vocab, storage: ram(vocab) })
const handle = api({ graph: g })
const bundles = [{ entity: { eid: 'b1' }, book: { title: 'Dune', price: 12 } }]
const written = await handle(
  new Request('https://shop.test/apply', {
    method: 'POST',
    body: JSON.stringify(bundles),
  }),
)
equal(written.status, 200)
equal(await written.json(), bundles)
const answer = await handle(new Request('https://shop.test/query?q=.book'))
equal(await answer.json(), bundles)
const declarations = await handle(new Request('https://shop.test/vocab'))
equal((await declarations.json()).docs, vocab.docs)
```

| Endpoint         | Request                                                           | Response                             |
| ---------------- | ----------------------------------------------------------------- | ------------------------------------ |
| `POST /apply`    | JSON array of [bundles](../graph/README.md#data-model), or NDJSON | Applied bundles                      |
| `GET /query?q=…` | URL-encoded query                                                 | Bundles or an aggregate value        |
| `POST /query`    | JSON string or `{"q":"…"}`                                        | Same as GET                          |
| `/ws`            | WebSocket upgrade                                                 | Subscription frames                  |
| `GET /vocab`     | GET                                                               | `{ docs, keywords }` for `loadVocab` |
| `GET /who`       | GET                                                               | The actor, and what `standing` says  |

`/apply` returns [patches](../graph/README.md#data-model) and graph-generated
changes, rather than every stored component. A deleted row the caller may not
read is left out, and the `x-yak-unread` header counts those. `?check=1` runs
the write pipeline and rolls the transaction back; effects do not run. It
reserves nothing and provides no transaction across graphs. A subsequent write
can still fail.

A [batch](../query/README.md#batches), such as `$t .task; .comment.target=$t`,
is answered by an array holding each bundle's answer in order. `live=1` and
`/ws` take one bundle.

`GET /query?live=1&q=…` uses the subscription registry's `snapshot`: stored
bundles with current relayed values. Ordinary `/query` reads stored data,
including saved relayed values. A saved value does not count as a connected
writer's presence after that writer disconnects.

### Keyed JSON writes

A **receipt** is the canonical applied answer kept atomically with a successful
JSON `POST /apply` carrying `Idempotency-Key`. Resend the same key and exact
body after a lost answer: aliases and `$was` are accepted once, and a replay
returns the original answer without another mutation. A key is its writer's:
every door keeps a receipt under the writer (`by` and `via`) and key as one name
(`@yaks/api/log` `receiptKey`), so two writers' same key are two writes. Reusing
an `outbox:` key with a different body is refused.

```sh
curl -X POST http://localhost:3000/apply \
  -H 'Idempotency-Key: outbox:my-unique-write' \
  -H 'Content-Type: application/json' \
  -d '[{"entity":{"eid":"$note"},"doc":{"title":"Remember"}}]'
```

A receipt under an `outbox:` key, as `@yaks/sync` and `@yaks/client` send, has
no expiry: durable outboxes may replay after any offline interval. One under any
other key is kept for ten minutes, the resend window of a server retrying a call
(`@yaks/durable-object`). Only a SHA-256 digest binds the request body; the body
itself is not retained. The canonical answer is retained before caller answer
projection and projected again when replayed.

Receipts are kept in the host's write log (`@yaks/api/log`), in plain tables the
storage keeps beside the graph (`@yaks/sqlite` `writes`), never graph rows, and
inserted in the transaction that commits the write. So the log must be on the
graph's own connection: a SQLite store hands it out as `writes`, and the door
takes it:

```ts ignore
let store = storage(open('graph.db'), vocab)
Deno.serve(
  api({ graph: graph({ vocab, storage: store }), writes: store.writes }),
)
```

A composed host hands its store's write log to `@yaks/api/graph` and
`@yaks/api/routes` itself. One that keeps its own `door` over the log gives the
graph facet that door's `plugin` as the `log` option. This includes custom
servers used with `@yaks/sync` or `@yaks/client`, whose ordinary writes carry
idempotency keys. A keyed write to a door with no `writes` is refused, not
retried as an unkeyed write. Dry runs (`?check`) do not consume keys. Keyed
NDJSON imports are refused because they span transactions; unkeyed requests keep
their ordinary behavior.

A host decides what surrounds a commit and gives it to the apply door as data
(`Applying`, which `api` takes too, or `applier` alone): `trust`, the requests
it trusts and the graph they write through, which admits server-owned properties
and may keep the last write's provenance with `?stamp=0`; `authorize`, today's
authority to write, asked before a durable outbox write is told a kept answer;
and `log`, a door over the write log (`@yaks/api/receipts` `door`) that also
keeps the input it could not commit yet. Binary envelopes are decoded in the
graph's words, sent or kept. A constraint the batch broke is its refusal, not a
server failure.

## Exports

| Import              | Exports                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@yaks/api`         | `api`, `Options`, `Handler`, `Route`, `routed`, `Filter`; `Authenticate`, `asking`, `signed`, `PeerWriter`; `ask`, `applier`, `Applier`, `Applying`, `Trusted`, `pour`, `poured`, `CHUNK`, `WriteContext`; `published`; `subscriptions`, `Subs`, `Listening`, `Ask`, `Frame`, `Sink`, `Opening`, `Timer`; `attach`, `clockReply`, `decode`, `Incoming`, `queue`, `receive`, `sink`, `Socket`, `Upgrade`; `denoUpgrade`, `denoListen`, `Listen`, `Listener`, `Addr`; `json`, `refusal`, `refuse`, `fault`, `faults`, `Reporter`, `Tags`, `FILED`, `Refusal`, `Unauthorized`; `served`, `requested`, `agent`, `Report`, `Watch`, `Answered`; `timed` |
| `@yaks/api/access`  | `secured`, `foreign`: who a machine's HTTP listener answers, and why a request may be another site's page                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `@yaks/api/vocab`   | `apiDoc`, `docs`, `description`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `@yaks/api/routes`  | `handler`, `Hosting`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `@yaks/api/tools`   | `runs`, `Serving`, `PORT`, `HOSTNAME`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `@yaks/api/reached` | `reached`, `Reached`, `beside`, `watched`: subscriptions over graphs a host asks but cannot watch, or watches another keeps                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `@yaks/api/recall`  | `recallFrom`, `afresh`: what a watch's first answer reads outside the graph, kept for the asks a write sets off later                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `@yaks/api/pool`    | `pool`: one copy of equal data that many holders share, held weakly                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `@yaks/api/refuse`  | `json`, `refusal`, `refuse`, `fault`, `faults`, `Reporter`, `Tags`, `FILED`, `Refusal`, `Unauthorized`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `@yaks/api/asset`   | `text`, `bytes`: a file a package ships, read through the module loader                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

## Form and JSON submissions

`submission(request, limit)` from `@yaks/api/body` reads either a JSON object
(`{ json }`) or a URL-encoded form (`{ fields }`). The latter keeps repeated
values in `fields.getAll(name)`. `urlencoded(request)` checks the media type
without reading the body, so the handler can choose HTML or JSON for errors.

The optional limit counts bytes. A larger declared length or a stream crossing
the limit returns `{ error: 'too_large' }`. An empty JSON body yields an empty
object. Invalid JSON and non-object values return `{ error: 'bad_request' }`.

`nested(fields)` reads bracketed names, as Rails, Rack and PHP forms write them
(`account[people][0][name]`), as nested objects. A name that is not well formed
stays whole, and a later value replaces an earlier one.

## Query answers

A query with `.fields` returns narrowed bundles and separate bundles for
entities reached through references. Aggregate queries return a value instead of
bundles. Both GET and POST use the same query syntax and storage support.

```ts
import { api, type Frame, subscriptions } from '@yaks/api'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

const vocab = loadVocab({
  $defs: {
    book: {
      component: true,
      type: 'object',
      properties: {
        title: { type: 'string' },
        price: { type: 'number' },
      },
    },
  },
})
const g = graph({ vocab, storage: ram(vocab) })
await g.apply([{ entity: { eid: 'b1' }, book: { title: 'Dune', price: 12 } }])
const handle = api({ graph: g })
const ask = async (q: string) =>
  (await handle(
    new Request('https://shop.test/query', {
      method: 'POST',
      body: JSON.stringify({ q }),
    }),
  )).json()
equal(await ask('.book&.count'), { count: 1 })
equal(await ask('.book&.distinct=book.price'), { distinct: ['12'] })
equal(await ask('.book&.tally=book.price'), { tally: { '12': 1 } })
equal(await ask('.book&.fields=book.title'), [{
  entity: { eid: 'b1' },
  book: { title: 'Dune' },
}])
const subs = subscriptions(g)
const frames: Frame[] = []
const to = (frame: Frame) => {
  frames.push(frame)
}
await subs.open(to, 'titles', '.book&.fields=book.title')
equal(frames[0].coverage, { b1: { book: ['title'] } })
await subs.open(to, 'count', '.book&.count')
equal(frames[1].count, 1)
await subs.drop(to)
```

### Batched reads

`@yaks/api/read-batches` provides `gatherReads(options)(door)` and
`readBatch(request, query, reset?)`. The client batches eligible `/query`
requests from the same invocation into one `/reads` request, then returns each
caller's status, body, and `x-yak-directory-revision` header separately. The
server uses the same query handler for every line. A host may supply a reset
predicate to return a failure for the whole batch, so the client can retry it.

## Authentication and caller context

`authenticate(request)` runs on every request, including reads and WebSocket
upgrades. Its [actor](../graph/README.md#data-model) replaces client-supplied
`$actor` on every incoming bundle. Omitting it, or returning `null`, permits
unattributed requests. Throw `Unauthorized` to answer with HTTP 401.
Authentication does not decide which entities or properties a caller may access;
the graph and application supply that policy.

A graph that keeps no sessions of its own names its callers by asking the door
of one that does: `asking(url)` sends a request's `x-via` to that door's
`GET /who` and answers its actor. A host composes it as `@yaks/api` with
`{ "who": "<base URL>" }`, as yak.sh's tracker asks yak.sh.

`standing(request, actor)` is what `GET /who` says of a caller beside the actor
`authenticate` named: whether they may read and write, say, or where they sign
in. It is the host's to word, and its keys never replace `by` or `via`, so a
graph asking the door is told only who is calling. Without it, `/who` answers
the actor alone, `null` for nobody. `whoDoor({authenticate, standing})` is that
door by itself, for a host whose other doors are its own.

`write(request, bundles)` adds caller context before signing a JSON batch or
each NDJSON chunk, including checked writes. `read(request)` supplies graph
`ReadOpts` for queries, socket frames and applied write replies. Applied replies
use the graph's answer hooks with `patch: true`, so callers receive their own
vocabulary while storage keeps the graph's vocabulary.

```ts
import { api, signed, Unauthorized } from '@yaks/api'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

const vocab = loadVocab({ $defs: {} })
const g = graph({ vocab, storage: ram(vocab) })
const handle = api({
  graph: g,
  authenticate: () => {
    throw new Unauthorized('sign in')
  },
})
const response = await handle(new Request('https://shop.test/vocab'))
equal(response.status, 401)
equal(await response.json(), { error: 'Unauthorized', message: 'sign in' })
equal(
  signed([{ entity: { eid: 'b1' }, $actor: { by: 'untrusted' } }], {
    by: 'member',
  }),
  [{ entity: { eid: 'b1' }, $actor: { by: 'member' } }],
)
```

## Streaming imports

A **chunk** is the group of up to `CHUNK` (50) input bundles that `pour` applies
in one transaction. Send `application/x-ndjson` to `/apply`: one bundle per
line, with blank lines skipped. `poured` accepts any content type containing
`ndjson`. Request and response bodies are streamed; each completed chunk emits
its applied input bundles, omitting additional entities generated by the graph.

```ts
import { api, poured } from '@yaks/api'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

const vocab = loadVocab({
  $defs: {
    book: {
      component: true,
      type: 'object',
      properties: {
        title: { type: 'string' },
      },
    },
  },
})
const g = graph({ vocab, storage: ram(vocab) })
const handle = api({ graph: g })
const bundle = { entity: { eid: 'b1' }, book: { title: 'Dune' } }
const input = () =>
  new Request('https://shop.test/apply?check=1', {
    method: 'POST',
    headers: { 'content-type': 'application/x-ndjson' },
    body: '\n' + JSON.stringify(bundle) + '\n',
  })
equal(poured(input()), true)
const checked = await handle(input())
equal((await checked.text()).trim(), JSON.stringify(bundle))
equal(await g.read('.book'), [])
const committed = await handle(
  new Request('https://shop.test/apply', {
    method: 'POST',
    headers: { 'content-type': 'application/x-ndjson' },
    body: JSON.stringify(bundle),
  }),
)
equal((await committed.text()).trim(), JSON.stringify(bundle))
equal(await g.read('.book'), [bundle])
```

The status stays 200 once streaming starts. A failure is the final response
line: `{ error, message, line, committed }`. `line` is a 1-based input line
number; `committed` counts input bundles in successful preceding chunks. The
failed chunk rolls back; earlier chunks remain committed. For an apply failure,
the handler checks the chunk with one bundle omitted at a time to locate the
failure. If no single omission succeeds, it reports the chunk's first line.
Processing stops after the failure; the reported line need not be the only bad
line or the last line read.

Under `?check=1`, `committed` counts bundles that passed checks, and later
chunks cannot depend on entities earlier chunks would have created. A `$name`
[alias](../graph/README.md#ids-and-names) resolves only within its chunk; use
known eids for references across chunks.

## Outgoing bundles

`published` omits components declaring `sync: none` from HTTP responses, socket
frames and projection coverage. It preserves identities, aliases, stamps and
deletion markers without changing stored bundles.

```ts
import { published } from '@yaks/api'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

const vocab = loadVocab({
  $defs: {
    local: {
      component: true,
      type: 'object',
      sync: 'none',
      properties: {
        note: { type: 'string' },
      },
    },
  },
})
const bundle = { entity: { eid: 'b1' }, local: { note: 'this node' } }
equal(published(vocab, [bundle]), [{ entity: { eid: 'b1' } }])
equal(bundle.local.note, 'this node')
```

## Subscriptions

`subscriptions(graph)` observes the graph's `effect` phase, including direct
application writes. `open` sends the current answer and subsequent changes;
`close` closes one subscription; `drop` closes every subscription for a sink.
`subscribe: true` selects the **raw feed**, which sends each committed batch
without an initial answer. `commit` admits bundles from another process, and
`restore` opens saved subscriptions together, sharing initial reads.

```ts
import { type Frame, subscriptions } from '@yaks/api'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { equal, until } from '@yaks/testing'

const vocab = loadVocab({
  $defs: {
    book: {
      component: true,
      type: 'object',
      properties: {
        price: { type: 'number' },
      },
    },
  },
})
const g = graph({ vocab, storage: ram(vocab) })
const subs = subscriptions(g)
const frames: Frame[] = []
const to = (frame: Frame) => {
  frames.push(frame)
}
await subs.restore([{ sink: to, id: 'cheap', query: '.book.price<20' }])
equal(frames[0].bundles, [])
await g.apply([{ entity: { eid: 'b1' }, book: { price: 12 } }])
await until(() => frames.length == 2)
equal(frames[1].bundles, [{ entity: { eid: 'b1' }, book: { price: 12 } }])
await g.apply([{ entity: { eid: 'b1' }, book: { price: 25 } }])
await until(() => frames.length == 3)
equal(frames[2].gone, ['b1'])
await subs.close(to, 'cheap')
await subs.open(to, 'all', true)
await g.apply([{ entity: { eid: 'b2' }, book: { price: 10 } }])
await until(() => frames.length == 4)
equal(frames[3].id, 'all')
await subs.drop(to)
```

Query frames contain current matching bundles and `gone` eids for deleted
entities or entities that stopped matching. A refresh may send the whole answer.

Every frame carrying rows, `gone` eids or a reduction says the store's
`revision` when it was sent, which its rows are no newer than, and `since`, the
revision of its subscription's frame before it (absent on the first). The
registry's revision moves on with every commit it hears and every change its
`revision` token reveals; it starts at the time (`now`), so a registry made
again after a restart starts past every frame the last one sent. A frame
carrying only relayed or transient values says no revision. A subscriber can
tell a frame older than a row it holds, or one whose `since` it never heard
(@yaks/sync). Queries that can test one entity at a time use
[@yaks/match](../match/README.md); queries with references, ordering, limits or
walks use dependency reads or refreshes. A refresh runs only after a commit
writes a component its query reads, on an entity it selects or on one a
reference or a walk passes through, or deletes an entity the query could have
read: a member of its answer, or any entity when the query reads past each
entity alone. A query with a text term or `.near` is read again after every
commit. Writes return at commit without waiting for subscriber reads; commits
arriving during a read share the next pass. A subscription's first answer is
sent when its read finishes, even when commits landed during it: those are
caught up after, by reading it again and sending what moved, so an answer the
store's writes move faster than it can be read is still heard.

A small answer of a query tested one entity at a time is held in memory and kept
current from what each commit moves. Subscriptions asking the same query with
the same options share it, and it outlives the last of them for a while: a
client that closes a subscription and opens it again is answered without a read.

For stores other graph instances can write, pass `revision` to
`subscriptions(graph, { revision })`: a function returning the store's change
token. `check()` compares it with the last observed token; a change discards
retained answers and sends active query subscriptions complete answers with
`reset: true`, so removed members leave the client too. Opening and restoring
subscriptions also check before reusing retained answers. A host can call
`check()` periodically; the routes handler does so automatically.

A `.fields` [projection](../graph/README.md#projections) carries `coverage` for
selected bundles. A covered property omitted from its bundle is absent; an
uncovered property was not read. Entities reached through references travel in
`peers`, with `peerCoverage` and `peerGone`, outside the selected set. Aggregate
queries send `{ id, count }`, `{ id, distinct }` or `{ id, tally }` on opening
and when their value changes. Initial query frames carry `transientReset` eids
and may carry [transient frames](../graph/README.md#transient-text).

`subscriptions(graph, { invalidate })` accepts an application dependency rule:
returning `true` from `invalidate(query, applied)` refreshes that subscription.
It does not discover dependencies outside the query automatically.
`refused(error, query)` is told of each subscription the registry refuses and
closes, the caller's own refusals included, for a host that knows whose query it
was to report.

`@yaks/api/reached` is a registry over graphs a host can ask but not watch, such
as the members of a [@yaks/reach](../reach/README.md) composition. It answers a
line with `read(line, opts, writer)`, as the watch's opener (the read it asks as
and the writer its socket holds, which `Subs.open` and `Opening` carry), whole
and with `reset`, and asks every line again when a member's graph moved
(`hear`), sending an answer only when it moved. A refusal is sent under its id
and the subscription stays open for the next change. `restore` with `quiet`
holds watches unasked until `resume` or the next `hear`.
`beside(subs, reached, borrows)` is one `Subs` of the two: the lines `borrows`
names go to the reach, and everything else (the graph's own lines, the raw feed,
relayed values) to `subs`, so a Durable Object's hibernatable sockets serve
both.

`watched({watch})` is a registry whose every line is a live watch another keeps,
such as a reach's (@yaks/reach `watch`): each frame goes out under the
subscription's id, a refusal said as one, and closing the subscription stops the
watch. It answers lines only: the raw feed is refused, and relayed values go
nowhere.

### Relayed values

A **relay** forwards `sync: peers` components to other sinks watching their
entities. It holds one value per entity and component under its last writer's
connection, merging partial patches. It never echoes a connection's own values.
A clear (`{ component: null }`), disconnect or declared duration expiry clears
that value. Raw feeds receive every relay; query subscriptions receive existing
values when they open or an entity joins their answer.

```ts
import { type Frame, subscriptions } from '@yaks/api'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

const vocab = loadVocab({
  $defs: {
    cursor: {
      component: true,
      type: 'object',
      sync: 'peers',
      durable: 'connection',
      properties: { x: { type: 'number' } },
    },
    position: {
      component: true,
      type: 'object',
      sync: 'peers',
      durable: 'forever',
      save: '.entity',
      properties: { x: { type: 'number' } },
    },
  },
})
const g = graph({ vocab, storage: ram(vocab) })
const subs = subscriptions(g)
const writer = (_frame: Frame) => {}
const seen: Frame[] = []
const reader = (frame: Frame) => {
  seen.push(frame)
}
await subs.open(reader, 'all', true)
const cursor = { entity: { eid: 'b1' }, cursor: { x: 4 } }
await subs.relay(writer, [cursor])
equal(seen[0].relay, [cursor])
equal(await g.read('.cursor'), [])
equal(await subs.snapshot('.cursor.x=4'), [cursor])
await g.apply([{ entity: { eid: 'b1' } }])
await subs.relay(writer, [{ entity: { eid: 'b1' }, position: { x: 7 } }])
equal(await g.read('.position'), [{
  entity: { eid: 'b1' },
  position: { x: 7 },
}])
await subs.drop(writer)
equal(await subs.snapshot('.cursor'), [])
await subs.drop(reader)
```

Without `save`, relayed values stay outside storage. A `durable: 'connection'`
value clears when its writer disconnects. A duration such as `durable: '5s'`
remains available until that time after the latest write, even if its writer
disconnects. Another connection can take over by writing the same component;
that write restarts the duration. This lets an elected simulation owner hand off
its latest value without storing it.

A component's **save query** selects the stored entities whose latest relayed
value should be stored. For example,
`save: '.player (!position | .updated.at<="30s ago")'` saves only stored players
with no position yet or an update at least thirty seconds old. It does not
inspect the incoming value. A stored entity that never matches is never saved,
including an explicit clear.

The server checks on arrival and after relevant stored facts change. A relative
time condition is checked every second only while the stored entity satisfies
its other eligibility predicates. An entity lacking a required component owns no
clock retry. When a writer disconnects, its latest value remains pending until
the query matches; disconnect never bypasses the query. Every relay, with or
without `save`, passes `graph.admit` before it is held or forwarded. Admission
runs ordinary write checks as the connection's authenticated writer, including
ownership, request guards and schema constraints. Partial patches are checked
with the latest admitted peer value, and the relay forwards the checked result
after write hooks and rules. Certified plugins check temporary rows without
stored writes; other plugins use an ordinary dry run. Each save applies as the
connection's authenticated actor and vocabulary versions (`PeerWriter`). A
refused input leaves the previous accepted value intact; a refused save is sent
to its writer.

A query can select by relayed values; moving, clearing or expiring them changes
membership. Subscription `bundles` carry stored components, while `relay`
carries current relayed values. A projection through a reference cannot be read
over relayed values.

## WebSocket protocol

`attach` connects a socket to a subscription registry and drops its
subscriptions on close. `receive` dispatches one message; `decode` admits UTF-8
text of up to 64 KiB before JSON parsing. Oversized or malformed messages
produce a `refused` frame with a recoverable top-level id, or an empty id. They
do not close the socket or disturb other subscriptions.

```text
→ { subscribe: "<query>" | true, id: "<id>", acks?: true, frames?: true, page?: "<path>" }
→ { ack: "<token>" }
→ { unsubscribe: "<id>" }
→ { relay: Bundle[] }
→ { clock: <finite number> }
← { clock: <echoed number>, received: <epoch ms>, sent: <epoch ms> }
← { id, bundles, gone?, coverage?, peers?, peerCoverage?, peerGone? }
← { id, count } | { id, distinct } | { id, tally }
← { id, relay: Bundle[] } | { id, transient: TransientFrame[] }
← { id, refused: { error, message, … } }
← { frames: [{ id, … }, …], ack: "<token>" }
```

A **clock exchange** samples the server clock on the existing socket. The client
sends a finite numeric `clock` token (its request timestamp); the server echoes
it with `received` and `sent`, epoch milliseconds from `Date.now()` at receipt
and send. Clock replies go directly to that socket, without a subscription, ack
or durable read/write. Invalid clock tokens are not clock exchanges and follow
ordinary message validation.

`clockReply(socket, value, received, now?)` handles a decoded clock request and
returns whether it replied. Hosts with their own socket message boundary capture
`received` before dispatch and call it before subscription recovery or ack
queues. An injected `now` must return epoch milliseconds.

```ts
import { clockReply } from '@yaks/api'
import { equal } from '@yaks/testing'

const replies: unknown[] = []
const socket = { send: (text: string) => replies.push(JSON.parse(text)) }
equal(
  clockReply(
    socket,
    { clock: 12.5 },
    1_800_000_000_000,
    () => 1_800_000_000_002,
  ),
  true,
)
equal(replies, [{
  clock: 12.5,
  received: 1_800_000_000_000,
  sent: 1_800_000_000_002,
}])
equal(clockReply(socket, { clock: '12.5' }, 1_800_000_000_000), false)
```

A subscription's `page` is the path of the page that asked for it, which a
failure its reads meet names (@yaks/graph/asker); nothing answers by it.

An **ack** is the token a client echoes after applying a frame. With
`acks:
true`, subscription frames wait for their ack before more subscription
frames are sent. `frames: true` groups adjacent non-relay frames under one ack;
acknowledge only after applying the whole group. Relay-only frames carry no ack
or replay state. On reconnect, clients reopen subscriptions and resend relayed
values.

`queue` handles socket buffering and acks; `sink` queues frames until the socket
opens. Relay frames wait up to 16 ms and merge recent patches, retaining a clear
before a later partial patch. A membership or stored-data frame flushes
preceding relays first. Admission uses the component's declared pace, caps
unpaced traffic, and closes persistent floods. Rejected inputs leave accepted
values intact. Relay pace reads the registry's time, the `now` given to
`subscriptions`, unless `attach` was given one; @yaks/durable-object's sockets
also set their frame queues' timers with the registry's `timer`.

```ts
import { decode, type Frame, queue } from '@yaks/api'
import { equal } from '@yaks/testing'

const sent: (Frame & { ack: string })[] = []
const q = queue({
  send: (text) => {
    sent.push(JSON.parse(text))
  },
})
q.enable()
q.send({ id: 'books', bundles: [] })
q.send({ id: 'books', gone: ['b1'] })
equal(sent.length, 1)
q.ack(sent[0].ack)
equal(sent.length, 2)
equal(sent[1].gone, ['b1'])
equal(decode('{"unsubscribe":"books"}'), { value: { unsubscribe: 'books' } })
q.close()
```

A socket can be wired without an HTTP upgrade when the host already owns it:

```ts
import { attach, type Frame, type Socket, subscriptions } from '@yaks/api'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { equal, until } from '@yaks/testing'

const vocab = loadVocab({ $defs: {} })
const g = graph({ vocab, storage: ram(vocab) })
const subs = subscriptions(g)
const events = new EventTarget()
const frames: Frame[] = []
const socket: Socket = {
  readyState: 1,
  send: (text) => {
    frames.push(JSON.parse(text))
  },
  addEventListener: events.addEventListener.bind(events),
}
attach(subs, socket)
events.dispatchEvent(
  new MessageEvent('message', {
    data: JSON.stringify({ subscribe: '.entity', id: 'all' }),
  }),
)
await until(() => frames.length == 1)
equal(frames[0].bundles, [])
events.dispatchEvent(
  new MessageEvent('message', {
    data: JSON.stringify({ unsubscribe: 'all' }),
  }),
)
events.dispatchEvent(new Event('close'))
```

Durable writes use `/apply`; socket relays only carry `sync: peers` components.
`denoUpgrade` is the default WebSocket upgrade. Other runtimes supply an
`Upgrade` returning `{ socket, response }`; Cloudflare Workers can use
`workerUpgrade` from [@yaks/workerd](../workerd/README.md).

## Refusals and request reports

A **refusal** is the JSON error body sent to a caller (`Refusal`): its error
name, message, and enumerable details except `stack`. `refusal` constructs that
body; `refuse` adds the HTTP status from
[@yaks/graph](../graph/README.md#admission-and-schema-checks). `json` constructs
a JSON response. `fault` reports an error whose status is at least 500, with
where it was caught, leaving expected client refusals unreported. It goes to the
reporter a host installed with `faults`, which returns its removal, or to the
console while none is. Every failure this package catches goes there: a socket
message, a subscription refresh, a streamed import's failed line, and a server
failure `refuse` answers. Under `served`, that last one is reported with its
request instead, once. While a host's reporter hears them, an answer at 500 or
over that was reported carries the `FILED` header (`x-yak-filed`), so a caller
relaying it, another server or a page, files it no second time. A host gives
`api()` or `applier()` the `tags` it adds to what that door reports, such as
which of its stores it is; the reporter hears them beside `where`.

These are also `@yaks/api/refuse`, which loads none of the server: a process
that serves nothing, such as a `yak` command, installs its reporter with
`faults` from there.

```ts
import {
  faults,
  FILED,
  json,
  refusal,
  refuse,
  Unauthorized,
} from '@yaks/api/refuse'
import { Misfit } from '@yaks/graph/errors'
import { equal } from '@yaks/testing'

const caught: string[] = []
const remove = faults((_error, where) => {
  caught.push(where)
})
const error = new Unauthorized('sign in')
equal(refusal(error), { error: 'Unauthorized', message: 'sign in' })
equal(refuse(error).status, 401)
const gone = new Request('https://shop.test/books?token=x', { method: 'PUT' })
const broke = refuse(new Error('disk gone'), gone)
equal(broke.status, 500)
remove()
// The failure reached the reporter, named by where; the refusal did not. Its
// answer says so, and a caller relaying it files it no second time.
equal(caught, ['PUT /books'])
equal(broke.headers.get(FILED), '1')
equal(refuse(new Error('disk gone')).headers.has(FILED), false)
equal(await json({ ready: true }).json(), { ready: true })
// A write that did not fit the vocabulary is a `Refused` that says so.
const misfit = new Misfit('book.pages is a number')
equal(refusal(misfit), {
  error: 'Refused',
  message: 'book.pages is a number',
  misfit: true,
})
equal(refuse(misfit).status, 400)
```

| Status | Error names                                               |
| ------ | --------------------------------------------------------- |
| 400    | `Refused`, `Unsupported`, `SyntaxError`, `Unknown`        |
| 401    | `Unauthorized`                                            |
| 403    | `Denied`                                                  |
| 404    | `NotFound` (also unknown routes)                          |
| 405    | Wrong endpoint method, or `/ws` without an upgrade header |
| 409    | `Stale`                                                   |
| 500    | Unmapped error names                                      |

Socket refusals are frames, and streaming import refusals are final NDJSON
lines. An HTTP answer at 500 or over carries `x-request-id` and is handed to
`report` as a bundle with the **request component**, which records method, URL
without query string, matched route, status, duration and reduced user agent.
`served` watches any handler this way. An answer already carrying `x-request-id`
is not reported again. `report` chooses where to keep the bundle; the default
reports it through `fault`. `requested` constructs it and `agent` reduces a
`User-Agent`.

```ts
import { agent, requested, served, timed } from '@yaks/api'
import { type Bundle } from '@yaks/graph'
import { equal } from '@yaks/testing'

const request = new Request('https://shop.test/books?private=value')
const reports: Bundle[] = []
const handle = served(() => new Response('unavailable', { status: 503 }), {
  report: (bundle) => {
    reports.push(bundle)
  },
  route: () => '/books',
})
const response = await handle(request)
equal(reports[0].entity.eid, response.headers.get('x-request-id'))
equal(requested('r1', request, { status: 503, ms: 2 }).request, {
  method: 'GET',
  url: 'https://shop.test/books',
  status: 503,
  ms: 2,
})
equal(agent('curl/8.5.0'), 'curl 8.5.0')
const lines: string[] = []
const fetch = timed((line) => {
  lines.push(line)
}, () =>
  new Response('', {
    headers: { 'server-timing': 'read;dur=2' },
  }))
await fetch(request)
equal(lines, ['GET /books?private=value 200  read;dur=2'])
```

`timed` is a client fetch wrapper that prints the response's `Server-Timing`
header through a supplied callback, returning the response unchanged.

## Plugin routes and serving

`@yaks/api/routes` exports `handler(host)`, which composes plugin routes and
filters with the four endpoints. Exact paths take precedence over routes with a
compiled `pattern` (a `URLPattern`), followed by prefixes ending in `*`.
Patterns with more literal text and longer prefixes win within their groups.
Plugin order breaks ties. A route may pass by answering `null` (`Passing`), and
the next closest is asked. Only an exact route can override an endpoint.
[`toolRoutes`](../tools/README.md#http-route-and-views) compiles named tool
paths such as `/books/:id` and passes their parameters to the tool. Host commits
from `host.feed` reach the subscription registry as well as local graph commits.
When the host has no commit feed and `host.storage.revision` is available, the
handler checks it every second and resets query answers after a store change,
including writes from another process. Opening a query checks the revision
before reusing a retained answer. A host with a commit feed is never polled: the
feed carries every commit as patches, all those heard since its last call in one
pass (`subs.hear`), and when it missed some, query answers are reset as after a
store change. The checks and commit feed stop with `host.stopping`.

`handler(host, { under: '/api' })` answers the endpoints under that path as well
as at the root: `/api/query` is `/query`, and `/api/ws` upgrades as `/ws` does,
since the request is read, never rewritten. That is where a page's
`./api/client.js` finds its store's doors (@yaks/store's `routes` facet).
`pathOf(request, under)` (`@yaks/api/routed`) is the path the endpoints read.

```ts
import { routed } from '@yaks/api'
import { handler } from '@yaks/api/routes'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

const vocab = loadVocab({ $defs: {} })
const g = graph({ vocab, storage: ram(vocab) })
const route = {
  method: 'GET',
  path: '/health',
  handle: () => new Response('ready'),
}
equal(routed(route, 'GET', '/health'), true)
const checked: string[] = []
const handle = handler({
  graph: g,
  who: () => null,
  routes: [route],
  filters: [(request) => {
    checked.push(new URL(request.url).pathname)
  }],
})
equal(
  await (await handle(new Request('https://shop.test/health'))).text(),
  'ready',
)
equal(checked, ['/health'])
```

`@yaks/api/vocab` declares the request component and the `serve` tool.
`@yaks/api/tools` implements `serve`: it binds a TCP port, starts the host's
[duties](../cli/README.md#duties), and returns when the server stops. Port and
hostname come from tool arguments, then configuration, then `PORT` (8787) and
`HOSTNAME` (`127.0.0.1`). It reports the bound address on stderr while the call
remains running. Keep the listener on loopback when a local proxy such as
cloudflared serves it. A non-loopback TCP peer must present
`Authorization: Bearer <token>` on every request, including MCP, graph reads and
writes, plugin routes and WebSocket upgrades. Configure the credential in this
plugin's options as
`{"use":"@yaks/api","with":{"token":{"secret":"YAK_API_TOKEN"}}}`; the host
reads the secret from its vault for each request, so rotations take effect
immediately. Without a configured credential, remote requests receive 401. Host,
forwarded and session headers cannot identify a loopback peer.

A browser on this machine is a loopback peer too, whatever page it has open. So
a loopback request without the credential is answered 403 when it writes or
opens a socket with an `Origin` other than the address it asks for, or when it
asks for a public name the server was not given. Behind a proxy that keeps the
caller's `Host`, name each hostname it serves:
`{"use":"@yaks/api","with":{"hosts":["tasks.example.com"]}}`. IP addresses,
names without a dot and `*.localhost` need no entry, and a program that sends no
`Origin` can write.

Stopping, it takes no new connection, closes its sockets and lets the requests
in flight finish for `grace` seconds (`GRACE`, 10). After that it cancels `GET`,
`HEAD` and `OPTIONS` reads, cuts every answer still streaming that no admitted
write is producing (an MCP call's event stream), and waits for admitted writes
before returning. A read or an answer that never ends cannot hold the process. A
route whose streamed answer cannot be taken up where it was cut, such as a
model's reply, calls `finishes(request)`: that answer goes on for up to five
minutes more (`FINISH`), so a supervisor has to wait longer than that. `share`
lets a second server started the same way listen on the port at once
(SO_REUSEPORT; Deno needs `--unstable-net`, which this repository's deno.json
turns on), and `ready` names a file it writes its pid to once listening: a
replacement answers before the server it replaces stops, the way `yak restart`
hands yak.sh's web over ([@yaks/cli](../cli/README.md)). Without `share` a taken
port is refused. See [@yaks/tools](../tools/README.md) for tool execution and
[@yaks/cli](../cli/README.md) for host configuration.

A host configured with this package exposes the tool through `yak`:

```json
{
  "db": "graph.db",
  "plugins": ["@yaks/api"],
  "port": 8787
}
```

```sh
yak serve --config yak.json
# In another terminal, check the served vocabulary:
curl --fail http://127.0.0.1:8787/vocab
```

The following binds a local port, so it is excluded from documentation tests:

```ts ignore
import { api, denoListen } from '@yaks/api'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

const vocab = loadVocab({ $defs: {} })
const g = graph({ vocab, storage: ram(vocab) })
let port = 0
const server = denoListen({
  port: 0,
  hostname: '127.0.0.1',
  onListen: (addr) => {
    port = addr.port
  },
}, api({ graph: g }))
try {
  equal((await fetch(`http://127.0.0.1:${port}/vocab`)).status, 200)
} finally {
  await server.shutdown()
  await server.finished
}
```

### Doors for trusted callers

`trusted` adds POST doors at exact paths, each answered over the graph `trust`
gives the request. A caller the host does not trust gets a 404 there. A store
serves its effect workers this way (@yaks/effects `doors`).

## Limits

This package creates no database. [Storage](../graph/README.md#data-model)
adapters persist graph data; [@yaks/query](../query/README.md) defines query
syntax and the adapter decides which queries it supports. Authorization belongs
to the application and graph plugins. Feature packages own their routes, such as
[@yaks/mcp](../mcp/README.md)'s `/mcp`.

The handler uses standard web interfaces. `denoListen` and `denoUpgrade` look up
Deno at call time and throw outside Deno. Other runtimes provide their own
WebSocket upgrade, and runtimes that bind their own ports do not use `serve`.

## License

Apache-2.0
