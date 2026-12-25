# @yaks/trace

A dependency-free runtime activity channel keyed by the object being observed.
It records what code ran, how long it took and what caused it, without the data
it ran on, and records only while somebody subscribes.

## Terms

- A **target** is any object activity is observed on, such as a graph or a
  config.
- A **channel** is one target's stream of events and its bounded 256-event
  history.
- A **producer** is the code that reports activity; a **subscriber** listens to
  a channel.
- A **span** is one timed piece of work, with a start and an end; an **instant**
  is one point in time.
- An **event** is one record on a channel: a span's start or end, or an instant.
- A **recording** is the stretch during which a channel has a subscriber.
- The **context** is the channel and parent span that work on this call stack
  belongs to.

## Example

Producers use `peek(target)`, which never creates a channel and returns nothing
unless somebody is subscribed, so an unobserved target creates no events, ids or
clocks. A subscriber creates the channel, subscribes and reads its history.
Unsubscribing stops the recording; history holds only what was observed, not
activity during a gap.

```ts
import { channel, peek } from '@yaks/trace'
import { equal } from '@yaks/testing'

let target = {}
let activity = channel(target)
let received: string[] = []
let stop = activity.subscribe((event) => received.push(event.stage))
let observing = peek(target)
if (observing) {
  let span = observing.begin({
    kind: 'apply',
    name: '@yaks/graph.apply',
    package: '@yaks/graph',
  })
  span?.end({ counts: { bundles: 1 } })
}
equal(received, ['start', 'end'])
equal(activity.history().length, 2)
stop()
equal(peek(target), undefined)
```

## Recording one call

`record(target, run)` subscribes for one call and returns `{ result, spans }`. A
**span tree** is an array of events connected by their `id` and `parent`: the
root comes first, followed by its descendants. Each span appears once, as its
end event with `duration`, or as its start event if still open when the call
finishes. Instant events appear whole. The tree keeps phase names, durations,
attribution, outcomes and counts.

```ts
import { peek, record } from '@yaks/trace'
import { equal, ok } from '@yaks/testing'

let target = {}
let captured = await record(target, () => {
  let activity = ok(peek(target))
  let root = ok(activity.begin({ kind: 'apply', name: 'apply' }))
  return Promise.resolve().then(() => {
    activity.begin({
      kind: 'phase',
      name: 'prepare',
      parent: root.id,
    })?.end()
    root.end()
    return 42
  })
})
equal(captured.result, 42)
equal(captured.spans.map((span) => span.name), ['apply', 'prepare'])
equal(captured.spans[1].parent, captured.spans[0].id)
ok(captured.spans.every((span) => span.duration! >= 0))
equal(peek(target), undefined)
```

`run` must begin the operation's root synchronously, before its first `await`;
its descendants carry parent IDs across asynchronous work. Interleaved calls on
the same channel stay out of the tree. Recording ends when `run` returns or its
promise settles, and errors propagate after unsubscribing.
`record(target, run,
{ parent })` explicitly links the nominated root to an
outer span while still returning only its own complete tree; without that option
a nominated root does not inherit an ambient parent. A synchronous `run` returns
`{ result, spans }` directly; an asynchronous `run` returns a promise. The tree
is independent of the bounded history, so large calls remain complete, and
concurrent subscribers keep their subscriptions and history.

## Events

An `Event` has `id`, optional `parent`, `kind`, `name`, `stage`, monotonic
`time`, optional `start` and `duration`, optional `package` and `plugin`,
optional `outcome`, numeric `counts`, a `sql` span's optional `sql` and the
optional `query` of a query span or a subscription's request. Kinds are `apply`,
`phase`, `rule`, `query`, `get`, `effect`, `request`, `fanout`, `sql`, `bench`,
and `process-start`. Outcomes are `ok`, `check`, `refused`, `error`, and
`interrupted`. A span's start and end share one string ID; pass that ID as a
child's `parent`. IDs are channel-local, not durable or cross-process
identities. `instant(activity, end?)` records a point event without an open
span.

```ts
import { channel, outcome } from '@yaks/trace'
import { equal, ok } from '@yaks/testing'

let c = channel({})
let stop = c.subscribe(() => {})
let event = ok(c.instant({ kind: 'fanout', name: 'publish' }, {
  outcome: 'ok',
  counts: { sent: 3 },
}))
equal([event.stage, event.counts], ['instant', { sent: 3 }])
stop()

// Only an error's category is observable, never its text.
let stale = Object.assign(new Error('secret'), { name: 'Stale' })
equal(outcome(stale), 'refused')
equal(outcome(new Error('secret')), 'error')
```

Names identify code, not data. Producers must never include entity IDs, bundle
values, query text, URLs, secrets or credentials. Counts contain only numeric
metrics. A `sql` span may also carry `sql`, the statement it ran as text with
every value masked: bound parameters and literals read `?` (@yaks/sql's
`excerpt`, which also bounds its length). Identifiers stay, as they name code.
Events and count objects are frozen; subscriber failures are isolated from the
producer. A span opened in one recording cannot end in a later recording after
all subscribers disconnected. Duration measures local runtime work and may be
zero on runtimes whose clocks advance only with I/O.

The channel owns no scheduler, durable telemetry, transport, API authentication
or UI. SSE, tools and other views consume this same channel and own their queue,
authorization and unsubscribe lifetimes. Activity from another process is not
implicitly transported alongside graph replication.

## Startup

A `process-start` span records host startup, distinct from an `apply` span's
`compose` phase. `@yaks/cli.compose` emits it on the config object's channel,
with `phase` children for its parts. Subscribe to that config before calling
`compose`; subscribing to the graph after it opens cannot observe startup.

```ts
import { equal } from '@yaks/testing'
import { channel } from '@yaks/trace'

let config = {}
let c = channel(config)
let stop = c.subscribe(() => {})
let root = c.begin({ kind: 'process-start', name: '@yaks/cli.compose' })
let part = c.begin({
  kind: 'phase',
  name: '@yaks/cli.compose.sqlite',
  parent: root?.id,
})
part?.end()
root?.end()
equal(c.history().at(-1)?.kind, 'process-start')
stop()
```

## Context

`during(span, run)` makes that span available to synchronous boundaries through
`context()` and `peek()` without a target. `scope(context, run)` restores a
captured context at an asynchronous boundary. Both restore the caller when `run`
returns, throws or returns a promise. Without a host-installed context carrier,
context never stays ambient across an `await`. `context(ancestorId)` returns the
current context only when that span is in its synchronous ancestry, so a
retained boundary can keep its own operation's parent during reentrant work.
Expired recordings return no context.

```ts
import { context, during, peek, record, scope } from '@yaks/trace'
import { equal, ok } from '@yaks/testing'

let target = {}
let captured = record(target, () => {
  let c = ok(peek(target))
  return during(c.begin({ kind: 'apply', name: 'apply' }), () => {
    let at = ok(context())
    scope(at, () => {
      equal(peek(), c)
      equal(context()?.parent, at.parent)
    })
    return at
  })
})
equal(context(), undefined)
// The recorder disconnected: captured contexts cannot revive its recording.
scope(captured.result, () => equal(peek(), undefined))
equal(peek(), undefined)
```

A **context carrier** provides task-local context through `get()` and `run()`.
Importing `@yaks/trace/local` installs one over `AsyncLocalStorage`, for a
server runtime. `installContext(carrier)` lets a host supply one without adding
a runtime dependency to this package. `during()` and `scope()` then preserve
their context across awaits. A child with no explicit parent inherits that
context's parent only on the same channel. The cleanup returned by
`installContext` restores the previous carrier.

```ts
import { AsyncLocalStorage } from 'node:async_hooks'
import {
  context,
  during,
  installContext,
  measure,
  peek,
  record,
} from '@yaks/trace'
import type { Context } from '@yaks/trace'
import { equal, ok } from '@yaks/testing'

let local = new AsyncLocalStorage<Context | undefined>()
let restore = installContext({
  get: () => local.getStore(),
  run: (ctx, run) => local.run(ctx, run),
})
try {
  let target = {}
  let captured = await record(target, () => {
    let c = ok(peek(target))
    return during(c.begin({ kind: 'request', name: 'request' }), async () => {
      await Promise.resolve()
      return during(
        c.begin({
          kind: 'sql',
          name: 'book select',
          sql: 'select "title" from "book" where "author" = ?',
        }),
        () => {
          measure({ statements: 1, rowsRead: 4 })
          equal(context()?.channel, c)
        },
      )
    })
  })
  equal(captured.spans[1].parent, captured.spans[0].id)
  equal(captured.spans[1].sql, 'select "title" from "book" where "author" = ?')
  equal(captured.spans[0].counts, { statements: 1, rowsRead: 4 })
} finally {
  restore()
}
```

## Measuring

`measure(counts)` charges numeric measurements to the current span and its open
ancestors. Its totals are inclusive: charging a SQL statement once gives both
that SQL span and its enclosing request the statement's row counts. Siblings and
interleaved requests do not charge each other. An accumulated measurement
replaces a same-named count supplied to `end`; other end counts are preserved.

`leaf(span, run, did, own)` is `during` for work that begins no span of its own,
such as one statement: it runs outside the span's scope, so no task-local
context is made for it, and `did` is charged once to the span and its open
ancestors, as `measure` would charge it from inside, whether the work finished
or failed.

## Sharing a channel

`shareChannel(target, source)` makes two objects use the same channel. A host
whose graph is replaced can retain its own channel and give each graph that
channel; sharing creates no subscriber.

```ts
import { during, peek, record, shareChannel } from '@yaks/trace'
import { equal, ok } from '@yaks/testing'

let host = {}
let graph = {}
shareChannel(graph, host)
let captured = record(host, () => {
  let c = ok(peek(host))
  return during(c.begin({ kind: 'request', name: 'request' }), () => {
    ok(peek(graph)).begin({ kind: 'get', name: 'get' })?.end()
  })
})
equal(captured.spans[1].parent, captured.spans[0].id)
equal(peek(graph), undefined)
```

A request recorder can use `record(target, run, { history: false })` to keep
only its returned tree, without retaining its events in channel history. Other
subscribers that ask for history continue receiving it. The default keeps
history for live inspection.

## Recorded worker trees

`forward(context, spans, origin)` imports a recorded worker tree into the
still-open caller captured by `context()`. `origin` is the worker's
`performance.timeOrigin`. The caller's channel remints span IDs, attaches the
worker root beneath its waiting span and translates every start/time to the
caller's clock. Each span keeps its inclusive metrics, while only the worker
root's counts charge the caller and its ancestors. Forwarding into a completed
caller or disconnected recording does nothing. A host sends only observed worker
reads through this path; it introduces neither SQL nor durable writes.

```ts
import { context, during, forward, peek, record } from '@yaks/trace'
import { equal, ok } from '@yaks/testing'

// What a worker recorded for one read.
let worker = {}
let worked = record(worker, () => {
  ok(peek(worker))
    .begin({ kind: 'query', name: 'read' })
    ?.end({ counts: { rowsRead: 2 } })
})

let host = {}
let captured = record(host, () => {
  let c = ok(peek(host))
  return during(c.begin({ kind: 'request', name: 'request' }), () => {
    forward(ok(context()), worked.spans)
  })
})
equal(captured.spans.map((span) => span.name), ['request', 'read'])
equal(captured.spans[1].parent, captured.spans[0].id)
equal(captured.spans[0].counts, { rowsRead: 2 })
```

## Carrying a parent on an object

A queue or a callback can run outside the call stack that caused it.
`link(target, carrier, id)` remembers a span id against an object that travels
with the work, `parent(target, carrier)` reads it and `unlink` drops it. Nothing
is written to the carrier, and an id from an earlier recording is ignored.
`recording(channel)` numbers the current recording, and `live(context)` says
whether a captured context still belongs to it.

```ts
import { channel, link, parent, unlink } from '@yaks/trace'
import { equal, ok } from '@yaks/testing'

let target = {}
let job = {}
let c = channel(target)
let stop = c.subscribe(() => {})
let span = ok(c.begin({ kind: 'apply', name: 'apply' }))
link(target, job, span.id)
equal(parent(target, job), span.id)
unlink(target, job)
equal(parent(target, job), undefined)
span.end()
stop()
```

## Browser and edge request ids

`@yaks/trace/browser` correlates a browser's report with the request an edge
served, without carrying its URL. A **ray** is the edge's request id (`cf-ray`):
`rayTiming(request)` writes it as a `Server-Timing` entry, and
`navigationRay(timing)` reads it back from Navigation Timing.
`socketAttempt(url)` reads the id a WebSocket URL carries in `SOCKET_ATTEMPT`,
and `browserRequestId(id)` accepts only a UUID. `REACHABILITY_PROBE` is the
symbol marking a fetch wrapper's probe as one to leave alone.

```ts
import { navigationRay, rayTiming } from '@yaks/trace/browser'
import { equal } from '@yaks/testing'

let ray = '8c1f0e2a9b7d4c3e-ORD'
let timing = rayTiming(
  new Request('https://x.test', { headers: { 'cf-ray': ray } }),
)
equal(timing, `yak-ray;desc="${ray}"`)
equal(
  navigationRay([{ name: 'yak-ray', description: ray, duration: 0 } as never]),
  ray,
)
```
