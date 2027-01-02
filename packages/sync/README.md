# @yaks/sync

Synchronizes a client graph with a server, applies live query updates, and
reconciles optimistic writes or reverts them when refused. Use it with
[@yaks/graph](../graph/README.md#data-model) and a server implementing
[@yaks/api](../api/README.md).

A **Sync** is a graph's connection to a server, returned by `sync()`. It
registers a [plugin](../graph/README.md#data-model) that posts local
[bundles](../graph/README.md#data-model) to `/apply` and applies server updates
received on `/ws`.

A Sync holds [subscriptions](../api/README.md#subscriptions) under ids and
applies their [frames](../api/README.md#subscriptions). A subscription can ask
for a [query](../query/README.md#query-model) or `true` for the raw stream of
committed patches.

An **optimistic write** is a batch committed locally before the server answers
it. `report` receives a `Trouble`: the sent bundles,
[refusal](../api/README.md#refusals-and-request-reports) or transport error, and
whether the optimistic write was reverted. A subscription the server refuses is
reported the same way, with no bundles and its id as `subscription`. So is a
`sync: peers` value the writer may not relay (a 401 or 403), with neither: the
value stays in the local graph and no peer hears it. `Refusal` carries the
server's `error`, `message`, and optional error-specific fields.

## Install

```sh
deno add jsr:@yaks/sync jsr:@yaks/graph jsr:@yaks/ram jsr:@yaks/vocab
# Node projects: npx jsr add @yaks/sync @yaks/graph @yaks/ram @yaks/vocab
```

## Connect and write

Both HTTP and socket transports can be injected. This example supplies an HTTP
response in process; no server or network is needed. Applications normally use
the default global `fetch` and `WebSocket`.

```ts
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { sync } from '@yaks/sync'
import { equal } from '@yaks/testing'

const vocab = loadVocab({
  $defs: {
    book: { component: true, properties: { title: { type: 'string' } } },
  },
})
const g = graph({ storage: ram(vocab), vocab })
g.install()
const link = sync(g, {
  url: 'https://books.example',
  fetch: async (request) => {
    equal(request.method, 'POST')
    equal(new URL(request.url).pathname, '/apply')
    const sent = await request.json()
    equal(sent[0].book, { title: 'Dune' })
    return Response.json([{ entity: { eid: 'b1' }, book: { title: 'DUNE' } }])
  },
})
await g.apply([{ entity: { eid: 'b1' }, book: { title: 'Dune' } }])
equal((await g.get(['b1']))[0].book, { title: 'Dune' })
await link.idle()
equal((await g.get(['b1']))[0].book, { title: 'DUNE' })
link.close()
```

With synchronous storage and hooks, `apply()` commits locally synchronously.
Awaiting it does not await the server; `idle()` waits for the queued HTTP
requests to settle, including failures. Requests are sent serially in local
commit order. Use [RAM's adoption options](../ram/README.md) when the client
must accept server-assigned entity numbers.

An accepted response contains applied patches, including server-generated
numbers, stamps, and tombstones, rather than complete snapshots. The Sync
applies it with `trusted: true` and `replica: true`, excluding components the
client's vocabulary does not declare. What local rules added to server-stored
components is undone before that response lands.

A refusal reverts the sent properties and everything the write's rules added.
Caller-written local and peer values stay. A transport failure keeps the local
batch: the server may have applied it before the connection failed. There is no
automatic HTTP retry.

The refusal and unknown-outcome contracts run in `sync_test.ts`, each with its
own fixture; this example shows both outcomes together.

```ts ignore
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { sync, type Trouble } from '@yaks/sync'
import { equal } from '@yaks/testing'

const vocab = loadVocab({
  $defs: {
    book: { component: true, properties: { title: { type: 'string' } } },
  },
})
const g = graph({ storage: ram(vocab), vocab })
g.install()
await g.apply([{ entity: { eid: 'b1' }, book: { title: 'Dune' } }])
const trouble: Trouble[] = []
let unreachable = false
const link = sync(g, {
  url: 'https://books.example',
  fetch: () => {
    if (unreachable) throw new Error('connection lost')
    return Response.json({ error: 'Denied', message: 'read only' }, {
      status: 403,
    })
  },
  report: (t) => trouble.push(t),
})
await g.apply([{ entity: { eid: 'b1' }, book: { title: 'Changed' } }])
await link.idle()
equal((await g.get(['b1']))[0].book, { title: 'Dune' })
equal(trouble[0].reverted, true)
unreachable = true
await g.apply([{ entity: { eid: 'b1' }, book: { title: 'Unconfirmed' } }])
await link.idle()
equal((await g.get(['b1']))[0].book, { title: 'Unconfirmed' })
equal(trouble[1].reverted, false)
link.close()
```

A batch containing a deletion waits for the server in its entirety. Its
page-only and peer components are applied through the local graph only after the
durable deletion is accepted; peer components then leave over the socket. A
refusal or unknown outcome applies neither companion. Deletion has no local
inverse; an accepted response supplies the tombstones. The inverse patches for
optimistic writes affect touched properties and do not implement general
conflict resolution for overlapping writes.

A batch whose `$was` names an entity this replica doesn't hold waits for the
server the same way: the page read that entity from the server (a one-time read,
say), so only the server can judge the precondition. Nothing of the batch is
applied locally until the server answers, and its answer lands the entity.

`apply(bundles)` returns the server-applied bundles while keeping optimistic
local visibility. It uses the same queue and reconciliation as the plugin's
background graph writes. A write containing only browser-owned or relayed
components returns its local result without an HTTP acknowledgement. Deliberate
refusals reject with `WriteRefused` (`outcome: 'refused'`, `sent`, `refusal`);
transport or response failures reject with `WriteUnknown` (`outcome: 'unknown'`,
`sent`, `cause`). An unknown outcome keeps optimistic state because the server
may have committed. Callers retain their recovery copies while they reconcile or
retry. See [@yaks/client](../client/README.md#use) for the assembled mutation
interface.

`submit(bundles, key?)` uses the same HTTP queue but waits for the server to
resolve identity before applying its answer. It rejects on refusal or transport
failure. Its caller must remove browser-owned components first;
[@yaks/client](../client/README.md) does this for alias writes. `key` is sent as
the request's `idempotency-key`: a caller that sends the same batch again after
a `WriteUnknown` passes the same key, and a server that keeps a write log (a
yaks.app store) answers the resend as it answered the first instead of taking it
twice.

## Select outgoing state

The vocabulary owns
[sync, durable, pace, and save](../vocab/README.md#state-lifetimes). `syncOf`
and `durableOf` are re-exported from that package. This package selects
components for each transport:

An entity wearing `local{}` (declared by `localWords`) is page-only: none of its
components leave this node, however they sync elsewhere, and no frame from the
server changes it. `pageOnly` tests a row for the mark, `pageOnlyIn` lists the
page-only entities a list of writes names, and `asksPage` says whether a query
asks for them (`.local`).

| Helper                    | Result                                                                                             |
| ------------------------- | -------------------------------------------------------------------------------------------------- |
| `outbound(vocab, name)`   | Whether the component leaves this node (`sync` is not `none`).                                     |
| `stored(vocab, name)`     | Whether stored snapshots include it (`server`, or peers with `save`).                              |
| `local(vocab, name)`      | `'vault'` for local persistent state, `'memory'` for other local state, `null` for outgoing state. |
| `outward(bundles, vocab)` | Caller-written server components and writable properties, retaining `$was` and deletion requests.  |
| `inverse(bundles, vocab)` | Patches reverting a refused optimistic write.                                                      |
| `guessed(bundles, vocab)` | Patches undoing local rules' server-stored results before an accepted response.                    |

`local()` describes storage the caller must provide; it neither persists nor
expires data. Computed and stamped properties are excluded from outgoing writes,
as are patches added by local rules or later write phases.

The helpers recognize caller-written bundles through `$sent`, a
[request](../graph/README.md#data-model) containing the prior bundle. `asking`
adds it; `asked` tests it; `before` reads that prior bundle. `$ruled` records
rule-added bundles through `ruling` and `ruled`. `$echo` identifies server
updates through `echo` and `echoed`. `clean` removes all three requests. `SENT`,
`RULED`, and `ECHO` export their names.

```ts
import { loadVocab } from '@yaks/vocab'
import {
  asked,
  asking,
  before,
  clean,
  inverse,
  local,
  outbound,
  outward,
  stored,
} from '@yaks/sync'
import { equal } from '@yaks/testing'

const vocab = loadVocab({
  $defs: {
    book: { component: true, properties: { title: { type: 'string' } } },
    draft: {
      component: true,
      sync: 'none',
      properties: { text: { type: 'string' } },
    },
  },
})
const was = { entity: { eid: 'b1' }, book: { title: 'Dune' } }
const patch = {
  entity: { eid: 'b1' },
  book: { title: 'Changed' },
  draft: { text: 'local' },
}
const sent = asking(patch, was)
equal(asked(sent), true)
equal(before(sent), was)
equal(clean(sent), patch)
equal(outward([sent], vocab), [{
  entity: { eid: 'b1' },
  book: { title: 'Changed' },
}])
equal(inverse([sent], vocab), [was])
equal(local(vocab, 'draft'), 'vault')
equal(outbound(vocab, 'draft'), false)
equal(stored(vocab, 'book'), true)
```

Peer components travel over the socket. Each write commits locally immediately;
`pace` folds intermediate writes into one patch per entity and component. The
first write after a quiet interval leaves immediately; the last folded patch
leaves when the interval ends. Clearing a component sends immediately and
discards its folded patch. Values sent together share their pace timer.

The Sync keeps its own peer values across socket connections and sends them
again before resubscribing. The server associates each value with its latest
writing connection, so an older connection's close cannot clear the value
claimed by the newer connection. A saved peer snapshot cannot replace a newer
value this node is still writing.

```ts
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { hear, sync } from '@yaks/sync'
import { equal } from '@yaks/testing'

const vocab = loadVocab({
  $defs: {
    cursor: {
      component: true,
      sync: 'peers',
      durable: 'connection',
      pace: '100ms',
      properties: { x: { type: 'number' } },
    },
  },
})
const g = graph({ storage: ram(vocab), vocab })
g.install()
const events = new EventTarget()
const messages: unknown[] = []
const timers: { ms: number; fn: () => void }[] = []
const socket = {
  readyState: 0,
  send: (data: string) => messages.push(JSON.parse(data)),
  close: () => {},
  addEventListener: events.addEventListener.bind(events),
}
const link = sync(g, {
  url: 'https://books.example',
  connect: () => socket,
  timer: (fn, ms) => timers.push({ ms, fn }),
  fetch: () => {
    throw new Error('peer writes must use the socket')
  },
})
link.open()
socket.readyState = 1
events.dispatchEvent(new Event('open'))
await g.apply([{ entity: { eid: 'b1' }, cursor: { x: 1 } }])
await g.apply([{ entity: { eid: 'b1' }, cursor: { x: 2 } }])
// The socket was asked the time as it opened; then the first move goes at once.
const relays = () => messages.filter((m) => !('clock' in (m as object)))
equal(relays(), [{ relay: [{ entity: { eid: 'b1' }, cursor: { x: 1 } }] }])
timers.find((t) => t.ms <= 100)!.fn() // the cursor's pace
equal(relays()[1], { relay: [{ entity: { eid: 'b1' }, cursor: { x: 2 } }] })
await hear(g, {
  id: 'books',
  relay: [{ entity: { eid: 'b1' }, cursor: { x: 3 } }],
})
equal((await g.get(['b1']))[0].cursor, { x: 3 })
await link.idle()
link.close()
```

## Subscribe and reconnect

`subscribe(query, id?, opts?)` returns the subscription id. `subscribe(true)`
requests committed patches. Query syntax belongs to
[@yaks/query](../query/README.md#query-model).

The injected socket below shows readiness without network access. `onReady`
reports changes and refusals, including empty first answers; it does not call
the listener immediately. `onConnection` hears `true` each time the socket opens
and `false` each time an open one closes under it, so a page can say it is
reconnecting while its server is away.

```ts
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { sync } from '@yaks/sync'
import { equal } from '@yaks/testing'

const vocab = loadVocab({ $defs: {} })
const g = graph({ storage: ram(vocab), vocab })
g.install()
const events = new EventTarget()
const messages: unknown[] = []
const socket = {
  readyState: 0,
  send: (data: string) => messages.push(JSON.parse(data)),
  close: () => {
    socket.readyState = 3
  },
  addEventListener: events.addEventListener.bind(events),
}
const link = sync(g, {
  url: 'https://books.example',
  connect: () => socket,
  timer: () => {}, // the reconnect waits, which this example never runs
})
const readiness: boolean[] = []
const remove = link.onReady((_id, ready) => readiness.push(ready))
const connection: boolean[] = []
link.onConnection((open) => connection.push(open))
const id = link.subscribe(true, 'all')
equal(link.ready(id), false)
socket.readyState = 1
events.dispatchEvent(new Event('open'))
equal(Object.keys(messages[0] as object), ['clock']) // asked the time on open
equal(messages[1], { subscribe: true, id: 'all', acks: true, frames: true })
events.dispatchEvent(
  new MessageEvent('message', { data: JSON.stringify({ id, bundles: [] }) }),
)
equal(link.ready(id), true)
equal(readiness, [true])
link.refresh(id)
equal(link.ready(id), false)
socket.readyState = 3
events.dispatchEvent(new Event('close'))
equal(connection, [true, false])
link.unsubscribe(id)
remove()
link.close()
```

Frames land in order. Each packet is acknowledged after its frames finish
applying. Until the first answer arrives, local queries can return incomplete
cached data. `refusal(id)` exposes the refusal until a successful answer or an
unsubscribe clears it.

A frame that says its store's `revision` (@yaks/api) does not land when a row it
carries, or lists as gone, is held at a newer one, or when its `since` is not
the revision its subscription last landed: that subscription is asked again,
whole, its set kept until the answer replaces it, and frames still on their way
from before the asking are let go. A missed frame is also reported. A revision
is one number, or a number per store from a door over several (@yaks/reach),
compared on the stores both name. Rows keep their revision after they leave
memory, up to `REVISIONS` of them, so an older answer cannot bring an evicted or
deleted row back. `revisions()` is that bookkeeping, and `wire().ask(id)` asks a
subscription again this way.

A row a pending write holds keeps the write's copy whatever a subscription says
of it meanwhile. When the write is answered, a subscription that said something
other than the row now shown, the write's answer or its revert, is asked again.

A connection that held at least `held` (default 10 seconds) and dropped, as one
does when its server hands over to a replacement, is reopened within `spread`
(default 1 second), at a moment drawn at random, so the pages a deploy drops
together do not all come back in the same instant. A failed attempt, or a
connection that dropped before it held, is retried after a delay doubling from
`wait` (default 250 ms) to `most` (default 30 seconds), each drawn between half
of it and all of it; only a connection that held starts it again from `wait`.
`random` supplies the draws, and `timer` the reconnect and pace timers. Refused
subscriptions are not reopened automatically; explicitly subscribe on their id
to retry. The first successful frame after reconnecting replaces prior
membership, adding missing entities to `gone`. Cached data alone never makes a
subscription ready on a new connection.

A drop is recovered once the wire has **resumed**: the socket is open again and
every query it holds has been answered again, with the set as it now stands or
with a refusal (reported on its own, as `refused`). Nothing was missed, so
whatever closed it (a restart, a proxy, a laptop waking) says nothing. An outage
that has not resumed `most` after it began, because the server stays away or
takes the connection and never answers, is a failure: `report` receives a
`Dropped` error naming the close code and how long it has been down, once per
outage, while it lasts. A socket that reopened less than `quiet` before then
gets `quiet` from its opening to be answered before the outage is said. Its
`cause` says what the wire was waiting on: a socket that has not reopened, and
how many attempts it made, or the queries a reopened one has not had answered,
masked as a trace keeps them, and how long ago the server last said anything,
then the outage's last four reconnect attempts. Each attempt is named
(`identify`, a random UUID by default) and sends its name as `yak_socket`, so
the server's trace of that handshake can be found from the report. It reaches
the server whenever only the socket fails; a server that is away is seen by its
own reporting. When the server answers over HTTP but the last attempt was made
before it was asked, that attempt says nothing of the server as it is now: it
may have hung on a network this machine has since left, or been refused by a
server still starting. The backoff starts again, and a fresh attempt gets
`quiet` to resume before the outage is said.

A connection can die without closing: a laptop that sleeps or loses its network
leaves a socket that reads as open and never hears another word. Every open
socket is asked the time (see the store's clock below), which the server answers
outside its subscription queues, so a socket that has said nothing `quiet` after
being asked (default 10 seconds) is given up as if it had closed, and the next
one asks every query again. A handshake the network holds unanswered, which a
browser can wait minutes on before it says the socket failed, is given up the
same `quiet` after the socket was made, as a failed attempt.

Both waits, `most` and `quiet`, count only time this thread could hear the
server in (@yaks/fp `heard`). A thread that stalls (a long synchronous call, a
starved CPU) runs its overdue timers before the answers that arrived during the
stall, and a server drops a client that cannot answer its pings; neither is the
server's failure, so a stall's time counts nothing.

A machine with no network has no server to fail it. While `network` says it is
offline (by default the browser's `navigator.onLine`), an outage is never said,
and when the network comes back (the `online` event) the wire reopens at once,
from the first delay, and times what follows afresh.

A machine can also have a network that reaches nothing, such as a laptop
changing networks, which the browser still calls online. Its handshakes hang
until each is given up. So before an outage whose socket never reopened is said,
the wire asks the server over HTTP (a `GET` of `/ws`, through `fetch`). If any
answer comes back, a refusal included, the server is there and the outage is
said. If nothing answers within `quiet`, the server is out of this machine's
reach, and the wire times what follows afresh.

### The store's clock

`link.now()` returns epoch milliseconds on the store's clock. First use opens
its socket (even without a subscription); every open socket calibrates, and
subsequent calls are cheap local reads. With `@yaks/client`, use
`client.wire.now()` on a client configured with a server URL.

Until the first reply it returns the local epoch. During disconnection it keeps
the last offset, and refines it again after reconnect. Do not use it as a
readiness signal or a security authority. Corrections can move time in either
direction: use a local monotonic timer for measuring an animation's elapsed
time, and this clock for shared epoch deadlines such as a wave's start.

Calibration sends `{clock: departure}` and receives
`{clock: departure, received, sent}` directly on `/ws`, outside subscription
queues and acknowledgments. All four timestamps are milliseconds. The client
subtracts server processing time from the round trip, estimates the offset
NTP-style, and uses the least-delayed of the last eight trips. It samples each
second initially, then every 30 seconds while connected. Its local epoch is
anchored to `performance.now()`, so changing the page's wall clock does not
corrupt measurements. Closing the Sync stops calibration. The same probes tell
the wire its socket is alive (see the drops above). yak.sh's `@yaks/api` server
and yaks.app app stores implement the same exchange.

Like NTP, this estimates rather than guarantees simultaneity: asymmetric network
delay contributes error. It is not an HTTP `Date` header's second-granularity
guess, nor a simulation lockstep protocol.

`wire(options)` provides this socket behavior without installing a graph plugin;
its `land` callback receives frames after membership bookkeeping. It also
exposes `relay(bundles)` for peer writes. `backoff` calculates the next
reconnect delay:

```ts
import { backoff, wire } from '@yaks/sync'
import { equal } from '@yaks/testing'

const w = wire({
  url: 'https://books.example',
  land: () => {},
  report: () => {},
})
equal(w.connected(), false)
equal(backoff(250, 30_000), 500)
equal(backoff(20_000, 30_000), 30_000)
w.close()
```

## Apply incoming frames and snapshots

`land(graph, frame, mine?)` applies incoming bundles as patches, relayed values,
and transient updates, and strips synchronized components from `gone` entities.
`strip(graph, eids)` does that removal directly. Identity and local components
remain, so leaving a result set is not deletion; only an incoming tombstone
marks deletion. A Sync preserves entities held by overlapping subscriptions.
Direct `land` callers must provide that protection themselves. A frame with
`coverage` lands as a `snapshot` within it, so a covered component or property
the answer no longer carries is cleared.

`hear(graph, frame, mine?)` applies only the frame's relayed peer values. A
reset clears missing peer values for its members, except components this node is
still writing. `Mine` is the predicate identifying those components.

`snapshot(graph, bundles, options?)` replaces server-stored components, clearing
omitted properties within the supplied
[coverage](../graph/README.md#projections). It retains local and unsaved peer
components. `preserve(eid, component, property?)` can retain omitted values
owned elsewhere; `mine` protects this node's peer writes. A row that already
reads as the snapshot says is not applied again and is not in what it returns,
so an answer heard whole again after a reconnect changes only what moved.

`replicate(graph, bundles)` marks and applies server patches as trusted replica
writes, unstamped: a replica keeps the stamps its server wrote. Register `marks`
on a graph that uses these incoming helpers without a Sync; it declares the
requests they use.

```ts
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { covers, delivered, land, marks, snapshot } from '@yaks/sync'
import { equal } from '@yaks/testing'

const vocab = loadVocab({
  $defs: {
    book: {
      component: true,
      properties: { title: { type: 'string' }, pages: { type: 'number' } },
    },
    draft: {
      component: true,
      sync: 'none',
      properties: { text: { type: 'string' } },
    },
  },
})
const g = graph({ storage: ram(vocab), vocab })
g.use(marks)
g.install()
await g.apply([{
  entity: { eid: 'b1' },
  book: { title: 'Dune', pages: 412 },
  draft: { text: 'notes' },
}])
await snapshot(g, [{ entity: { eid: 'b1' }, book: { title: 'DUNE' } }])
equal((await g.get(['b1']))[0].book, { title: 'DUNE' })
equal(
  await snapshot(g, [{ entity: { eid: 'b1' }, book: { title: 'DUNE' } }]),
  [],
)
await land(g, { id: 'books', gone: ['b1'] })
equal((await g.get(['b1']))[0].book, undefined)
equal((await g.get(['b1']))[0].draft, { text: 'notes' })
const scope = delivered({ entity: { eid: 'b1' }, book: { title: 'Dune' } })
equal(scope, { book: ['title'] })
equal(covers(scope, 'book', 'title'), true)
equal(covers(scope, 'book', 'pages'), false)
```

`covers` tests coverage; `delivered` derives coverage from a bundle's supplied
components and properties. `Coverage` is re-exported from @yaks/graph.

A **Replica** is the optional policy passed to `sync()` to manage retained
entities, subscription ownership, and pending-write protection. It supplies
`subscribe`, `unsubscribe`, `land`, and `protect`. Frames with `peerCoverage`,
`peers`, or `peerGone` require a Replica; standalone `land` rejects them.
`peers` carries entities reached by projections, independently of query
membership; `relay` carries peer-written components.
[@yaks/client](../client/README.md) supplies the Replica policy. `SubscribeOpts`
controls local priming (`prime`) and the answer's semantic identity
(`answerKey`) for that policy.

## Workers and MessagePorts

A **PortLink** carries request replies and frames over a caller-owned `Worker`
or `MessagePort`, using structured-clone messages. `portLink()` creates one end;
`receive(method, value)` handles requests on the other end. The helper provides
no graph policy, authorization, optimistic writes, reconnection, or frame
backpressure.

The full request/reply and frame example runs beside `portLink` in
[`port_test.ts`](./port_test.ts); native `MessagePort` delivery is checked there
too. Both endpoints belong to the caller and are closed separately from the
link.

```ts
import { portLink } from '@yaks/sync/port'

// const client = portLink(worker, { frame: (frame) => render(frame) })
// const answer = await client.request('echo', { title: 'Dune' })
// client.close() // the caller still owns worker
```

Requests default to a 30-second timeout and at most 256 outstanding requests.
`timeout` and `maxPending` configure these limits, and `clock` (an @yaks/fp
`Clock`, by default the runtime's) keeps the deadlines. Per-request
`{ timeout: null }` disables its deadline; disconnection still rejects it. A
timeout does not cancel work at the other end. `close()` removes listeners,
notifies the other end, and rejects pending requests without terminating or
closing the caller-owned port. `stats` counts sent and received messages and
frames.

Errors arrive as ordinary `Error` objects unless the receiver supplies
`encodeError` and the requester supplies `decodeError`. The encoded value must
support structured cloning; a decoder can restore an Error subclass and its
data.

The codec contract is checked in `port_test.ts` with controlled message
delivery; the example below uses the browser's native ports.

```ts ignore
import { portLink } from '@yaks/sync/port'
import { equal, throws } from '@yaks/testing'

class Conflict extends Error {
  constructor(public current: unknown) {
    super('changed since read')
  }
}
const { port1, port2 } = new MessageChannel()
const client = portLink(port1, { decodeError: (value) => new Conflict(value) })
const server = portLink(port2, {
  receive: (_method, value) => {
    throw new Conflict(value)
  },
  encodeError: (error) => (error as Conflict).current,
})
try {
  const error = await throws(() =>
    client.request('write', { title: 'Dune' }, { timeout: null })
  )
  equal(error instanceof Conflict, true)
  equal((error as Conflict).current, { title: 'Dune' })
} finally {
  client.close()
  server.close()
  port1.close()
  port2.close()
}
```

## Exports

The root exports replication and transport; the port subpath exports just the
MessagePort transport, and the socket subpath just the WebSocket wire.

| Export              | Contents                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@yaks/sync`        | `sync`, `Sync`, `SyncOpts`, `Replica`, `SubscribeOpts`; `post`, HTTP types (`Fetch`, `PostOpts`, `Refusal`, `Report`, `Trouble`); `land`, `strip`, `snapshot`, `hear`, `changes`, `Mine`; `revisions`, `older`, `REVISIONS`, `Revision`, `Revisions`, `Stamped`, `Verdict`; `wire`, `backoff`, socket types (`Ask`, `Connect`, `Frame`, `Socket`, `Timer`, `Wire`, `WireOpts`); `syncOf`, `durableOf`, `local`, `outbound`, `stored`, `outward`, `inverse`, `guessed`; `asked`, `asking`, `before`, `clean`, `echo`, `echoed`, `marks`, `replicate`, `ruled`, `ruling`, `SENT`, `RULED`, `ECHO`; `covers`, `delivered`, `Coverage`; `portLink`, `Port`, `PortLink`, `RequestOptions` |
| `@yaks/sync/port`   | `portLink`, `Port`, `PortLink`, `RequestOptions`, without the replication client                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `@yaks/sync/socket` | `wire`, `backoff`, `Dropped` and the socket types, without the replication client, for a page that holds rows without a graph                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

`post(bundles, options)` sends and reconciles one write outside the Sync's
ordered queue, resolving to whether its outcome is known. It uses the same
selection and reconciliation as `sync()`. Use `asking` to mark caller input, or
supply `PostOpts.sent` for already selected bundles and `held: true` when the
write has not committed locally.

```ts
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { marks, post } from '@yaks/sync'
import { equal } from '@yaks/testing'

const vocab = loadVocab({
  $defs: {
    book: { component: true, properties: { title: { type: 'string' } } },
  },
})
const g = graph({ storage: ram(vocab), vocab })
g.use(marks)
g.install()
const answer = [{ entity: { eid: 'b1' }, book: { title: 'Dune' } }]
const fetch = () => Response.json(answer)
equal(
  await post(answer, {
    graph: g,
    url: 'https://books.example',
    fetch,
    sent: answer,
    held: true,
    report: () => {},
  }),
  true,
)
equal((await g.get(['b1']))[0].book, { title: 'Dune' })
```

## Limits

Connection, subscription, and pending-request state live in memory. Entity data
belongs to the graph's [storage](../graph/README.md#data-model). This package
provides neither persistent storage nor a durable offline-write queue. It does
not enforce local expiry timers or persist local components.

`close()` does not abort queued HTTP writes or unregister the graph plugin.
Finish pending work before discarding the graph; browser unload does not
guarantee time to await it. HTTP `headers` do not authenticate the socket; that
belongs to the supplied `connect` implementation or server session handling.

The package uses web transport APIs and `lib: ["dom", "es2023"]`, without Deno
runtime types. Inject transports when a runtime lacks compatible defaults.
[@yaks/ram](../ram/README.md) supplies in-memory storage;
[@yaks/api](../api/README.md) implements the server protocol.

## License

Apache-2.0

## Durable write intent

Every HTTP write has a stable `outbox:` identity. In a browser sync commits its
immutable server batch to IndexedDB **before** posting it. A new page for the
same store and identity replays pending entries, in order, with the same key.
Replica eviction and a closed socket do not remove intent. Non-browser runtimes
use the same delivery queue in memory unless `outbox` supplies a disk store;
`outboxShelf` is one over Web Storage. A host that hears its network come back
calls `wake()` to send what waits without its delay. `outboxScope` isolates
applications and authenticated accounts sharing an origin; cookie-authenticated
callers must supply an account-specific scope (or an `OutboxStore` whose startup
waits for the account).

A lost response or HTTP 202 rejects the awaiting caller with `WriteUnknown`,
which means **unsaved**, not refused or lost. Background delivery retries while
the page is alive; closing a page pauses delivery, not persistence. A definite
refusal rejects with `WriteRefused` and remains inspectable, not retried without
an explicit choice. `pending()` and `onPending()` expose both states;
`retry(key)` deliberately retries, and `forget(key)` explicitly discards that
intent. Never label a pending entry saved because an optimistic row rendered.
IndexedDB failure fails the write before posting, instead of quietly degrading a
browser write to an in-memory queue. Keep the editable draft until acceptance.

The server must retain durable acceptance receipts for these keys. Replaying a
bare merge or a `$was` guard is not a substitute: after a committed response is
lost, a guard can be stale and an alias can otherwise mint twice.
