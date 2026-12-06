# @yaks/task

Task components and operations for [@yaks/graph](../graph). The package defines
open, completed and cancelled tasks, counts unfinished dependencies, and
supplies tools to create task plans, list and edit tasks, and ask and answer
decisions.

A task is an entity with a `task` component. It can also carry a title from
[@yaks/doc](../doc), filing information from [@yaks/project](../project), or
components your application defines.

## Install

```sh
deno add jsr:@yaks/task
# or: npx jsr add @yaks/task
```

The examples also use `@yaks/graph`, `@yaks/vocab`, `@yaks/ram`, `@yaks/kernel`,
`@yaks/doc` and `@yaks/edge`.

## What it is

The package declares these stored components:

| Component                                  | Meaning                                                           |
| ------------------------------------------ | ----------------------------------------------------------------- |
| `decision{question, choices, recommended}` | A task asking for a listed or custom answer.                      |
| `task{}`                                   | Identifies an entity as a task.                                   |
| `blocked{on, since}`                       | Describes an external obstacle; `since` is declared server-owned. |
| `accept{body}`                             | Describes the conditions for completion.                          |
| `requires{}`, `contains{}`                 | Relation components on an `edge{from, to}` entity.                |

`task.status` is computed from component presence; it is never stored. The first
mark the task wears, in the order its `status` ladder declares, wins:
`cancelled` means `cancelled`, otherwise `completed` means `done`, otherwise a
task is `open`. `completed{at, by, via}` and `cancelled{at, by, via, reason}`
are [@yaks/kernel](../kernel)'s marks, shared with anything that finishes or is
called off, so a graph of tasks loads the kernel's words beside these. An entity
without `task` has no task status. If both completion and cancellation are
present, cancellation takes precedence.

This package does not open or own storage. The graph's storage adapter keeps
these components, using memory, SQLite or another supported backend. References
from completion and cancellation records remain as history when the referenced
entity is deleted. `accept.body` is declared for blob storage; composing
[@yaks/blob](../blob) supplies that behavior.

Project, priority, domain and assignee are properties on `filed`, which belongs
to [@yaks/project](../project). That package also owns `board{query}`, a saved
query whose results determine board membership. Neither filing nor a board is
required to create a task.

## Use

A **bundle** is one entity's components as a JSON object. A **batch** is a list
of bundles applied in one transaction. This complete example creates two tasks
and their dependency in an in-memory graph:

```ts
import { loadVocab } from '@yaks/vocab'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { kernel, kernelDoc, kernelKeywords } from '@yaks/kernel'
import { docDoc } from '@yaks/doc'
import { edgeDoc, edgeKeywords, edges, link } from '@yaks/edge'
import { openDeps, statusOf, taskDoc, tasks } from '@yaks/task'

let vocab = loadVocab([kernelDoc, docDoc, edgeDoc, taskDoc], [
  kernelKeywords,
  edgeKeywords,
])
let g = graph({
  storage: ram(vocab),
  vocab,
  plugins: [kernel(), edges(vocab), tasks()],
})

await g.apply([
  { entity: { eid: 't1' }, task: {}, doc: { title: 'Buy the cake' } },
  { entity: { eid: 't2' }, task: {}, doc: { title: 'Book the room' } },
  link('t1', 'requires', 't2'),
])
console.log(await openDeps(g, 't1')) // 1

await g.apply([{ entity: { eid: 't2' }, completed: {} }])
let [room] = await g.read('.completed')
console.log(statusOf(vocab, room)) // done
console.log(await openDeps(g, 't1')) // 0

await g.apply([{ entity: { eid: 't2' }, completed: null }]) // reopen
```

Write `completed: {}` to finish a task. The graph fills the server-owned `at`,
`by` and `via` fields from its clock and the batch's `$actor`; an anonymous
write has no actor identity to record. Client-supplied values for those fields
are dropped. Trusted server writes may supply them. The `kernel()` plugin
preserves the original completion author when an existing completion is edited.
To attribute a new completion, supply an authenticated actor beside it:
`{ entity: { eid: 't2' }, completed: {}, $actor: { by: 'dana' } }`.

Code accepting remote requests must authenticate that identity and replace any
actor supplied by the client.

## A plan is one list of bundles

Create related tasks together by putting their bundles and edge bundles in one
batch. An id beginning with `$` is a temporary alias resolved during `apply()`.
Give each new edge an alias too: the edge plugin derives its final id after
resolving its endpoints. Use `link()` only when the endpoint ids are already
known, because it computes the edge id immediately.

```ts
import { loadVocab } from '@yaks/vocab'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { docDoc } from '@yaks/doc'
import { edgeDoc, edgeKeywords, edges } from '@yaks/edge'
import { taskDoc, tasks } from '@yaks/task'

let vocab = loadVocab([kernelDoc, docDoc, edgeDoc, taskDoc], [
  kernelKeywords,
  edgeKeywords,
])
let g = graph({ storage: ram(vocab), vocab, plugins: [edges(vocab), tasks()] })

let plan = [
  { entity: { eid: '$goal' }, task: {}, doc: { title: 'Organize the event' } },
  { entity: { eid: '$step' }, task: {}, doc: { title: 'Choose the date' } },
  {
    entity: { eid: '$dependency' },
    edge: { from: '$goal', to: '$step' },
    requires: {},
  },
]

let preview = await g.apply(plan, { check: true })
let written = await g.apply(plan)
```

A dry run returns the proposed bundles with resolved ids, then rolls back the
transaction. It runs admission, preconditions and rules, but keeps no entity or
journal writes and runs no post-commit effects. Invalid batches still fail. Ids
generated during a preview are not reserved for a later write. The HTTP form is
`POST /apply?check=1`; the CLI form is `yak graph apply --check`.

## The status rule is written once

`task` declares its status in the vocabulary with the `status` keyword
([@yaks/vocab](../vocab)): an ordered map from a mark to the status it gives.

```json
"status": { "cancelled": "cancelled", "completed": "done", "started": "wip", "default": "open" }
```

Every store reads `.task.status` from that declaration: @yaks/sql as a `case`
over the marks, @yaks/match off a bundle, so a saved filter selects the same
tasks in a database and in a page, and nothing has to be registered.
`statusOf(vocab, bundle)` reads it off an entity in hand:

```ts
import { loadVocab } from '@yaks/vocab'
import { matcher } from '@yaks/match'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { statusOf, taskDoc } from '@yaks/task'

let vocab = loadVocab([kernelDoc, taskDoc], [kernelKeywords])
let tasks = [
  { entity: { eid: 't1' }, task: {} },
  { entity: { eid: 't2' }, task: {}, completed: {} },
]
matcher('.task.status=open', vocab)(tasks) // t1 alone
statusOf(vocab, tasks[1]) // done
```

`started` is a person saying they are on a task. Another package adds a rung
with an `extends` entry, appended after these. [@yaks/session](../session) reads
a held `claim` as `wip`:
`"task": {"component": true, "extends": true, "status": {"claim": "wip"}}`. A
claim, like `started`, marks work in progress, which is not completion:
`settled(status)` is true for `done` and `cancelled` alone.

`statusComps(vocab)` names what the status reads: `task` and the mark on every
rung, including those another package adds. A read naming only these answers the
status without the rest a task wears, which is how `done` and `openDeps` read:
`graph.get([eid], statusComps(vocab))`.

## Blocked is not a status

`blocked{on}` describes an external obstacle independently of status. Adding it
to an open task leaves the task open. `gated(bundle)` tests for the component's
presence.

`openDeps(graph, eid, options?)` follows outgoing `requires` and `contains`
links and counts distinct direct endpoints that are unfinished. Cancelled and
completed tasks both count as settled. Missing endpoints and entities without
`task` remain counted. It does not recursively inspect descendants.

`done(graph, eid, options?)` returns true only when the entity is a settled task
and has no unfinished direct dependencies. Both read status through the graph's
vocabulary, and accept `{ relations }` to override the relation names. They
return values with synchronous storage and promises with asynchronous storage.
`dependencies(graph, eid, options?)` lists the same direct endpoints, settled or
not, and `dependents(graph, eid, options?)` walks the edges the other way: the
tasks that require or contain this one, which its finishing may free. A UI can
display the dependency count as "3 left" and omit zero; this package does not
render it.

## Tools

`@yaks/task/tools` exports `runs()`, which supplies implementations for the tool
declarations in `taskDoc`. A server that loads these tools exposes them through
CLI or MCP:

```sh
yak task new 'Buy the cake' --project P-1 --priority 1
yak task list '.filed.project=P-1&.filed.priority<3'
yak task update T-42 done
```

| MCP name      | Behavior                                                             |
| ------------- | -------------------------------------------------------------------- |
| `task_new`    | Creates one task, an atomic plan, or a chain of steps, with links.   |
| `task_list`   | Reads matching task bundles; it does not write them.                 |
| `task_update` | Updates one task or a batch, including body edits and filing fields. |

The tool runner commits results from the write tools. `done` adds `completed`
and removes `cancelled`; `cancelled` does the reverse; `open` removes both.
Omitted arguments leave existing values unchanged.

### Create a task plan

Pass `tasks` to `task_new` to create related tasks in one transaction. Each row
has a title and can name a local `$id`. `parent` puts a `contains` link from the
parent to the task; `requires` puts links from the task to its prerequisites.
Both accept existing ids and local ids from the same call. Top-level fields
provide defaults that each row can override:

```json
{
  "project": "P-1",
  "tasks": [
    { "id": "$event", "title": "Organize the event" },
    { "id": "$date", "title": "Choose the date", "parent": "$event" },
    { "title": "Send invitations", "parent": "$event", "requires": ["$date"] }
  ]
}
```

The CLI takes the same array with
`yak task new --project P-1 --tasks
@tasks.json`. `check: true` (CLI `--check`)
previews the whole plan. The result includes resolved ids beside the local
aliases, ready for later calls.

### File a chain of steps

Work done in order is a chain: pass `steps`, an ordered list of titles or rows,
and `task_new` writes one task per step, each later one requiring the one
before. With `title`, that task is written too and contains every step; without
one, the steps go under `parent` and the first takes `requires`. Steps take the
top-level filing as defaults:

```json
{
  "title": "Take donations at Locust Grove",
  "assignee": "U-1",
  "steps": ["Connect Stripe", { "title": "Verify the bank", "body": "…" }]
}
```

The test for a step is whether it can be completed in isolation. If it can, it
is its own step, never a numbered line in another task's body; opening a page or
signing in is not. `decision_new` takes `steps` too: the work its answer
releases, the first requiring the decision. On the command line, repeat the
option:

```sh
yak task new "Take donations" --steps "Connect Stripe" --steps "Verify the bank"
```

### Edit tasks

One `task_update` call can change `title`, `body`, `status`, filing fields,
`accept` (completion conditions), `blocked` (an external obstacle), and `reason`
(why the task is cancelled). `reason` is passed with `status: cancelled`; alone
it is refused, since only a status moves a task. `requires` adds a link from the
task to each prerequisite it waits for: `yak task update T-4 --requires T-3`.
Text, filing fields and `reason` accept `null` to clear the supplied field;
`accept: null` and `blocked: null` remove their components.

`edit` changes part of `doc.body` without sending the rest of the body back:

```json
{
  "task": "T-42",
  "priority": 1,
  "accept": "Invitations include the agreed date.",
  "edit": { "find": "Friday", "replace": "Saturday" }
}
```

`find` is literal and must match once unless `all: true` is supplied. Omit
`find` to replace the whole body with `replace`; `prepend` and `append` add text
before and after the result. The edit reads the stored body and adds a
compare-and-set guard automatically. A caller can pass `edit.was` from an
earlier read to require that version. A full `body` replacement accepts `was`
from `$was.doc.body` on `task_list` or `graph_show`.

```sh
yak task update T-42 --edit '{"append":"\nInclude the venue address."}' --priority 1
yak task update T-42 --body @body.md --was <read-token>
yak task update T-42 cancelled --reason 'The event was called off.'
yak task update T-42 --clear blocked --clear priority
```

`--clear` supplies JSON `null` for a nullable field. `--body null` and a body
file containing `null` preserve that literal text.

`updates` applies several task updates atomically. Its rows inherit shared
top-level fields, so this `task_update` call closes both tasks:

```json
{ "status": "done", "updates": [{ "task": "T-42" }, { "task": "T-43" }] }
```

The CLI form is
`yak task update --status done --updates
'[{"task":"T-42"},{"task":"T-43"}]'`.
For text or arrays kept in a file, the CLI reads `@path` as that argument's
contents.

### Listing and lookup

`task_list` always includes `.task`, combines it with the caller's query using
`&`, and defaults to `.task.status=open`. Every store reads that computed status
from the vocabulary, as described above.

The tools can write `doc` and `filed` without importing their packages because
bundles are plain data. Load `@yaks/doc` and `@yaks/project` to keep those
components: graph admission refuses a component the graph does not declare, and
an unknown property on a declared one, naming it.

Showing a complete entity uses the generic `graph_show` tool. Ranked search uses
`search` when the server supplies a search implementation. `task_new` files task
plans; [`graph_apply`](../graph/README.md#field-and-relationship-edits) edits
arbitrary components and adds or removes relationships. This package supplies no
separate show, search or tree tool.

## Decisions

`decision{question, choices, recommended}` is a question on a task. `choices` is
two to four `{label, description}` values, and `recommended` is a listed label.
An answer is kernel’s `decided{choice, at, by, via}`: a listed label or custom
words, stamped as whoever answers. A transactional rule adds `completed` so
requiring work proceeds. Ordinary approval verdicts do not complete tasks.

```sh
yak decision new 'Which route?' --choices '[{"label":"Train","description":"Arrive earlier"},{"label":"Bus","description":"Spend less"}]' --recommended Train --assignee <person>
yak decision answer T-42 Bus
yak decision answer T-42 'Walk together'
yak decision answer T-42 Bus --by Jeff
```

Every door validates the ask and answer, including partial graph edits. Empty
answers, invalid recommendations, duplicate labels, and answers to cancelled or
already answered decisions refuse the transaction. Pass `by` to record a
person's explicit answer. The caller remains the writer for authorization and
the journal, while `decided.by` names that person and `decided.via` keeps the
calling session. `answer(eid, choice, by?)` gives interfaces the answer patch,
leaving stamps and lifecycle to the graph.

Blocking is derived only from incoming `requires` edges from unfinished work;
without one, a decision is eventual. `contains` never makes a decision blocking.
Filing and assignment use the same `filed` fields as other tasks. Nothing sends
mail as part of asking or answering.

## The board guard

[@yaks/project](../project) validates saved board queries in a `precondition`
hook. It rejects unknown properties such as `.task.staus=open` and unsupported
status values such as `.task.status=complete`. A refusal rolls back the whole
batch. Writing `task.status` itself does not set status: graph admission drops
computed properties before that hook runs.

## Integration

Use [@yaks/edge](../edge) for dependency relations, [@yaks/project](../project)
for filing and boards, and [@yaks/sql](../sql) or [@yaks/match](../match) for
status filtering. The task package supplies no database or transport. Its UI is
a portable [@yaks/render](../render) `Status` view in `@yaks/task/views`, which
draws the status its marks give in a browser or a terminal alike, and a task's
page in the inspector (@yaks/inspect): where it stands, what it asks, and the
comments on it. `DecisionForm` draws a question, choices, recommendation and
answer controls using the shared UI parts. Its host supplies the graph write
door, draft desk, reference names and the blocking classification. The web and
TUI use the same `<eid>.decision.answer` draft place; choosing a listed answer
keeps an unused custom draft. In the TUI, 1–4 choose, a types a custom answer,
Enter sends it and Escape leaves its draft.

## Compatibility

Pure TypeScript with no platform API imports. It can run on Deno, Node, browsers
and Cloudflare Workers with suitable storage and package resolution.

## Interface

| Import path        | Exports                                                                                                                                                                                                                                 |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@yaks/task`       | `taskDoc`, `tasks`, `settled`, `statusOf`, `statusComps`, `gated`, `openDeps`, `dependencies`, `dependents`, `done`, `answer`; types `Choice`, `Decision`, `DepOpts`; constants `TASK`, `CANCELLED`, `BLOCKED`, `REQUIRES`, `CONTAINS`. |
| `@yaks/task/vocab` | `taskDoc` and `docs`.                                                                                                                                                                                                                   |
| `@yaks/task/graph` | `plugins()`, returning the task graph plugin in an array.                                                                                                                                                                               |
| `@yaks/task/tools` | `runs()`, status patches in `marked`, and the query-building helper `listing()`.                                                                                                                                                        |
| `@yaks/task/form`  | `DecisionForm`, `answerPlace` for a decision question and its answer.                                                                                                                                                                   |
| `@yaks/task/views` | `views`: the `Status` renderer, the status read with `statusOf` through the vocabulary the view was chosen by; `inspectViews()`: loads a task's page in the inspector.                                                                  |
