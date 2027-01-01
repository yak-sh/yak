# @yaks/workflow

Steps stored as rows, run in a write, after it commits or when a wake fires;
workflows of steps, the cases moving through them, and which step made each row.

A **step** is a rule stored as a row: `step{match, write, when}`. For each
[binding](../graph/README.md#rules-over-more-than-one-entity) of its `match` (a
[query](../query/README.md#multi-entity-matches)), it writes `write`, a list of
[bundles](../graph/README.md#data-model) with its variables filled in. A
**workflow** (`workflow{}` with a `doc{title, body}`) `contains` its steps. A
**case** (`workflow_case{workflow, for}`) is one item moving through a workflow,
and every row a step creates for a case carries `made{case, step, binding}`.

This workflow has one step, which opens a shipment for each order:

```ts
import { edgeDoc, edgeKeywords, edges, link } from '@yaks/edge'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { rerun, workflowDoc, workflows } from '@yaks/workflow'

let shop = {
  $defs: {
    order: { component: true },
    shipment: { component: true, properties: { order: { type: 'string' } } },
    contains: { component: true, edge: true },
  },
}
let vocab = loadVocab([workflowDoc, edgeDoc, shop], [edgeKeywords])
let g = graph({
  storage: ram(vocab),
  vocab,
  plugins: [edges(vocab), workflows()],
})

await g.apply([
  { entity: { eid: 'flow' }, workflow: {} },
  {
    entity: { eid: 'ship' },
    step: {
      match: '$o .order',
      write: [{ entity: { eid: '$s' }, shipment: { order: '$o' } }],
      when: 'write',
    },
  },
  link('flow', 'contains', 'ship'),
])
await g.apply([{ entity: { eid: 'o1' }, order: {} }])

let [shipment] = await g.read('.shipment&?made')
equal(shipment.shipment, { order: 'o1' })
let made = shipment.made as { case: string; step: string }
equal(made.step, 'ship')
let [kase] = await g.read('.workflow_case')
equal(kase.workflow_case, { workflow: 'flow', for: 'o1' })

// Run the step again for that case, whatever it made before.
await rerun(g, 'ship', [made.case])
equal((await g.read('.shipment')).length, 2)
```

```sh
deno add jsr:@yaks/workflow
```

| Import                   | Exports                                                                                                                                                                                                                                                  |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@yaks/workflow`         | `workflows`, `handlers`, `rerun`, `remaking`, `bindingKey`, `steps`, `Step`, `DEPTH`, `CASE`, `DUE`, `RUN`, `FIRE`; `fill`, `writes`; `feeds`, `needs`; `flow`, `fault`, `open`, `named`; `outdated`; `reviewStep`; `workflowDoc`, `docs`, `description` |
| `@yaks/workflow/queue`   | `WorkQueue`, the live queue and history built from the UI kits                                                                                                                                                                                           |
| `@yaks/workflow/work`    | task history queries and patches for claims, attempts, evidence, questions and handoffs                                                                                                                                                                  |
| `@yaks/workflow/vocab`   | `workflowDoc`, `docs`, `description`                                                                                                                                                                                                                     |
| `@yaks/workflow/graph`   | `plugins()`: the step runner                                                                                                                                                                                                                             |
| `@yaks/workflow/effects` | `effects(host, {deliver})`: `step_run` and `step_fire`, the runs the step runner owes, and `work_review_send` where the host lends `deliver`                                                                                                             |
| `@yaks/workflow/tools`   | `runs()`: `workflow_rerun`                                                                                                                                                                                                                               |
| `@yaks/workflow/views`   | `inspectViews`, `tabs`, `places`: a workflow's page in browse, in a browser and a terminal                                                                                                                                                               |

## A step

```json
{
  "step": {
    "match": "$o .order",
    "write": [
      {
        "entity": { "eid": "$c" },
        "call": { "name": "pack", "args": { "order": "$o" } }
      }
    ],
    "when": "commit"
  }
}
```

`fill(write, vars)` fills a template for one binding: a string `$name` the match
bound is replaced by its value at any depth, and an entity eid `$name` it did
not bind is a fresh entity, one per alias per binding. `writes(write)` lists the
components a template writes. When a step runs, it derives each fresh eid from
its step eid, `bindingKey(binding)` and the alias. For a scheduled step, the
firing is also part of the eid so each distinct firing can create its own rows.
Two stores running the same step over the same binding and firing produce the
same eids. Graph stamps such as `created.at` are local write metadata, not part
of the derived eid.

```ts
import { equal } from '@yaks/testing'
import { fill, writes } from '@yaks/workflow'

let write = [{ entity: { eid: '$s' }, shipment: { order: '$o' } }]
let { bundles, fresh } = fill(write, { o: 'o1' }, () => 's1')
equal(bundles, [{ entity: { eid: 's1' }, shipment: { order: 'o1' } }])
equal(fresh, ['s1'])
equal(writes(write), ['shipment'])
```

When it runs:

- `when: 'write'` runs inside the write that made it match, in the `rules`
  phase, anchored to that batch. What it writes joins the batch and the steps
  are asked again, so one step can feed the next in one write. Each binding runs
  once in a write.
- `when: 'commit'`, the default, runs after that write commits, as a write of
  its own signed by the same actor. The write that matched owes it in its own
  transaction: a `step_due{step, binding, by, via, depth}` for each binding,
  which owes the `step_run` effect ([@yaks/effects](../effects)), so the pool
  runs it with its retries, and a crash or restart never drops it. The run asks
  the match again anchored to the binding's entities, so it acts on the present,
  and deletes its `step_due` in the same write, so a run repeated after a crash
  finds nothing owed. A chain of these deeper than `DEPTH` (32) is refused as a
  step whose output keeps matching it.
- A step carrying a `wake` or a `watch` ([@yaks/wake](../wake)) runs when the
  wake fires: the firing writes `fired` on the step, which owes the `step_fire`
  effect, and the step's match is asked of the whole graph, written as the
  step's author. A workflow's step writes for a case of that firing (below).
- A step whose match names a word the store does not have runs nowhere and is
  reported once, to the `report` the host gives `plugins()` (else
  `console.error`). It never refuses a write, the write that fixes it included,
  and that write, rewriting or deleting the step, does not report it.

A step calls out by writing a row: `call{to, args}` for a tool
([@yaks/tools](../tools)), with `using{…}` for a model, and whoever answers the
row is the runner. The next step matches the answer (`result.call=$c`). A
person's step writes any task kind, such as a task filed to them, and the next
step matches its `completed`.

## Whose permission a step has

`step.author` is whoever last changed what a step does: its `match`, `write` or
`when`, or the `wake` or `watch` on it. `step.shipped` is the host's word that a
step is its own code. Only the host's own unsigned write may set either, and a
person's change to a shipped step makes it theirs.

A store whose people have different rights composes this package with
`authored: true` and lends its effects `as(author)`: how that person reads and
writes the store now, or null where they hold no access. A step the host did not
ship is then held to its author:

- It matches only what its author may read when it runs, a row reached through a
  reference included.
- Its writes go through the store's ordinary door, signed as its author and
  asked every floor of them, whoever's write set it off. A `$actor` in its
  template is ignored.
- It always runs after the commit, `when: 'write'` included, so a bad output
  never refuses somebody else's write.
- An author with no access writes nothing, and the run fails saying so.
- Words its match brought into a conversation, a comment or a knock are marked
  `heard` ([@yaks/session](../session)), never taken as its author's own. Where
  `as` answers `heard: true`, all its words are.

A host whose agents write for people gives `plugins()` `author(actor, tx)`,
which says whom a writer writes for.

A shipped step, and every step in a store without `authored`, runs as described
above. `workflow_rerun` reads and writes as whoever calls it.

## Across stores

A step matches and writes in the store that holds it, and never names a store.
`when: 'write'` is one transaction in one store. Rows a step needs from
elsewhere, and rows it makes that someone elsewhere wants, travel as deliveries
owed to subscriptions: `wake{for}` with `watch{query, carry: true}`
([@yaks/wake](../wake/README.md)), and each delivery is
`carry{row, wanted, at}`. See
[rows carried to another graph](../reach/README.md#rows-carried-to-another-graph)
in @yaks/reach.

## Cases and `made`

A step a workflow contains acts for a case: the case one of the matched entities
was made for in that workflow, else a new one for the first matched entity, its
eid derived from the workflow and that item, so a rematch finds it. It runs at
most once per case for what its match bound: `bindingKey(binding)`, a short key
of the matched entities, the variables and the brackets' members. Touching a row
it read starts nothing; changing a value it bound runs it again for that case,
so an edit reruns only the steps that read what changed. It stamps
`made{case, step, binding}` on each row it creates. A bare step writes no case
and no `made`. A step that only patches existing rows should stop matching when
those patches are no longer needed.

If any fresh eid from a binding already exists, even as a tombstone, an ordinary
repeat skips the binding's write. It does not restore an edited or deleted
output. Legacy workflow outputs with random eids are still recognized by
`made{case, step, binding}` while at least one matching marker remains. A legacy
output with no surviving marker and no derived eid cannot be recognized by a
repeat. A tombstone protects its eid while the store retains it.

`bindingKey` is the same for the same match, whatever order a bracket's members
come in:

```ts
import { equal } from '@yaks/testing'
import { bindingKey } from '@yaks/workflow'

let key = bindingKey({ entities: ['o1'], vars: {} })
equal(key.length, 32)
equal(bindingKey({ entities: ['o1'], vars: {} }), key)
equal(bindingKey({ entities: ['o2'], vars: {} }) == key, false)
```

A firing is an item of its own. When a workflow's step runs because its wake
fired, what it writes is for the case of that firing, recorded as @yaks/wake's
`occurrence{wake, at}` in the same write, so a step that fires every morning
opens one case each morning, however alike its bindings are. A firing that binds
nothing records no occurrence and opens no case. A step that starts an agent run
writes the rows any opener writes, such as a native session and its first entry
(@yaks/harness), and they are stamped `made` like anything else it creates.

`workflows(report?)` is the plugin that runs steps in each write, and
`handlers(vocab)` is the code of `step_run` and `step_fire`, which a process
working the effect pool registers. `steps(tx)` reads the steps a graph holds.

## Which step feeds which

`feeds(steps, vocab?)` says which step feeds which, computed from the steps, so
it can't disagree with what runs: one feeds another when it writes a component
the other's match needs present, or one a reference the match follows points at,
or when the other's match names it by eid. A step's `requires` (the steps it
waits for) adds an order the data does not show. `needs(match, vocab?)` is the
half that reads a match.

```ts
import { equal } from '@yaks/testing'
import { feeds, needs } from '@yaks/workflow'

let open = {
  eid: 'open',
  match: '$o .order',
  write: [{ entity: { eid: '$s' }, shipment: { order: '$o' } }],
}
let send = { eid: 'send', match: '$s .shipment', write: [] }
let bill = { eid: 'bill', match: '$b .billed', write: [], requires: ['send'] }

equal(needs(send.match).comps, ['shipment'])
equal(feeds([open, send, bill]), [
  { from: 'open', to: 'send', by: 'data' },
  { from: 'send', to: 'bill', by: 'requires' },
])
```

## Editing a step

Editing a step changes what happens next, never what was made.
`outdated(graph, step)` answers the rows the step made before its last edit,
read from the journal ([@yaks/journal](../journal)'s `_change` and `_tx`), with
no fingerprint stored on them. `rerun(graph, step, cases)` runs the step again
for the cases chosen, whatever it made for them before, as the first example
does. Fresh aliases get new random eids on every explicit rerun. A fourth
argument, a row's `made.binding`, runs only that binding again. The
`workflow_rerun` tool does the same for an agent or a page.

```ts
import { edgeDoc, edgeKeywords, edges, link } from '@yaks/edge'
import { graph } from '@yaks/graph'
import { backed, ddl, journal, log } from '@yaks/journal'
import { journalDoc } from '@yaks/journal/vocab'
import { storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { equal } from '@yaks/testing'
import { loadVocab, metaDoc } from '@yaks/vocab'
import { outdated, workflowDoc, workflows } from '@yaks/workflow'

let shop = {
  $defs: {
    order: { component: true },
    shipment: { component: true, properties: { order: { type: 'string' } } },
    contains: { component: true, edge: true },
  },
}
let vocab = loadVocab(
  [workflowDoc, edgeDoc, journalDoc, metaDoc, shop],
  [edgeKeywords],
)
let db = open(':memory:')
let store = storage(db, vocab, { backed: backed(vocab) })
store.install()
for (let statement of ddl(vocab)) db.query(statement)
// The journal names the components it records, as a host describes them.
graph({ storage: store, vocab }).apply(
  ['step', 'made'].map((name) => ({
    entity: { eid: '$' + name },
    _comp: { name },
  })),
  { trusted: true },
)
let g = graph({
  storage: store,
  vocab,
  plugins: [
    journal(log({ rows: (s) => db.query(s), vocab }), vocab),
    edges(vocab),
    workflows(),
  ],
})

let write = [{ entity: { eid: '$s' }, shipment: { order: '$o' } }]
await g.apply([
  { entity: { eid: 'flow' }, workflow: {} },
  {
    entity: { eid: 'ship' },
    step: { match: '$o .order', write, when: 'write' },
  },
  link('flow', 'contains', 'ship'),
])
await g.apply([{ entity: { eid: 'o1' }, order: {} }])
let [shipment] = await g.read('.shipment')
equal(await outdated(g, 'ship'), [])

await g.apply([{
  entity: { eid: 'ship' },
  step: { match: '$o .order, !held' },
}])
equal(await outdated(g, 'ship'), [shipment.entity.eid])
db.close()
```

## A workflow's page

`flow(rows, vocab?)` reads a workflow whole, pure: its steps in stages (the
first those nothing feeds, each later one those whose feeders stand before;
steps feeding each other in a loop make a last stage), and each case: what each
step made for it, which of those rows are outdated, the steps it stands at, the
open calls (no `result` names them) and tasks (not `completed` or `cancelled`)
holding it, what failed, and whether it is done. A case stands at a step that
made something for it and that no step it reached follows, or whose call or task
for it is open, or that failed; it is done when nothing holds it, nothing failed
and nothing follows. Each step counts the cases standing at it not done, the
cases it made rows for and its outdated rows.

`failed` lists `{step, said, row}` for a call the step made that failed or was
interrupted ([execution state](../tools/README.md)), and `{step, said, run}` for
the step's own run left `failed` once its tries were spent
([attempts and retries](../effects/README.md)). A run that failed before its
case was opened still has a case listed, for the item it matched. A failed call
its step has made again since is no longer listed.

`named(step)` is a step's title, else its match, and `open(row, answered)` says
whether a row still holds its case.

```ts
import { equal } from '@yaks/testing'
import { flow } from '@yaks/workflow'

let { stages, cases, counts } = flow({
  steps: [{
    entity: { eid: 'ask' },
    step: { match: '$o .order', write: [{ entity: { eid: '$c' }, call: {} }] },
  }],
  cases: [{ entity: { eid: 'k1' }, workflow_case: { for: 'o1' } }],
  made: [{
    entity: { eid: 'c1' },
    call: {},
    made: { case: 'k1', step: 'ask' },
  }],
})
equal(stages, [[{ eid: 'ask', title: '$o .order', after: [] }]])
// The call has no result yet, so the case stands at the step and is not done.
equal([cases[0].at, cases[0].done], [['ask'], false])
equal(counts.ask, { at: 1, made: 1, outdated: 0 })

// An answered call that failed keeps its case from being done.
let [refused] = flow({
  steps: [{ entity: { eid: 'ask' }, step: { match: '$o .order', write: [] } }],
  cases: [{ entity: { eid: 'k1' }, workflow_case: { for: 'o1' } }],
  made: [{
    entity: { eid: 'c1' },
    call: {},
    execution: {},
    made: { case: 'k1', step: 'ask' },
  }],
  results: [{
    entity: { eid: 'r1' },
    result: { call: 'c1' },
    refusal: { code: 'missing' },
    content: { body: 'no such order' },
  }],
}).cases
equal(refused.failed, [{ step: 'ask', said: 'no such order', row: 'c1' }])
equal(refused.done, false)
```

The `/views` facet draws it in [@yaks/browse](../browse): the `Workflow` tab a
workflow opens on, the same page wherever one is asked for (`Inspect.Page`), and
the sidebar's Workflows. The page asks for the steps the workflow `contains`,
their `requires` edges, its cases, the rows made for them, the answers to their
calls and the step runs that failed, and reads the journal for what is outdated.
Each failure says its step and what it said, with a **Retry**: `effect_retry`
for a step's own run, and `workflow_rerun{step, cases, binding}` for a call,
which makes that one call again. A row a step made is drawn by its own renderer,
asked for as `Workflow.Inspect.Reference.Inline`, so a task reads as a task and
a call as a call, and a task filed to someone says who.

## Lookups by source

Add `work_lookup{source, query, url}` to a queue task to name its next lookup.
The source carries `doc{title}` and `work_source{url, agents}`. The queue lists
open lookups by source and collects sources with `agents: false` under **Needs a
person**. Agents can take work from a source with `agents: true` through that
source's permitted access. Apps can supply additional lookup fields, such as
dates or a collection number, through `WorkQueue`'s `lookupDetails`.

Pass the app client's `upload` to let a person drop or choose PDFs and images
for a lookup. One submission saves a
`work_attempt{task, source, scope, query,
outcome}`, a
`work_evidence{task, source, attachment, locator, url}` entry and a
`work_review{attempt, evidence}` mark together. A single file uses `attachment`.
A record spread across files has ordered
`work_original{evidence, attachment,
position}` links. Use `originalsQuery` and
`originalsOf` to read both shapes. **Not found** keeps the displayed search
scope and the optional note. The reviewer reads the marked attempt, cites the
originals, and uses `reviewLookup` to open the next lookup or complete the lead.
A `work_question{label}` on a task comment offers one labeled field for a
specific missing answer. `recordLookup` lets an agent save completed research
directly.

```ts
import { equal, match } from '@yaks/testing'
import { recordLookup, reviewLookup, submitLookup } from '@yaks/workflow/work'

let row = {
  entity: { eid: 't1' },
  task: { status: 'open' },
  work_lookup: { source: 'archive', query: 'Ada, born 1815' },
}
let now = Date.UTC(2026, 0, 1)

// A person uploads what they found, for review.
let submitted = submitLookup(row, 'bo', now, 'Parish register 1815', {
  attachment: 'file1',
  name: 'register.jpg',
})
match(submitted, [
  { work_review: { attempt: '$attempt', evidence: '$evidence' } },
  { work_attempt: { task: 't1', outcome: 'found' } },
  { work_evidence: { task: 't1', attachment: 'file1' } },
])

// An agent records a search that found nothing, and the task is done.
let [patch, tried] = recordLookup(row, 'bo', now, {
  outcome: 'negative',
  scope: 'Births, 1810 to 1820',
})
match(patch, { completed: {}, claim: null })
match(tried, { work_attempt: { outcome: 'negative' } })

// The reviewer sends it back with a different lookup.
let waiting = { ...row, work_review: { attempt: 'a1' } }
let next = reviewLookup(waiting, 'a1', {
  source: 'archive',
  query: 'Ada, baptized 1816',
})
equal(next.work_review, null)
```

## Operator review

`reviewStep(prompt, path)` builds a step for a workflow that reviews submitted
lookups. Add the step to a `workflow{}` with a `contains` edge. The step writes
one `work_review_handoff{attempt, prompt, path}` per submission, and the host's
`work_review_send` effect sends it to the submitter's Operator conversation for
that item. The prompt receives the attempt and evidence IDs, the files in their
saved order, and `recordUrl` with the item's ID on the app-relative `path`. A
failed handoff shows a retry on the item. Retrying uses the same attempt and
conversation.

```ts
import { match } from '@yaks/testing'
import { reviewStep } from '@yaks/workflow'

match(reviewStep('Check the citation.', '/record'), {
  when: 'write',
  write: [{
    work_review_handoff: {
      attempt: '$attempt',
      prompt: 'Check the citation.',
      path: '/record',
    },
  }],
})
```

## A shared work queue

Attach a queue to an app using
[WorkQueue](https://yaks.app/docs/kits.md#shared-work-queue). It uses the task,
comment, claim and commit vocabulary. A live task can be claimed for an hour and
renewed. The queue derives availability from the claim’s expiry and uses graph
preconditions to protect a collaborator’s claim from stale actions.

Keep the history as rows.
`work_attempt{task, scope, query, outcome, source,
next}` records what was
tried, including a negative result. `work_evidence{task, source, locator}` links
a finding to an original. `work_question{}` and `work_handoff{}` label comments
with a question or the next action. A question carries `completed{by, at, via}`
after a reply. `commit{target, repo, message}` keeps a landed change by SHA.

A graph outside yaks.app can compose these words with the task and comment
vocabulary and pick `claim` from `@yaks/session/vocab` and `commit` from
`@yaks/git/vocab`. Use `tasksQuery` and `historyQuery(taskEid)` for reads or
pass an app’s client to `WorkQueue`. Call `claimWork` with the task as read and
apply its bundles in one write. Use a fresh token from `mint()` for take and
renew. Workflow steps can read or create the same rows.

```ts
import { equal, match, throws } from '@yaks/testing'
import { answer, claimWork, holder, note } from '@yaks/workflow/work'

let now = Date.UTC(2026, 0, 1)
let row = { entity: { eid: 't1' }, task: { status: 'open' } }
let [taken] = claimWork(row, 'ada', 'take', now, { token: 'n1' })
match(taken, {
  claim: { by: 'ada', until: '2026-01-01T01:00:00.000Z', token: 'n1' },
})
equal(holder({ by: 'ada', until: '2026-01-01T01:00:00.000Z' }, now), 'ada')

let held = { ...row, claim: { by: 'ada', until: '2026-01-01T01:00:00.000Z' } }
await throws(
  () => claimWork(held, 'bo', 'take', now, { token: 'n2' }),
  'already claimed',
)

let question = note('t1', 'question', 'Which parish?')
match(question, { comment: { target: 't1' }, work_question: {} })
match(answer('t1', 'q1', 'Saint Mary.'), [
  { entity: { eid: 'q1' }, completed: {} },
  { comment: { target: 't1', reply_to: 'q1' } },
])
```
