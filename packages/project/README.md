# @yaks/project

Organize graph entities into projects, assign priorities and people, save query
filters as boards, and record a business's phase and repository policy. Tasks
belong to [@yaks/task](../task/README.md); this package declares their optional
project metadata. Data lives in the graph you provide, with no separate
database.

```sh
deno add jsr:@yaks/project
```

[Entity, component, bundle, plugin and hook](../graph/README.md#data-model) are
@yaks/graph's terms, and a [query](../query/README.md#query-model) is
@yaks/query's. This package adds:

- A **project** is an entity carrying `project`: something work is grouped
  under. It is addressed by name as well as by eid.
- A **filing** is the `filed{project, priority, domain, assignee, rank}`
  component: where an entity is filed. It is separate from being a task, so a
  task can have none.
- A **sub-project** is a project filed under another project.
- A **board** is an entity carrying `board{query, view, columns}`: a saved query
  over the portfolio. Membership is never stored.
- A **venture** is a business being built, carrying
  `venture{phase, tagline, site}`.

## Projects and boards

```ts
import { docDoc } from '@yaks/doc'
import { graph } from '@yaks/graph'
import { projectDoc, projects } from '@yaks/project'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

let vocab = loadVocab([docDoc, projectDoc])
let g = graph({ storage: ram(vocab), vocab, plugins: [projects(vocab)] })
await g.apply([
  { entity: { eid: 'website' }, project: {}, doc: { title: 'Website' } },
  {
    entity: { eid: 'copy' },
    doc: { title: 'Write the copy' },
    filed: { project: 'website', priority: 1 },
  },
  {
    entity: { eid: 'website-board' },
    board: { query: '.filed.project=website' },
    doc: { title: 'Website work' },
  },
])

let [board] = await g.get(['website-board'])
let found = await g.read(String((board.board as { query: string }).query))
equal(found.map((b) => b.entity.eid), ['copy'])
```

## Components

- `project{color}`: a project. `color` is how it is drawn.
- `filed{project, priority, domain, assignee, rank}`: the filing. `priority`
  orders a queue (lower is more urgent), `domain` names the area of work,
  `assignee` whose work it is, and `rank` is a hand-set place in a queue (see
  [Queue order](#queue-order)). `project` is a
  [reference](../vocab/README.md#routing-and-references) declared
  `death: detach`, so deleting a project removes the reference instead of
  deleting the work.
- `board{query, view, columns}`: `view` chooses the opening view and `columns`
  which components the Table shows. Only `query` determines membership: a task
  appears as soon as it matches, with nothing to reconcile. The empty query
  selects nothing.
- `venture{phase, tagline, site}`: `phase` is `building`, `launching` or `live`,
  separate from a task's status. A venture put away for good carries
  [@yaks/kernel](../kernel/README.md)'s `archived`.
- `paused{at}`: work on it is suspended. It is a component rather than a phase,
  so the phase is untouched and resuming means removing the component.
- `repo{repository, base_branch, push}`: a project's policy for landing its
  source: which repository the work is in, which branch it branches from and
  lands into, and whether landing also pushes. The repository, its checkouts and
  its remote are [@yaks/git](../git/README.md)'s. A sub-project without a `repo`
  lands through the nearest project above it that has one.

## Sub-projects

A sub-project's parent is its own `filed.project`, the property that files a
task under it. A property holds one value, so a project has at most one parent.
Everything under a project, at any depth, is one walk:

- `.filed.project->P-1`: what is filed under P-1, its sub-projects, what is
  filed under those, and so on down.
- `.task .filed.project->P-1`: the tasks among them, for a board that rolls up a
  project's work.
- `.filed.project=P-1`: only what is filed directly under it.

`lineage(g, eid)` reads the other way: the projects an entity is under, nearest
first, starting with the entity itself when it is a project. It is how a
sub-project finds the `repo` it lands through and the common personas its agents
get ([@yaks/persona](../persona/README.md)). The plugin refuses a project filed
under itself or under a project already under it, so the projects form a tree.

```ts
import { graph } from '@yaks/graph'
import { lineage, projectDoc, projects } from '@yaks/project'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { equal, throws } from '@yaks/testing'

let vocab = loadVocab([projectDoc])
let g = graph({ storage: ram(vocab), vocab, plugins: [projects(vocab)] })
await g.apply([
  { entity: { eid: 'company' }, project: {} },
  { entity: { eid: 'site' }, project: {}, filed: { project: 'company' } },
  { entity: { eid: 'copy' }, filed: { project: 'site' } },
])

let under = await g.read('.filed.project->company')
equal(under.map((b) => b.entity.eid).sort(), ['copy', 'site'])
let above = await lineage(g, 'copy')
equal(above.map((b) => b.entity.eid), ['site', 'company'])
await throws(
  () => g.apply([{ entity: { eid: 'company' }, filed: { project: 'site' } }]),
  'form a tree',
)
```

## Checking a board's query

`projects(vocab)` returns a plugin with a `precondition` hook. It runs inside
the write transaction, before any row has changed, and refuses a board whose
query cannot work. A board is its query, so an empty board and a board with a
typo in its filter would look the same. Two mistakes are caught:

- a property the vocabulary does not have (`.task.staus=open`), or a property
  without its component (`.status=open`);
- a status outside the set the loaded vocabulary declares
  (`.task.status=complete`, where [@yaks/task](../task/README.md) declares
  `done` and `cancelled`). Composing [@yaks/session](../session/README.md) adds
  `wip`.

A valid query that matches nothing is accepted, and so is the empty query.
`unroutable(query, vocab)` returns the same diagnosis as a string, or `null`.

```ts
import { graph } from '@yaks/graph'
import { kernelDoc } from '@yaks/kernel'
import { projectDoc, projects, unroutable } from '@yaks/project'
import { ram } from '@yaks/ram'
import { taskDoc } from '@yaks/task'
import { loadVocab, pick } from '@yaks/vocab'
import { equal, match, throws } from '@yaks/testing'

let vocab = loadVocab([
  pick(kernelDoc, ['completed', 'cancelled']),
  taskDoc,
  projectDoc,
])
let g = graph({ storage: ram(vocab), vocab, plugins: [projects(vocab)] })

equal(unroutable('.task.status=open', vocab), null)
match(unroutable('.task.status=complete', vocab), /no such status: complete/)
await throws(
  () =>
    g.apply([{
      entity: { eid: 'typo' },
      board: { query: '.task.staus=open' },
    }]),
  'refused',
)
```

## Queue order

`@yaks/project/graph` exports `extend()`, which adds two rankings to
[@yaks/sqlite](../sqlite/README.md) storage:

- `.order=queue`: finished and cancelled work after all open work, newest first.
  Among open work, what has a `filed.rank` first, lowest first, then the rest by
  `priority` (none comes after every priority), then work an open task
  `requires` before work nothing waits on, then oldest first. Set `filed.rank`
  to move an item up, and clear it to return it to the default.
- `.order=quiet`: what matters that was left alone. The longest since it was
  written to, commented on, or anything it `requires` was written to comes
  first, and each priority step and serving a goal (a `satisfies` edge leaves
  it) count as 30 more days.

Work back from a snooze ([@yaks/wake](../wake/README.md)) comes before both,
ahead of all other open work.

```ts
import { extend } from '@yaks/project/graph'
import { projectDoc } from '@yaks/project'
import { storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

let db = open(':memory:')
let store = storage(db, loadVocab([projectDoc]), { extend: extend() })
store.install()
store.tx((tx) =>
  tx.patch([
    { entity: { eid: 'later' }, filed: { priority: 2 } },
    { entity: { eid: 'urgent' }, filed: { priority: 0 } },
    { entity: { eid: 'pinned' }, filed: { priority: 3, rank: 1 } },
  ])
)
equal(store.read('.filed .order=queue').map((b) => b.entity.eid), [
  'pinned',
  'urgent',
  'later',
])
db.close()
```

## Reading a board beside other graphs

`board_read{board, limit}` (`@yaks/project/tools`) lists what a board's query
finds. A board may also name other graphs in `board{hosts}`, such as
`{host: 'yaks.app', as: 'jeff', query: '.filed.assignee=me', args: {space:
'acme'}}`:
each is asked its `task_list` through its `/mcp` door, as that account, and
`args` go to that call. `query` is what that graph is asked where the board's
own query names something only this graph knows, such as a person's eid; `me` is
the account's own person.

The answer is one list, and nothing is copied. A row from another graph says so
in `_stores`, and a `yak` answer numbers it with that graph
(`T-12@yaks.app/acme`). A query saying `.order=queue` merges the lists by rank,
priority and age, each graph's own order kept. `limit` is how many rows each
graph may give (50), so one graph's long list never crowds out another's. A
graph that does not answer within ten seconds leaves its rows out and is named
in a line.

A host lends the way to ask: `remote`, which `yak` has wherever its graph keeps
connections.

A board's page lists those rows too. `@yaks/project/routes` serves
`GET /board/hosts?board=<eid>`, each host's rows asked the same way, and the
page merges them with this graph's own (`merged` in `@yaks/project/board`).
Asking a yaks.app space wakes its store, so an answer is kept for five minutes,
and a failure for one, however many times the page is opened.

## Two checks

`@yaks/project/tools` also implements two read-only checks, both with the verb
`check` so [@yaks/tools](../tools/README.md) finds them:

- `board_check` reports saved board queries that name unknown properties or task
  statuses. The hook refuses a bad query when it is written, but a vocabulary
  can change later: a property renamed, a status removed, a component no longer
  loaded.
- `project_check` reports governed entities that no project can reach. A
  component declaring the `governed` keyword
  ([@yaks/kernel](../kernel/README.md)) is one a project answers for, such as a
  task, a memory or a design. The check walks out from the projects and from
  everything filed under one, along `contains` edges (set `through` in config
  for other relations).

`runs(host, options)` returns every tool, where `host` is the process that
opened the graph, giving its vocabulary.

```ts
import { edgeDoc, edgeKeywords, edges } from '@yaks/edge'
import { graph } from '@yaks/graph'
import { kernelKeywords } from '@yaks/kernel'
import { projectDoc } from '@yaks/project'
import { runs } from '@yaks/project/tools'
import { ram } from '@yaks/ram'
import { taskDoc } from '@yaks/task'
import { loadVocab } from '@yaks/vocab'
import { match } from '@yaks/testing'

let vocab = loadVocab([edgeDoc, taskDoc, projectDoc], [
  edgeKeywords,
  kernelKeywords,
])
let g = graph({ storage: ram(vocab), vocab, plugins: [edges(vocab)] })
await g.apply([
  { entity: { eid: 'site' }, project: {} },
  { entity: { eid: 'lost' }, task: {} },
])

let [said] = await runs({ vocab }).project_check(
  { entity: { eid: 'call' }, call: { args: {} } },
  g,
) as { content: { body: string }; finding: { level: string } }[]
match(said, {
  finding: { level: 'fail' },
  content: { body: /is under no project/ },
})
```

## Exports

| import                | has                                                                                                                                                                 |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@yaks/project`       | `projects`, `projectDoc`, `PROJECT`, `FILED`, `BOARD`, `VENTURE`, `guarding`, `unroutable`, `lineage` and `nesting`, the hook that keeps projects a tree            |
| `@yaks/project/vocab` | the vocabulary documents, `docs`                                                                                                                                    |
| `@yaks/project/graph` | `plugins(host)`, `extend`, `QUEUE` and `QUIET`                                                                                                                      |
| `@yaks/project/tools` | `runs(host, options)`                                                                                                                                               |
| `@yaks/project/board` | `queued`, the merge of queue-ordered lists, and `homeName`                                                                                                          |
| `@yaks/project/views` | `places`, the Projects and Saved searches sidebar pages; `home`, the owner's Updates (open work assigned to them, in queue order, with a count); `ranking`, `queue` |

```ts
import { places } from '@yaks/project/views'
import { equal } from '@yaks/testing'

equal(places.map((p) => p.label), ['Projects', 'Saved searches'])
```

## Compatibility

Deno and Node. The vocabulary is a JSON document with no runtime calls; the
plugin and the two checks need a loaded vocabulary and a graph.
