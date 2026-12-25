# @yaks/visualize

A page at **`/visualize`** and two agent tools that show what the serving
platform is composed of, the relationships between its parts, and the activity
running through that process. It is a standalone package, not an inspector
extension, and it reads no stored entity contents to do so.

## Terms

- The **anatomy** is what a host was composed from, as
  [@yaks/code](../code/README.md)'s `Anatomy` describes it: **parts** (a
  package, a tool, a route…), each in one of 17 **groups**, and the
  relationships between them.
- A **snapshot** (`Snapshot`) is one reading of the anatomy, with what was and
  wasn't observed.
- **Activity** is what [@yaks/trace](../trace/README.md) records while the host
  works: the start, end and instant events of spans.
- A **lease** (`observe(graph)`) is one reader's subscription to that activity.
- A **capture** (`Capture`) is a bounded reading of activity, taken and
  returned.

## Composing it into a host

Add `@yaks/visualize` to the serving config's plugins. In a checkout use
`packages/visualize`. Its facets are deliberately separate:

- The portable front door exports snapshots, selection, finite captures and
  authenticated HTTP handlers. Importing it creates no observer or timer.
- `./routes` is the native asset adapter and `/visualize` page. It bundles a
  local browser client; it has no `@yaks/inspect` dependency.
- `./cli`, `./tools` and `./vocab` advertise agent and terminal doors.
- `./front` is page-private vocabulary, **not** the host vocabulary facet.
  `./model` is the graph-owned page model.

A host supplies its **actual composed** `anatomy()` and its **exact** `graph`
object. The mapper belongs to `@yaks/code/anatomy`; visualize never reruns a
package factory, forces a lazy tool, or composes a second graph to improve its
picture. A missing supplier means **unobserved**, not an empty platform. Native
composition and a Worker store have different observation seams; a category not
observed by that seam must not be advertised as globally absent.

Every page, asset, snapshot, capture and SSE request requires `host.who`. It can
be synchronous or asynchronous; returning `null` intentionally allows anonymous
access when the supplied policy permits that. Missing policy fails closed.
Authentication errors are sanitized, not a channel for arbitrary exception
fields or messages. Assets are built lazily after authorization.

```ts
import { http } from '@yaks/visualize'
import { equal } from '@yaks/testing'

let ask = new Request('http://localhost/visualize/anatomy')
let routes = http({ graph: {}, who: () => null }) // anonymous access allowed
equal(routes.map((r) => r.path), [
  '/visualize/anatomy',
  '/visualize/activity',
  '/visualize/events',
])
equal((await routes[0].handle(ask)).status, 200)
// Without an authenticator every request is refused.
equal((await http({ graph: {} })[0].handle(ask)).status, 401)
```

## Anatomy contract

`GET /visualize/anatomy` returns a version-1 `Snapshot`:

- `anatomy`: the supplied contract, unchanged on an unfiltered request, with
  host, parts and relationships. Groups are packages, roles, facets, comps,
  tools, commands, effects, rules, hooks, routes, views, inspectViews, tui,
  kits, themes, skills and secrets.
- `coverage`: scope, `activity: process-local`, per-group `observed` flags,
  `recording: subscriber-only`, `clock: monotonic` and `capacity: 256`.
- `takenAt`: the metadata snapshot's wall-clock time, not a trace clock.

A part's declaration, loading and binding are independent facts. A lazy
unattempted facet is not an absent implementation; an imported browser view is
not a mounted renderer. A secret part reports a **name**, never its value or a
getter's result. Schema metadata is a contract, not returned row data.

Optional `group`, `search`, `id` and `limit` select parts:

- Group is one of the 17 names above. `search` is a case-insensitive plain-text
  match over name, package, facet and description, **not graph query syntax**.
- `id` is an exact anatomy identity, not a stored entity eid.
- The global part cap defaults to 1000 and cannot exceed 5000. It applies in
  group order. Edges do not consume the cap; both endpoints must be included.
- A selected response adds `selection: { total, matched, shown, truncated }`.
  `matched` is counted before the cap. The source arrays are not mutated.

Unknown/repeated parameters, empty groups, invalid numeric bounds and malformed
cursors are refused. Plain unfiltered HTTP anatomy preserves the supplier DTO;
the anatomy tool always runs selection and reports its counts. The page projects
the same contract into its private graph. Its pipeline labels are explanatory
client nodes, not another server anatomy category or claims of bound handlers.
The spine includes normalize, admit, mint, prepare, precondition, rules, mutate,
cascade, stamp, journal, commit, effect and audit. **Audit is rollback
notification, not a successful apply's continuation.**

```ts
import { select, snapshot } from '@yaks/visualize'
import { equal } from '@yaks/testing'

let tool = (name: string) => ({
  id: `tool:${name}`,
  name,
  declared: true,
  loaded: true,
  bound: true,
  inputSchema: {},
})
let base = snapshot({}) // a host that supplies no anatomy
equal(base.anatomy.host, 'unobserved')
equal(base.coverage.observed.tools, false)

let anatomy = { ...base.anatomy, tools: [tool('task_new'), tool('mail_send')] }
let found = select({ ...base, anatomy }, { group: 'tools', search: 'task' })
equal(found.anatomy.tools.map((t) => t.name), ['task_new'])
equal(found.selection, { total: 2, matched: 1, shown: 1, truncated: false })
```

## Activity contract and lifecycle

`@yaks/trace` owns measurement. Producers record names, stages, causal span IDs,
monotonic times, finite counts and outcomes only while subscribers exist. No
query text, entity values, payloads, credentials or secret values cross this
stream. [`record(graph, run)`](../trace/README.md) captures one call’s span tree
for timing an apply. Performance observation does not repurpose persisted
effects/trace components.

```ts
import { capture, observe } from '@yaks/visualize'
import { peek } from '@yaks/trace'
import { equal, ok } from '@yaks/testing'

let graph = {} // the object a producer records on
let lease = observe(graph)
ok(peek(graph)).begin({ kind: 'apply', name: 'apply' })?.end()
equal(lease.history().map((e) => [e.seq, e.stage]), [[1, 'start'], [2, 'end']])

let taken = await capture(graph, { limit: 1 })
equal([taken.events.length, taken.gap], [1, 1]) // the limit left one out
lease.close()
equal(peek(graph), undefined) // no lease left, so nothing records
```

`observe(graph)` leases that exact graph's shared stream. It adds one local
`epoch` and increasing `seq` to each shared record and retains at most 256.
Start and end share a span ID. Durations of **0 ms are valid**, including on a
clock that advances only during I/O. Counts provide useful evidence there.
Independent observers close independently; the last lease unsubscribes. No
recording timer or clock survives an idle stream. Multiple graphs or processes
sharing a database do not share this channel.

`GET /visualize/activity?limit=32&wait=250` takes a finite observation:

- `limit`: default/max 256; minimum 1.
- `wait`: integer milliseconds, default 0, maximum 2000. The lease stays open
  during the wait. Abort releases it.
- The `Capture` is `{ epoch, events, gap, coverage: process-local }`. **`gap`
  counts known omitted records**, including records removed by the limit or
  overwritten during that capture. It cannot count unrecorded work.

`GET /visualize/events` is bounded SSE with `hello`, `activity` and `gap`
frames. Activity IDs are `epoch:seq`. A same-epoch `Last-Event-ID` replays only
available newer records and reports known overflow. A changed epoch signals that
continuity cannot be established. An invalid or future same-epoch cursor is
refused. Each reader has a 256-record queue; backpressure reports dropped
records, never grows without bound. Disconnect, cancellation and host closing
release the lease. Keepalives exist only while the reader is connected.

The page retains 256 raw records, oldest first, and displays one row per span. A
causal view follows retained parents and descendants, never inventing a missing
parent or a complete distributed trace. Epoch change clears prior records and
cause selection, so clocks and span identity are not compared across processes.
UI offsets use the latest retained record, not a timer.

**Pause closes EventSource**, not merely the drawing. Anatomy and retained
records stay available; metadata refresh while paused is allowed. Resume uses
`tail=1`, adds one observation-gap episode and does not reconstruct paused work.
The page's `gap` indicator counts **episodes**, not omitted records. A
disconnect alone does not prove that any records were lost. Other remaining
subscribers may still observe the host, but they do not backfill this page's
pause. No subscriber persists these records by default.

## The page and the agent tools

The page has an anatomy map/list, explicit relationship and schema detail,
pipeline spine, timeline and bounded causal drill-down. The map draws at most
160 parts, 320 relationships and the latest 48 shared-record pulses; phases
belong to the spine. Filtering and pagination keep larger compositions
explorable. No activity animation or polling clock invents a busy platform.

Keyboard: `/` search, arrows select, Enter focus detail, Esc clear selection,
`+`/`-` zoom, `0` reset camera, `P` pause/resume, `L`/`M` list/map, `?` help.
Appearance is real shared Everforest or Rosé Pine with explicit dark/light.
Domain state, camera, selection, search drafts and observations belong to a
page-private local `@yaks/client` graph, with `signal`, no server URL and both
vaults disabled. Cleanup closes the stream, requests, desk, watches and client.

Agent tools are `visualize_anatomy` and `visualize_activity` on their tool host.
Both accept `url` to read another HTTP(S) serving origin through the same
snapshot routes as the CLI. Each answers its snapshot as data, in
`output{value}`, which a door that sends text says as JSON; `json: true` is
accepted too. For example, `visualize_anatomy` with
`{ "url": "https://tasks.yak.sh", "search": "task", "group": "tools" }` selects
task tools on that origin. The CLI reads the selected serving process instead of
composing one to answer:

```sh
yak visualize anatomy --group tools --json
yak visualize activity --limit 32 --wait 250 --json
```

Use `--url` for another HTTP(S) serving origin. JSON mode prints the exact DTO;
human mode summarizes it. The selected origin determines the saved token;
`YAKS_TOKEN` remains the explicit override. URL userinfo/non-HTTP schemes and
redirects are refused; an unrelated default host's credential is not forwarded.
`x-via` names provenance, not authentication.

## Limits

- Activity is process-local. Work done by another process on the same database
  isn't observed.
- A channel nobody subscribes to records nothing, but checking for a subscriber
  still costs a little on every query.
- A running process serves `/visualize` only when its config includes the
  plugin, and receives source changes on its next start.

## Tests

```sh
deno task test packages/visualize
deno task check:types packages/visualize/main.ts
```
