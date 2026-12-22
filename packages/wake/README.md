# @yaks/wake

`@yaks/wake` stores one-shot and recurring schedules in a graph, calculates
their next occurrence, and marks due schedules as fired. Application rules react
to the `fired` write and decide what work to perform.

A **host** is the process that opened the graph, such as a Deno server,
Cloudflare Worker, Durable Object, or browser tab. The host supplies the clock
and decides when to run the scheduler.

```sh
deno add jsr:@yaks/wake
```

Entry points:

- `@yaks/wake`: components, recurrence functions, due-wake queries, the graph
  plugin, and `tick`.
- `@yaks/wake/deno`: the long-running `loop` driver.
- `@yaks/wake/cloudflare`: Cron Trigger and Durable Object alarm helpers.
- `@yaks/wake/graph`: the `plugins()` plugin list.
- `@yaks/wake/service`: a Deno background service wrapper.
- `@yaks/wake/run`: running a wake's tool call at a firing, with
  [@yaks/tools](../tools).
- `@yaks/wake/tools`: the code behind the `wake_new`, `wake_list` and
  `wake_cancel` tools.
- `@yaks/wake/snooze` and `@yaks/wake/SnoozeControl`: snoozing, below.
- `@yaks/wake/vocab`: the vocabulary document without scheduler behavior.

## The rows

`wake{at, every, while, target, note, for, brief}` stores the next ISO instant,
optional recurrence, the conditions it recurs under, related entity, a reason,
the person it was set for, and words for a fresh session each firing.
`fired{at}` stores the most recent firing. A one-shot clears `wake.at` after
firing. A recurring wake advances `wake.at` to its next occurrence.

A **bundle** is one entity's components represented as a JSON object:

```ts
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { next, wakeDoc, wakes } from '@yaks/wake'

const vocab = loadVocab([wakeDoc, { $defs: { sweep: { component: true } } }])
const g = graph({ storage: ram(vocab), vocab, plugins: [wakes()] })

const every = '20 4 * * * America/Detroit'
await g.apply([{
  entity: { eid: 'cleanup' },
  wake: { every, at: next(every, Date.now()), note: 'collect expired trash' },
  sweep: {},
}])
```

`target` identifies what the wake concerns. The package stores no patch or
callback. Application rules match the components on the wake entity.

Use `wakes()` when constructing a graph. It loads `wakeDoc`, initializes a wake
that has `every` but no `at`, and refuses a `while` condition the graph cannot
read. An explicit `at: null` remains paused.

```ts ignore
import { wakes } from '@yaks/wake'

const g = graph({ storage, vocab, plugins: [wakes()] })
```

## Snoozing

`snoozed{until, at, by, via}` sets anything aside until a time. A task wearing
it reads `snoozed` rather than open or wip (@yaks/task), and the inbox leaves
its thread out. At `until`, `tick` removes the mark and writes
`resurfaced{at, by, via}`: back from snooze, which `.order=queue` puts first.
`soonest` counts `until`, so a host that sleeps until the next wake comes back
for a snooze too.

`@yaks/wake/snooze` has the times offered and the patches (`snoozeUntil`,
`snooze`, `unsnooze`), and `@yaks/wake/SnoozeControl` the menu that offers them.
To snooze for one person alone, write the mark on their subscription to the
thing, as yaks.app's Updates does.

## Scheduling one by hand

`wake_new` is the tool that writes a wake aimed at something (`yak wake new` at
a terminal). It takes a `target`, a `note` for whoever is woken, and a time:
`every` to recur, `at` to fire once, or both, where `at` is the first firing.
`at` is an instant or a delay from now (`10m`, `2h`, `1d`; `when(at, now)`). A
cadence or an instant it cannot read is refused. A wake is set for its caller
(`wake.for`) where the caller is a person the graph knows.

```sh
yak wake new V-12 --every '0 7 * * * America/Detroit' \
  --note 'Weigh what was filed under this goal since yesterday.'
```

The tool writes the row and nothing more. Who hears a firing is a rule's answer:
[@yaks/session](../session) knocks a persona's operator, or the session opened
on a topic.

`wake_list` answers the wakes set for the caller that will fire again, soonest
first. `wake_cancel` deletes a wake in the graph by its id, including a standing
duty or a wake set by a session. Hosts that need person-scoped access, such as
the hosted Operator, use `held(graph, person)` and `cancel(graph, person, id)`
instead.

## Firing when a query's rows change

A wake carrying `watch{query, local, seen, changes}` fires only when the query
answers rows that differ from `seen`, the rows its last look saw (by eid, with a
digest of each, up to `ROWS`, 200). Each time it comes due, `tick` reads the
query again. A change writes `fired`, the new `seen`, and `changes`, what
changed in words; a look that finds nothing new moves `at` on and writes no
`fired`, so a rule matching `*fired` runs only for a change. `look(seen, rows)`
is the comparison. The query is read over the graph unless the host says
otherwise: `tick(graph, now, { watching })` reads a wake's query the host's way,
as yaks.app reads one that is not `local` over everything the wake's person
reaches.

A look the reader refuses for the query's own sake (status 400 to 404, such as
an app that is gone) would be refused again on every retry. It fires once
instead, `changes` saying why and `seen` kept, and the wake moves on as any
firing does. A race, a pace or an outage (409, 429, 5xx) leaves the wake due, so
it is read again.

A watch needs no cadence. Its host hears each commit to what the query reads and
calls `stir(graph, now, { which })`: each watching wake `which` picks comes due
`SOON` (two seconds) later unless it is due sooner, so a burst of commits is one
look. A look that finds nothing new leaves a wake with no `every` resting, with
no `at`, until the next stir.

## Running a tool call at each firing

A wake that carries a `call{to, args}` ([@yaks/tools](../tools)) is a schedule
for that call, which @yaks/tools' `call_woken` runs once a firing as whoever
wrote it. A wake set for a person (`wake.for`) owes `wake_run` at each firing,
where its plugin is given `run: true`: the host that runs work for people does
what it asks as that person, and handles no `call_woken`. The call is run by
`run(graph, wake, at, host)` from `@yaks/wake/run`: one
`occurrence{wake, at, call, error}` a firing, its eid derived from the wake and
the instant, and the call derived from that, through the runner the host lends
over the person's tools as they stand when it fires. A replay of the same firing
finds the occurrence and recalls the call's answer, so nothing runs twice. The
host marks how it ended (`completed`, `failed`), since a session given the
wake's `brief` may still be checking its outcome.

## Firing is a write

```ts ignore
import { tick } from '@yaks/wake'
import type { Rule } from '@yaks/graph'

const cleanup: Rule = {
  phase: 'effect',
  match: '.wake, *fired, .sweep, #Now',
  run: async ({ Now }) => await collectExpiredTrash(Now.at),
}

// Register cleanup in the application graph before ticking it.
const result = await tick(g, Date.now())
```

`tick(graph, now)` finds all due wakes. For each wake it submits one **batch**,
a list of bundles applied in one transaction. The batch writes `fired{at}` and
updates or clears `wake.at`; `#Now` contains the same instant. A rule using
`*fired` runs only when that component was written in the current transaction.

Each wake has its own transaction. A precondition checks the `wake.at`,
`wake.every` and `wake.while` values read by the scheduler, preventing
concurrent drivers from consuming one occurrence twice or overwriting an edited
schedule. A wake another writer moved since it was read is read again: if it is
still due it fires as it now stands, and if not, the other writer's instant
stands. Only a wake that keeps moving under three reads is refused for it. One
rejected transaction does not stop other wakes. The result contains
`fired: Bundle[]` and `refused: { wake: Bundle; error: unknown }[]`.

Effect failures are reported after commit; they do not roll back the firing.
After downtime, an overdue recurring wake fires once and advances beyond `now`.
A process crash after commit can interrupt an effect; this package does not
durably retry effects.

## Recurrence

Durations preserve their cadence:

```text
30s   2m   90m   2h   1d   3d   1w
every 15 minutes     every 3 days
```

Cron expressions use minute, hour, day of month, month, and day of week. Fields
accept wildcards, ranges, steps, and lists. Sunday is `0` or `7`; if both day
fields are restricted, either may match. Named schedules are `@hourly`,
`@daily`, `@weekly`, and `@monthly`.

An optional trailing IANA time zone is stored in `every`:

```text
*/15 * * * *
5-50/15 9-17 * * 1-5
20 4 * * * America/Detroit
@daily Asia/Kathmandu
```

UTC is the default. `next(expr, from, tz?)` returns the next ISO instant
strictly after the epoch millisecond `from`, or `null`. The
`next(wake, now, { tz })` form keeps a duration anchored to the wake's current
`at` value.

[Croner](https://jsr.io/@hexagon/croner) evaluates calendars with `Intl`. A
missing spring time moves forward by the daylight-saving gap; a repeated fall
time fires at its first occurrence. An invalid expression or zone returns
`null`; a wake with an explicit valid `at` and invalid recurrence fires once and
stops.

## Repeating while something holds

`while` lists conditions in order, each a query over the whole graph and the
cadence it asks for while that query finds anything. At each firing the first
that holds sets the next instant; when none does, `every` does, and a wake
without one sleeps with `at` cleared. `rouse(graph, now)` arms each wake whose
condition now holds at that cadence from `now`, when that is sooner than the
instant it holds. A host calls it after its writes commit, so the write that
makes a condition hold is what wakes the wake. Each pass chooses every wake's
cadence before writing its first wake. It reads each distinct `match` once and
shares the answer across wakes. A wake's write can change the next pass's
choices; each wake still writes separately.

```ts
import { assertEquals } from '@std/assert'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { rouse, wakeDoc, wakes } from '@yaks/wake'

const player = {
  component: true,
  type: 'object',
  properties: { seen: { type: 'string', format: 'date-time' } },
}
const vocab = loadVocab([wakeDoc, { $defs: { player } }])
const g = graph({ storage: ram(vocab), vocab, plugins: [wakes()] })
const now = Date.parse('2026-09-26T12:00:00Z')

await g.apply([{
  entity: { eid: 'world' },
  wake: {
    while: [
      { match: '.player.seen>=1-minute-ago', every: '30s' },
      { match: '.player.seen>=10-minutes-ago', every: '5m' },
    ],
  },
}])
await g.apply([{
  entity: { eid: 'bea' },
  player: { seen: new Date(now).toISOString() },
}])
const { roused } = await rouse(g, now)
assertEquals(roused[0].wake, { at: '2026-09-26T12:00:30.000Z' })
```

## Drivers per runtime

Cloudflare
[Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/)
can call `scheduled`, which uses the event's `scheduledTime` and fires every due
graph row. The trigger expression does not select an individual wake.

```ts
import type { Driver } from '@yaks/wake'
import { type Scheduled, scheduled } from '@yaks/wake/cloudflare'

declare let graph: Driver

export default { scheduled: (event: Scheduled) => scheduled(graph, event) }
```

A Durable Object can set an earlier alarm:

```ts ignore
import { arm } from '@yaks/wake/cloudflare'
import { tick } from '@yaks/wake'

await arm(ctx.storage, wake, nextHeartbeat)
// In alarm(): await tick(graph, Date.now())
```

`arm(storage, wake, before)` preserves an alarm that is already earlier and
returns whether this wake needs an alarm. A wake without `at`, or one due at or
after `before`, leaves the alarm unchanged. A rejected wake waits for the next
Cron Trigger. The host owns its single alarm, including cancellation after
schedules change.

The runtime gives up on an `alarm()` that keeps failing and still answers its
instant from `getAlarm()`, so an alarm held more than `LOST` (15 minutes) past
its instant is taken as lost: `armed(storage)` answers null for it, and `arm`
sets it again for now, since the run it stood for is still owed.

A Deno process can run the scheduler until shutdown:

```ts ignore
import { loop } from '@yaks/wake/deno'

const stop = new AbortController()
const running = loop(graph, {
  signal: stop.signal,
  cap: 60_000,
  onTick: ({ refused }) => report(refused),
})
stop.abort()
await running
```

The loop rouses and ticks immediately, then sleeps until the next pending
instant. Its default one-minute cap limits how long a new wake, or a sleeping
one a write made hold, waits to be noticed, and how soon a refused wake is
retried. Aborting releases the timer after any write in progress finishes.
`clock` (an @yaks/fp `Clock`, the runtime's by default) is what each tick reads
its instant from and the loop sleeps on. `@yaks/wake/service` exposes the same
loop as a host service and logs refused wakes.

## Lower-level functions

- `due(storage, now)` returns overdue wake bundles, oldest first.
- `ring(bundle, now)` creates the firing bundles without applying them.
- `soonest(storage, now)` returns the earliest future instant.
- `when(at, now)` reads an instant or a delay as epoch milliseconds.
- `cadence(graph, wake, now)` returns the cadence of the first `while` condition
  that holds, or `null`.
- `starting(options)` returns the transaction-aware `beforeWrite` hook used by
  `wakes()`. It supplies the first instant when a cadence is first added, but
  preserves an existing instant or a paused recurrence when `at` is omitted.
- `wakeDoc`, also available from `@yaks/wake/vocab`, declares the components.

## Compatibility

The core uses web-standard APIs and runs in Deno, Node, Cloudflare workerd, and
browsers. Cron evaluation requires `Intl` and no `Temporal` polyfill. The
Cloudflare adapter accepts alarm storage structurally and imports no Cloudflare
global. The Deno loop uses `setTimeout` (through its clock) and `AbortSignal`
and imports no Deno-only API. The core is checked with browser-only types.
