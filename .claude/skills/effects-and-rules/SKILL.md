---
name: effects-and-rules
description: >
  Use for transactional rules, post-commit effects, queues, retries, leases,
  startup work, duties, services, roles and workers, or debugging work after
  a write that loops, stalls or runs in the wrong process. Observation is
  platform-visualize; builders are builders-and-builds; row repairs are
  data-migration.
---

# Effects, rules and roles

A write has landed, or is landing, and something has to follow from it: a
value kept consistent, a mail sent, a model asked, a view refreshed. Here that
something is declared, not hand-rolled. The owner, verbatim (M-39551): "i'm
expecting basically all behavior to be defined as effects, rules, comps, etc."
And, finding a whole transcript run as one looping effect: "a session is just a
log of data. the rules determine how it changes, including appending tool calls
or other requests. and the effects handle generically anything in the graph
that needs doing. there is no "running a session". the session running is the
result of a number of different mechanisms happening all over the platform".

So behavior is something the graph does, not something a process runs. A rule
is the grammar of a write: what it means, settled in the same breath it's
written, and able to refuse a sentence that doesn't parse. An effect is an
errand the write leaves behind, written down on the same page so a crash can't
lose it, and picked up by whoever is free. An observer is someone in the room
who happens to notice.

| | runs | can refuse the write | where it's declared |
| --- | --- | --- | --- |
| **rule** | inside the transaction, every door | yes | `rule: true` in vocab.json, or a plugin's `/graph` |
| **effect** | after the commit, in the pool | no | `effect: true` in vocab.json; code in `/effects` |
| **observer** | after this process's own commits | no | at runtime (`created`, `changed`, `on`) |

The choice is a question about the work. Must the data be consistent the
moment the write lands? A rule. Does it reach outside the graph, take time, or
call a model? An effect. Does only this process care, like a view refreshing?
An observer. What makes us wince is the fourth answer: a loop in one process
doing by hand what rules and effects would do in the open. Making something for
each match of a query, with a model or a tool, already has its effect: a
builder (`builders-and-builds`).

## Rules

A declared rule is a match with write clauses and no code
(packages/graph/README.md, "A rule with no code at all"):
`.product, +!shelf, +shelf.aisle=Z`, in the grammar `query-grammar` teaches.
Its writes join the pending batch and get admission, stamps and the journal
like the caller's own (`graph-reads-and-writes`). What it creates gets an id
derived from the rule and the match, so every evaluation, on any process or
page, names the same entity.

A rule fires once per rule and binding in one apply, and a second match
refuses the transaction. So a good rule quenches itself, like a thermostat:
its own output is what stops it matching (`+!shelf` above).

- Rules need the storage's `Tx.bindings`; @yaks/sqlite and @yaks/ram have it,
  D1 doesn't yet (T-58998).
- They run alphabetically, adjusted by `before`.
- There's no refusal clause yet (T-58997). A validation rule refuses by writing
  a value the vocabulary rejects, which nobody reading it would guess, so its
  description says so.
- **In the page's graph** (packages/client/README.md, "Rules"): a rule whose
  writes are all `sync: none` is the page's own and never runs on a server. A
  server rule runs on the page only when declared `optimistic: true`; it may
  add or refuse, and whether it holds on the page's partial data is its
  author's call. The server's answer replaces what it added; a server refusal
  undoes the write with everything its rules added. UX components declare no
  rules (D-336).

## Effects

Expect each dependency to fail independently. Commit the person's work and
what it owes together. Give each independent delivery its own run so a stuck
one leaves the others free. Keep the provider receipt on the target and use
the same operation id on replay. If delivery is uncertain, reconcile before
sending again. A withdrawal and a worker claiming delivery can race, so make
both conditional on the same unclaimed intent and keep the draft.

The person can come back on another device. Read the target's receipt and
the outstanding attempt there too. `progress` from `@yaks/effects/progress`
turns those facts into a safe answer for the page (`ui-building`). Pool runs
disappear on success, so a missing run alone proves nothing about delivery.

An effect is declared in vocab.json with its triggers (`created`, `changed`
with a component or `comp.prop`, `removed`, `match`), and its code is
registered under the same name with `handle` (packages/effects/README.md, the
reference for everything below). With the `effect` component loaded, a commit
writes runs for its registered handlers as `effect` rows in the same
transaction, so a crash can't lose one, and any process serving the effects
role claims and runs it.

A declared effect with no registered handler owes no row. Composition registers
only the code the process has, including conditional handlers, and supplies no
no-op for a missing one. A conditional declaration names its plugin's
`option` (on when it is true, a non-empty list or an object), so graph-only writers and workers agree about what is enabled without
loading effects code into writers. Disabled names do not count against a
worker serving every enabled effect when it holds the pool's presence lease; a
store's alarm ignores pending rows for handlers it doesn't compose.

What any errand runner that can't lose work lives with:

- **A scope is the subject.** A declaration's `target` query narrows its
  component triggers to the entities it reconciles. It is checked before and
  after the write, so removing a component, moving out of scope or dying in a
  cascade still owes reconciliation. A global `active` query instead asks whether the duty is
  enabled anywhere.
- **A match decides in the commit.** A declaration's `match` is a query the
  registry evaluates inside the committing transaction, over the entities the
  batch touched, so a run is written only for a write that owes one and its
  handler never reads the graph to find out whether it has work. `session_start`
  (packages/session/vocab.json) is the worked case: a person's comment on an
  open task nobody holds. A one-entity match reaches other entities through
  reference paths (`.comment.target.claim.session`), and is asked again
  whenever that entity is touched, so it includes what its own run writes
  (`!notified`) to stop matching.
- **Each trigger met owes its own run.** One commit that creates two of an
  effect's `created` components owes two runs, which race. Declare
  `merge: true` to owe one per entity, where the handler reads the entity and
  never `event.name`.
- **A trigger is broad.** `created: ['completed']` fires for every entity that
  ever gains `completed`, whoever wrote it. `active: '<query>'` or a `match`
  narrows it to the cases meant. An effect row owes no run itself
  (e92dbe49e), so the pool's bookkeeping can't feed a loop; a handler's own
  writes still can, up to the generation `depth` (default 2).
- **Durable means at least once.** Writing the run with the commit is what
  makes it crash-proof, and the price is that a run interrupted midway runs
  again. A handler that reaches outside (mail, a payment, a provider) makes
  the second run harmless, or declares `idempotent: false` and is left failed
  rather than repeated. `attempt.retry(body)` retries a local completion
  without replaying the external part.
- **A run reads the present.** It rebuilds its event from the target's current
  state. A value it needs as it was at the time, it stores itself. A removal is
  the exception: its event keeps the component that went (`before`), and only
  that one. An effect that needs a deleted link's ends watches `edge` going,
  narrowed by a `target` (`.requires|.contains`); one watching `content` going
  keeps every body it matches, so its `target` keeps it to what it is about.
- **A failure keeps its kind.** `tries` (default three) with backoff (1s,
  doubling, at most 5 min), then `failed` with its error. A final no (a usage
  limit, a refusal) stays final: relabelled as an interruption, one retried
  forever (d92933dc1). One that may pass throws an error carrying `retry` (a
  `ModelError`'s), which the pool reports only once no try follows, waiting
  at least `retry.after` ms. The handler's fourth argument, `Attempt`, says
  whether this is the `last()` try, and `progressed()` gives a long run that
  got somewhere its tries back. Native `session_run` effects own one model or
  context step; each `session_tool` effect owns one tool invocation. Completed
  requests, context checkpoints and final results owe subsequent steps;
  synthetic pending progress does not ask the model again. The
  backoff is the pool's, so a handler carries none of its own.
- **Waiting keeps its run.** A pooled handler can await
  `attempt.defer(delayMs)` and return normally when a dependency is not ready.
  Its existing run waits in the queue without holding a slot, spending an
  attempt or reporting a failure. The positive delay is the earliest it may
  run again, not a timer loop inside the handler.
- **Start-up work is `start: true`.** It's owed once when a process starts
  working the pool, by that process, for the code it has; a CLI command
  opening the graph owes nothing (43b4d4e26). Rows that need fixing once are
  a migration (`data-migration`), not start-up work. Most starts change nothing, so
  that case wants to be cheap: compare a stored hash before diffing.
- **The pool consumes recorded work.** Its first turn and every later turn use
  the same bounded, indexed query for recorded runs. A restart resumes that queue;
  it does not rediscover work by scanning the entities handlers act on. The
  owner's words: “the effects worker just approaches the db every turn and
  says "what's next?"”. The commit records what it owes, so the worker can
  answer that question without reconstructing application state.
- **In a Worker, work is bounded by rows,** since the clock stands still while
  code runs (`yaks-app`).
- **A failure is seen** (M-37965): the pool reports it, and `effect_check`
  lists failed and overdue runs. A run that gives up is reported as a plain
  error even when a refusal (`NotFound`, a `CallError`) or a 503 ended it, since
  no caller heard that answer.

A **lease** (`holding`, `take` in packages/effects/lease.ts) is for a duty
exactly one process should run, like a poll. The effect pool needs none.

## Roles: which process runs what

A plugin says what it contributes, one facet per subpath (`/vocab`, `/graph`,
`/tools`, `/effects`, `/service`, `/routes`, `/views`, …; giving it them is
`packages-and-plugins`), and never where it runs. Where is the process's
business: it serves roles, and imports only their facets. The owner, verbatim
(M-39540): "facets are about where things run, not when." Think of hats rather
than buildings: one process can wear several, and any number can wear the
effects hat at once. `ROLES` and `compose()` are in
packages/cli/host.ts, and packages/cli/README.md is the reference.

- `graph` (`./vocab`, `./graph`, `./tools`) is in every process that opens the
  file.
- `effects` is a pool: any number of processes may work it at once.
- `web` and each plugin's service are singletons; a service is named by its
  package and runs under a lease of that name.

A service may deliberately poll mail, transcript files or another outside
source. Its cadence belongs to that service; it is distinct from the effect
pool selecting recorded runs. Daily expiration is a separate upkeep duty too
(`packages/effects/expire.ts`), outside the pool's startup and work selection.

`yak serve` serves `web` only. When no live process serves a duty role, it
starts an independent `yak work --roles <missing>` process, not a duty thread.
Installed systemd runs `yak-web@` units with `--no-duties` and independent
`yak-work@` workers. A passing `yak` command serves `graph` and its own tool's
roles; only over a graph that keeps no pool does it run effects where they
were committed (`rolesOf` in packages/cli/local.ts). Each process records its
roles in `process{roles}`, so `.process.roles` shows who serves what.

### Workers beside a store

A stack's config can leave some plugins' effects to a **worker** (`workers:
{letters: {realtime: true, plugins: ['@yaks/mail']}}`, packages/host/README.md,
"Workers"). The store owes those runs but loads none of their code. The worker
opens no database: it is rung, claims runs through the store's door and answers
each with bundles. A `realtime` worker on yak.sh also keeps a claim parked at
the door (packages/effects/park.ts), and the store claims a commit's runs into
it and sends them at once, without a ring. Its `host.graph` is the store's own
over that door, where the store serves `graphDoor` (yak.sh's does): each write
lands under the claim of the run it is made in, and throws `Lapsed` once that
claim is gone, also for work a run left going. Outside a run it is refused, and
so are `storage.tx`, trash, branches and conditions that take a transaction. A
handler lands what must be on record before it reaches outside with
`attempt.land`. On Cloudflare a `realtime` worker is rung by a service call and
has 30 seconds; any other is rung the same way and works in rooms, Durable
Objects of its own with 15 minutes each, as many as there are runs for
(packages/durable-object/README.md, "Workers beside an object"). Two runs of one
handler may overlap in different isolates, so nothing kept in module scope takes
turns between them. On yak.sh a worker is a process that the host serving
`effects` starts when rung and that ends once idle; a full one gets another
beside it while the machine has room (packages/process/README.md, "Workers").

### Where reads run

A process that stays up (`yak serve`, `yak work`) answers its graph's committed
reads in a read thread beside it: `readThread` in packages/cli/read_thread.ts,
lent to the graph as @yaks/graph `Lent` (`lend` in packages/cli/local.ts). Its
read-only workers, two of them shared by every query, each hold a WAL connection
of their own. A slow read, whether a tool call, a sweep or a duty sent it, holds
one worker's lane, so the main thread keeps running every duty, lease, timer and
socket. A read past 10 s is reported as `SlowRead`, with its masked query. When
reads wait behind two that have each run 2 s, the newer is interrupted and asked
again once the other ends, so long reads share one lane. A read its caller left,
or one past 120 s, is interrupted too.

A third worker takes only short reads: those by key, and a query asked `keyed`
(@yaks/graph `ReadOpts`), which says it seeks an index for a bounded page. An
effects pass asks for its runs that way, and a handler's `rank` reads the same
way, because a pool queued behind long queries stops until the watchdog ends its
process (T-11920).

A write, and the reads it makes inside its own transaction (rules, `$was`),
still run on the main thread's connection, in order. A write commits before
`apply` returns, and a read sent after that opens a new snapshot that sees it,
so read-your-writes holds across the two connections. Until the workers answer,
reads run on the main thread's connection, so nothing waits on them starting. A
passing `yak` command opens no reader. A slow query still deserves a better
plan, but it is never the main thread's to wait on.

`restart` is the agent's restart door: a replacement for every worker and
web is ready first, then the old units' stops are enqueued. It doesn't wait in
a shell for shutdown. A web's replacement shares its port, so the handover
refuses no request. It keeps a role whose units already run this code; `yak
restart --replace yak-work` (the restart tool's `replace`) hands that role over
anyway, to restart one on purpose. Never `systemctl --user restart` a unit: it
stops the only instance before starting it again, so nothing serves its roles
meanwhile, and the unit's stop hook reports that (SystemdUnitAlone).

Every process winds down one way (`@yaks/process/wind`). The first interrupt (a
signal, or Ctrl-C in a terminal app) stops its hosts, so the pool claims
nothing more, a transcript starts no new step and a server takes no new
request, and the process waits for every run it started, with no deadline of
its own, logging what it waits on. A server is the exception: it lets requests
in flight finish for a grace of seconds and then stops anyway, and each unit's
`TimeoutStopSec` bounds the rest. A second interrupt forces shutdown and may
cut off a run or an external action; it isn't guaranteed lossless. Recorded
work left owed is the next worker's.

## Profiling a yak.sh worker

A busy worker is still doing the owner's work. Read its CPU and elapsed time
with `ps -o pid,pcpu,cputime,etimes`, and never signal it to profile it: Deno
has no SIGUSR1 inspector switch, and SIGUSR1's default action terminates it
(exit 138). To see where the time goes, run the slow work itself in one
process of your own: a script that composes the graph and the effect over a
copy of the data (`end-to-end-checks` has the doors) and does the work once,
under `deno run --cpu-prof-md`, which writes a readable profile beside the
V8 one when it exits. No second worker, and nothing driving one
(M-132169). An extra effects-only worker joins the live pool only when
explicitly authorized.

## Debugging after a write

`platform-visualize` traces what ran after a write. The runs themselves:

- `effect_check`: failed and overdue runs.
- How long finished runs waited and ran: `graph_query` with q
  `.effect_hour.handler=<name> .order=-effect_hour.hour .limit=24`, buckets by
  the hour, on every stack.
- Browse's Effects page (`/?page=effects`): the workers up, how busy each is and
  what each is running, runs a second, and the runs owed by handler. Each
  worker says itself every fifteen seconds in a `worker` row on its process entity
  (packages/effects/worker.ts); `graph_query` with q `.worker&?process` reads
  them.
- `graph_query` with q `.effect.state=failed`, with `effect.error`,
  `effect.touched` (every component the commit moved on that entity) and
  `effect.attempts`.
- A loop: what does the handler write, and does that write match its own
  trigger or another effect's?
- Never fires: is the code registered in a process that serves `effects`, and
  does the trigger read a component the write moved?
- A store or service that fails at start keeps serving and tries again
  (1fa525581). Production will break, and the system is built to come back on
  its own (M-37965) rather than hold a failure until the next deploy.

When a declaration narrows or an opt-in is disabled, pending runs can outlive
what owed them. `host.fx.settle(host.graph, '<effect>')` settles unclaimed
pending runs that the declaration or configuration no longer owes, through guarded graph
writes and the ordinary successful-run cleanup. The pool also settles disabled
runs an older writer leaves during a rolling restart, without invoking a handler or spending an attempt. Settlement preserves
failures and claims; removal runs whose old scope is no longer available are
kept conservatively. Read and count before and after, and repeat to prove there is
nothing left to settle. Deleting rows by hand bypasses that judgment.

When this skill is wrong or missing something, fix it in the same change.
