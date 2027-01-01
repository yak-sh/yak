# @yaks/effects

Runs application code after [graph](../graph/README.md#data-model) changes
commit, with isolated failures, an optional pool for persisted runs, and leases
for work held by one process. Use it to send mail, update an index, or call an
external API without making that work part of the transaction that triggered it.

An **effect** is work declared in a [vocabulary](../vocab/README.md#vocabulary)
with `effect: true`, such as
`send_receipt: { effect: true, changed: ['order.paid'] }`. Every process loading
that vocabulary knows what a commit owes. A **handler** is the function
registered to do that work (`Handler`).

An **observer** is a handler registered at runtime with `created`, `changed`,
`removed`, or `on`. Only its own process knows it; it runs after that process's
commits, at most once. A view refreshing what it shows is an observer.

The **registry** is the [plugin](../graph/README.md#data-model) returned by
`effects(vocab)`, holding effect declarations and observer registrations
(`Effects`). The optional **pool** stores runs as `effect`
[components](../graph/README.md#data-model), so processes can claim and run work
another process committed. A **run** is one invocation owed to an effect for a
target entity; its pool component records its state and attempts.

## Declare an effect and handle it

These introductory examples use the small [post vocabularies](./testing.ts):
`announceExample` declares `post` (`title`, `published`) and `post_announce`
(`created: ['post']`, `changed: ['post.published']`); `observerExample` declares
only `post.published`. Load these declarations with `loadVocab` in an
application.

Without the `effect` component, a handled effect runs in the process that
committed. A handler failure goes to `report` and cannot roll back the committed
[batch](../graph/README.md#data-model).

```ts
import { graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
const vocab = loadVocab({
  $defs: {
    post: { component: true },
    post_announce: {
      effect: true,
      created: ['post'],
      description: 'tell subscribers about a post',
    },
  },
})
import { ram } from '@yaks/ram'
import { effects } from '@yaks/effects'
import { equal } from '@yaks/testing'

let fx = effects(vocab)
let g = graph({ storage: ram(vocab), vocab, plugins: [fx] })
let announced: string[] = []
fx.handle({ post_announce: (event) => announced.push(event.kind) })

await g.apply([{ entity: { eid: 'p1' }, post: {} }])
equal(announced, ['created'])
```

`handle` throws for a name the vocabulary does not declare. Registrations can be
added before or after graph construction.

## Callable effects

A **callable effect** declares `effect: true` and `call: true` in its
vocabulary. The host supplies its operation and the effects pool applies the
declaration's `tries` and `idempotent` policy. Use `effectEid(name)` from
`@yaks/effects/invocation` as `call{to}` and put the operation's inputs in
`call{args}`. A scheduled call runs after its wake fires. Each recurring wake
creates a separate call and result.

A declared match can also owe a callable effect. This declaration supplies a
literal HTTP method and takes the URL from the match's `$url` binding.

```json
{
  "request_fetch": {
    "effect": true,
    "match": "*request, .request.url=$url",
    "owe": "fetch",
    "args": { "method": "GET", "url": "$url" }
  }
}
```

The commit captures the arguments before dispatch. Each invocation records
`result{ms, call}`, `output{source, id, value}` and `content{body}` on one
entity. Query `.result.call=<call-eid>` for a call's answer. A match that owes
an effect directly records its subject in `output.source` and its declaration in
`output.value.match`. Streaming progress updates the answer entity until
`result.ms` is written.

## Install

```sh
deno add jsr:@yaks/effects
# or: npx jsr add @yaks/effects
```

## Exports

| Import                 | Exports                                                                                                                                                                                                                                                                                                                                                                                     |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@yaks/effects`        | `effects`; registry, handler, registration and event types; `bulk`, `backfill`; `before`, `wanting`, `events`, `strip`, `BEFORE`; `generation`, `marked`, `unmark`, `ORIGIN`, `Write`; `pool`, `working`, `effectDoc`, pool types and retry settings; lease operations and types; `expire`, `expireDaily`, `expiration`; `PROVISIONAL`, `provisionalDoc`; `WORKER` and the `Worker` it says |
| `@yaks/effects/vocab`  | `docs`, `description`, `effectDoc`, `provisionalDoc`                                                                                                                                                                                                                                                                                                                                        |
| `@yaks/effects/outage` | `failing`, `answered`, `Outage`, `Failing`: the record of a failure that lasts, told once and its end logged                                                                                                                                                                                                                                                                                |
| `@yaks/effects/tools`  | `runs`, `Options`: implementation and configuration of `effect_check`                                                                                                                                                                                                                                                                                                                       |
| `@yaks/effects/views`  | `places`, `inspectViews`, `icons`: the Effects page a browsing app offers                                                                                                                                                                                                                                                                                                                   |

`effectDoc` declares `effect`, `effect_hour`, `lease`, `worker`, `provisional`,
`backfill`, `bulk_job`, `bulk_planned`, `bulk_output` and the pool tools. `docs`
contains `effectDoc`; loading it alone does not install a registry or work the
pool. `provisionalDoc` declares only `provisional`; load one document or the
other.

## Observers and events

An **event** describes what triggered a handler (`Event`), with `kind`,
`entity`, and the component's `name`. The registry reads what each entity
carries before applying bundles, including entities a cascade will delete, and
derives events from the applied [patches](../graph/README.md#data-model).

| Observer                       | Effect declaration       | Trigger                                                  |
| ------------------------------ | ------------------------ | -------------------------------------------------------- |
| `created(comp, handler)`       | `created: [comp]`        | An entity gains the component                            |
| `changed(comp, prop, handler)` | `changed: ['comp.prop']` | An applied patch includes that property                  |
| `changed(comp, handler)`       | `changed: [comp]`        | An applied patch updates that component                  |
| `removed(comp, handler)`       | `removed: [comp]`        | The component is removed, directly or by entity deletion |
| `on(pattern, handler)`         | `match: pattern`         | A pattern matches an entity touched by the batch         |

A `changed` event describes the applied patch, not a comparison of old and new
values. `comp` holds the component on creation, the applied properties on
change, and is absent on removal. A removal carries `before` instead: the entity
holding the component that went, as it was before the commit, and nothing else
it lost. A handler that needs what a deleted link pointed at watches `edge`
going, narrowed by a `target`, and reads `before.edge`. `touched` lists every
component the same commit moved on that entity, including removals. A pooled run
keeps both, so a removal's row is never larger than the component it is about.

`actor` is who wrote the commit, the `{by, via}` its batch signed that entity
with, and is absent for automation. A pooled run keeps it too. What a handler
writes is unsigned, which is automation, unless it signs it: a run that writes
on the commit's behalf, such as a call it asks for, signs with
`signed(bundles, event.actor ?? null)` (@yaks/graph/provenance). The call then
runs as its writer, as it would from a tool door or from a rule inside the write
([@yaks/tools](../tools/README.md#runner-options)).

```ts
import { graph } from '@yaks/graph'
import { observerExample as vocab } from './testing.ts'
import { ram } from '@yaks/ram'
import { effects } from '@yaks/effects'
import { equal } from '@yaks/testing'

let fx = effects(vocab)
let g = graph({ storage: ram(vocab), vocab, plugins: [fx] })
let seen: unknown[] = []
fx.on('post', {
  doc: 'refresh the post view',
  created: (e) => seen.push([e.kind, e.comp]),
  changed: { published: (e) => seen.push([e.kind, e.comp]) },
  removed: (e) => seen.push([e.kind, e.before?.post]),
})
await g.apply([{ entity: { eid: 'p1' }, post: {} }])
await g.apply([{ entity: { eid: 'p1' }, post: { published: true } }])
await g.apply([{ entity: { eid: 'p1' }, $delete: true }])
equal(seen, [
  ['created', {}],
  ['changed', { published: true }],
  ['removed', { published: true }],
])
equal(fx.docs(), [{
  comp: 'post',
  hooks: ['created', 'changed(published)', 'removed'],
  doc: 'refresh the post view',
}])
equal(fx.slots().length, 3)
```

`on(comp, registration)` groups related observers and their documentation.
`slots()` returns registrations, effects first; `docs()` derives grouped
observer documentation from them. A registration's `wants` supplies additional
reads for the graph to gather before commit.

Every handler receives `(event, tx, write)`: the event, a `ReadTx` for reading
committed state, and a callback for new graph writes when configured. A pooled
handler also receives its attempt as a fourth argument. The pool accepts the
graph's `Access` interface, including `outside` for detached reads, so the graph
may be owned by another thread.

### Patterns

An observer's [pattern](../query/README.md#multi-entity-matches) is evaluated
against the committed graph to find handler targets. It is checked only when a
batch moves a component it reads. A match triggers a handler only if the batch
touched an entity that the pattern bound. An entity that already matched can
trigger again when touched; this is not a false-to-true transition test. Use
`*component` to require the batch to write that component on the bound entity.
With several `*component` clauses, a write to any of them on its bound entity
can trigger the match.

```ts
import { graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
const vocab = loadVocab({
  $defs: {
    post: { component: true, properties: { published: { type: 'boolean' } } },
  },
})
import { ram } from '@yaks/ram'
import { effects } from '@yaks/effects'
import { equal } from '@yaks/testing'

let fx = effects(vocab)
let g = graph({ storage: ram(vocab), vocab, plugins: [fx] })
let matched: string[] = []
fx.on('.post !post.published', (e) => matched.push(e.entity.eid))
await g.apply([
  { entity: { eid: 'p1' }, post: {} },
  { entity: { eid: 'p2' }, post: { published: true } },
])
equal(matched, ['p1'])
```

A lone `-post` registers the same event as `removed('post', handler)`, including
cascaded deletions. Mixed patterns such as `.product, -shelf` need a storage
adapter that can query the batch's removal overlay. Queries joining multiple
entities need `bindings`, as provided by [@yaks/sqlite](../sqlite/README.md) and
[@yaks/durable-object](../durable-object/README.md). Matched events can carry
`vars` and `binding` for these results.

Required components absent from the vocabulary make a pattern inactive. An
absence condition on an undeclared component is dropped. Unsupported observer
pattern execution is reported after commit. Pool match evaluation happens in the
commit transaction. An observer is never replayed after a crash. An effect's
`match` is recorded with the commit when a pool is present.

### Event derivation helpers

`before(vocab)` reads what the batch's entities carry, which `events` needs;
`wanting` declares those reads for graph gathering. `strip` removes the
temporary `$before` request from the applied bundles.

```ts
import { type Bundle, graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { ram } from '@yaks/ram'
import { before, events, strip } from '@yaks/effects'
import { equal } from '@yaks/testing'

let vocab = loadVocab({ $defs: { post: { component: true } } })
let storage = ram(vocab)
let g = graph({ storage, vocab })
await g.apply([{ entity: { eid: 'p1' }, post: {} }])
let bundles: Bundle[] = [{ entity: { eid: 'p1' }, post: null }]
await storage.tx(async (tx) => {
  let prepared = await before(vocab)(bundles, tx)
  equal(events(prepared).map((e) => [e.kind, e.name, e.touched]), [
    ['removed', 'post', ['post']],
  ])
  equal(strip(prepared), bundles)
})
```

## Failure isolation

Refused batches trigger no handlers. After commit, thrown errors and rejected
promises go to `report` while other handlers continue. The default reporter uses
`console.warn`. Synchronous handlers preserve a synchronous `apply()` result;
returning a promise makes that call asynchronous. Work started without returning
its promise must handle its own later failures.

```ts
import { graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { ram } from '@yaks/ram'
import { effects } from '@yaks/effects'
import { equal } from '@yaks/testing'

let vocab = loadVocab({ $defs: { post: { component: true } } })
let reported: string[] = []
let seen: string[] = []
let fx = effects(vocab, {
  report: (error, { handler }) => reported.push(`${handler}: ${error}`),
})
let g = graph({ storage: ram(vocab), vocab, plugins: [fx] })
fx.created('post', () => {
  throw new Error('mail unavailable')
})
fx.created('post', (e) => seen.push(e.entity.eid))
await g.apply([{ entity: { eid: 'p1' }, post: {} }])
equal(reported, ['post.created: Error: mail unavailable'])
equal(seen, ['p1'])
equal((await g.get(['p1']))[0].post, {})
```

## Writing back

Configure `write` to apply a new batch through the graph. Return its result when
callers should await it. Use `{ trusted: true }` if the handler writes
server-owned properties. The new batch receives the graph's admission, rules,
stamps, journal and notifications; direct storage writes bypass that pipeline.

A **generation** counts how many handler writes preceded a batch: zero for an
initial write, one for its handler's write, and one more for each further
handler write. The `$effect` request carries it. Batches past `depth` (default
2) still commit but trigger no more handlers; `depth: 0` disables handlers for
all handler writes.

```ts
import { graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { ram } from '@yaks/ram'
import { effects, generation, marked, unmark } from '@yaks/effects'
import { equal } from '@yaks/testing'

let vocab = loadVocab({
  $defs: {
    post: { component: true, properties: { count: { type: 'number' } } },
  },
})
let fx = effects(vocab, { depth: 0, write: (b) => g.apply(b) })
let g = graph({ storage: ram(vocab), vocab, plugins: [fx] })
let calls = 0
fx.changed('post', 'count', (e, _tx, write) => {
  calls++
  return write([{
    entity: e.entity,
    post: { count: Number(e.comp?.count) + 1 },
  }])
})
await g.apply([{ entity: { eid: 'p1' }, post: { count: 0 } }])
await g.apply([{ entity: { eid: 'p1' }, post: { count: 1 } }])
equal(calls, 1)
equal((await g.get(['p1']))[0].post, { count: 2 })
let bundles = [{ entity: { eid: 'p1' }, post: { count: 3 } }]
let tagged = marked(bundles, 1)
equal(generation(tagged), 1)
equal(generation(bundles), 0)
equal(unmark(tagged), bundles)
```

<a id="the-durable-tier-optional"></a>

## The pool (optional)

Load `effectDoc` beside your own vocabulary to record runs in the same
transaction as the batch that owes them. By default a process owes runs only for
the effects it handles (`owes: 'handled'`), so a declared effect without a
handler owes no run there; a process that writes for another to run passes
`owes: 'declared'` and owes a run for every declared effect. A crash after
commit cannot lose the recorded run. `work(g)` claims due runs and continues
until none can start; `work(g, undefined, {until})` stops starting them at that
instant, so a host whose invocation has limits does a bounded slice and calls
again; `work(g, signal)` with a live signal keeps working until the signal
aborts.

The first pass and every later pass use the same indexed selection of recorded
runs. A worker joining or replacing another worker resumes this queue; it does
not scan application entities to discover targets. The write that creates work
records its run in the same transaction, and unfinished runs remain available
after a process stops.

Deleting an entity also erases the `created` and `changed` runs waiting on it,
in the same transaction, since they would find no target. A `removed` run stays,
as does a run that has started or that carries captured arguments.

A run given up on without its handler being called, such as one cut off on its
last attempt, is left `failed` and reported. A handler with an `abandoned`
function is then told, with the run's event and a `write`, so it can record on
the target that nothing more will happen.

A run is the pool's bookkeeping rather than anyone's data, so `effect` is
declared `journal: false` ([@yaks/vocab](../vocab/README.md#the-format)): a
[journal](../journal/README.md) records nothing of a run, from the commit that
owes it to its deletion once done. Every write to a run under its claim goes
through the graph's `book`, straight through storage: nothing refers to it and
nothing derives from it, so none of `apply()`'s phases has anything to do, and
nothing stamps it. A finished run is erased, leaving no tombstone, unless it
stands on its handler's lasting entity (`standing`), which only loses its
`effect`. A run costs a store its insert, one row for its claim and two for its
erasure.

A **claim** assigns a run to one worker until an expiry, using the run's
`lease_owner`, `lease_token`, and `lease_expiry` properties. Claims use graph
[preconditions](../graph/README.md#writes-and-reads), so rival workers cannot
claim the same run together. Workers renew their claims; expired claims are
available again, or available immediately when `gone` reports that the worker
ended.

```ts
import { graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { ram } from '@yaks/ram'
import { effectDoc, effects } from '@yaks/effects'
import { equal } from '@yaks/testing'

let vocab = loadVocab([effectDoc, {
  $defs: {
    order: { component: true },
    send_receipt: { effect: true, created: ['order'] },
  },
}])
let fx = effects(vocab)
let g = graph({ storage: ram(vocab), vocab, plugins: [fx] })
let receipts: string[] = []
fx.handle({ send_receipt: (e) => receipts.push(e.entity.eid) })
await g.apply([{ entity: { eid: 'o1' }, order: {} }])
equal(receipts, [])
equal((await g.read('.effect'))[0].effect?.state, 'pending')
await fx.work(g)
equal(receipts, ['o1'])
equal(await g.read('.effect'), [])
await fx.stop()
equal(fx.running(), [])
```

An effect with `resource: { key: 'transcriber', slots: 2 }` waits in the pool
until one of two slots is available. All handlers naming that key share those
slots across workers on the graph. Use the same count for each. An active claim
holds a slot until release or expiry. Waiting spends no attempt and leaves other
handlers free to run. A single-owner host counts its running handlers locally.

Set `priority: 1` on a backfill effect to give new work the first available
slots. Lower numbers go first and the default is `0`. The pool shares turns
among handlers of equal priority. A run already in progress keeps its slot. A
future retry or a handler waiting for a resource leaves other slots free. A
continuous supply of higher priority work can delay a backfill indefinitely.

A worker joining the pool can claim its highest priority runs as it commits and
start them immediately after commit. Other priorities wait for `work` to check
the queue. `defer: true` leaves all runs for `work`. A `defer` function receives
the handler name and selects which runs wait for `work`. How many runs go at
once is bounded by the worker's event loop, not a number: a turn starts at most
a page of runs, and a worker whose last turn came back more than `LATE` (50) ms
behind takes no more until its thread catches up, so runs waiting on the network
go by the thousand while a busy or starved thread stops taking. `max` sets a
fixed bound where a host wants one, and a run ending while every slot is taken
wakes the worker to fill it. Other processes' runs are heard as they land when
the host gives `watch`, a subscription calling back on each new `effect` row
(@yaks/sqlite's `Store.watch`, about 5 ms behind the other process's commit);
without it they are picked up on the next pass, at most a second (`CAP`) away.
`wake` starts that pass sooner. `nudge` notifies the host once after a commit
owes declared work, whether claimed here or left pending. A host can keep its
`work` promise alive through handler completion and wake another worker to drain
the remaining runs.

Each pass examines a bounded page of candidate runs, 32 by default, read for
every handler at once. A candidate starts only when it is due, claimable and has
a local slot. When a page comes back full, each handler missing from it reads a
window of its own on its turn. Disabled runs settle without spending attempts.
The page bounds candidate reads. The event loop or `max` separately limits
concurrent handlers.

`pool(ctx, options)` exposes the same operations for a caller supplying registry
slots, a writer, and a reporter.

A worker with an `owner` entity and handlers for every enabled effect holds a
presence lease while its live `work` runs. `working(g)` checks these leases. A
one-shot `work` leaves the pool to a worker with a presence lease. A worker
handling only some effects holds no presence lease. Signal abort or `stop` stops
further claims; `idle` and `stop` wait for started runs while renewing their
claims. Abort the live `work` signal to end its loop.

### What a worker says

A worker with an `owner` entity says what it is doing while its live `work`
runs, every fifteen seconds (`SAY`, as often as it renews its presence lease),
as a `worker` component on that entity:
`worker{at, running, runs, ran, errors, history, cpu, lag}`. `running` counts
its runs going and `runs` lists the oldest twenty, each with its handler, target
and when it started; `ran` and `errors` count the runs it finished since it
started and how many of those threw; `history` holds how many it finished in
each of the last sixty whole seconds, oldest first. How busy it is holds however
many runs it takes at once: `cpu` is the share of a core its process used since
it last said (from the `cpu` option, the process's CPU time in ms; absent
without one), and `lag` the most its thread ran a timer late, in ms, which
climbs as its event loop fills. A row whose `at` stops moving is a worker that
stopped saying; a worker leaving the pool removes its row, and a worker starting
removes the rows of workers `gone` says are over.

### How long runs waited and ran

A finished run's row is erased, so the pool counts its times first, in
`effect_hour{handler, hour, waited, ran}`: one row a handler an hour, each count
an object of buckets such as `{"10ms": 40, "5s": 2, "over": 1}`. A bucket holds
the times under its name and no less than the bucket before. `waited` is from
when an attempt fell due (recorded, or its backoff or deferral up) to its start,
and `ran` from its start to its end, however it ended. A run cut off by a deploy
and taken up again had already started, so its second start counts no wait. Rows
are kept for fourteen days. A drain saves its counts as it ends, a worker that
stays every fifteen seconds, and the door below with each answer; a process
killed between saves loses what it had counted.

```
.effect_hour.handler=mail_post .order=-effect_hour.hour .limit=24
```

### Single-owner stores

**Single-owner mode** means exactly one process exclusively owns the store,
including its effect execution. Set `singleOwner: true` only for such a store,
for example a Durable Object. Shared yak.sh workers leave this option unset.

`work` drains recorded runs without claims or presence leases. By default it
owes no start-up effects and runs no expiration duty. A host calls `work` on
writes and alarms, not on reads; it calls `startup` when a deployment owes
start-up runs. Attempts are persisted before handler invocation and outcomes
afterwards, so crash recovery, retry backoff, attempt limits and non-idempotent
interruption handling still apply. `max`, `defer`, and `Attempt.progressed` keep
their meaning. Overlapping calls to `work` on the same registry share its
running set. A host that replaces its registry over one store while runs are
going hands each the same `crew: crew()`: the new pool starts other work at
once, never takes a run still going, and counts it against `max`.

To owe and deliver start-up runs together, call
`work(g, undefined, {startup: true, passes: 1})`. A run given a free slot starts
at once and keeps no row unless it fails: the host owes the pass again until it
has ended, which is the run's crash recovery, and a failure is written as the
row its retry reads. Overflow is recorded pending for a later pass. Start-up
admission shares the first pass's bounded window. `startup(g)` records runs
without invoking handlers. A numeric third argument to `work` still bounds its
queue passes.

```ts
import { graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { ram } from '@yaks/ram'
import { effectDoc, effects } from '@yaks/effects'
import { equal } from '@yaks/testing'

let vocab = loadVocab([effectDoc, {
  $defs: {
    store: { component: true },
    order: { component: true },
    send_receipt: { effect: true, created: ['order'] },
    prepare: { effect: true, start: true },
  },
}])
let fx = effects(vocab, { singleOwner: true, defer: true, owner: 'store-1' })
let g = graph({ storage: ram(vocab), vocab, plugins: [fx] })
let sent = 0, prepared = 0
fx.handle({
  send_receipt: () => void sent++,
  prepare: () => void prepared++,
})
await g.apply([
  { entity: { eid: 'store-1' }, store: {} },
  { entity: { eid: 'order-1' }, order: {} },
])
await fx.startup(g) // The host's deployment pass owes these runs.
equal(prepared, 0)
await fx.work(g)
equal(sent, 1)
equal(prepared, 1)
await fx.work(g) // An empty alarm owes nothing and writes nothing.
equal(sent, 1)
equal(prepared, 1)
equal(await g.read('.lease'), [])
await fx.work(g, undefined, { startup: true, passes: 1 })
equal(prepared, 2)
equal(sent, 1)
```

### Workers that open no graph

A worker can run handlers without opening the store: it claims runs through the
store's **door** and answers each with what to write. The store serves the door
to requests it trusts, over a graph that admits its own writes, and judges every
claim by its own clock and rows.

- `claim({handlers, n, owner, version, waiting, running})` answers up to `n`
  ready runs, each with its row, its target as the store holds it, a `token` and
  how long the claim stands (`hold`). `running` names the runs the worker is
  still running: one whose claim lapsed while the store could not be written is
  not given to it again, and its next renewal keeps it.
- `renew(run, token)` holds the claim longer.
- `land(run, token, bundles, how)` writes before the run ends and keeps the
  claim. `landing(opts)` (`@yaks/effects/work`) makes `how` from an apply's
  options and refuses a callback, which cannot cross; `below` is a condition
  that can.
- `answer(run, token, {bundles, failure, defer})` writes what the run came to
  and settles it, in one apply. Writes the graph refuses are that attempt's
  failure.

Once a claim has lapsed and been retaken, or its run has been answered, every
verb but `claim` throws `Stale` and writes nothing. A run is therefore delivered
at least once and answered once.

A store that sleeps, as an app's does in the trash, refuses every verb with
`dormant: true` in its answer. A worker told so ends at once and reports
nothing: the run it held stays in the store, ready again once the store is awake
and the claim has lapsed.

`doors(() => fx)` gives those verbs as POST handlers by path, for @yaks/api's
`trusted` option. `remote(go)` from `@yaks/effects/work` reaches them over HTTP,
and `worker(store, handlers).work()` takes runs until none is ready:

```ts ignore
// The store
api({ graph, trust, trusted: doors(() => fx) })

// The worker
import { remote, worker } from '@yaks/effects/work'
await worker(remote(go), { send_receipt }).work()
```

A handler keeps its signature. `tx` reads committed rows through the store's
doors (`get`, `read` and `bindings` only), under every option a read in the
store takes but a branch, `visibility` included, and `write` collects until the
answer, so a handler does not read back what it wrote. What must be on record
before it reaches outside goes through `attempt.land(bundles)`, which commits at
once under the claim; the in-process pool offers it too. `attempt.perform` lands
its outcome the same way. A worker has no `attempt.retry`, and its `write` takes
no expansion.

A claim through the door always writes the lease, even where the store's own
pool is `singleOwner`. That pool ignores leases, so give it and the workers no
handler in common, and no shared `resource`: it skips the runs it has no code
for.

Each of a handler's reads is a round trip. Where the store can foresee them, it
makes them through `recording(graph)` (`@yaks/effects/ahead`) and sends the
record; the handler's host reads through `readAhead(graph, ahead).graph`, which
answers each recorded read as often as it was recorded and asks the store for
every other. The first `apply` drops what is left, `drop()` does so before a
read that must see what stands now, and `take(ahead)` hands it a later record.
`asked()` is what the handler asked: a host keeps those questions, never their
answers, and `answering(graph, asked)` answers them afresh for its next run. The
graph's `outside` is read ahead in the same way, apart from its own reads.

Code that needs a whole `Graph` takes `remoteGraph(go, { vocab, claim })`
(`@yaks/effects/remote-graph`): the store answers what an id names and what a
reader may see, and each write lands under the claim. `claim` may be a function,
asked at each write, for a graph several runs share. A write whose claim is gone
throws `Lapsed`, not `Stale`, so code that reads again and retries on `Stale`
stops. A store that lends it serves `graphDoor` beside its effects door.

### Ringing a worker

`fx.hire({workers, realtime, ring, graph})` leaves the named effects to workers:
a commit owes their runs though this process has no code for them. After a
commit that leaves work, the registry looks for ready runs and calls
`ring(worker)` for each worker that has one. The code that wrote the row rings
nobody, and the commit does not wait for the ring.

`fx.ring()` rings again for a run nobody claimed, or whose claim lapsed, and
answers when to ask next. Repeated rings for the same work wait one second,
doubling, up to a minute. A host that sleeps calls it each time it wakes, so a
lost ring delays a run and never loses it. `keep` is given each look and ring,
for a host that must be told what to stay up for (`waitUntil`).

A worker a person waits on keeps claims parked at the door (`parks`,
`@yaks/effects/work`). The store claims a commit's runs into it and sends them
as its answer, so they start without a ring and without a second request for a
busy store to read. A worker with none parked is rung.

`fx.look()` looks again without waiting, as after a commit. A worker that has
claimed all it can hold asks for it at the door (`filled`,
`@yaks/effects/work`), so runs it left reach another worker at once where the
machine can start one.

`realtime` names the workers a person waits on. A run of theirs that a worker
claims over five seconds after it fell due is reported, with when the worker
asked and where its claim spent the time. The `thread` option adds how the
store's thread spent the claim: running, waiting for a CPU or blocked. A queue
that is behind is reported once, as one error whose cause names each kind of run
the claim found late and how long it waited, and again only after a minute in
which none started late.

### Progress for a page

Use `progress` from `@yaks/effects/progress` to describe a saved operation. Pass
the outstanding run's `effect{state, waiting, next, error}` or the equivalent
marks on the target. Use the provider receipt on that target for success. The
pool removes finished runs, and the absence of a run alone cannot confirm
delivery. The result includes only a state, the selected message and any next
attempt time. Internal errors and dependency names stay with the worker.

```ts
import { progress } from '@yaks/effects/progress'
import { equal } from '@yaks/testing'
let next = new Date(1000).toISOString()
let status = progress({ state: 'pending', next, error: '503' }, {
  kept: 'Your draft is saved.',
  pending: 'Sending your email.',
  retrying: 'Mail is unavailable. We’ll try again.',
  failed: 'Delivery is unconfirmed. Check Sent before sending again.',
})
equal(status, {
  state: 'retrying',
  message: 'Your draft is saved. Mail is unavailable. We’ll try again.',
  next,
})
```

For an independent read, `await part(read, report)` from the same module returns
`{ ok: true, value }` or reports the error and returns `{ ok: false }`. This
keeps an unavailable section distinct from an empty one. Read required data such
as access grants separately.

### Attempts and retries

An **attempt** is one start of a pooled handler (`Attempt`). A failure is due
again after a backoff: one second, doubling, capped at five minutes. After
`tries` attempts (default three) the run stays `failed` with its error. An error
carrying `retry: { after: milliseconds }` delays the next attempt by at least
that amount and is reported only on its last attempt.

Every run left `failed` is reported when it gives up. A refusal (a `CallError`
or an error whose status is not 500) ends a run with no caller to hear it, so
`report` gets a plain `Error` with its words, caused by it, which a reporter
that ignores refusals still files.

`attempt.last()` says whether a failure would be final. `progressed()` resets
its attempt count after progress, giving a subsequent failure its full retry
allowance. `attempt.retry(body)` retries a local completion while keeping the
claim, so the handler need not repeat its external work.

Use `attempt.perform` when one operation has its own retry policy and its
outcome must survive the run. Read the last attempt from the target, pass it as
`previous` and save the new one with the result in `record`. A future `next`
date delays the first call too, so imported work keeps its schedule. The pool
commits this patch under its claim. Once a terminal patch lands, the handler
should recognize the finished target on replay.

```ts ignore
await attempt.perform({
  previous: order.mailing,
  run: (signal) => send(order, signal),
  timeout: 10_000,
  tries: 5,
  backoff: { baseMs: 500, capMs: 60_000, jitter: 0.5 },
  classify: (error) => {
    if (error instanceof InvalidAddress) return { stop: true }
    if (error instanceof RateLimit) return { defer: true, after: error.waitMs }
  },
  record: (result) => ({
    mailing: result.attempt,
    ...result.state == 'succeeded' ? { sent: { id: result.value } } : {},
    ...result.state == 'failed' ? { bounced: { at: result.at } } : {},
  }),
})
```

The operation must observe its abort signal. A timeout spends a try. Passing a
shutdown `signal` cancels the call and keeps it pending without spending one. A
deferral waits at least `after` milliseconds and also keeps its try. Unexpected
errors are reported, then retried up to the operation's limit. The handler's
separate crash allowance still protects against a crash loop.

A pooled handler waiting for a dependency calls
`await attempt.defer(delayMs, reason)` and returns normally. The positive,
finite delay leaves the same run pending until it is due again, releases its
claim and slot, and spends no retry attempt. An optional reason is recorded in
`effect.waiting` for callers checking progress.

Each deferral writes the run's claim and its release, so a short one repeated is
a steady load on the store. `attempt.stays` is true on a standing worker with no
`max`, where a waiting run keeps no other from starting: a handler there can
wait in place and defer only when `attempt.leaving` aborts.

`gathered(run)` from `@yaks/effects/gather` makes a handler that takes the
events of the runs a pass started together in one call, so a backlog's shared
rollup is written once for them rather than once a run. Each run keeps its own
claim, attempts and ending. If a call for several fails, each event is handled
again alone, so one bad event spends only its own tries; `report` hears a
failure they all recovered from. `max` and `page` bound how many arrive
together. In a worker each event is handled alone, since a write there lands
under one run's claim.

A handler can expose `waiting()` to report a dependency this worker still lacks.
A pending run deferred with that reason stays in the queue without another
claim. A worker that sees the dependency available can pick up the run when its
delay expires. An alarm-driven store rechecks deferred dependencies once a
minute while they are still waiting.

Each trigger a commit meets owes a run of its own. An effect that declares
`merge: true` owes one for an entity instead, however many of its triggers the
commit meets there: a letter written with its `mail` and its `deliver` together
is sent by one run. The event names the first trigger met, so its handler reads
the entity rather than the event.

A commit-triggered effect can declare `fifo: true` to run one request at a time
in `effect.at` order. A running or deferred head keeps its place across workers.
Other effect handlers continue to run while it waits. A handler made with
`ranked(run, rank)` orders its queue instead: `rank` gives each pending run a
number, read whenever the head is chosen, and the lowest goes first, the oldest
among equals. A deferred head gives way to a run ranked above it; a running one
never does.

The complete waiting and retry lifecycle is covered by the
[deferral tests](./defer_test.ts).

```ts ignore
import { graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { ram } from '@yaks/ram'
import { effectDoc, effects } from '@yaks/effects'
import { clock, equal } from '@yaks/testing'

let vocab = loadVocab([effectDoc, {
  $defs: {
    order: { component: true },
    send_receipt: { effect: true, created: ['order'] },
  },
}])
let time = clock(), calls = 0
let fx = effects(vocab, { clock: time })
let g = graph({ storage: ram(vocab), vocab, plugins: [fx] })
fx.handle({
  send_receipt: async (_event, _tx, _write, attempt) => {
    if (++calls == 1) {
      await attempt!.defer!(1000)
      return
    }
  },
})
await g.apply([{ entity: { eid: 'order-1' }, order: {} }])
await fx.work(g, undefined, 1)
await time.advance(999)
await fx.work(g, undefined, 1)
equal(calls, 1)
await time.advance(1)
await fx.work(g, undefined, 1)
equal(calls, 2)
equal(await g.read('.effect'), [])
await fx.stop()
```

Failures follow the declaration's attempt limit and backoff. The
[retry example tests](./readme_test.ts) prepare each attempt separately.

```ts ignore
import { graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { ram } from '@yaks/ram'
import { effectDoc, effects } from '@yaks/effects'
import { clock, equal } from '@yaks/testing'

let vocab = loadVocab([effectDoc, {
  $defs: {
    order: { component: true },
    send_receipt: { effect: true, created: ['order'], tries: 2 },
  },
}])
let time = clock()
let reports: string[] = []
let fx = effects(vocab, {
  clock: time,
  report: (_e, job) => reports.push(job.handler),
})
let g = graph({ storage: ram(vocab), vocab, plugins: [fx] })
let last: boolean[] = []
fx.handle({
  send_receipt: (_e, _tx, _write, attempt) => {
    last.push(attempt!.last())
    throw new Error('mail unavailable')
  },
})
await g.apply([{ entity: { eid: 'o1' }, order: {} }])
await fx.work(g, undefined, 1)
equal(last, [false])
await time.advance(1000)
await fx.work(g, undefined, 1)
equal(last, [false, true])
equal((await g.read('.effect'))[0].effect?.state, 'failed')
equal(reports, ['send_receipt', 'send_receipt'])
await fx.stop()
```

For a completion with several local steps, retain external work and retry only
the step that failed:

```ts
import { graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { ram } from '@yaks/ram'
import { effectDoc, effects } from '@yaks/effects'
import { equal } from '@yaks/testing'

let vocab = loadVocab([effectDoc, {
  $defs: {
    order: { component: true },
    send_receipt: { effect: true, created: ['order'], tries: 2 },
  },
}])
let fx = effects(vocab, { backoff: () => 0, report: () => {} })
let g = graph({ storage: ram(vocab), vocab, plugins: [fx] })
let sent = 0
let saved = 0
let last: boolean[] = []
fx.handle({
  send_receipt: async (_e, _tx, _write, attempt) => {
    sent++
    await attempt!.retry!(async () => {
      last.push(attempt!.last())
      if (++saved == 1) throw new Error('storage unavailable')
    })
    await attempt!.progressed()
    last.push(attempt!.last())
  },
})
await g.apply([{ entity: { eid: 'o1' }, order: {} }])
await fx.work(g)
equal(sent, 1)
equal(saved, 2)
equal(last, [false, true, false])
equal(await g.read('.effect'), [])
await fx.stop()
```

An interrupted run is tried again unless its declaration says
`idempotent: false`; then it is left failed because replay could repeat an
external action. Each attempt records the code `version` the host names
(`PoolOpts.version`, a Worker version's id on yaks.app). A run resumed under
another version was cut off by a deploy and runs again as the same attempt; one
resumed under the same version, or where the host names none, crashed its
process and spends an attempt, so a crash loop stops at the attempt limit and is
reported. A pooled run rebuilds its event from the target's current state, so a
handler needing a historical value must store it itself.

### Bulk creation from a query

`bulk` starts one durable job per distinct part of a selection. For example, a
subscriber joining a reading group can receive its earlier issues in several
formats. Use one job per format. Each job queries the current issues and creates
all missing notices in one transaction. Only the format selection and the notice
contents depend on the application.

```ts
import { derivedEid, graph } from '@yaks/graph'
import { bulk, effectDoc, effects } from '@yaks/effects'
import { eq, present } from '@yaks/query'
import { ram } from '@yaks/ram'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab([effectDoc, {
  $defs: {
    subscriber: { component: true, properties: { email: { type: 'string' } } },
    issue: { component: true },
    notice: { component: true, properties: { format: { type: 'string' } } },
    sent: { component: true },
    subscribe: { effect: true, created: ['subscriber'], priority: 1 },
    notify: {
      effect: true,
      created: ['bulk_job'],
      target: '.bulk_job.name=notify',
      priority: 1,
    },
  },
}])
let notices = bulk<{ email: string }>({
  name: 'notify',
  target: 'subscriber',
  source: () => present('issue'),
  parts: () => ['text', 'audio'],
  skip: ['notice', 'sent'],
  plan: (issues, { email }, format) =>
    issues.map(({ entity }) => ({
      entity: { eid: derivedEid(JSON.stringify([email, entity.eid, format])) },
      notice: { format },
    })),
})
let g = graph({ storage: ram(vocab), vocab })
let fx = effects(vocab, { write: { graph: g } })
g.use(fx)
fx.handle({ subscribe: notices.start, notify: notices.fill })
await g.apply([
  { entity: { eid: 'issue' }, issue: {} },
  { entity: { eid: 'reader' }, subscriber: { email: 'ada@example.org' } },
])
await fx.work(g)
equal(await notices.progress(g, eq('notice.format', 'audio'), 'sent'), {
  done: 0,
  total: 1,
})
await fx.stop()
```

The CLI and Durable Object hosts supply the graph for transactional writes. When
wiring a pool directly, use `write: { graph: g }` as above. The second argument
to a handler's `write` is an optional function of the transaction's starting
rows. Its patches pass through the graph's validation and rules.

`start` creates a `bulk_job{name, target, part}` for each key. `fill` commits
`bulk_planned{}` with the outputs, each carrying `bulk_output{job}`. Supply
stable output identities. A retry leaves committed jobs alone. If any component
in `skip` is present, existing work keeps its ownership. Set `retired` to a
component name to skip targets carrying that mark.

`progress` counts the operation's matching outputs and those with a completion
mark. The total grows as jobs commit. Use a filter on `bulk_output.job` for one
part or on an output field for a group.

### Paged backfills

`backfill` makes a pooled handler for an effect triggered when a target appears.
Give it the target component name, a `source` filter for that target, a `page`
size and a `plan` that turns the page into patches with stable IDs. The handler
writes only entities missing the named `output` component. One transaction
commits those patches and the target's `backfill{after}` cursor. The same run
resumes in storage order, even on another worker.

An optional `busy` filter checks for work in flight for this target before
taking a page. While it matches, the worker yields its slot without spending a
retry. A `retired` mark stops the run. Clear `backfill` in the retiring patch
and trigger the effect on removal of the mark to restart at the first page,
reusing existing outputs.

### Startup and active effects

`start: true` owes each joining shared worker one `started` run, targeting its
`owner`. `startup: 'manual'` leaves that timing to the host; it is the default
with `singleOwner: true`. `startup: 'join'` chooses joining explicitly; a single
owner that joins starts these runs at once and keeps a row only for one that
fails or waits for a slot, since it joins again whenever it starts again. Each
`fx.startup(g)` call persists a fresh run for every start-up effect handled here
or by a hired worker, without joining or executing handlers. A persistence
failure rejects the call; after it succeeds, `work` executes those runs with
ordinary attempts and retries. The host keeps track of which deployments owe the
call. Without the `effect` component, `startup` awaits the handled start-up
effects inline. A handler failure is reported and rejects the call, so the host
can retry the start-up work.

Commit-triggered runs can be gated with `active`, a query that must match an
entity. A `target` query limits triggers to subjects matching before or after
the write, including removals, moves out of scope and what a cascade deletes. An
`eligible` query selects subjects in the committed state and is checked again
before a queued run invokes its handler. A run whose subject no longer matches
is settled quietly. An `option` names the declaring plugin's opt-in: true, a
non-empty list or an object in its configuration. The composing host passes
disabled names to the registry so every writer agrees with its workers. Writes
to pool entities owe no effects, preventing pool bookkeeping from producing more
runs.

Startup delivery and active gates are exercised in the
[startup tests](./startup_test.ts) and [declaration tests](./registry_test.ts).

```ts ignore
import { graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { ram } from '@yaks/ram'
import { effectDoc, effects } from '@yaks/effects'
import { equal } from '@yaks/testing'

let vocab = loadVocab([effectDoc, {
  $defs: {
    enabled: { component: true },
    order: { component: true },
    send_receipt: {
      effect: true,
      created: ['order'],
      active: '.enabled',
    },
    prepare: { effect: true, start: true },
  },
}])
let fx = effects(vocab, { owner: 'w1', startup: 'manual' })
let g = graph({ storage: ram(vocab), vocab, plugins: [fx] })
let seen: string[] = []
fx.handle({
  send_receipt: (e) => seen.push(`receipt:${e.entity.eid}`),
  prepare: (e) => seen.push(`${e.kind}:${e.entity.eid}`),
})
await g.apply([{ entity: { eid: 'w1' }, worker: {}, enabled: {} }])
await g.apply([{ entity: { eid: 'o1' }, order: {} }])
equal((await g.read('.effect'))[0].effect?.state, 'pending')
await fx.startup(g)
await fx.work(g, undefined, 1)
equal(seen.sort(), ['receipt:o1', 'started:w1'])
equal(await g.read('.effect'), [])
await fx.stop()
```

### Settling stale runs

`fx.settle(g, handler)` completes unclaimed pending runs that the current
configuration disables or the declaration no longer owes. It uses guarded
successful-run cleanup, leaving failures, active claims and needed runs intact.
Workers also settle unclaimed runs for explicitly disabled names, including runs
an older writer leaves during a rolling restart. A removal's old scope is
unavailable after commit, so its run is preserved unless the effect is disabled.

```ts
import { graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { ram } from '@yaks/ram'
import { effectDoc, effects } from '@yaks/effects'
import { equal } from '@yaks/testing'

let vocab = loadVocab([effectDoc, {
  $defs: {
    post: { component: true },
    publish: { effect: true, created: ['post'] },
  },
}])
let fx = effects(vocab, { disabled: ['publish'], owes: 'declared' })
let g = graph({ vocab, storage: ram(vocab), plugins: [fx] })
await g.apply([{ entity: { eid: 'p1' }, post: {} }])
equal(await g.read('.effect'), [])
await g.apply([{
  entity: { eid: 'old-run' },
  effect: {
    handler: 'publish',
    target: 'p1',
    comp: 'post',
    kind: 'created',
    state: 'pending',
  },
}], { trusted: true })
equal(await fx.settle(g, 'publish'), 1)
equal(await fx.settle(g, 'publish'), 0)
```

## Duties and leases

## Expiration

A component's [`expire` declaration](../vocab/README.md#expiration) selects
component rows to remove. The CLI's effects role serves expiration as a separate
upkeep duty named `@yaks/effects`, alongside the effect pool. The pool's startup
and work selection do not invoke it.

`expiration(g, {owner, signal, report})` keeps that duty running until its
signal aborts. It checks the persisted daily lease through `expireDaily`, with a
30-second cadence when leases are available. A successful pass keeps the
`@yaks/effects/expire` lease for a day; failure or interruption leaves a short
hold for recovery. Replacing a worker preserves that daily schedule, and a
failure is reported before the duty tries again.

`expire(g)` runs a pass explicitly and returns the number of matching component
rows removed. Expiration declarations are for regenerable caches. Tool result
text, session context accounting and call pairings have no age-based expiration.
Each transaction removes at most 100 rows by default, and before the next one
the pass rests as long as the last held the write lock. Removal uses the graph's
`apply()` with guards against values changed since selection.

Trash and tombstones have no automatic expiration. A person chooses any purge
from the trash; a daily sweep never erases retained identities or their
contents.

```ts
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { expire } from '@yaks/effects'
import { equal } from '@yaks/testing'

let vocab = loadVocab({
  $defs: {
    cache: {
      component: true,
      expire: '.cache.old=true',
      properties: { old: { type: 'boolean' } },
    },
    item: { component: true },
  },
})
let g = graph({ vocab, storage: ram(vocab) })
await g.apply([{ entity: { eid: 'one' }, cache: { old: true }, item: {} }])
equal(await expire(g, { batch: 10 }), 1)
equal((await g.get(['one']))[0].item, {})
equal(await expire(g), 0)
```

A **duty** is named work that one process should run at a time. A **lease** is
the `lease: { name, holder, until }` component recording who holds a duty and
when the hold expires. `leaseEid(name)` derives its eid from the duty name. The
holder is an entity reference and must name an existing entity.

```ts
import { graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { ram } from '@yaks/ram'
import { effectDoc, held, take } from '@yaks/effects'
import { equal } from '@yaks/testing'

let vocab = loadVocab([effectDoc])
let g = graph({ storage: ram(vocab), vocab })
await g.apply([
  { entity: { eid: 'w1' }, worker: {} },
])
equal(await take(g, 'refresh-index', { holder: 'w1' }), true)
equal((await held(g, 'refresh-index'))?.holder, 'w1')
```

`take` uses preconditions on holder and expiry, and taking your own lease renews
it. `drop` releases only your own lease. `released(g, holder)` returns release
patches to apply with the batch recording that holder's ending. The default hold
lasts 30 seconds; `gone` permits immediate takeover of a lease whose holder
ended. A lease is its holder's bookkeeping, so these writes go through the
graph's `book`: no rule, stamp or effect hears them.

`holding` takes a lease, renews it while its callback runs, and releases it when
the callback finishes. Its callback signal also aborts when renewal finds
another holder; the callback must honor that signal. Renewals use timers, so the
callback must yield more often than a third of the hold. After losing the lease,
`holding` waits to take it again and returns the callback's last result. A store
failure while waiting is reported (`report`, default `console.error`) and
retried. With no signal, an already aborted signal, or `wait: false`, it makes
one attempt; store failures then throw. `until(signal)` lets finished startup
work keep the lease until shutdown.

Without a `lease` declaration, taking a lease succeeds without storing anything
and provides no coordination between processes.

## Provisional entities

The **provisional** component marks an entity whose write committed before an
asynchronous step finished: `provisional: { note: 'saving the key' }`. The
handler finishing the step removes it. `note` explains the unfinished step to a
reader. The component does not start a handler or clear itself.

```ts
import { graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { ram } from '@yaks/ram'
import { PROVISIONAL, provisionalDoc } from '@yaks/effects'
import { equal } from '@yaks/testing'

let vocab = loadVocab([provisionalDoc, {
  $defs: { post: { component: true } },
}])
let g = graph({ storage: ram(vocab), vocab })
await g.apply([{
  entity: { eid: 'p1' },
  post: {},
  [PROVISIONAL]: { note: 'updating the index' },
}])
equal((await g.get(['p1']))[0].provisional, { note: 'updating the index' })
await g.apply([{ entity: { eid: 'p1' }, [PROVISIONAL]: null }])
equal((await g.get(['p1']))[0].provisional, undefined)
```

## The Effects page

`@yaks/effects/views` offers a browsing app (@yaks/browse) the page its sidebar
lists as Effects, at `/effects`: how many workers are up, the runs going every
second over the last minute, what is waiting and what failed; a row for each
worker with how busy it is, its loop delay, its runs a second and how long it
has been up, or how long it has been silent; every run going, the longest first;
and every declared effect with the runs it is owed, running, waiting, retrying
and failed, each count a link to those runs. The workers' numbers are their
`worker` rows; the runs owed are the `effect` rows, tallied by handler. Both are
subscriptions, so the page moves as they do.

## Check recorded runs

`runs(host, options)` supplies `effect_check`. The check reports failed runs,
runs waiting for a handler no plugin declares (an orphan, which nothing will
ever work), and runs pending past their due time by more than `minutes` (default
ten), showing up to `sample` examples (default five). It does not retry runs or
repair them. Without an `effect` component it reports no findings.

Those runs are left for a person, and two tools act on them, each taking a
handler name (all its runs of that kind) or one run's id.
`yak effect retry
<of>` puts failed runs of a declared handler back to `pending`
with a fresh attempt allowance, so the pool claims them as it does a new run
(attempts, backoff, leases); if the cause is fixed they finish, if not they fail
again and the check names them again. `yak effect drop <of>` deletes failed runs
and orphans, whose work no one owes any more. Both refuse a name that matches
none and say how many runs they changed.

```ts
import { type Bundle, graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { ram } from '@yaks/ram'
import { effectDoc } from '@yaks/effects/vocab'
import { runs } from '@yaks/effects/tools'
import { equal } from '@yaks/testing'

let vocab = loadVocab([effectDoc])
let g = graph({ storage: ram(vocab), vocab })
await g.apply([{
  entity: { eid: 'r1' },
  effect: { state: 'failed', error: 'mail unavailable' },
}], { trusted: true })
let result = await runs({ vocab }).effect_check({
  entity: { eid: 'check1' },
  call: { args: {} },
}, g) as Bundle[]
equal(result[0].finding?.level, 'fail')
```

## Limits and composition

The registry uses TypeScript and standard web APIs and runs in Deno, Node,
Workers, or browsers with compatible graph storage. The pool and leases survive
process restarts only with persistent storage; RAM is suitable for tests.
Pattern features depend on the adapter's query support.

Effects run after commit and cannot refuse a write. Use
[graph rules and hooks](../graph/README.md#data-model) for transactional work.
Without the pool, a crash after commit can lose an effect or observer run. The
pool coordinates claims and retries; handlers remain responsible for the
semantics of repeating their external actions.

`enqueue(graph, handler, target)` owes one invocation explicitly, for a resume
or work left during draining. Ordinary component transitions owe their runs
through declarations. The handler must be declared and the graph must keep a
durable effect pool. A run written this way, or put back to pending by a retry,
wakes this process's worker as its commit lands, since a store's `watch` hears
only other processes. `owe(tx, context, handler, target, next?)` owes one from a
hook inside a write's own transaction (a `commit` hook), so the run stands or
falls with the write, due at `next` or at once, and wakes the pool the same way.

A handler that drains a queue of the store's own needs one run however many
writes add to the queue. `oweOnce(tx, context, handler)` owes it from a hook,
and `onceOwed(graph, handler)` answers the run to write anywhere else, or
nothing while one is still to start. These runs share one lasting entity,
`standing(handler)`, so owing the next adds no entity to the store. One owed
while another is under way is a fresh run, since the first may have read the
queue already.
