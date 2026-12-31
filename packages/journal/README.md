# @yaks/journal

Records graph transactions in SQL tables and provides entity history and undo,
and a feed that carries every commit to the other processes that opened the same
store. Install the journal plugin on the same database connection as the graph
so its records commit or roll back with the changes they describe.

The journal numbers each [transaction](../graph/README.md#data-model), normally
one `graph.apply()` call, with an increasing `seq` and keeps, for each, what it
changed. A **history** is one entity's recorded transactions, and an **undo**
applies a transaction's inverse. The **feed** is a short-lived table of what
each commit wrote, read by the other processes on the store; a **follower**
reads it from a cursor. The other terms are those of
[@yaks/graph](../graph/README.md#data-model) and
[@yaks/host](../host/README.md).

## Install

```sh
deno add jsr:@yaks/journal
# or: npx jsr add @yaks/journal
```

## When to use it

Use the journal to inspect who changed an entity and its previous values,
reverse a recorded transaction, or consume committed changes incrementally.
History starts when recording is enabled; earlier state cannot be reconstructed
unless it was imported into the journal.

## Recorded tables

| Table            | Contents                                                         |
| ---------------- | ---------------------------------------------------------------- |
| `journal_tx`     | Transaction sequence, timestamp, actor references, host and note |
| `journal_change` | Ordered component upserts/removals, or an entity deletion        |
| `journal_field`  | Ordered property values after each change, without versions      |
| `journal_word`   | The label of each name a row records, from the vocabulary        |

A transaction's timestamp is the write's own moment, the one `created`,
`updated` and marks are stamped with (@yaks/graph, `now`), so the two agree. It
is not the order of commits: that is `seq`. A bundle a trusted write dates with
its own `$at` has stamps at that moment, while its transaction keeps the
batch's.

An empty component still has a change row. Component removal records null values
for the fields known to the journal, keeping their history continuous across
removal and recreation. Previous values are reconstructed from the entity's own
indexed history rather than stored alongside each new value.

A change records its component by the component's identity, the `$id` its
vocabulary gives it (@yaks/vocab), and each value by its property's identity; a
word without one is recorded by its label. Every reader gets labels back, as the
vocabulary reads those identities now, so a renamed word's history reads under
its new label. Rows written before identities name each word by its label and
read the same way, until every store's journal is rewritten to identities. The
log is given the vocabulary for this: `log({ rows, vocab })`, or the host's
through `@yaks/journal/graph`. A query reads labels from `journal_word`, which
`ddl(vocab)` writes from the vocabulary each time the schema is installed, so a
statement over the journal stays short however large the vocabulary is.

Labels come back in the reader's namespace: a log or `backed()` given
`vocab.in(ns)` names each component as that namespace reads it, `cost` for
trip's own and `@yaks/model:cost` for the platform's (@yaks/vocab, "Reading in a
namespace"). `journal_word` holds the store's own labels, and a reading writes
into its statements only the few components it labels otherwise. A property
reads by one label in every namespace.

A property the store keeps in another form, such as the address @yaks/blob keeps
in place of a body, is recorded as stored and read back through the store's read
overrides (`log({ derived })`; `@yaks/journal/graph` binds the host's). History
and undo then hold the text a reader of the graph sees.

The tables hold no rows of the entity table and are not included in graph
snapshots. Normal writes append records; explicit redaction methods can modify
stored history. The graph reads the records as entities, below.

The plugin's `journal` hook runs inside the graph's transaction. It opens no
transaction and uses the synchronous `rows(statement)` callback supplied to
`log()`, which runs a @yaks/sql statement and returns its rows. Atomic recording
requires that callback to use the graph's active transaction on the same
connection. A separate unrelated database connection does not provide that
guarantee.

## Unrecorded components

A component its vocabulary declares `journal: false` (@yaks/vocab) is not
recorded: a process's own bookkeeping rather than anyone's data, such as the
`created` and `updated` stamps (@yaks/provenance), which the transaction row
already records, an effect run or a lease (@yaks/effects). Such a write has no
history and no undo, though the feed still carries it to the other hosts on the
store (below). Deleting an entity that held only such components is not recorded
either, so it leaves no trace at all; the plugin's one read before a write, on
the `precondition` phase, is what each entity a bundle deletes holds. A
transaction with nothing left to record writes no row.

A store whose history is about a few of its components, beside others it writes
often, names them: `{"use": "@yaks/journal", "with": {"components": ["space"]}}`
declares every other component `journal: false` in that host's vocabulary
(`revise`).

A host that keeps no history of some components its packages do journal names
those instead:
`{"use": "@yaks/journal", "with": {"without": ["call", "result"]}}` declares
each `journal: false` in that host's vocabulary (`revise`), so the journal, the
store's versions and the inspector agree. A branch's merge leaves them out too,
as it does any `journal: false` component, so a store whose branches are merged
keeps the history of whatever its branches write. What was recorded before stays
recorded.

A component can also be left out on some entities only:
`{"use": "@yaks/journal", "with": {"withoutOn": {"content": ["entry", "result", "output"]}}}`
declares `content` as `journal: {"except": ["entry", "result", "output"]}`. A
write of `content{body}` on main then keeps no version and no journal row where
its entity also carries one of those components, and keeps both everywhere else.
The live row and the feed are the same either way.

- A read of the past shows the last value recorded for such a row, or none where
  none was, and `undo` restores no more than that.
- A branch keeps everything it writes, and merges it. It reads main as of its
  fork, so it too sees the last value recorded there.
- What was recorded before stays recorded.

```ts
import { assertEquals } from '@std/assert'
import { graph } from '@yaks/graph'
import { statements, storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { loadVocab } from '@yaks/vocab'
import { ddl, journal } from '@yaks/journal'
import { logFor } from '@yaks/journal/graph'

let vocab = loadVocab([{
  $defs: {
    page: { component: true, properties: { title: { type: 'string' } } },
    render: {
      component: true,
      journal: false,
      properties: { state: { type: 'string' } },
    },
  },
}])
let driver = open(':memory:')
let store = storage(driver, vocab)
store.install()
for (let s of ddl(vocab)) driver.query(s)
let j = logFor({ storage: { statements: statements(driver) }, vocab })
let g = graph({ storage: store, vocab, plugins: [journal(j, vocab)] })

g.apply([
  { entity: { eid: 'p1' }, page: { title: 'Kickoff' } },
  { entity: { eid: 'r1' }, render: { state: 'owed' } },
])
g.apply([{ entity: { eid: 'r1' }, $delete: true }])
assertEquals(j.since(0).map((e) => e.patches.map((p) => p.target)), [['p1']])
```

## Read as entities

The vocabulary declares two computed components, read from these tables and
never written:

| Component | Properties                                   | One per                                |
| --------- | -------------------------------------------- | -------------------------------------- |
| `_tx`     | `seq`, `at`, `by`, `via`, `host`, `note`     | row of `journal_tx`: a transaction     |
| `_change` | `tx`, `target`, `comp`, `component`, `value` | row of `journal_change`: one operation |

`_change.value` is the operation's after-image, the properties it wrote as one
object, keyed by the properties' labels; it is absent where the operation
removed the component. `component` is the component's label, `entity` for a
deletion. `comp` is its identity, the eid of the `_comp` entity describing it
(@yaks/vocab), as a value: no graph need store that entity, so a query filters
on `comp` and does not walk through it. `tx` refers to the `_tx` entity, and
`target`, `by` and `via` to entities of the graph.

A scoped read sees a change when its scope admits the change's target and the
component it wrote, and a transaction when it sees one of its changes. A deleted
entity is judged as its history last told it was (`_change`'s `held`, @yaks/sql
`ghostly`): a scope sees it, its history and its existence, when it would have
seen it then. A deleted memory's history reads for whoever saw the memory, and a
deleted draft stays hidden from everyone but its author.

```ts
import { graph } from '@yaks/graph'
import { statements, storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { loadVocab } from '@yaks/vocab'
import { backed, ddl, journal } from '@yaks/journal'
import { logFor } from '@yaks/journal/graph'
import { journalDoc } from '@yaks/journal/vocab'
import { equal } from '@yaks/testing'

let vocab = loadVocab([{
  $defs: {
    page: { component: true, properties: { title: { type: 'string' } } },
  },
}, journalDoc])
let driver = open(':memory:')
let store = storage(driver, vocab, { backed: backed(vocab) })
store.install()
for (let s of ddl(vocab)) driver.query(s)
let j = logFor({ storage: { statements: statements(driver) }, vocab })
let g = graph({ storage: store, vocab, plugins: [journal(j, vocab)] })

g.apply([{ entity: { eid: 'p1' }, page: { title: 'Kickoff' } }])
g.apply([{ entity: { eid: 'p1' }, page: { title: 'Retro' } }])

let changes = store.read('._change.target=p1')
equal(
  changes.map((b) => (b._change as { value: unknown }).value),
  [{ title: 'Kickoff' }, { title: 'Retro' }],
)
equal(store.read('._tx').length, 2)
```

So history is asked in the query grammar, at every door: `._change.target=T-5`
is an entity's history, oldest first, and `._change.target=T-5&.limit=20` its
latest twenty; `._change.comp=<its _comp>&.limit=20` is a component's latest
twenty writes, sought through the index on `component` however rarely it is
written; `._tx.via=S-7` is what one session wrote, and `._change.tx._tx.via=S-7`
the changes it made. Each record's eid is its row id written ahead of a tag for
the store and the component, so `yak graph show` and a link open one directly.

`@yaks/journal/graph`'s `schema()` is the journal's tables as statements, which
a writing host adds with the rest of its composed schema (@yaks/sqlite
`follow`). The host supplies `storage.statements`, the synchronous statement
capability from `@yaks/sql`; storage without that capability cannot bind a
journal. Journal statements participate in the graph's storage transaction, so a
rollback removes both the graph write and its history. Its `plugins(host)` only
binds transaction hooks.

`backed(vocab)`, exported by the root and by `@yaks/journal/vocab`, is what a
store reads them through: `storage(driver, vocab, { backed: backed(vocab) })`
(@yaks/sql `Backing`). A host composed from a config passes it. Nothing is
copied: a query reads the journal's tables through their indexes, and the
journal records no transaction of its own. A subscription over one is read again
after every commit.

## Who a recorded write is attributed to

The graph passes the resolved `$actor` to the journal: `by` identifies whom the
write acts for, and `via` identifies the session, connector or other entity
through which it was made. Both are stored as references into `entity`, then
read back as public eids. Create those entities before attributing writes to
them. Unspecified actors are recorded as null. A batch whose bundles name more
than one writer is recorded as one transaction per writer, each holding what its
entities' bundles wrote (@yaks/graph `writers`).

```ts
import { graph } from '@yaks/graph'
import { statements, storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { loadVocab } from '@yaks/vocab'
import { ddl, journal } from '@yaks/journal'
import { logFor } from '@yaks/journal/graph'
import { equal } from '@yaks/testing'

let vocab = loadVocab([{
  $defs: {
    page: { component: true, properties: { title: { type: 'string' } } },
  },
}])
let driver = open(':memory:')
let store = storage(driver, vocab)
store.install()
for (let s of ddl(vocab)) driver.query(s)
let j = logFor({ storage: { statements: statements(driver) }, vocab })
let g = graph({ storage: store, vocab, plugins: [journal(j, vocab)] })

g.apply([
  { entity: { eid: 'ada' }, page: { title: 'Ada' } },
  { entity: { eid: 's1' }, page: { title: 'A session' } },
])
g.apply([{
  entity: { eid: 'p1' },
  page: { title: 'Kickoff' },
  $actor: { by: 'ada', via: 's1' },
}])
let [write] = j.history('p1')
equal([write.by, write.via], ['ada', 's1'])
```

Authentication and actor selection belong to the API, CLI or tool caller; the
journal records what the graph passes to it.

The SQL `trace` column is an optional note. The graph plugin leaves it unset;
`log.write({ at, by, via, note }, patches)` can supply it directly.

Trusted maintenance writes can repair malformed historical identities with
`{ entity: { eid: destination }, $journal_from: 'legacy-writer' }`. The
destination is a generated eid, already present or created by the same batch;
the source is its exact stored, non-generated spelling. The journal updates its
actor, instrument and change-target references inside the graph transaction,
preserving transaction order, timestamps and recorded values. It leaves ordinary
graph references unchanged. A missing source is a no-op. `$prune` refuses while
journal references remain, so repair history before pruning the source.

## Plugin configuration

Add the package to a compatible `yak` plugin configuration:

```json
{ "plugins": ["@yaks/kernel", "@yaks/provenance", "@yaks/journal"] }
```

`@yaks/journal/graph` creates the SQL tables on the host's connection and
returns the journal plugin. `@yaks/journal/vocab` declares `_tx`, `_change`, the
`history` tool and the branch tools, and `@yaks/journal/tools` implements them.

```sh
yak history T-5 -n 10
```

The tool returns the entity's latest transactions first, each as the patch
applied to that entity, with `updated: { at, by, via }` metadata. Entity
deletion appears as `$delete`. A transaction that changed other entities
includes only the requested entity's changes in this response. The low-level
`history()` method instead returns transactions oldest first.

`runs(host)` from `@yaks/journal/tools` is each tool as a function of its call
and the graph. This example calls `history`, then `branch_merge` over a graph
whose branches are a stand-in holding one change, so no branch files are needed:

```ts
import { graph } from '@yaks/graph'
import { statements, storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { loadVocab } from '@yaks/vocab'
import { ddl, journal } from '@yaks/journal'
import { logFor } from '@yaks/journal/graph'
import { runs } from '@yaks/journal/tools'
import { equal } from '@yaks/testing'

let vocab = loadVocab([{
  $defs: {
    page: { component: true, properties: { title: { type: 'string' } } },
  },
}])
let driver = open(':memory:')
let store = storage(driver, vocab)
store.install()
for (let s of ddl(vocab)) driver.query(s)
let host = { storage: { statements: statements(driver) }, vocab }
let branches = {
  list: async () => [{ id: 1 }],
  changes: async () => [{
    eid: 'p1',
    comp: 'page',
    fork: { title: 'Retro' },
    branch: { title: 'Final' },
    main: { title: 'Retro' },
  }],
}
let g = graph({
  storage: store,
  vocab,
  branches,
  plugins: [journal(logFor(host), vocab)],
})
await g.apply([{ entity: { eid: 'p1' }, page: { title: 'Kickoff' } }])
await g.apply([{ entity: { eid: 'p1' }, page: { title: 'Retro' } }])

let tools = runs(host)
let call = (args: object) => ({ entity: { eid: 'c1' }, call: { args } })
let latest = await tools.history!(call({ entity: 'p1', limit: 1 }), g)
equal(latest.map((b) => b.page), [{ title: 'Retro' }])

await tools.branch_merge!(call({ id: 1 }), g)
let [page] = await g.get(['p1'])
equal(page.page, { title: 'Final' })
```

## Inspector snapshots

The `./routes` facet serves `GET /web/past?id=<entity>&at=<transaction-eid>`
from kept component versions. Omit `at` to read just before deletion. The
history list still reads journal changes. A reader whose scope admits the entity
now sees its past versions, without the components and references that scope
hides. On stores without versions, the inspector uses its ordinary journal
queries.

## Attribution and versions

Naming an aspect in the plugin's options turns its history to those aspects,
each covering every component not declared `journal: false`, and each on unless
set false:

```json
{ "use": "@yaks/journal", "with": { "attribution": true, "versions": true } }
```

- `attribution` keeps the `journal_tx` row of each transaction and a
  `journal_change` row for each component it wrote or removed, and no values.
- `versions` has the store keep every version a write replaces
  ([@yaks/sqlite's history](../sqlite/README.md#history)), each naming its
  `journal_tx` row's id. A store keeping versions requires the journal from then
  on (`required`), and can be read as of a transaction or on a branch:
  `YAK_AT=<id>` or `YAK_BRANCH=<id>` opens a `yak` command's graph that way.
  `branch_new`, `branch_list` and `branch_delete` make, list and trash branches,
  and `graph_query`, `graph_show` and `graph_apply` read and write on one given
  its `branch`, which main never sees and no effect reaches:

  ```sh
  yak branch new
  yak graph apply --branch 1 --bundles '[{"entity":{"eid":"$d"},"doc":{"title":"draft"}}]'
  yak graph query .doc.title=draft --branch 1
  yak branch delete 1
  yak branch list --trash
  yak branch restore 1
  ```

  Trashing retains every version indefinitely. `branch_list --trash` finds
  trashed branches and `branch_restore` returns them with their writes intact.

  `branch_merge` writes what a branch changed since its fork to main as one
  batch (./merge.ts). Each property merges against its value at the fork: one
  only the branch changed takes the branch's value, one only main changed keeps
  main's. One both changed to different values is a conflict, and nothing merges
  by itself: while any conflict has no pick, nothing is written, and the answer
  lists each conflict with its value at the fork, on the branch and on main side
  by side. A removed component or a deleted entity against the other side's edit
  is a conflict too. Stamped properties are main's to stamp on the merge's
  write, and each property written carries main's value as its `$was`, so a main
  that moved since refuses the merge whole. The branch is left as it is.

  ```sh
  yak branch merge 1
  yak branch merge 1 --pick '[{"eid":"<eid>","comp":"doc","prop":"title","take":"branch"}]'
  ```

`merge(g)(id, picks)` is that merge in code, over a graph whose storage keeps
branches. `merged(vocab, changes, picks)` is the decision alone: the bundles to
write, or the conflicts left to pick.

```ts
import { loadVocab } from '@yaks/vocab'
import { merged } from '@yaks/journal'
import { equal } from '@yaks/testing'

let vocab = loadVocab([{
  $defs: {
    page: { component: true, properties: { title: { type: 'string' } } },
  },
}])
let changes = [{
  eid: 'p1',
  comp: 'page',
  fork: { title: 'Draft' },
  branch: { title: 'Branch title' },
  main: { title: 'Main title' },
}]

let unpicked = merged(vocab, changes)
equal(unpicked.conflicts.map((c) => c.prop), ['title'])
equal(unpicked.bundles, [])

let picked = merged(vocab, changes, [
  { eid: 'p1', comp: 'page', prop: 'title', take: 'branch' },
])
equal(picked.conflicts, [])
equal(picked.bundles[0].page, { title: 'Branch title' })
```

With versions on, the journal keeps no value of its own. `history`, `undo`,
`j.wrote`, `j.seek` and `_change.value` read the versions the store lends
(@yaks/sql `Versions`, ./told.ts): a change's value is the difference between
the version before its transaction and the one after. So a property written to
the value it already had is not in the change, and a component one transaction
wrote twice tells its whole movement at the last of the two. Which transactions
touched an entity is attribution's to say, so `history` and `undo` need both
aspects. A write carrying several writers' work is a transaction for each, and
`journal_tx.clock` names the one its versions carry. A filter or `.fields`
projection on `_change.value` sees no value there: read the whole change. A
value is erased with `purgeEntities`, since `j.scrubValue` and `j.scrubRef`
rewrite `journal_field` rows alone.

Options that name neither aspect record attribution and every value, as
`journal_field` rows.

`branches: false` beside `versions` is a store that makes no branch: it has
tables of versions only for the components it keeps history of.

A store that recorded values turns to versions with `rebuild` (./rebuild.ts), a
page of changes per transaction, while it goes on recording values. Each entity
is rebuilt whole and compared: a page whose versions would tell any transaction
otherwise throws. An entity changed again later comes round at its newer change,
so the transaction that takes the last page can open the store with versions. No
recorded value is removed.

`shed` (./shed.ts) removes those values afterwards, a page per transaction: each
one the version standing after its transaction says too. A value no version
agrees with stays, and the page counts it by component, property and reason. A
page after which a change it touched would read differently throws.

`journalUpgrade` (`@yaks/journal/upgrade`) takes every page of a graph nothing
else has open, and `yak journal upgrade`
([@yaks/cli](../cli/README.md#upgrading-an-older-graph)) runs it and changes the
config. A graph whose recorded values were never moved, or whose move was cut
short, is refused by a config with `versions` on, which names that command
(`refuses`).

## Daily size measurements

Once a UTC day, the duty `@yaks/journal/service` measures the store's file and
keeps the day in a `kept{day, at, bytes, free, tables, changes, file}` row: the
file's bytes, how many of them are free pages, each table's `[bytes, rows]` with
its indexes' bytes folded into its own, the changes the journal held per
component name (the log's `held()`, one pass over the index on `component`; a
deletion counts under `entity`), and the file it measured (@yaks/file's
`file{path, root}`, from the storage's `file`), so a machine's Disks tab marks
the graph's own file with its free pages. A store whose storage has no `measure`
(one that keeps no file of pages) is not measured, and a day's row measured
before it counted the changes is measured again. History is the journal's tables
(`journal_*`) and each component's versions (`<comp>$versions`).

A host runs the duty with the signal that stops it, and it looks again every
hour. Without a signal, `service(host)` measures once:

```ts
import { graph } from '@yaks/graph'
import { statements, storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { loadVocab } from '@yaks/vocab'
import { backed, ddl } from '@yaks/journal'
import { service } from '@yaks/journal/service'
import { journalDoc } from '@yaks/journal/vocab'
import { equal } from '@yaks/testing'

let vocab = loadVocab([journalDoc])
let driver = open(':memory:')
let store = storage(driver, vocab, { backed: backed(vocab) })
store.install()
for (let s of ddl(vocab)) driver.query(s)
let g = graph({ storage: store, vocab })

await service({
  graph: g,
  storage: { statements: statements(driver) },
  vocab,
})
let rows = await g.read('.kept')
equal(rows.length, 1)
equal((rows[0].kept as { bytes: number }).bytes > 0, true)
```

The browsing app's sidebar offers the History page (`@yaks/journal/views`),
which reads only those rows, a month of them, and counts nothing itself: what
history keeps against the whole file, what it kept per change written and per
day between measurements, the changes the journal held for each component beside
what the component keeps in its own table and its versions, and every table,
largest first. A component opens its page, which lists its recent writes.

The same module draws one `_tx` row as when, who and what it wrote:

```ts
import { define, prepared } from '@yaks/render'
import { plain, tree } from '@yaks/text'
import { loadVocab } from '@yaks/vocab'
import { journalDoc } from '@yaks/journal/vocab'
import { inspectViews, places, views } from '@yaks/journal/views'
import { equal } from '@yaks/testing'

let vocab = loadVocab([journalDoc])
let registry = await prepared(define([...views.renderers]))
let shown = {
  id: (b: { entity: { eid: string } }) => b.entity.eid,
  kind: () => 'entity',
  name: (eid: string) => eid,
  when: (at: string) => `at ${at}`,
  get: () => undefined,
}
let row = {
  entity: { eid: 't1' },
  _tx: { seq: 1, at: 'noon' },
  doc: { title: 'Buy the cake' },
}
equal(
  plain(tree(registry, row, 'Tile', vocab, shown)),
  'at noon · doc: Buy the cake',
)
equal(places[0].page?.view, 'History.Page')
equal((await inspectViews()).some((v) => v.view == 'History.Page'), true)
```

`@yaks/journal/kept` reads the `kept` rows the page shows:

```ts
import { changes, history, perChange } from '@yaks/journal/kept'
import { equal } from '@yaks/testing'

let day = (at: string, journal: number, held: number) => ({
  day: at.slice(0, 10),
  at,
  bytes: 1e9,
  free: 0,
  tables: { doc: [5e8, 1e6], journal_change: [journal, held] },
})
let monday = day('2026-10-19T04:00:00Z', 1_000_000, 10_000)
let tuesday = day('2026-10-20T04:00:00Z', 2_470_000, 20_000)
equal([history(tuesday), changes(tuesday)], [2_470_000, 20_000])
equal(perChange(monday, tuesday), 147)
```

## History and undo

Here the host lends the journal a statement capability over the same storage as
the graph. The SQLite adapter binds it to an in-memory database.

```ts
import { assertEquals } from '@std/assert'
import { graph } from '@yaks/graph'
import { statements, storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { loadVocab } from '@yaks/vocab'
import { ddl, journal, undo } from '@yaks/journal'
import { logFor } from '@yaks/journal/graph'

let title = { type: 'string' }
let vocab = loadVocab([{
  $defs: { page: { component: true, properties: { title } } },
}])
let driver = open(':memory:')
let store = storage(driver, vocab)
store.install()
for (let s of ddl(vocab)) driver.query(s)
let j = logFor({ storage: { statements: statements(driver) }, vocab })
let g = graph({ storage: store, vocab, plugins: [journal(j, vocab)] })

g.apply([{ entity: { eid: 'p1' }, page: { title: 'Kickoff' } }])
g.apply([{ entity: { eid: 'p1' }, page: { title: 'Retro' } }])

let history = j.history('p1')
let changed = history.at(-1)!
undo(g, j)(changed.seq) // restores 'Kickoff' and records the undo
let entries = j.since(0) // Entry[], oldest first
assertEquals(store.read('.page')[0].page, { title: 'Kickoff' })
```

`Batch` carries `seq`, `at`, `by`, `via` and `deltas`. Each `Delta` identifies a
`target` eid, `comp`, optional `prop`, and `before`/`after` values. A null
`prop` describes a whole component's addition or removal.

`Entry` is the recorded operation format: `seq`, attribution, `note` and
`patches`. Each `Patch` contains `target`, `comp` and `value`, with null meaning
removal. `since()` returns entries, while `at()` and `history()` reconstruct
batches with before/after deltas.

| Method                                                 | Result                                                       |
| ------------------------------------------------------ | ------------------------------------------------------------ |
| `j.history(eid, n?)`                                   | Latest `n` transactions for an entity, returned oldest first |
| `j.entries(eid, n?)`                                   | Latest entries for an entity, newest first                   |
| `j.by(via, n?)`                                        | Entries written through an instrument, newest first          |
| `j.since(cursor?, n?)`                                 | Entries strictly after the cursor, oldest first              |
| `j.at(seq)`                                            | One reconstructed `Batch`, or `undefined`                    |
| `j.patches(seq, target?)`                              | Recorded operations, optionally restricted to one entity     |
| `j.before(eid, seq)`                                   | Components just before a transaction                         |
| `j.latest(eid)`, `j.tip()`                             | Latest sequence for an entity or the whole log               |
| `j.touchedSince(eid, seq)`                             | Whether the entity changed after a sequence                  |
| `j.wrote(comp, prop)`                                  | Recorded values for a property across entities               |
| `j.seek(text)`                                         | Recorded values containing text                              |
| `j.scrubValue(field, value)`, `j.scrubRef(field, ref)` | Explicit history redaction                                   |
| `j.holds(ref)`                                         | Whether history still references stored content              |

To turn an entry into graph bundles, load its batch with `j.at(entry.seq)` and
pass that to `applied(batch)`. `applied()` reconstructs the bundles without
reading current graph state. It does not repeat transaction attribution in the
returned bundles.

The consumer owns its cursor and delivery policy. Saving the cursor before doing
the work can lose work after a crash; saving it afterward can repeat work. The
journal alone does not guarantee exactly-once external effects.

## Other hosts' commits

A graph's `effect` phase runs only for the commits that graph made. Another
process or thread that opened the same store — a `yak` command beside
`yak serve`, a worker serving the effects role — commits where it cannot see.
The **feed** is how one host hears another: each commit writes one row to the
`journal_feed` table inside its own transaction, holding the host that made it
and what it wrote of each entity: the properties of each component it wrote,
`null` for one it removed, or `$delete` (`wrote(bundles)`). The values stay
where the graph keeps them. A follower pages through the feed from a cursor,
keeps what someone else wrote, and reads its values from the graph in one `get`
(`filled(heard, read)`):

```ts
import { graph } from '@yaks/graph'
import { statements, storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { loadVocab } from '@yaks/vocab'
import { feedDdl, feeder, feedOf, filled, follow } from '@yaks/journal'
import { equal } from '@yaks/testing'

let vocab = loadVocab([{
  $defs: {
    page: { component: true, properties: { title: { type: 'string' } } },
  },
}])
let driver = open(':memory:')
let store = storage(driver, vocab)
store.install()
for (let s of feedDdl()) driver.query(s)
let rows = statements(driver).query
let mine = feedOf({ rows }) // each feedOf writes as a host of its own
let theirs = feedOf({ rows })
let next = follow(mine) // from the feed's tip
let other = graph({ storage: store, vocab, plugins: [feeder(theirs)] })

other.apply([{ entity: { eid: 'p1' }, page: { title: 'Hi' } }])

let heard = next()
equal(heard.map((h) => h.wrote.map((w) => [w.entity.eid, w.page])), [
  [['p1', ['title']]],
])
let [read] = filled(
  heard.map((h) => h.wrote),
  (eids, comps) => store.get(eids, comps),
) as { page?: unknown }[][]
equal(read[0].page, { title: 'Hi' })
equal(next(), [])
```

A follower reads the values as the graph holds them when it looks, not as the
commit wrote them: two commits to a title heard in one look both carry the newer
one, and a component since removed reads as removed. The commit that changed it
is heard too, so a cache patched with the news ends where the graph is.

The feed is plumbing, not history. It carries every commit, journaled or not, so
a lease another process renews reaches this host's subscriptions as a task's new
title does. A row is kept for ten minutes (`KEEP`) and pruned by a later write,
so the table holds minutes of commits rather than growing with them. A follower
that was away longer than that is told how many commits it missed.

A host composes plugins in config order, and `@yaks/journal/graph`'s `plugins`
returns the journal's and the feed's, bound as the same host (`logFor`,
`feedFor`). Its `feed` is what a host offers as `host.feed(each)`: it looks
every 200ms (`{"use": "@yaks/journal", "with": {"every": 50}}` to change it),
however long `each` takes, and hands `each` the **news**: every commit heard
since its last call, oldest first, in one call (`{ applied, missed }`,
@yaks/graph `News`). A consumer still busy is handed more next time rather than
left behind what the feed keeps. News `each` fails on is offered again at the
next look, up to five times, before it is reported to the host and passed over.
When commits never reach the consumer, pruned or passed over, the next news says
`missed: true`, and the consumer reads again what it holds: @yaks/api's `/ws`
subscriptions reset every answer (`subs.hear`), and a web's duty coverage reads
the processes again.

A store an older journal made gains the `host` column and the feed's table the
next time a writing host opens it (`schema()`, @yaks/sqlite `grow`).

## Undo

`undo(g, j)(seq, actor?)` reconstructs an inverse and applies it through the
graph, with trusted access to server-owned properties. It restores previous
property values and removed components, removes components created by the
original transaction, brings back every entity it deleted, and deletes again
every entity it brought back. The undo is validated, stamped and journaled as
another write; undoing that write provides redo.

An entity the transaction deleted comes back with the components the journal
recorded it holding. That write clears its tombstone, and the entity keeps its
eid and number (@yaks/graph). Whatever the delete cascaded is in the same
transaction and comes back with it: the entities deleted with it, edges
included, the references it detached and the components it released.

Property deltas restored by `undo()` carry `$was` preconditions hashed from the
original transaction's after-values, and a component or entity it brings back
carries one saying each of its properties is still empty. If any of them changed
in the meantime, the graph rejects the reversal. A component the undo removes
whole carries no guard, so this is not a general conflict check for every
possible intervening edit.

An undone delete cannot give back:

- Components the journal leaves out, such as the `created` and `updated` stamps.
  The entity comes back stamped by the undo: its `created` names the undo's
  writer and time.
- Components written before the journal began. If the journal recorded none of a
  deleted entity's components, `undone()` and `undo()` throw `Final` naming it,
  and nothing is written. If it recorded some, the entity comes back with those,
  and nothing tells the missing rest apart.

`undone(batch, { guard? })` builds the inverse without applying it; guards are
off by default there. To reverse part of a transaction, cut `batch.deltas` to
the entities wanted before passing it. `applied(batch)` reconstructs the forward
bundles.

A nonexistent sequence makes `undo()` throw an `Error`; a batch with no
reversible changes returns `[]`.

## Limitations and recording rules

- History can reconstruct only recorded state. Enabling the plugin after data
  already exists does not capture that data's earlier values.
- Entity deletion is stored as an entity removal; history expands the known
  components and a tombstone from that entity's journal records, and a later
  write that gives the entity a component reads as the tombstone going. The
  retained entity row keeps references valid after deletion.
- Components declared `journal: false`, including the `created` and `updated`
  stamps, are not restored by undo ("Undo", above), and an entity holding only
  them has no history ("Unrecorded components", above).
- An optional `log({ cas })` configuration records selected text by a reference
  to a content store. Supply its lookup layout, selection function and writer;
  this is not enabled automatically by `plugins(host)`.
- The journal records changes rather than complete snapshots. Back up its
  tables, the graph and any referenced content together when preserving history.

## Exports

The root exports `ddl`, `dropDdl`, `log`, `journal`, `backed`, `applied`,
`undone`, `undo`, `Final`, `merge`, `merged`, value encoding helpers, and types
including `Log`, `LogOpts`, `Batch`, `Entry`, `Patch`, `Delta`, `Cas`, `Merged`,
`Conflict` and `Choice`. `dropDdl()` drops what `ddl(vocab)` created, for a
store that stops keeping a journal.

| Sub-module export       | Purpose                                                                |
| ----------------------- | ---------------------------------------------------------------------- |
| `@yaks/journal/vocab`   | `journalDoc`, `docs` and `backed`: `_tx`, `_change`, `kept`, `history` |
| `@yaks/journal/graph`   | `schema()` its tables; `plugins(host)` the hooks; `logFor(host)` a log |
| `@yaks/journal/tools`   | `runs(host)` implements the history and branch tools, merge included   |
| `@yaks/journal/service` | the daily duty that keeps a `kept` row                                 |
| `@yaks/journal/views`   | the History page and its place in the sidebar                          |
| `@yaks/journal/kept`    | reading a `kept` row: history's bytes, changes, per change and per day |

## Compatibility

The journal builds its statements as @yaks/sql nodes over the graph's entity
table and needs a synchronous runner for them. It imports no platform-specific
storage API, so a suitable caller-supplied binding can run it in Deno, Node or a
browser.

A person's confirmed permanent purge calls `purgeEntities(graph, eids)` from
`@yaks/graph/trash`. The journal's `purge` callback removes fields and changes
for those exact subjects and clears their actor references. Other subjects in
the same transaction remain readable. Versioned storage erases the subjects'
versions separately in the same operation; pooled bytes are released only after
all surviving history and trash references have been checked. Ordinary deletion
retains both history and recoverable trash.
