# @yaks/wake

`@yaks/wake` stores one-shot and recurring schedules as graph components,
marking due wakes as fired and advancing their next scheduled times. What a
firing does is the application's rules.

## Terms

[Entity, component, bundle, batch, transaction, plugin,
rule](../graph/README.md#data-model) are @yaks/graph's.

- A **wake** is a scheduled time to come back to something (`wake{at, ...}`).
- A **firing** is one occasion a due wake is marked `fired{at}`.
- A **cadence** is how a wake recurs: a duration or a cron expression.
- A **watch** is a query a wake carries, which makes it fire only when the
  query's rows change.
- To **snooze** an entity is to set it aside until a time.
- A **host** is the process that opened the graph, such as a Deno server,
  Cloudflare Worker, Durable Object or browser tab. It supplies the clock and
  decides when to run the scheduler, `tick`.

## Example

`tick(graph, now)` finds the due wakes and writes each one's firing; a rule
matching `*fired` reacts to it.

```ts
import { graph, type Rule } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { tick, wakeDoc, wakes } from '@yaks/wake'

const vocab = loadVocab([wakeDoc, { $defs: { sweep: { component: true } } }])
const swept: string[] = []
const cleanup: Rule = {
  phase: 'effect',
  match: '.wake, *fired, .sweep',
  run: () => void swept.push('trash'),
}
const g = graph({
  storage: ram(vocab),
  vocab,
  plugins: [wakes(), { name: 'cleanup', rules: [cleanup] }],
})

await g.apply([{
  entity: { eid: 'cleanup' },
  wake: { at: '2026-01-01T04:00:00Z', every: '1d', note: 'collect trash' },
  sweep: {},
}])
const { fired } = await tick(g, Date.parse('2026-01-01T09:00:00Z'))

equal(fired.length, 1)
equal(swept, ['trash'])
equal((await g.get(['cleanup']))[0].wake?.at, '2026-01-02T04:00:00.000Z')
```

## Checks tied to work

`wake_new` accepts `until_done` for the work being checked and `target` for who
receives the wake. If the referenced work has a `completed` mark when the
scheduler handles the wake, it clears that wake's schedule without recording a
firing. Leave `until_done` unset for separate follow-ups that should still run
after the work is complete.

## Install

```sh
deno add jsr:@yaks/wake
```

| entry point                | provides                                                                     |
| -------------------------- | ---------------------------------------------------------------------------- |
| `@yaks/wake`               | components, recurrence functions, due-wake queries, the plugin, `tick`       |
| `@yaks/wake/deno`          | [`loop`](#drivers-per-runtime), the long-running driver                      |
| `@yaks/wake/cloudflare`    | Cron Trigger and Durable Object alarm helpers                                |
| `@yaks/wake/service`       | the loop as a Deno background service                                        |
| `@yaks/wake/graph`         | `plugins()`, for loaders                                                     |
| `@yaks/wake/vocab`         | the vocabulary document without scheduler behavior                           |
| `@yaks/wake/run`           | [running a wake's tool call](#running-a-tool-call-at-each-firing)            |
| `@yaks/wake/tools`         | the `wake_*` and `subscription_*` tools, and the `Options` a host lends them |
| `@yaks/wake/snooze`        | [snooze](#snoozing) times and patches                                        |
| `@yaks/wake/SnoozeControl` | the menu that offers them                                                    |

## Components

`wake{at, every, while, target, note, for, brief}` holds the next ISO instant,
an optional cadence,
[the conditions it recurs under](#repeating-while-something-holds), what it is
about, why it was set, the person it was set for, and words for a fresh session
at each firing. `fired{at}` holds the most recent firing. A one-shot clears
`wake.at` after firing; a recurring wake moves `wake.at` to its next occurrence.

`target` names what the wake concerns, and the package stores no patch or
callback: application rules match the components on the wake's entity.

`wakes()` is the plugin. It loads `wakeDoc`, gives a wake that has `every` but
no `at` its first instant, and refuses a `while` condition the graph cannot
read. An explicit `at: null` stays paused.

## Snoozing

`snoozed{until, at, by, via}` sets anything aside until a time. A task wearing
it reads `snoozed` rather than open or wip (@yaks/task), and the inbox leaves
its thread out. At `until`, `tick` removes the mark and writes
`resurfaced{at, by, via}`: back from snooze, which `.order=queue` puts first.
`soonest` counts `until`, so a host that sleeps until the next wake comes back
for a snooze too.

`@yaks/wake/snooze` has the times offered (`SNOOZES`, `snoozeUntil`) and the
patches (`snooze`, `unsnooze`). To snooze for one person alone, write the mark
on their subscription to the thing ([@yaks/notify](../notify)).

```ts
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { tick, wakeDoc } from '@yaks/wake'
import { snooze, snoozeUntil } from '@yaks/wake/snooze'

const vocab = loadVocab([wakeDoc, { $defs: { bill: { component: true } } }])
const g = graph({ storage: ram(vocab), vocab })
const now = Date.parse('2026-01-01T09:00:00Z')
const until = snoozeUntil('later', now)!
equal(until, '2026-01-01T12:00:00.000Z')

await g.apply([{ entity: { eid: 'rent' }, bill: {} }])
await g.apply([snooze('rent', until)])
await tick(g, Date.parse(until))

const [rent] = await g.get(['rent'])
equal([!!rent.snoozed, !!rent.resurfaced], [false, true])
```

`@yaks/wake/SnoozeControl` is that menu as a React component. It needs a page to
render it:

```ts ignore
import { Snooze } from '@yaks/wake/SnoozeControl'

h(Snooze, { onSnooze: (choice, date) => save(choice, date), onUnsnooze })
```

## Scheduling one by hand

`wake_new` is the tool that writes a wake (`yak wake new` at a terminal). It
takes what to do and a time. What to do is a `note` for whoever is woken, a
`tool` and its `args` to call at each firing, a `brief` for a fresh session, or
several of these. `target` is what the wake is about; left out, it is the
session that asked. The time is `every` to recur, `at` to fire once, or both,
where `at` is the first firing. `at` is an instant or a delay from now (`10m`,
`2h`, `1d`; `when(at, now)`). A cadence or an instant it cannot read is refused.
A wake is set for its caller (`wake.for`) where the caller is a person the graph
knows.

```sh
yak wake new V-12 --every '0 7 * * * America/Detroit' \
  --note 'Weigh what was filed under this goal since yesterday.'
```

The tool writes the row and nothing more. Who hears a firing is a rule's answer:
[@yaks/session](../session) knocks a persona's operator, or the session opened
on a topic.

`wake_list` answers the wakes set for the caller, or aimed at the session that
asks, that will fire again, soonest first, then the latest ten runs of each
(`occurrence`). `wake_cancel` deletes a wake by its id. `subscription_set`
writes a wake that watches a query, or the query a reading tool declares as its
`watch`; `subscription_list` and `subscription_cancel` list and end them.

A host lends these tools `Options`: `person`, the one person whose wakes a
caller sets, lists and cancels; `target`, what a wake wakes when its caller
names nothing; `tool`, the tools a wake may call or watch; `watching`, how a
watched query is read; and `only`, the one subscription a turn may cancel. With
none, a wake is its caller's, over the tools and graph the host composed, and
any wake in the graph can be cancelled by id. A call carrying `withholds` or
`heard` passes both on to the wake it sets.

## Firing when a query's rows change

A wake carrying `watch{query, local, seen, changes}` (a watch) fires only when
the query answers rows that differ from `seen`, the rows its last look saw (by
eid, with a digest of each, up to `ROWS`, 200). Each time it comes due, `tick`
reads the query again. A change writes `fired`, the new `seen`, and `changes`,
what changed in words; a look that finds nothing new moves `at` on and writes no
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

`@yaks/wake/service` is such a host. It hears its own graph's commits and,
through the host's `feed`, every other process's, and two seconds later stirs
only the watches whose rows changed (`moved(graph)`), so a graph written all the
time is not written again by looks that find nothing. A host with no feed looks
at each pass of the loop instead.

```ts
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { tick, wakeDoc, wakes } from '@yaks/wake'

const vocab = loadVocab([wakeDoc, { $defs: { plant: { component: true } } }])
const g = graph({ storage: ram(vocab), vocab, plugins: [wakes()] })
const now = Date.parse('2026-01-01T09:00:00Z')
await g.apply([{
  entity: { eid: 'new-plants' },
  wake: { at: '2026-01-01T09:00:00Z', every: '1h' },
  watch: { query: '.plant' },
}])

// No plants yet: the wake looks, moves on and fires nothing.
equal((await tick(g, now)).fired.length, 0)

await g.apply([{ entity: { eid: 'fern' }, plant: {} }])
equal((await tick(g, now + 3_600_000)).fired.length, 1)
const [w] = await g.get(['new-plants'])
equal(String(w.watch?.changes).split('\n')[0], 'What changed (1 new):')
```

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
finds the occurrence and recalls the call's answer, so nothing runs twice.
`conclude(graph, occurrence, error?)` marks how it ended, `completed` or
`failed`, which `wake_list` shows. The host calls it once the call has answered,
unless a session given the wake's `brief` is still to check the outcome.

A wake with a `brief` also owes `wake_brief`, which a host that runs sessions
handles ([@yaks/harness](../harness)): it makes the call, if there is one, then
starts a fresh session on the brief with the call's outcome. The occurrence is
that session, and [@yaks/session](../session) concludes it when the session
ends. `call_woken` leaves such a wake's call to it.

```ts
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { equal } from '@yaks/testing'
import { runner, toolEid, toolsDoc } from '@yaks/tools'
import { loadVocab } from '@yaks/vocab'
import { wakeDoc } from '@yaks/wake'
import { run } from '@yaks/wake/run'

const vocab = loadVocab([toolsDoc, wakeDoc])
const g = graph({ storage: ram(vocab), vocab })
let counted = 0
const tools = runner(g, {
  tools: [{
    name: 'count',
    description: 'Count once.',
    run: (call) => [{
      entity: { eid: '$said' },
      content: { body: `${++counted}` },
      output: { source: call.entity.eid },
    }],
  }],
})
await tools.ensure()
const daily = {
  entity: { eid: 'daily' },
  wake: { every: '1d' },
  call: { to: toolEid('count'), args: {} },
}
await g.apply([daily])

const at = '2030-01-01T00:00:00.000Z'
const host = { runner: () => tools }
equal((await run(g, daily, at, host))?.text, '1')
// The same firing replayed runs nothing again.
equal((await run(g, daily, at, host))?.text, '1')
equal(counted, 1)
```

## Firing is a write

For each due wake, `tick` applies one batch, which writes `fired{at}` and
updates or clears `wake.at`; a rule's `#Now` holds the same instant. A rule
using `*fired` runs only when that component was written in the current
transaction.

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

```ts
import { equal } from '@yaks/testing'
import { next, when } from '@yaks/wake'

const now = Date.parse('2026-01-01T09:17:00Z') // a Thursday
equal(next('2h', now), '2026-01-01T11:17:00.000Z')
equal(next('0 9 * * 1-5', now), '2026-01-02T09:00:00.000Z')
equal(next('20 4 * * * America/Detroit', now), '2026-01-01T09:20:00.000Z')
equal(when('10m', now), now + 600_000)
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
instant it holds. `@yaks/wake/graph` calls it once each write commits
(`rousing`), so the write that makes a condition hold is what wakes the wake. On
a host with `defer` whose store other processes write too, that pass runs behind
the commit, commits made during it share the next, and the host waits for it
before closing. Each pass chooses every wake's cadence before writing its first
wake. It reads each distinct `match` once and shares the answer across wakes. A
wake's write can change the next pass's choices; each wake still writes
separately.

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

A Durable Object can set an earlier alarm. In its `alarm()` it calls
`tick(graph)`, then arms the next pending wake.

```ts
import { equal } from '@yaks/testing'
import { arm } from '@yaks/wake/cloudflare'

let set: number | null = null
const storage = {
  getAlarm: () => Promise.resolve(set),
  setAlarm: (at: number) => Promise.resolve(void (set = at)),
}
equal(await arm(storage, { at: '2030-01-01T00:00:00Z' }), true)
equal(set, Date.parse('2030-01-01T00:00:00Z'))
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

```ts
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { wakeDoc } from '@yaks/wake'
import { loop } from '@yaks/wake/deno'

const vocab = loadVocab([wakeDoc])
const g = graph({ storage: ram(vocab), vocab })
const stop = new AbortController()
// Already aborted, it makes one pass and returns: what a one-off command wants.
stop.abort()
await loop(g, { signal: stop.signal, onTick: ({ refused }) => refused })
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
- `late(storage, now)` says whether a wake or a snooze is already past its
  instant, which a host that may have lost its timer asks as it starts.
- `when(at, now)` reads an instant or a delay as epoch milliseconds.
- `cadence(graph, wake, now)` returns the cadence of the first `while` condition
  that holds, or `null`.
- `starting(options)` returns the transaction-aware `beforeWrite` hook used by
  `wakes()`. It supplies the first instant when a cadence is first added, but
  preserves an existing instant or a paused recurrence when `at` is omitted.
- `wakeDoc`, also available from `@yaks/wake/vocab`, declares the components.

```ts
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { due, ring, soonest, wakeDoc } from '@yaks/wake'

const vocab = loadVocab([wakeDoc])
const g = graph({ storage: ram(vocab), vocab })
const now = Date.parse('2026-01-01T09:17:00Z')
await g.apply([{
  entity: { eid: 'water' },
  wake: { at: '2026-01-01T09:00:00Z', every: '1h' },
}])
const [owed] = await due(g, now)
equal(ring(owed, now).wake, { at: '2026-01-01T10:00:00.000Z' })
equal(await soonest(g, now), null)
```

## Limits

This package starts no timer on its own and performs no work at a firing: rules
do. An effect interrupted by a crash after the firing commits is not retried;
durable retries are [@yaks/effects](../effects)'.

## Compatibility

The core uses web-standard APIs and runs in Deno, Node, Cloudflare workerd, and
browsers. Cron evaluation requires `Intl` and no `Temporal` polyfill. The
Cloudflare adapter accepts alarm storage structurally and imports no Cloudflare
global. The Deno loop uses `setTimeout` (through its clock) and `AbortSignal`
and imports no Deno-only API. The core is checked with browser-only types.
