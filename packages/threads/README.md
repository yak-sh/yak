# @yaks/threads

Threads serving a graph's roles. A thread either opens storage itself (SQLite on
the box), or the graph stays in the thread that owns it (a page's RAM graph) and
is reached over a MessagePort. The package declares no
[vocabulary](../vocab/README.md#vocabulary).

## Terms

A **thread** here is a Deno or browser Worker, started by `thread(module)`. Its
**roles** ([@yaks/host](../host/README.md#assembly)'s word) name what it serves:
`effects` is the [effects](../effects/README.md) pool, and any other role is a
**service**, a callback held under a [lease](../effects/README.md) so one holder
runs it at a time. A thread's duties, [effects](../effects/README.md)' word, are
the work of those roles. Its **opening module** is the module it imports, which
composes the roles. The **owning graph** is the graph that holds the data, when
it is not the thread's own.

## Running a thread

`thread(module)` is lazy. `plan({ roles, data, graph? })` gives it its roles and
configuration, which must be cloneable. `duties(signal)` starts it and serves
until the signal aborts; an already aborted signal asks for one pass. This
opening module does no work of its own, so the example shows the lifecycle:

```ts
import { thread } from '@yaks/threads'
import { equal, throws } from '@yaks/testing'

let module = 'data:text/javascript,' + encodeURIComponent(`
  export let open = () => ({
    duties: async () => {},
    nudge: () => {},
    stop: () => {},
    close: () => {},
  })
`)
let aside = thread(module)
aside.plan({ roles: ['effects'], data: {} })
await aside.duties(AbortSignal.abort()) // one pass
aside.nudge() // wakes its effect pool
await aside.close()
await throws(() => aside.duties(AbortSignal.abort()), 'ended')
equal(typeof aside.me, 'string')
```

Overlapping `duties()` calls are refused; a completed pass can be followed by
live work. `close()` stops new work, waits for in-flight effects and services,
closes the graph, and terminates the Worker. `end()` terminates it immediately
and rejects outstanding calls; the owning application records any ending and
releases abandoned claims where it can.

## Roles

`roles(graph, options)` is what an opening module answers with: it works `fx`
for the `effects` role and takes each named `services` callback under
[@yaks/effects](../effects/README.md)'s lease. Every requested role must have
code.

```ts
import { graph, mint } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { equal, throws } from '@yaks/testing'
import { roles } from '@yaks/threads'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab([])
let g = graph({ storage: ram(vocab), vocab })
let me = mint()
let ticks = 0
let host = roles(g, {
  me,
  roles: ['clock'],
  services: { clock: () => void ticks++ },
})
await host.duties(AbortSignal.abort())
equal(ticks, 1)
await host.close()
await throws(() => roles(g, { me, roles: ['effects'] }), 'no code serves')
```

`me` must identify an entity in the owning graph before it takes a service's
lease. `hold`, `gone`, `report` and `close` set the lease's length, who counts
as gone, where failures go and how the graph is cleaned up. The signal stops
claims and asks services to stop; closing waits for the effects and services
already started.

## The opening module

The module URL handed to `thread` exports `open(start)`. It receives `me` (a
fresh entity id), `roles`, the configured `data`, and a `port` if the plan named
a graph. Its return value has `duties`, `nudge`, `stop` and `close`. Keep
composition and runtime-specific connections in this module. CLI's
[`duties.ts`](../cli/duties.ts) opens its SQLite connection this way.

For a graph that stays in the page, the opening module loads its vocabulary and
obtains authoritative graph access with `remote(port, vocab)`:

```ts ignore
// Needs the application's own `./domain.ts`.
import { effects } from '@yaks/effects'
import { remote, roles, type Start } from '@yaks/threads'
import { handlers, vocab } from './domain.ts'

export let open = async ({ me, roles: mine, port }: Start) => {
  if (!port) throw new Error('this thread needs the owning graph')
  let graph = remote(port, vocab)
  await graph.apply([{ entity: { eid: me } }])
  let fx = effects(vocab, {
    owner: me,
    write: (batch) => graph.apply(batch, { trusted: true }),
  })
  fx.handle(handlers)
  return roles(graph, {
    me,
    roles: mine,
    fx,
    close: () => {
      graph.close()
      port.close()
    },
  })
}
```

The owning page supplies that graph:

```ts ignore
// Needs a page's graph and its built opening module.
import { thread } from '@yaks/threads'

let aside = thread(new URL('./domain-thread.js', import.meta.url))
aside.plan({ roles: ['effects'], data: {}, graph: pageGraph })
let stop = new AbortController()
let serving = aside.duties(stop.signal)
// Later:
stop.abort()
await serving
await aside.close()
```

## Graph access over a port

`serve(port, graph)` and `remote(port, vocab)` use @yaks/sync `portLink`.
`remote` supplies @yaks/graph `Access`: `read`, `rows`, `get`, `apply`, `drop`,
`vocab`, and `outside` detached handler reads, including pattern bindings. Write
options are `WriteOpts` data; graph-local trace and deferred-effect callbacks
stay with the owning graph. Reads ask the owning graph every time. Writes await
its complete `apply()` result, so its admission, preconditions, rules, stamps,
and effect accounting run there once; a `drop` is the owning graph's too.
Local-only components are available too: this is access to that graph, not its
server sync tier. There is no optimistic replica or raw storage write door.

A connected pair gives another thread access without copying data:

```ts
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'
import { remote, serve } from '@yaks/threads'

let vocab = loadVocab([])
let owner = graph({ storage: ram(vocab), vocab })
let { port1, port2 } = new MessageChannel()
let serving = serve(port1, owner)
let client = remote(port2, vocab)
try {
  await client.apply([{ entity: { eid: 'thread' } }])
  // The write landed in the owning graph.
  equal((await owner.get(['thread'])).length, 1)
} finally {
  client.close()
  serving.close()
  port1.close()
  port2.close()
}
```

Graph refusals retain their `Stale` and `Refused` types and details across the
port, so two threads claiming one run settle at the owning graph's transaction.
Both ends must load compatible vocabulary. These ports are for trusted code;
they provide no authentication or read permission filter. `serve().close()` and
`remote().close()` release link listeners; the caller owns the ports.

Requests use portLink's default 30 second deadline. A timeout does not cancel an
operation that may already have committed; do not blindly retry it. Lifecycle
requests wait without a deadline so a graceful drain can finish. Applications
bundling for browsers must make the package's `./worker` module and their
opening module available at their Worker/module URLs. Pass
`thread(openingModule, { worker: bundledWorkerUrl })` for a built Worker at a
different URL. The package uses only standard web APIs; the opening module
decides runtime compatibility.

The root exports `thread`, `serve`, `remote`, `roles`, and their types;
`./worker` is the shared Worker entry point. `./graph` is `serve` and `remote`
alone, for a Worker an application starts itself.
