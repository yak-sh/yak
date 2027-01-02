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

## Terms

A **task** is an entity with a `task` component. It is one component among the
entity's others, so the same entity can also carry a title from
[@yaks/doc](../doc), filing from [@yaks/project](../project), or components your
application defines. [Bundle](../graph/README.md#data-model), batch, plugin and
actor are [@yaks/graph](../graph)'s terms; a
[mark](../vocab/README.md#vocabulary) and a
[ladder](../vocab/README.md#vocabulary) of rungs are [@yaks/vocab](../vocab)'s.

A task's **status** is computed from the marks on it and never stored. A task
**settles** when its status is `done` or `cancelled`.

A **dependency** of a task is the far end of a `requires` or `contains`
[link](../edge) from it: work it waits for, or work that is part of it. A
**decision** is a task that asks a question. It can list **choices**, one of
them **recommended**.

## Components

| Component                                  | Meaning                                                                |
| ------------------------------------------ | ---------------------------------------------------------------------- |
| `task{}`                                   | Makes an entity a task.                                                |
| `started{at, by, via}`                     | The mark of a person working on it.                                    |
| `blocked{on, since}`                       | Something outside the graph is in the way; `since` is server-owned.    |
| `accept{body}`                             | The conditions for completion.                                         |
| `low_risk{model, provider}`                | Coding work small and clear enough for a small model.                  |
| `decision{question, choices, recommended}` | A question with its choices and the recommended label.                 |
| `shows{choice}`                            | A link from a decision to an entity one of its choices presents.       |
| `task_request{}`                           | On a person's words: a task's request, open to whoever opens the task. |
| `requires{}`, `contains{}`                 | Relations on an `edge{from, to}` entity: waits for, and has as a part. |

`completed{at, by, via}` and `cancelled{at, by, via, reason}` are marks from
[@yaks/kernel](../kernel), shared with anything that finishes or is called off,
so a graph of tasks loads the kernel's vocabulary beside this one. The graph's
storage keeps the components: memory, SQLite or another. The `by` and `via` of a
mark keep pointing at a deleted entity. `accept.body` is declared for blob
storage, which [@yaks/blob](../blob) supplies.

Project, priority, domain and assignee are properties of `filed`, which belongs
to [@yaks/project](../project). That package also owns `board{query}`, a saved
query. A task needs neither.

## Use

This example creates two tasks and the dependency between them in an in-memory
graph:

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

## Plans: several tasks in one batch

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

## Status

`task` declares its status in the vocabulary with the `status` keyword: a ladder
from a mark to the status it gives. The first rung whose mark the task carries
wins, so a task both completed and cancelled reads `cancelled`, and a task with
none is `open`.

```json
"status": { "cancelled": "cancelled", "completed": "done", "snoozed": "snoozed", "started": "wip", "default": "open" }
```

`snoozed{until}` belongs to [@yaks/wake](../wake), and its rung applies where a
graph loads that component. An entity without `task` has no status. Every store
reads `.task.status` from that declaration, @yaks/sql as a `case` over the marks
and @yaks/match off a bundle, so a saved filter selects the same tasks in a
database and in a page. `statusOf(vocab, bundle)` reads it off a bundle you
hold:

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

Another package adds a rung with an `extends` entry, appended after these.
[@yaks/session](../session) reads a held `claim` as `wip`:
`"task": {"component": true, "extends": true, "status": {"claim": "wip"}}`.
Neither `started` nor a claim settles a task: `settled(status)` is true for
`done` and `cancelled` alone. `statusComps(vocab)` names `task` and the mark on
every rung, so a read naming only those answers the status without the rest of
the bundle: `graph.get([eid], statusComps(vocab))`.

```ts
import { loadVocab } from '@yaks/vocab'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { settled, statusComps, taskDoc } from '@yaks/task'
import { equal } from '@yaks/testing'

let vocab = loadVocab([kernelDoc, taskDoc], [kernelKeywords])

equal(statusComps(vocab), [
  'task',
  'cancelled',
  'completed',
  'started',
])
equal(settled('wip'), false)
equal(settled('cancelled'), true)
```

## Dependencies and blocks

`blocked{on}` records an obstacle outside the graph. It is not a status: a
blocked task is still open. `gated(bundle)` tests for it.

`openDeps(graph, eid, options?)` counts a task's distinct direct dependencies
that have not settled. A missing entity, or one without `task`, cannot settle
and stays counted. It does not walk further than the direct links.
`done(graph, eid, options?)` is true when the task has settled and `openDeps` is
zero. `dependencies(graph, eid, options?)` lists the dependencies, settled or
not, and `dependents(graph, eid, options?)` follows the links the other way: the
tasks that require or contain this one. All four accept `{ relations }` to name
other relations, and return values over synchronous storage and promises over
asynchronous storage.

```ts
import { loadVocab } from '@yaks/vocab'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { edgeDoc, edgeKeywords, edges, link } from '@yaks/edge'
import {
  dependencies,
  dependents,
  done,
  gated,
  openDeps,
  taskDoc,
  tasks,
} from '@yaks/task'
import { equal } from '@yaks/testing'

let vocab = loadVocab([kernelDoc, edgeDoc, taskDoc], [
  kernelKeywords,
  edgeKeywords,
])
let g = graph({ storage: ram(vocab), vocab, plugins: [edges(vocab), tasks()] })

await g.apply([
  { entity: { eid: 'party' }, task: {}, blocked: { on: 'the venue' } },
  { entity: { eid: 'date' }, task: {}, completed: {} },
  link('party', 'contains', 'date'),
])

equal(gated((await g.get(['party']))[0]), true)
equal(await dependencies(g, 'party'), ['date'])
equal(await dependents(g, 'date'), ['party'])
equal(await openDeps(g, 'party'), 0)
equal(await done(g, 'party'), false) // the party itself has not settled
equal(await done(g, 'date'), true)
```

`ready(graph, query?, all?)` answers the tasks that can be started now: open (so
not finished, started, claimed or snoozed), not a decision, not blocked, and
waiting on nothing they `require` or `contain`. `query` is a parsed query that
narrows and orders them, such as `parse('.order=queue&.limit=20')` where
[@yaks/project](../project) is loaded. Where `graph` is one person's view, `all`
is the graph that sees everything their tasks wait on.
`stateOf(status, blocked)` is a task's state in words.

`handOver(graph, offer, take)` gives ready work to whoever the host names. The
offer's `query` narrows and orders it, `passed(tasks)` answers those to pass
over, and `take(tasks)` gets the rest. The host decides when to look.
[@yaks/spawn](../spawn) starts a run on the first of its board's tasks; yaks.app
gives a space's Operator all of them as one input. `offered` answers the same
tasks without handing them over.

## Tools

`@yaks/task/tools` exports `runs()`, the implementations of the tools `taskDoc`
declares. A server that loads them offers each over the CLI and MCP:

```sh
yak task new 'Buy the cake' --project P-1 --priority 1
yak task list '.filed.project=P-1&.filed.priority<3'
yak task update T-42 done
```

For an existing subject, `task_list` with `related_to` reads the subject if it
is a task and tasks linked directly to it by `about` edges. This read includes
completed tasks unless `query` filters them out. A list without `related_to` or
`query` still defaults to open tasks.

| Tool              | Behavior                                                       |
| ----------------- | -------------------------------------------------------------- |
| `task_new`        | Creates one task, a plan, or a chain of steps, with its links. |
| `task_list`       | Reads the tasks a query matches.                               |
| `task_update`     | Updates one task or several, including body edits and filing.  |
| `task_decide`     | Accepts or declines proposed tasks, several at once.           |
| `task_move`       | Sends tasks to the space or app they are about.                |
| `task_burn`       | Charts tasks filed, done, cancelled and open, day by day.      |
| `decision_new`    | Asks a decision.                                               |
| `decision_answer` | Answers a decision.                                            |
| `decision_record` | Records a decision the caller made itself, already answered.   |

The tool runner applies what a write tool returns. `status` writes marks: `done`
adds `completed`, `cancelled` adds `cancelled`, `wip` adds `started`, and `open`
removes all three. An omitted argument leaves the stored value as it was.
`task_burn` answers the burn-down as Markdown for a letter: a chart of the last
days ([@yaks/chart](../chart)) drawn at the `door` named, and the same in a
sentence. With `person`, that person's own tasks and decisions are kept out of
the chart and said apart; proposals nobody has accepted are counted apart too.
Days are those of `zone`, and the last one is today, drawn unfinished. A task
`task_move` sent elsewhere is read where it lives now and counted under the
project it was filed in here; a place that does not answer is named.
`burn(tasks, now, reading)` from `@yaks/task/burn` computes it from rows.

`listing(query, limit)` builds the query `task_list` runs, and `marked` holds
the marks each status writes. `taskText(title, body)` from `@yaks/task/text`
makes the `doc` a new task gets: a title over 120 characters is shortened to its
first sentence and kept whole in the body.

```ts
import { line } from '@yaks/query'
import { listing, marked } from '@yaks/task/tools'
import { taskText } from '@yaks/task/text'
import { equal } from '@yaks/testing'

equal(
  listing(),
  '.task&.task.status=open&(!proposed|.decided.verdict=approved)&*',
)
equal(listing('.filed.project=P-1', 5), '.task&.filed.project=P-1&.limit=5&*')
equal(marked.done, { completed: {}, cancelled: null })
equal(taskText('Buy the cake'), {
  title: 'Buy the cake',
  body: 'Buy the cake',
})
```

### Create a task plan

Pass `tasks` to `task_new` to create related tasks in one transaction. Each row
has a title and can name a local `$id`. `parent` puts a `contains` link from the
parent to the task; `requires` puts links from the task to its prerequisites.
Both accept existing ids and local ids from the same call. Top-level fields
provide defaults that each row can override:

`runs()` turns those arguments into one batch:

```ts
import { runs } from '@yaks/task/tools'
import { equal } from '@yaks/testing'

let graph = {} as Parameters<ReturnType<typeof runs>[string]>[1]
let batch = await runs().task_new({
  entity: { eid: 'call' },
  call: {
    args: {
      title: 'Take donations',
      steps: ['Connect Stripe', 'Verify the bank'],
    },
  },
}, graph)

// three tasks, two `contains` links and one `requires` link
equal(batch.filter((b) => b.task).length, 3)
equal(batch.filter((b) => b.contains).length, 2)
equal(batch.filter((b) => b.requires).length, 1)
```

The arguments of a plan:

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
`yak task new --project P-1 --tasks @tasks.json`. `check: true` (CLI `--check`)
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
  "title": "Take donations at Laurel Ridge",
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

### Propose a task

An agent's own idea is filed with `proposed: true`, which puts @yaks/kernel's
`proposed` mark on the task; tasks and steps written with it take the mark too,
and a row can say otherwise. A proposed task is open, but `ready`, the default
`task_list` and the Tasks page's open work leave it out until someone accepts
it. `task_decide` writes the kernel's `decided{verdict}`, the mark a design
takes, and a declined task is also cancelled:

```sh
yak task new 'Cache the map tiles' --proposed
yak task decide T-42 T-43
yak task decide T-44 --verdict declined
```

Nothing refuses to start a proposal. Starting or claiming one accepts it, as
whoever did so. `ACCEPTED` is the filter a list of open work adds, `PROPOSALS`
the query for those still waiting, and `isProposal(row)` the same question of a
row in hand.

```ts
import { ACCEPTED, PROPOSALS } from '@yaks/task'
import { equal } from '@yaks/testing'

equal(ACCEPTED, '(!proposed|.decided.verdict=approved)')
equal(PROPOSALS, '.task.status=open&.proposed&!decided')
```

### Say whose words a task came from

A task links to the person's words it came from with a `cites` edge, and an
agent handed the task reads them verbatim. `task_new` and `task_update` take
them two ways, and every task the call writes cites them:

- `from`: the ids of memories already marking the words.
- `request`: the words themselves, verbatim. The latest place the person wrote
  them in this graph is cited; words found nowhere are saved as a memory
  ([@yaks/memory](../memory)).

```sh
yak task new "Show a map" --request "Can the farm page have a map?"
```

The person is the one the call acts for, else the `person` of the config. A host
whose callers talk with the person somewhere else passes `keep` in the options
of `runs(host, options)`, which stores the words under that conversation and
returns the entry to cite. A graph that names no person writes the task and
answers that the request was not kept.

### Edit tasks

Setting `status: wip` on a task another session has claimed is written, and the
answer also says which session holds the claim.

One `task_update` call can change `title`, `body`, `status`, filing fields,
`accept` (completion conditions), `blocked` (an external obstacle), `deadline`
(the day it is due by), and `reason` (why the task is cancelled). `reason` is
passed with `status: cancelled`; alone it is refused, since only a status moves
a task. `requires` adds a link from the task to each prerequisite it waits for:
`yak task update T-4 --requires T-3`. Text, filing fields and `reason` accept
`null` to clear the supplied field; `accept: null`, `blocked: null` and
`deadline: null` remove their components.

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

The CLI form is:

```sh
yak task update --status done --updates '[{"task":"T-42"},{"task":"T-43"}]'
```

For text or arrays kept in a file, the CLI reads `@path` as that argument's
contents.

### Listing and lookup

`task_list` always includes `.task`, combines it with the caller's query using
`&`, and defaults to the open tasks, leaving out proposals nobody has accepted.
A call that names no limit, as an argument or in its query, is answered the 20
newest and a line saying how many match. Every store reads that computed status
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

## Moving tasks to another graph

`task_move {tasks, to, check}` sends tasks to the graph of the space or app they
are about, through a remote the host lends (`@yaks/host/remotes`). `moving`
(./move.ts) plans it:

- There, each task and comment keeps its eid, text, marks and `created` stamps,
  and is filed on the space's project with the app as its `domain`, with the
  `requires`, `contains` and `cites` links among the tasks moved.
- Here, once those read back, each task keeps its eid and number and wears
  `moved{host, space, into, app, num}` (@yaks/reach). Its other components and
  its comments go to the trash.

If a component on a task or one of its comments cannot be sent, the task and its
comments stay in the source store. The result names the task and component.
Other eligible tasks in the batch still move.

Rows are sent, and rehearsed by `check`, 200 to a write, and the remote waits
between writes where its store asks it to, so a whole project does not stop the
store it moves to. A move cut off is finished by running it again; a check
starts over, so one too large for its store's hour names fewer tasks.

There, each task also wears `carried{}` (@yaks/reach): the space's Operator
takes it up only when asked, both on arrival and once what it waits for is done.

A task here that requires a moved one keeps waiting on it. To undo,
`graph_restore` that deletion, set `moved` to null, and delete the rows there
with `admin_apply` and `operator: true`.

## Decisions

A decision carries `decision{question, choices, recommended}`: `choices` are
`{label, description}` pairs, and `recommended` is one of the labels. One with
no choices asks for the person's own words, and one with no `recommended`, such
as an approval, leaves the pick to them. `decision_new` and `decision_record`
ask for more: two to four described choices, one of them recommended. Its answer
is the `decided{choice, at, by, via}` mark from @yaks/kernel: a listed label or
the answerer's own words. A [rule](../graph/README.md#rules) in the vocabulary
then adds `completed`, so work requiring the decision proceeds. A `decided`
verdict on anything else completes nothing.

The `tasks()` plugin checks every write of a decision, whichever door it comes
through: a missing question, an empty answer, a recommendation that is not a
label, a repeated label, or an answer to a settled decision refuses the batch.
An answer is not refused for how its question was stored. To replace an answer,
take the old one back (`decided: null`) earlier in the same batch.
`answer(eid,
choice, by?)` builds the answer's bundle.
`answerAs(eid, choice, actor, cites?)` builds one the system writes for whoever
gave it: the first answer holds, and it cites the message it came in.

```ts
import { loadVocab } from '@yaks/vocab'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { kernel, kernelDoc, kernelKeywords } from '@yaks/kernel'
import { docDoc } from '@yaks/doc'
import { edgeDoc, edgeKeywords, edges } from '@yaks/edge'
import { answer, asked, statusOf, taskDoc, tasks } from '@yaks/task'
import { equal, throws } from '@yaks/testing'

let vocab = loadVocab([kernelDoc, docDoc, edgeDoc, taskDoc], [
  kernelKeywords,
  edgeKeywords,
])
let g = graph({
  storage: ram(vocab),
  vocab,
  plugins: [kernel(), edges(vocab), tasks()],
})

await g.apply([{
  entity: { eid: 'd1' },
  task: {},
  decision: {
    question: 'Which route?',
    choices: [
      { label: 'Train', description: 'Arrive earlier' },
      { label: 'Bus', description: 'Spend less' },
    ],
    recommended: 'Train',
  },
}])
equal(
  asked(await g.get(['d1'])),
  '- d1: Which route? "Train" (recommended), "Bus"',
)

await g.apply(answer('d1', 'Bus'))
let [route] = await g.get(['d1'])
equal(statusOf(vocab, route), 'done')
await throws(() => g.apply(answer('d1', 'Train')), 'already answered')
```

`asked(rows)` writes waiting decisions as lines of text, and `waiting(person)`
is the query for the decisions assigned to a person with neither an answer nor a
cancellation. A choice can present entities through `shows` links:
`showing(eid)` is the query for a decision's links, and `shown(links)` groups
what they present by choice label.

```ts
import { showing, shown, waiting } from '@yaks/task'
import { equal } from '@yaks/testing'

equal(String(showing('d1')), '.edge.from=d1&.shows')
equal(
  String(waiting('dana')),
  '.decision .filed.assignee=dana !decided !cancelled',
)

let links = [{
  entity: { eid: 'l1' },
  edge: { from: 'd1', to: 'mockup', ord: 0 },
  shows: { choice: 'Train' },
}]
equal(shown(links).get('Train'), ['mockup'])
```

On the command line:

```sh
yak decision new 'Which route?' --choices '[{"label":"Train","description":"Arrive earlier"},{"label":"Bus","description":"Spend less"}]' --recommended Train --assignee <person>
yak decision answer T-42 Bus
yak decision answer T-42 'Walk together'
yak decision answer T-42 Bus --by Ada
```

Pass `by` to record a person's own answer. The caller remains the writer for
authorization and the journal, while `decided.by` names that person and
`decided.via` keeps the calling session.

A decision is **blocking** while unfinished work `requires` it, and **eventual**
otherwise; a `contains` link does not make it blocking. Filing and assignment
use the same `filed` fields as other tasks. Nothing sends mail as part of asking
or answering.

## Views and the decision form

`@yaks/task/views` exports `views`, a [@yaks/render](../render) registry whose
`Status` view draws a task's status in a browser or a terminal, and
`inspectViews()`, which loads the task's page for the inspector
([@yaks/inspect](../inspect)): where it stands, what it asks, and its comments.

```ts
import { loadVocab } from '@yaks/vocab'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { taskDoc } from '@yaks/task'
import { views } from '@yaks/task/views'
import { render } from '@yaks/text'
import { equal } from '@yaks/testing'

let vocab = loadVocab([kernelDoc, taskDoc], [kernelKeywords])
let shipped = { entity: { eid: 't1' }, task: {}, completed: {} }
equal(render(views, shipped, 'Status', vocab), 'done')
```

`DecisionForm` from `@yaks/task/form` draws a decision's question, choices,
recommendation and answer field with [@yaks/ui](../ui). Its host passes the
bundle, a [draft](../draft) desk, `apply`, how to name a reference and whether
the decision is blocking. An unsent custom answer waits at `answerPlace(eid)`,
which the browser and the terminal share. In a terminal, 1–4 choose, `a` types a
custom answer, Enter sends it and Escape leaves it as a draft.

```ts
import { answerPlace } from '@yaks/task/form'
import { equal } from '@yaks/testing'

equal(answerPlace('d1'), 'd1.decision.answer')
```

## The Tasks page

`@yaks/task/page` draws a person's Tasks page: what needs them, the goals, the
open tasks under what they are filed in, a search over those lists, and one
task's detail. Unfinished work is listed once it has a title. `TaskPaths` says
where its links lead and where a question's answer is posted. `@yaks/task/rows`
reads a row as a line of that page.

`asksOf(has, person)` from `@yaks/task/queries` supplies the graph queries for
assigned tasks, the open queue and its count, proposals, goals, and projects.
`has` tests whether the store declares a component. A host can use the same
queries as the browsing view under its own read policy.

`tasksAt(request, url, host)` from `@yaks/task/door` answers the page's address:
the lists, one entity at `?item=<eid>`, that entity alone with `&popup`, and the
form that adds a task. The host says who is asking, reads and adds for them, and
puts what is drawn in its frame. What a person may open is the host's to decide:
it answers `detail` with null for the rest.

A browsing app draws the same lists at `/tasks`: `@yaks/task/views` offers the
page in `places`, read from the app's graph, with tasks under their projects and
at most 100 rows a list.

## Limits

This package has no storage and no transport. A query naming an unknown property
or status (`.task.status=complete`) is refused where [@yaks/project](../project)
saves a board. Writing `task.status` sets nothing: a computed property is
dropped. Filing and boards are [@yaks/project](../project); relations are
[@yaks/edge](../edge); filtering is [@yaks/sql](../sql) or
[@yaks/match](../match). Nothing sends mail when a decision is asked or
answered; [@yaks/session](../session/README.md#watching-a-task) knocks the
session that carries a person's answer out. The code calls no platform API, so
it runs on Deno, Node, browsers and Cloudflare Workers.

## Exports

| Import path        | Exports                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@yaks/task`       | `taskDoc`, `tasks`, `settled`, `statusOf`, `statusComps`, `stateOf`, `gated`, `ready`, `offered`, `handOver`, `ACCEPTED`, `PROPOSALS`, `isProposal`, `decide`, `openDeps`, `dependencies`, `dependents`, `done`, `answer`, `answerAs`, `asked`, `waiting`, `showing`, `shown`; types `Choice`, `Decision`, `DepOpts`, `Offer`, `Shown`; constants `TASK`, `CANCELLED`, `BLOCKED`, `REQUIRES`, `CONTAINS`, `DECISION_SETTLED`. |
| `@yaks/task/vocab` | `taskDoc` and `docs`.                                                                                                                                                                                                                                                                                                                                                                                                         |
| `@yaks/task/graph` | `plugins()`, the task plugin in an array.                                                                                                                                                                                                                                                                                                                                                                                     |
| `@yaks/task/tools` | `runs()`, `marked`, `listing()`.                                                                                                                                                                                                                                                                                                                                                                                              |
| `@yaks/task/text`  | `taskText()`.                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `@yaks/task/form`  | `DecisionForm`, `answerPlace`.                                                                                                                                                                                                                                                                                                                                                                                                |
| `@yaks/task/views` | `views`, `inspectViews()`, `places`.                                                                                                                                                                                                                                                                                                                                                                                          |
| `@yaks/task/page`  | `tasksView`, `taskDetail`, `tasksSearch`, `taskActions`, `TaskPaths`, `TaskDetail`, `TaskDraft`.                                                                                                                                                                                                                                                                                                                              |
| `@yaks/task/rows`  | `taskItem`, `grouped`, `taskPart`, `taskWord`, `TaskItem`, `TaskGroup`.                                                                                                                                                                                                                                                                                                                                                       |
| `@yaks/task/door`  | `tasksAt`, `PRIVATE`, `TasksHost`, `TasksDrawn`.                                                                                                                                                                                                                                                                                                                                                                              |
