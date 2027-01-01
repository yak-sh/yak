# @yaks/sqlite

SQLite storage for [@yaks/graph](../graph/README.md). It builds a schema from a
[vocabulary](../vocab/README.md#vocabulary), reads
[queries](../query/README.md#query-model) as
[bundles](../graph/README.md#data-model), and applies transactional
[patches](../graph/README.md#data-model).

A **store** (`Store`) is the SQLite implementation of
[Storage](../graph/README.md#data-model), bound to a
[driver](../sql/README.md#driver) and a vocabulary by `storage()`. The **spine**
is the `entity` table's identity for an entity: its integer `id`, public `eid`,
optional `num`, and [archetype](../archetype/README.md) pointer. Component
tables refer to that integer `id`; bundles carry the public eid.

**server_meta** is the table of text key/value metadata kept outside graph
entities. `meta(driver)` reads, writes, and clears it. An **epoch** is the
store's persisted lineage identity, minted once by `epoch(driver)`; a client
cursor from a different epoch cannot resume against this store.

The application supplies the connection. The package owns the schema, reads,
writes, and transactions; the [graph](../graph/README.md#data-model) owns
admission, preconditions, plugins, and deletion decisions.

A retained reader follows the physical schema in each read snapshot. If another
connection drops a declared column, that property reads as never given; if it
drops an index, queries continue without forcing that index. Read options are
rebound when the schema changes, including when a missing column returns. Reads
do not recreate retired columns or indexes. Writes that explicitly name a
retired property still require code that understands the migration.

## Usage

```sh
deno add jsr:@yaks/sqlite jsr:@yaks/graph jsr:@yaks/vocab
```

This Deno example opens an in-memory database. Use a file path for persistence.
`open(path)` from `@yaks/sqlite/db` returns a driver over the database there,
with a prepared-statement cache, and a `close()`.

The complete example opens and installs its own database. Its checks run in
[`readme_test.ts`](./readme_test.ts), with private stores prepared before each
scenario's timed checks.

```ts ignore
import { open } from '@yaks/sqlite/db'
import { storage } from '@yaks/sqlite'
import { graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

let vocab = loadVocab({
  $defs: {
    doc: {
      component: true,
      type: 'object',
      kind: true,
      properties: {
        title: { type: 'string' },
        body: { type: 'string' },
      },
    },
    post: {
      component: true,
      type: 'object',
      kind: true,
      before: ['doc'],
      properties: {
        published: { type: 'boolean' },
        author: { type: 'string', ref: 'entity', death: 'detach' },
      },
    },
  },
})
let sql = open(':memory:')
try {
  let store = storage(sql, vocab)
  store.install()
  let g = graph({ storage: store, vocab })

  await g.apply([
    { entity: { eid: 'kate' }, doc: { title: 'Kate' } },
    {
      entity: { eid: 'p1' },
      doc: { title: 'Hello world', body: 'first post' },
      post: { published: true, author: 'kate' },
    },
  ])
  equal((await g.read('.post.published=1')).map((b) => b.entity.eid), ['p1'])
  equal((await g.read('.post'))[0].post, { published: true, author: 'kate' })
  equal((await store.tx((tx) => tx.doom(['kate']))).loose, [{
    eid: 'p1',
    comp: 'post',
    prop: 'author',
  }])
  await g.apply([{ entity: { eid: 'kate' }, $delete: true }])
  equal((await g.read('.post'))[0].post, { published: true })
} finally {
  sql.close()
}
```

## Exports

| Import path               | Purpose                                                                                                                                |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `@yaks/sqlite`            | Storage, schema/read/write helpers, [overlays](#querying-pending-changes-with-an-overlay), archetype helpers, metadata, and migrations |
| `@yaks/sqlite/db`         | `open(path)`: an embedded Deno database as a cached driver                                                                             |
| `@yaks/sqlite/read-db`    | `open(path)`: an existing file as a cached read-only driver, without loading the native writer                                         |
| `@yaks/sqlite/budget`     | `metered(read, {what?, limits?})`: what one read may materialize, and the `meter` both engines count each decoded row against          |
| `@yaks/sqlite/reader`     | Committed reads of an installed database                                                                                               |
| `@yaks/sqlite/read-store` | Read-only storage with index, diagnostic and revision capabilities                                                                     |
| `@yaks/sqlite/physical`   | Inspection of installed tables, columns and schema objects                                                                             |
| `@yaks/sqlite/import`     | Read-only source and resumable group imports into a separate graph                                                                     |
| `@yaks/sqlite/migration`  | Migration readiness, monitoring and explicit installation control                                                                      |
| `@yaks/sqlite/shape`      | Binding a connection to the layout its file stores, without the store                                                                  |
| `@yaks/sqlite/meta`       | The store's own key/value and the plugins its data requires, without loading storage                                                   |
| `@yaks/sqlite/writes`     | `writeLog(sql)`: the write log beside a graph (`@yaks/sql` `WriteLog`), which `storage` hands out as `writes`                          |
| `@yaks/sqlite/beside`     | `keyed`, `single`, `ordered` and `parted`: the tables a host keeps beside its graph, in no vocabulary                                  |
| `@yaks/sqlite/survey`     | `survey` and `surveyed`: what a writer found of the file's schema, kept until the schema moves ([below](#following-a-composed-schema)) |
| `@yaks/sqlite/vocab`      | `sqliteDoc` and `docs`, declaring storage and archetype diagnostic tools                                                               |
| `@yaks/sqlite/tools`      | `runs({ storage: storage(sql, vocab) }, options?)`, implementing those checks on the application's connection                          |

The vocabulary export declares [tools](../tools/README.md), not graph
components. The checks inspect foreign-key enforcement/violations, SQLite
integrity, and archetype consistency; `sample` limits reported archetype
examples. See [mod.ts](./mod.ts) for the root export list.

## Write

Applications normally write through `graph.apply()`, which checks admission and
preconditions, runs plugins, and plans cascading deletion. The storage adapter
implements the resulting row changes and transaction. Low-level callers can use
`await store.tx(tx => tx.patch(bundles))`, but that bypasses graph validation
and plugins.

Reads are synchronous. Transactions return synchronously when uncontended, or
wait asynchronously for another writer, including an independent transaction on
the same connection. `tx(body, { wait: false })` refuses another connection's
lock immediately with `retryable: true`. Errors from the body are never retried.
An asynchronous body retains its transaction until it settles. Only calls in
that body's async context can nest savepoints; unrelated writes take turns. Keep
external work before the transaction so its write lock stays short.

The complete example opens and installs its own database. Its checks run in
[`readme_test.ts`](./readme_test.ts), with private stores prepared before each
scenario's timed checks.

```ts ignore
import { open } from '@yaks/sqlite/db'
import { storage } from '@yaks/sqlite'
import { loadVocab } from '@yaks/vocab'
import { docDoc } from '@yaks/doc'
import { equal, throws } from '@yaks/testing'

let sql = open(':memory:')
try {
  let store = storage(sql, loadVocab(docDoc))
  store.tx((tx) =>
    tx.patch([
      { entity: { eid: 'p1' }, doc: { title: 'Hello', body: 'First' } },
    ])
  )
  store.tx((tx) => tx.patch([{ entity: { eid: 'p1' }, doc: { title: null } }]))
  equal(store.get(['p1'])[0].doc, { body: 'First' })
  await throws(() =>
    store.tx((tx) => {
      tx.patch([{ entity: { eid: 'p1' }, doc: null }])
      throw new Error('abort')
    })
  )
  equal(store.read('.doc').length, 1)
  store.tx((tx) => tx.remove([{ eid: 'p1' }]))
  equal(store.read('.doc'), [])
  equal('tombstone' in store.get(['p1'])[0], true)
  store.tx((tx) => {
    tx.revive(['p1'])
    tx.patch([{ entity: { eid: 'p1' }, doc: { title: 'Again' } }])
  })
  equal(store.get(['p1'])[0].doc, { title: 'Again' })
} finally {
  sql.close()
}
```

A patch writes in bulk: the identities it mints, and the whole rows it gives
entities that did not hold the component, are one statement per table, each row
a member of one bound JSON array (`@yaks/sql` `parts`), however many entities
the patch names. Inside a transaction SQLite opens a savepoint for every write
statement, copies each page the statement changes into its statement journal,
and FTS5 writes what it holds pending as a new segment, so a statement per row
paid all three per row. A partial patch of a row the store holds is still a
statement of its own, as is a row holding a value JSON does not carry as a bind
would (a blob, a bigint).

A deleted entity keeps its identity row and gains a tombstone. `tx.revive()`
removes the tombstone, and the identity keeps its eid, number and integer id;
which writes bring an entity back is @yaks/graph's to decide. Reference
properties declare [death behavior](../vocab/README.md#routing-and-references).
`tx.remove()` removes exactly the entities passed to it; the graph determines
the full cascade. Where the store keeps archetypes, it clears only the tables
each entity's archetype names, with any rows the open transactions wrote since
its pointer (`heldBy`); an entity with no pointer, or one naming no descriptor,
has every component table cleared. The transaction points each one no tracker
has pointed at the tombstone set as it closes (`entomb`), so a presence lookup
passes the dead by however they were removed.

`store.measure(signal)` says what the file keeps (./measure.ts), as SQLite's
page statistics (`dbstat`) count it: the file's bytes and free bytes, and each
table's bytes with its indexes folded in, and its rows. `dbstat` reads every
page, and one b-tree of a file of gigabytes is a statement that reads for half a
minute, so a file is measured in a Worker over a read-only connection of its own
(./measure_worker.ts) and the caller's thread never waits on it; a database in
memory is walked a b-tree at a time, each in a read unit. `store.file` is where
the file is, as SQLite opened it (`PRAGMA database_list`), and absent for one in
memory and for a driver that owns no file, such as a Durable Object's.

`store.buried(before, { after, limit })` offers the graves a retention sweep may
prune (./buried.ts): tombstones laid before `before` that no column in the file
names, whichever package keyed it to `entity` (the journal's, an embedding's)
and every `keep` reference, which carries no key. It walks them by integer id,
so a page's `next` still marks the place once that page is pruned. `tx.prune()`
erases a whole page in three statements (`pruneSql`), checking each identity
against its archetype and incoming references, in the write's transaction.

## Read

`@yaks/sqlite/reader` exports `reader(driver, vocab, options)`, a read-only
storage interface for an already-installed database. It exposes `read`, `rows`
and `get`, uses the same query compiler and snapshot rules as `storage()`, and
accepts the same derived and backed read bindings. It loads no schema installer
or mutation pipeline. `@yaks/sqlite/read-store` exports
`storage(driver, vocab, options)` with statements, diagnostics, migrations,
revision, computed-property presence and schema descriptions. It refuses
`install` and write-transaction callbacks before they run. Open the file with
`open(path, {readOnly: true})` from `@yaks/sqlite/db` when writes must also be
prevented at the database boundary. The same read-only driver is available as
`open(path)` from `@yaks/sqlite/read-db`, which binds the native reading and
extension-loading APIs. Extensions can read installed indexes; SQLite refuses
metadata writes. Both readers leave the database and WAL untouched when they
close.

A read can ask for more than a process can hold. Every read a store answers
(`read`, `rows` and `get`, on the writer's connection and on the read-only one
alike) runs under a **budget** (`@yaks/sqlite/budget`): both engines `meter`
each row they decode against the read running, and a read past `LIMITS` (a
million rows or 256 MiB, each row costing its text and blobs plus a little for
the row and each value) is refused where it stands, as a `Refused` error its
caller hears that names the read by its masked query. So a query that matches
most of the graph is refused to whoever asked, through any door, and the process
stays up for everyone else. Reads over SQLite are synchronous, so a thread runs
one at a time: `metered` is the frame a read's rows count against, `what` names
it, and a read inside another counts against the outer one.

```ts ignore
import { metered, named } from '@yaks/sqlite/budget'

metered(() => sql.query(scan('big')), {
  what: named('.big'),
  limits: { rows: 1_000, bytes: 1024 * 1024 },
})
```

`read` accepts a query string or [query AST](../query/README.md#query-model) and
returns whole bundles, resolving stored integer references back to public ids.
Use `rows` for aggregate and field-projection results. See
[@yaks/query](../query/README.md) for operators, lists, ranges, time phrases,
kind filters, ordering, pagination, and aggregates.

The complete example opens and installs its own database. Its checks run in
[`readme_test.ts`](./readme_test.ts), with private stores prepared before each
scenario's timed checks.

```ts ignore
import { open } from '@yaks/sqlite/db'
import { storage } from '@yaks/sqlite'
import { loadVocab } from '@yaks/vocab'
import { docDoc } from '@yaks/doc'
import { equal } from '@yaks/testing'

let sql = open(':memory:')
try {
  let store = storage(sql, loadVocab(docDoc))
  store.tx((tx) =>
    tx.patch([
      { entity: { eid: 'a' }, doc: { title: 'A' } },
      { entity: { eid: 'b' }, doc: { title: 'B' } },
    ])
  )
  equal(store.rows('.doc .count'), [{ value: '', n: 2 }])
  equal(store.rows('.doc.title=A .fields=doc.title'), [{
    eid: 'a',
    'doc.title': 'A',
  }])
  equal(store.get(['b'], ['doc'])[0].doc, { title: 'B' })
  equal(sql.query(store.screen('.doc.title=A')!).length, 1)
} finally {
  sql.close()
}
```

A whole entity `get` reads is kept in memory until a write names it, so an
entity read again costs no row, whole or cut to the components a `get` names. A
`get` naming components keeps what it read too, beside what other `get`s read of
the entity, for a later `get` naming no others; a `read` takes the entities it
found from the same memory, unless it asks for a derived value a whole read
leaves out. A statement that writes a component table without naming its
entities lets go of every one, as do schema changes; nothing a transaction has
written is kept until that transaction ends. Transactions are seen where the
driver says them: a `begin` or savepoint through `query`, or the driver's own
`tx`, so a host that opens one some other way must not read through the store
inside it. Drivers naming one `connection` (@yaks/sql `Driver`), as every driver
over a Durable Object's storage does, keep one memory between them.

A file keeps a log of which entity each write named, `entity_written`, so
another connection's commit lets go of just the entities it wrote: a model turn
reading the same thousand lines of a transcript each step reads again only the
ones that changed, while other processes commit to the file. Triggers on the
spine, the graves and every component's table write it, in the same transaction
as the rows, whoever wrote them, raw SQL included; it keeps about its newest
65,536 rows. It names an entity by its integer id, and memory knows what it
holds by that id too, so an entity since pruned lets go of only itself. Where it
can't say what moved, every entity is let go: when an eid moved, for a
connection that fell further behind, over a file whose tables lack those
triggers (one an older install made), and for a store reading a stored value
through a table other than its own and @yaks/blob's, whose text no write changes
under an address. A store in memory has no other connection and keeps no log.

Memory keeps up to 4 MiB of entities, and an entity for every 2 KiB of that;
`base.memory` gives a store more, as yak.sh's host gives each of its stores 32
MiB. A read of more than a quarter of those entities is a scan, read through and
not kept, so it pushes out nothing read again and again.

An entity a `patch` writes is not read back to be known: what it held before and
what the patch said make what it holds after, kept once the transaction commits.
A value storage could return differently than it was given (a number into a text
column, a derived property, a default the clock fills) leaves that entity to be
read, as does a transaction that rolls back or a number a patch takes away. What
memory knows an entity lacks, a patch writes in one statement, as it does a new
entity's components, rather than updating first and inserting after.

The spines a patch asks about (an eid's integer id, number and grave) are kept
the same way, so the patches one transaction makes read each entity's once. A
statement that may move a spine lets them all go, unless the write it belongs to
names its entities (a patch, a removal, a revival): then theirs go and no
others. Those kept inside a transaction that rolls back go with it.

A query's rows are kept as well, once it is asked a second time (most of what a
write asks, it asks once), while no table its answer stands on has been written:
every write statement moves its table's count, and an answer is good while the
counts of the tables it reads (and the graves, and the archetype catalog) stand
where they were. A query that requires no component row (`!doc`) stands on every
entity. Text, nearness, edges, walks, backlinks, computed and derived properties
and time phrases are read every time, as is anything a transaction that still
owes archetype pointers asks of the catalog.

An answer also stands through a patch that moved nothing it selects: where the
query asks about each entity alone (no path through a reference, no `.after`
cursor) and memory knows what each entity the patch wrote held before and after,
an entity selected neither before nor after leaves the answer as it was. So does
a removal of an entity the answer selected neither alive nor buried. A write the
store does not see whole (raw SQL) moves the counts alone.

A read-only store over a file holds the ids a `screen` admits as well, lent as
the statement's `held()`, so a search asked again among the same entities does
not read them all again (./screens.ts). The next ask tests only the entities the
file's log names since, by the screen's own probe. It holds the last 16 screens,
each only where the screen tells an entity by its own rows: a path through a
reference, a reference to a number or a name, a computed value, words, or a time
phrase is read every time, as is one asked with options of its own. A screen is
read whole again after the schema moves, or once the log has pruned past it. A
writing store holds none, since it could roll back what it had tested.

## API

`storage(driver, vocab, base?)` returns a synchronous `Store`:

| Method                       | Result                                                                   |
| ---------------------------- | ------------------------------------------------------------------------ |
| `worn(comp, prop)`           | Whether a property value implies component presence                      |
| `ddl()`                      | Schema statements derived from the vocabulary                            |
| `grown()`                    | Statements adding columns missing from existing tables                   |
| `install()`                  | Creates/updates schema, indexes, metadata, and archetype classification  |
| `raise(comps?)`              | Makes components' tables as their first write would, for raw SQL writers |
| `read(query, opts?, comps?)` | Matching bundles, read as one snapshot without taking the write lock     |
| `rows(query, opts?)`         | Raw result rows                                                          |
| `screen(query, opts?)`       | A statement selecting the ids a query admits, compiled as reads are      |
| `get(eids, comps?)`          | Those entities as stored, read without taking the write lock             |
| `tx(body)`                   | Runs the callback in a transaction and returns its result                |
| `watch(comp, heard)`         | Hears each new `comp` row another connection adds; answers a stop        |

A component's table is made by the first write that names it, not by
`install()`: an empty store holds the spine, the graves, the archetype
descriptors and what its host keeps of its own, and a table only for each word
written to it (./raise.ts). The write makes the table, its indexes, the
`doc_value` view for `doc`, the log's triggers in a file, and each statement
`base.over` gives that rests on it, in its own transaction and before its rows,
so a trigger sees them. A statement **rests on** the component tables it is on,
reads or writes, and on whatever the objects it names rest on (a search index on
the text view it reads), and is made once every one of them stands. A read of a
component with no table answers as one worn by no entity, through the dialect
and through every derived expression that names its table (@yaks/sql
`absentDialect`, `absentDerived`). The `server_meta` row `tables` lists the
component tables the file holds, recorded by each install and kept by each write
that makes one, so a reader knows from one row; a file no install of this code
recorded holds every table, as the install that made it did. A writer that fills
a table in raw SQL makes it first with `store.raise(comps)`.

`install()` preserves existing data, adds missing columns, and rebuilds a table
whose foreign keys or checks (a reference's death word, an enum) no longer match
the vocabulary, then retires obsolete vocabulary indexes and creates the
declared ones. When a text property becomes a reference, including a `keep`
reference with no foreign key, it resolves each stored eid to the entity spine's
integer id during the rebuild. A reference with a foreign key can resolve back
to eid text when its declaration reverses. A `keep` reference has no physical
key identifying its old interpretation, so a code rollback must retain its
current declaration. A value that cannot resolve leaves the old table untouched
and reports an error. A table whose rows the new shape would refuse, such as a
value an enum no longer lists, is left as it stood and reported through
`base.report` (the console by default): its rows need an application migration
that prepares them. It initializes the store epoch and number sequence and runs
bounded `PRAGMA optimize` for file-backed drivers, so the planner can use table
statistics. A database in memory that nothing has installed into is made from a
template: the first one a process makes for a vocabulary is kept, and each later
one is a copy of it, since copying a schema is a page copy and making one is
hundreds of statements (@yaks/sql `Driver.template`).

A file-backed store reads and writes only the schema already installed. Bind it
with `storage()` to query an existing graph; call `install()` explicitly when
creating or upgrading that graph. Opening a store does not install schema, run
migrations, inspect every table, analyze indexes, or repair objects another
connection removed. A query needing a missing table or column fails rather than
changing the file. An explicit install over a current file changes no schema,
but may update planner statistics. Installation belongs to the graph's
installer, not to commands opening it.

In-memory stores belong to their caller alone and install automatically at the
first operation unless a schema readiness check asserts they are prepared.

A **schema readiness check** is a single-owner host's assertion that the bound
vocabulary's schema, derived columns, metadata and archetypes already stand.
`base.schemaReady` runs at the first graph operation, not at binding. True skips
installation and schema inspection; false falls back to installation. The host
must bind a new store when its schema changes. File drivers ignore the check:
only an explicit `install()` changes their schema. Explicit `install()` always
validates.

```ts
import { storage } from '@yaks/sqlite'
import { open } from '@yaks/sqlite/db'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

let sql = open(':memory:')
try {
  let vocab = loadVocab({ $defs: {} })
  storage(sql, vocab).install()
  // A single-owner host can also verify a persisted schema stamp here.
  let store = storage(sql, vocab, { schemaReady: () => true })
  equal(store.get(['absent']), [])
} finally {
  sql.close()
}
```

A transaction provides `read`, `get(eids, comps?)`, `patch`, `remove`, `revive`,
`doom`, and `bindings`. `get` retrieves entities including tombstones, whole or
carrying only the components `comps` names, and reads no other table. `patch`
returns newly created identities, with `num` when numbering is enabled. `doom`
resolves cascading deletion, and `bindings` evaluates rules against pending
changes.

SQL transactions commit on callback completion and roll back on failure; a
promise-returning callback is awaited. Nested calls use savepoints. A driver
with `file: true` starts the outer transaction with `BEGIN IMMEDIATE`, acquiring
the write lock before reads. A driver supplying its own `tx` controls
transaction behavior; Durable Object callbacks must remain synchronous. A read
on its own (`get`, `read`) opens a transaction only on a `file: true` driver,
where it begins deferred for one snapshot; on any other connection nothing else
commits between its statements, and a read has nothing to roll back.

`base` includes `@yaks/sql` bind options (`derived`, `backed`, `extend`, `now`,
and a custom dialect), merged with per-read options. A `derived` entry's `text`
expression also resolves its column in the `doc_value` view.

A component declared `computed: true` gets no table: it is read through the
[backing](../sql/README.md#computed-components) another package supplies
(`Backing`), as @yaks/journal's `_tx` and `_change` are. The store tags each
backing with `tagOf(epoch, comp)` once the first install has minted its epoch
(read from metadata without minting), so a backed entity's eid names it in this
store and no other. `read` and `get` return such entities like any other;
`patch` refuses one, since nothing writes it. `number` controls human numbering,
and a patch stating `entity.num` sets, changes or clears (`null`) an entity's
number.

### Read options

[Derived properties](../sql/README.md#derived-properties) and
[backings](../sql/README.md#computed-components) use the same expressions in
filters and gathered bundles. This example reads a computed property from an
expression and a computed component from rows owned outside the spine:

```ts
import { open } from '@yaks/sqlite/db'
import { columns, storage } from '@yaks/sqlite'
import { as, col, fn, lit, select } from '@yaks/sql'
import { loadVocab } from '@yaks/vocab'
import { equal, throws } from '@yaks/testing'

let vocab = loadVocab({
  $defs: {
    note: {
      component: true,
      type: 'object',
      properties: {
        title: { type: 'string' },
        data: { type: 'object' },
        loud: { type: 'string', computed: true },
      },
    },
    event: {
      component: true,
      computed: true,
      type: 'object',
      properties: {
        title: { type: 'string' },
      },
    },
  },
})
let sql = open(':memory:')
try {
  let store = storage(sql, vocab, {
    derived: {
      'note.loud': {
        tag: 'text',
        expr: () => fn('upper', col('title', 'note')),
      },
    },
    backed: {
      event: {
        rows: select({
          cols: [as(lit(1), 'entity'), as(lit('Started'), 'title')],
        }),
      },
    },
  })
  store.tx((tx) =>
    tx.patch([{
      entity: { eid: 'a' },
      note: { title: 'Hello', data: { colors: ['blue'] } },
    }])
  )
  equal(store.read('.note.loud=HELLO')[0].note, {
    title: 'Hello',
    data: { colors: ['blue'] },
    loud: 'HELLO',
  })
  equal(columns(sql, 'note'), ['entity', 'title', 'data'])
  equal(store.worn('note', 'loud'), true)
  let event = store.read('.event')[0]
  equal(store.get([event.entity.eid])[0].event, { title: 'Started' })
  await throws(() =>
    store.tx((tx) =>
      tx.patch([
        { entity: { eid: event.entity.eid }, event: { title: 'Changed' } },
      ])
    ), 'computed')
} finally {
  sql.close()
}
```

### The driver

The root package does not open connections. It runs on `@yaks/sql`'s synchronous
`Driver`, which takes a statement as a node of `@yaks/sql`'s AST, renders it and
returns the rows. Every statement this package sends is built as a node.

`run` optionally executes writes without materializing rows. `tx` is for engines
such as a Durable Object that provide a transaction API instead of accepting
transaction SQL; it must support nesting. `arms` sets the compound-query group
size, defaulting to `@yaks/sql`'s conservative `ARMS`; the embedded driver uses
`STOCK`. Query values use bound parameters.

`@yaks/sqlite/db` exports `open(path)` and nothing of the embedded driver
itself, so a driver swap touches only this package. `open` creates a missing
directory and turns on foreign keys; a file also runs in WAL mode with
`synchronous = normal`, a 64 MiB WAL, a 64 MiB page cache, and a one-minute busy
timeout. A WAL that starts over is cut back to the commit that starts it, so
every later frame is appended: kept whole, it is written over in place, and
since a frame never fills a file page, each write reads the page it covers back
from the disk wherever memory pressure dropped it, on the committing thread. No
commit checkpoints: once a commit leaves the WAL at 64 MiB, a hook asks the
process's checkpoint thread (./checkpoint.ts), which runs a `PASSIVE` checkpoint
on a connection of its own, so the sync it waits for holds neither the
committing thread nor any other writer. When that moved the whole WAL, the
thread also makes the commit that starts it over, a rewrite of `user_version`
with its own value: that commit syncs the new header and cuts the log back, a
wait that otherwise falls to whichever server commits next. The thread holds no
process open; one that exits mid-checkpoint leaves the WAL for the next commit
past the mark to ask again. A checkpoint that fails (a full disk, a lost thread)
goes to `open`'s `report`, the console by default, and never to the commit that
asked: that commit has landed, and the next one past the mark asks again. The
busy timeout sleeps the thread that asked, so a graph's write asks the store's
`tx` with `wait: false`: a lock another connection holds refuses at once,
`retryable: true`, and @yaks/graph waits for that writer between tries, the same
minute, with the thread free. Closing a connection cancels its queued
checkpoints immediately and waits only for a checkpoint already running to close
its own handle. Close starts no checkpoint, so the next command appends to the
log it left. A copy of the file takes its `-wal` beside it, or reads its pages
inside one read transaction (`bin/copy-db`): a bare `.backup` starts over
whenever another connection commits, and on a busy file never ends. A new file
starts in incremental auto-vacuum mode, so the pages a delete frees can be given
back (`reclaim`, under Owed work). A file made before keeps its mode until a
`VACUUM`. `./db` takes its SQLite from the platform, through `#platform`:
`bun:sqlite` in [@yaks/bun](../bun/README.md) and `node:sqlite` in
[@yaks/node](../node/README.md), each an `Engine` (@yaks/sql/engine). Deno's own
`node:sqlite` cuts text at a NUL, so under Deno the engine is the FFI driver in
`./ffi`, which opens `DENO_SQLITE_PATH` when set, then the checkout pin in
`YAK_SQLITE_PATH`, then the system library; it goes when Deno stops running
yak.sh. No engine has a WAL hook: SQLite's automatic checkpoint is off, and a
commit that leaves the `-wal` file at its mark posts to the checkpoint thread.
The root adapter can instead receive any synchronous SQLite driver.

A file driver also has `watch`: every 5 ms it reads the file's `data_version`,
which moves when another connection commits, and calls back when it moved. A
look costs a few microseconds, and its timer holds no process open.
`Store.watch(comp, heard)` builds on it: on each call it reads the component
table's newest id, one seek, and calls `heard` only when it grew, which is a row
added since, as an entity's id is never reused. A store in memory has no
`watch`, since only its own connection writes it.

The embedded driver emits one `sql` span per statement while
[@yaks/trace](../trace/README.md) observes it or an enclosing graph operation.
Names contain the logical table and verb, such as `doc select` or
`entity
update`; transaction names omit savepoint identifiers, and pragma names
omit arguments and values. SQL text and bound values never enter the trace. A
successful span counts returned rows for reads and affected rows for writes,
including writes without `returning`. Each attempted statement also charges
`statements`, `rowsRead` and `rowsWritten` to its span and open ancestors;
failed statements count once without charging a stale affected-row count. These
inclusive metrics use the returned rows and native changes count, with no
additional SQL. SQL nests under the current phase, hook, rule, read or
transaction. No subscriber means no statement metadata, spans, clocks or counts
are allocated.

```ts
import { open } from '@yaks/sqlite/db'
import { insert } from '@yaks/sql'
import { record } from '@yaks/trace'
import { equal } from '@yaks/testing'

let sql = open(':memory:')
try {
  sql.query({ t: 'create table', name: 'note', cols: [{ name: 'title' }] })
  let captured = record(
    sql,
    () => sql.query(insert('note', { title: 'Hello' })),
  )
  equal(captured.spans[0].name, 'note insert')
  equal(captured.spans[0].counts, {
    rows: 1,
    statements: 1,
    rowsRead: 0,
    rowsWritten: 1,
  })
} finally {
  sql.close()
}
```

## Schema installation

`schema(vocab, reads?, file?)` builds statements for a fresh database. Set
`file` for a database other connections can write: archetype triggers keep a
table token so an unrelated peer commit need not reread its descriptors.
Single-owner stores observe their connection's writes without persistent tokens.
`retabled(driver, vocab, reads?)` keeps an identical document view and replaces
only a changed one, and installs or retires those triggers according to
`driver.file`. `standing(driver,
vocab)` reads existing tables;
`grown(vocab, standing)` builds missing-column statements, and
`refit(vocab, standing)` builds table-rebuild statements. `fit(driver, vocab)`
executes growth and rebuilds, returning errors for tables whose existing values
cannot fit. `Store.install()` also maintains indexes, metadata, and archetypes.
Drivers with `statistics` enabled keep planner statistics at installation:
`sampled` (a file's) permits bounded analysis; a full-analysis engine supplies a
`bytes` getter without a row scan. Installation analyzes nothing, since one
table's analysis holds the write lock while it reads that table: it writes the
tables owed an analysis into its receipt beside the schema fingerprint, and
`analyze(tables?)` works off up to that many, each in its own unit, answering
how many stay owed. A host calls it away from the request that installed (a
Durable Object, from its alarm); on a file, `work` does a table a window. A
table is owed when it held no rows at its last analysis and holds some now, when
a schema change leaves a populated table or index without statistics, and every
table holding rows is owed when stored bytes grow tenfold. Empty tables are
remembered; their bounded presence probes cost zero billed rows while they stay
empty. This measures byte growth, not row density. A store with existing
statistics adopts them once without reanalysis. Reads and writes do not refresh
statistics; a host calls `install()` at deployment. Optimize decides none of it:
empty tables retain no statistics row, and a table whose size it guesses wrong
from one page is named on every run and counted end to end.

```ts
import { open } from '@yaks/sqlite/db'
import { columns, storage } from '@yaks/sqlite'
import { loadVocab } from '@yaks/vocab'
import { equal, throws } from '@yaks/testing'

let sql = open(':memory:')
try {
  let first = loadVocab({
    $defs: {
      note: {
        component: true,
        type: 'object',
        properties: { title: { type: 'string' } },
      },
    },
  })
  let old = storage(sql, first)
  old.tx((tx) => tx.patch([{ entity: { eid: 'a' }, note: { title: 'Kept' } }]))
  let next = loadVocab({
    $defs: {
      note: {
        component: true,
        type: 'object',
        properties: {
          title: { type: 'string' },
          summary: { type: 'string', default: 'Empty' },
        },
      },
    },
  })
  let store = storage(sql, next)
  equal(store.grown().length, 1)
  store.install()
  equal(columns(sql, 'note'), ['entity', 'title', 'summary'])
  equal(store.get(['a'])[0].note, { title: 'Kept', summary: 'Empty' })
  equal(store.grown(), [])
  let constrained = loadVocab({
    $defs: {
      note: {
        component: true,
        type: 'object',
        properties: {
          title: { type: 'string', enum: ['Kept', 'Other'] },
          summary: { type: 'string', default: 'Empty' },
        },
      },
    },
  })
  let checked = storage(sql, constrained)
  checked.install()
  await throws(() =>
    checked.tx((tx) =>
      tx.patch([
        { entity: { eid: 'a' }, note: { title: 'Refused' } },
      ])
    ), 'CHECK')
  equal(checked.get(['a'])[0].note, { title: 'Kept', summary: 'Empty' })
} finally {
  sql.close()
}
```

### Following a composed schema

A host that writes a file brings it to everything the file needs as it opens:
the store's own statements and every statement beside them (blob storage,
migration control, a plugin's tables, the full-text indexes). Their **print** is
`printOf(store.print(), beside)`; `printFor(vocab, derived?, file?)` says what
`store.print()` would, for a host that composes its print before it binds a
store. `follow(driver, print, pass)` runs nothing where the file has recorded
the print (`printed(driver, print)`, a `server_meta` row `schema:<print>`), and
otherwise runs `pass` and records the print, unless `pass` answers false for
something it left undone. `add(driver, stmts)` is the pass for statements that
only add. `forget(driver, print)` makes the next opener run the pass again, for
a host whose file something that keeps no print may have changed; the store's
install receipt goes with it, so `install()` looks at the file again too.

A host whose vocabulary is the whole of what its file holds also gives `follow`
what the schema names, `follow(driver, print, pass, { vocab, beside })`. Before
the pass, the file then sheds what it holds beyond that (`shed`): a component
table that neither `vocab` nor a statement of `beside` makes, once it holds no
rows, and a column the statement making its table lacks, once no row holds a
value in it, with each index, trigger and view that names the column. A column
SQLite will not drop (a key, a unique column, one a check names) stands. The
pass makes such an index, trigger or view again where the schema still wants it.
A host that decided a column goes, whatever it holds, drops it the same way with
`unseat(driver, [[table, column]])`, and the next `install()` makes again what
went with it. A file that shed something forgets every other print it recorded,
so an opener of a vocabulary that still named it runs its pass again and adds it
back. A host whose vocabulary may shrink for a while and grow back, such as an
application whose older release is a rollback away, gives nothing, and its file
keeps everything.

A table that still holds rows is never dropped. It stands as it was, rows,
indexes and all; nothing the vocabulary declares reads it, and an entity that
wears it keeps the archetype that says so. Once a migration has moved or deleted
its rows, the next pass drops it: the first print the file follows after that,
or sooner where the host forgets the print it stands at. A column that still
holds a value stays the same way, and fitting keeps it through a rebuild.

A reader binds `lacking(driver, vocab)`: its `derived` reads a column the file
does not have yet as absent properties, and its `absent` names the component
tables the file does not have yet, which read as worn by no entity (@yaks/sql's
`absent` option).

Finding that out reads the whole of `sqlite_schema`, so a writer records it.
`survey(driver, vocab, derived?)` (`@yaks/sqlite/survey`) writes what a look at
the file finds (the lacking columns, absent tables, missing indexes and tables
the log does not follow) as the `server_meta` row `surveyed:<print>`, beside the
`pragma schema_version` it was taken at. `surveyed(driver, vocab,
derived?)`
reads it back while that version stands, and is undefined once anything has
changed the schema, so a reader and memory look at the file again until a writer
records the next survey.

## The storage layout

- `entity`: integer `id`, public `eid`, optional `num`, and
  [archetype](../archetype/README.md) pointer.
- `tombstone`: deletion records excluded from normal queries.
- One table per stored component, keyed by integer `entity`, made by the first
  write naming the component, and none for a computed one. References store
  integer target ids; ordinary references have foreign keys, while `keep`
  references can preserve historical ids. A component without properties is
  represented by the existence of its row.
- Indexes from vocabulary `unique`/`index` declarations. SQLite enforces unique
  constraints, including competing inserts.
- `doc_value`: a read view when the vocabulary declares `doc`.
- `server_meta`: database metadata, separate from graph entities, among it
  `tables`, the component tables the file holds.
- `entity_series` and triggers: each series' human-number high-water mark, by
  its letter.
- `entity_written` and triggers, in a file: which entity each write named, in
  commit order, for the other connections' memory (under Read). An install that
  rebuilds a table raises its triggers again.

Required properties become NOT NULL, enums become CHECK constraints, and
declared defaults fill omitted values. A `{ "now": true }` default uses the
current time for new writes. Added columns preserve literal defaults and CHECK
constraints; time defaults do not backdate existing rows. Declared partial
unique indexes apply only where their `present` properties have values.

<a id="the-batch-as-a-world-the-overlay"></a>

### Querying pending changes with an overlay

An **overlay** represents pending patches as common table expressions in one SQL
statement. `overlay(driver, vocab, bundles, covers)` lets rules read the state
those patches would produce. It returns common table expressions in `with`, a
component source-name resolver `at`, removed-row information `gone`, covered
component names in `covers`, and eid-to-integer mappings in `ids`. Bound
parameters are carried by the common table expression nodes.

Each affected component gets a common table expression combining untouched
committed rows with merged pending rows. Component removals and deleted entities
are excluded. New entities receive temporary negative integer ids so references
within the pending changes can join correctly. The common table expression
exists only for its SQL statement; it creates no database object.

The `gone` data lets rules distinguish a component removed by this write from
one that never existed. `rules.ts` implements the `-comp` deletion clause
through an SQL extension. Against committed data without an overlay, that clause
is false.

The overlay avoids temporary tables, which Durable Object SQLite rejects and
which could redirect unqualified writes while present. It reads the committed
table directly and materializes only affected data. Pass the component names the
rules inspect; untouched components need no overlay. Dialect hooks including
`table`, `source`, and `refEqAt` keep references and correlated subqueries on
the same pending state. This package does not provide a browser cache
implementation.

```ts
import { open } from '@yaks/sqlite/db'
import { matched, overlay, storage } from '@yaks/sqlite'
import { match } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { docDoc } from '@yaks/doc'
import { equal } from '@yaks/testing'

let sql = open(':memory:')
try {
  let vocab = loadVocab(docDoc)
  let store = storage(sql, vocab)
  store.tx((tx) =>
    tx.patch([{ entity: { eid: 'a' }, doc: { title: 'Before' } }])
  )
  let bundles = [{ entity: { eid: 'a' }, doc: { title: 'After' } }]
  let over = overlay(sql, vocab, bundles, ['doc'])
  let hits = matched(
    sql,
    match('.doc.title=After'),
    vocab,
    {},
    { at: over.at },
    over.with,
  )
  equal(hits.map((b) => b.entities), [['a']])
  equal(
    store.tx((tx) =>
      tx.bindings([match('.doc.title=After')], bundles, ['doc'])
    )[0],
    hits,
  )
  equal(store.read('.doc.title=After'), [])
} finally {
  sql.close()
}
```

### The store's own key/value

`meta(driver)` reads, writes, and clears server_meta. These values have no
entity identity and do not appear in bundles or graph queries.

```ts
import { open } from '@yaks/sqlite/db'
import { EPOCH, epoch, epochAt, META, meta } from '@yaks/sqlite'
import type { Column } from '@yaks/sql'
import { equal } from '@yaks/testing'
let sql = open(':memory:'), m = meta(sql)
try {
  equal(epochAt(sql), undefined)
  let key: Column = { name: 'k', type: 'text', pk: true }
  let value: Column = { name: 'v', type: 'text', notNull: true }
  sql.query({ t: 'create table', name: META, cols: [key, value] })
  m.set('sweep', '42')
  equal(m.get('sweep'), '42')
  m.del('sweep')
  equal(m.get('sweep'), undefined)
  equal(epoch(sql), m.get(EPOCH))
  equal(epoch(sql), epochAt(sql))
} finally {
  sql.close()
}
```

`install()` initializes the epoch. A missing epoch means an existing client
cursor cannot be validated against this store. `META` exports the table name
`server_meta`, which avoids conflict with a component named `meta`. Installation
can reuse an existing table with the expected shape.

Whole-entity reads bind identity sets through `json_each(?)`, requiring SQLite
JSON support. The selected ids are fixed before components are gathered, so a
concurrent writer cannot change window membership partway through the read.

### The plugins a store requires

A **requirement** is a plugin a store's data needs: one that shaped how its rows
are written, so a host without it would read or write them wrongly
([@yaks/host](../host/README.md#required-plugins)). `requires(driver, plugins)`
records each as the `server_meta` row `required:<plugin>`, and
`requirements(driver)` reads them back in one read.

```ts
import { open } from '@yaks/sqlite/db'
import { META, requirements, requires } from '@yaks/sqlite'
import { equal } from '@yaks/testing'
let sql = open(':memory:')
try {
  equal(requirements(sql), [])
  sql.query({
    t: 'create table',
    name: META,
    cols: [{ name: 'k', type: 'text', pk: true }, { name: 'v', type: 'text' }],
  })
  requires(sql, ['@yaks/blob'])
  equal(requirements(sql), ['@yaks/blob'])
} finally {
  sql.close()
}
```

A plugin removed from a store on purpose drops its requirement with one
statement:

```sh
sqlite3 ~/.yak/yak.db "delete from server_meta where k = 'required:@yaks/journal'"
```

### Archetype reads

Every file keeps each entity's component-set pointer (`entity.archetype`) and
the descriptors it names, whatever its vocabulary declares, and installation
classifies the rows a file already held. Load `archetypeDoc` and install the
`archetypes()` graph plugin from `@yaks/archetype` for a store to show them:
`entity.archetype` on what it reads, descriptors as entities, and presence and
kind queries expose their descriptors. Without them the pointer and its
descriptors are the store's own bookkeeping. Planning still uses the catalog. A
**catalog** is a lazy snapshot that maps matching archetypes to their integer
ids. Presence and kind queries load a catalog; value-only queries do not. A page
driven from its own component's table screens other components by the catalog
only while it is held in memory, and probes their tables per row otherwise.
Applications using `catalog(driver)` to compile their own queries must compile
and execute within one read transaction, as this package's read path does.

Whole-entity reads group entities by the component tables their archetype
identifies and query only owners with each component. `get` uses this
information even for single entities. Readers ignore tables outside their
vocabulary without changing the descriptor. Only table sets are cached, allowing
rollback, other writers, and schema changes to remain visible.

No read asks a table whether it holds an entity. A whole read that meets an
entity with no archetype has a broken row before it, and throws `Unpointed`; the
store tells its `report`, classifies the entity from the rows it holds, the one
place tables are asked, and reads again.

Every `Store.tx(body)` maintains archetype pointers for patches, removals, and
revivals made through its `Tx`. The connection's **ledger** (`ledger(driver)`)
hears each component row that came or went since an entity's pointer was
written, and follows savepoints and rollbacks; `owed()` names the entities still
needing classification when the callback finishes, and `held(eid, pointed)` says
what one holds: its pointer's tables, amended by the rows that moved. Within the
transaction, `Tx.get` and a removal go by that, and the settlement classifies
what is owed from it, so none of them asks a table. `Tx.read` overlays those
pending table sets on the catalog without writing an intermediate archetype.

A raw SQL writer, past the store, must call `reclassify(driver, eids)` inside
its transaction after changing component rows: whole reads, presence filters and
deletes all go by the pointer. It returns changed pointers and new descriptors
as bundles that the application can broadcast; descriptor entities and unknown
ids are ignored. `drift(driver)` is the audit (`archetype_check`): it reads
every owner's presence and counts the pointers that disagree, writing nothing;
`mend(driver)` classifies every one it finds again, a few thousand to a unit. An
incomplete catalog reports `Unpointed`; a store repairs it before planning
again.

The same diagnostic sequence is exercised by `inspect_test.ts`; installation and
repair are outside its measured assertions.

```ts ignore
import { open } from '@yaks/sqlite/db'
import {
  drift,
  identity,
  inspect,
  mend,
  reclassify,
  storage,
} from '@yaks/sqlite'
import { archetypeDoc } from '@yaks/archetype'
import { docDoc } from '@yaks/doc'
import { loadVocab } from '@yaks/vocab'
import { by, lit } from '@yaks/sql'
import { equal } from '@yaks/testing'

let sql = open(':memory:')
try {
  // Inspection needs exact component populations before its first report.
  let store = storage(sql, loadVocab([archetypeDoc, docDoc]), {
    counts: 'eager',
  })
  store.tx((tx) => tx.patch([{ entity: { eid: 'a' }, doc: { title: 'A' } }]))
  equal(drift(sql).drifted, 0)
  equal(identity(sql, 'a').tables, ['doc'])
  equal(inspect(sql).shown.find((t) => t.name == 'doc')?.rows, 1)
  sql.query({
    t: 'update',
    table: 'entity',
    set: { archetype: lit(null) },
    where: by({ eid: 'a' }),
  })
  equal(drift(sql).sample, ['a'])
  equal(mend(sql), 1)
  store.tx(() => {
    sql.query({ t: 'delete', from: 'doc' })
    reclassify(sql, ['a'])
  })
  equal(drift(sql).drifted, 0)
  equal(store.read('.doc'), [])
} finally {
  sql.close()
}
```

### Exact global counts

A **population** is the number of live entities wearing one archetype. The
adapter keeps populations in `_yaks_population`, with `_yaks_membership` mapping
component names to the archetypes live entities have worn. Entity archetype and
tombstone triggers update populations in the same transaction as the owner; an
archetype's membership rows come with its first wearer and stay when its last
one leaves, its population then 0. Updating an ordinary property without
changing its archetype does not write either metadata table.

The first unscoped global aggregate seeds populations by reading existing
entities once, inside a transaction with its triggers. A rollback leaves neither
behind. Stores that never ask for a global count incur no population upkeep;
once activated, later openers keep persisted populations and triggers without
recounting owners. This lazy activation is the default on both local and metered
hosts. A caller that will count immediately can request `counts: 'eager'` to
seed during installation instead. A local writer serving read-only readers can
use that eager option so those readers find persisted populations without
migrating on a read.

Unfiltered `.count`, `.component&.count` and `.tally=entity.archetype` read
these metadata tables rather than scanning component or entity tables. Component
counts seek only the archetypes containing that component; tally work scales
with the number of archetypes, not the number of entities. The contracts in
`population_test.ts` check the live counts, rollback and reopen behavior with
private fixtures; this example includes opening and installing the whole store.

```ts ignore
import { equal } from '@yaks/testing'
import { archetypeDoc, archetypes } from '@yaks/archetype'
import { graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { open } from '@yaks/sqlite/db'
import { storage } from '@yaks/sqlite'

let sql = open(':memory:')
try {
  let vocab = loadVocab([archetypeDoc, {
    $defs: {
      entity: { component: true, type: 'object' },
      note: { component: true, type: 'object' },
    },
  }])
  let store = storage(sql, vocab)
  let g = graph({ storage: store, vocab, plugins: [archetypes()] })
  g.apply([{ entity: { eid: 'one' }, note: {} }])
  equal(store.rows('.note&.count'), [{ value: '', n: 1 }])
} finally {
  sql.close()
}
```

Filtered counts, derived components, custom backings and permission-scoped
counts retain their ordinary query plans: their predicates inherently need to
visit candidates. A global population cannot answer a caller-specific count
without bypassing its permissions. Pending unclassified writes also use ordinary
queries, so transactional reads never substitute a committed intermediate count.

### Diagnostic tools

`inspect(driver, limit?, preferred?)` lists tables and indexes without scanning
component rows. Component `rows` are exact live-owner counts from populations;
infrastructure `rows` are `null` (unknown), never an implicit table count;
`identity(driver, eid)` reports the archetype table set and tombstoning. Both
cap inspection at 160 tables. The tools declared by `sqliteDoc` check foreign
keys, SQLite integrity, and archetype pointers;
`runs({ storage: storage(sql, vocab) }, { sample })` implements them on the
application's database. They read all of it, so a file is checked in a Worker
over a read-only connection of its own (./check_worker.ts), without blocking the
caller's thread. Each process keeps at most one idle check thread for reuse;
concurrent checks use separate threads so stopping one does not stop another. A
database in memory is checked where it is. The checks report findings without
repairing data.

```ts
import { open } from '@yaks/sqlite/db'
import { storage } from '@yaks/sqlite'
import { sqliteDoc } from '@yaks/sqlite/vocab'
import { runs } from '@yaks/sqlite/tools'
import { type Bundle, graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

let sql = open(':memory:')
try {
  let vocab = loadVocab(sqliteDoc)
  let g = graph({ vocab, storage: storage(sql, vocab) })
  await g.install()
  let checks = runs({ storage: storage(sql, vocab) }, { sample: 3 })
  let call = { entity: { eid: 'check' }, call: { args: {} } }
  let [clean] = await checks.storage_check(call, g) as Bundle[]
  equal(clean.finding, undefined)
  let [pointers] = await checks.archetype_check(call, g) as Bundle[]
  equal(pointers.finding, undefined)
} finally {
  sql.close()
}
```

### Human numbering by series

[Human numbering](../id/README.md) is opt-in. A table of letters, component →
letter (`{ number: { doc: 'D' } }`), numbers by series, and `{ number: true }`
takes the table from the prefixes the vocabulary declares (@yaks/id
`prefixes(vocab)`). An entity is numbered once, on the write that first gives it
a component in the table, and holds `entity{prefix, num}`, so `D-1` and `M-1`
are two entities. With two such components, the kind the vocabulary names picks
the series (@yaks/id `seriesOf`). An entity given none is unnumbered and shows
its short handle. Omitting `number` or setting it to false leaves new entities
unnumbered. `@yaks/ram` accepts the same option.

Each series keeps its last number in `entity_series`, raised by insert/update
triggers, and the next is the one after it, stepping over a number an entity
already holds in the series. A spine made keeping `num` unique on its own is
moved by `respine(driver)` without moving a row: the column keeping the old
constraint is renamed `retired_num` and emptied, and a new `num` takes its
numbers, so no reference to an entity is checked again. Only the numbered rows
are written, and each trigger that stood on the spine is raised again.

A number given out before can stay the name of what it named once that entity is
numbered again (@yaks/alias). `names`, `(prefix, num) => eid`, says where the
entity keeping such a name lives (`aliasEid(format(prefix, num))`), and a series
steps over a number kept so while the name stands. Clearing a number does not
recycle it. A patch stating `entity{prefix, num}` gives its entity that id, born
or not, or none for `num: null`; a `num` stated alone keeps the entity's prefix;
an id another entity holds, a tombstone's included, is refused, since it is that
entity's address (@yaks/graph `renumbering`).

```ts
import { open } from '@yaks/sqlite/db'
import { storage } from '@yaks/sqlite'
import { idDoc } from '@yaks/id/vocab'
import { spineDoc } from '@yaks/kernel/vocab'
import { docDoc } from '@yaks/doc'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

let sql = open(':memory:')
try {
  let vocab = loadVocab([spineDoc, idDoc, docDoc, {
    $defs: {
      entry: { component: true, type: 'object', properties: {} },
    },
  }])
  let store = storage(sql, vocab, { number: { doc: 'D', entry: 'E' } })
  let ids = (...eids: string[]) =>
    store.get(eids).map(({ entity: e }) => e.num && `${e.prefix}-${e.num}`)
  store.tx((tx) =>
    tx.patch([
      { entity: { eid: 'a', prefix: 'D', num: 40 }, doc: { title: 'Stated' } },
      { entity: { eid: 'b' }, entry: {} },
      { entity: { eid: 'c' }, doc: { title: 'Allocated' } },
    ])
  )
  equal(ids('a', 'b', 'c'), ['D-40', 'E-1', 'D-41'])
  store.tx((tx) =>
    tx.patch([{ entity: { eid: 'a', num: null } }, {
      entity: { eid: 'c', num: 7 },
    }])
  )
  equal(ids('a', 'c'), [undefined, 'D-7'])
} finally {
  sql.close()
}
```

## Owed work

On a file, work whose cost grows with rows is written down rather than done
while the schema pass holds the write lock (`@yaks/sqlite/owe`):

- `build(driver, stmts)` runs statements as `erect` does but owes each new index
  over a table of `BIG` (10,000) rows or more: one window, the index's build.
- `filler(driver)` is the @yaks/fts `Filler` that fills a text index over more
  than `FILL` (500) rows that many a window.
- `reshape(driver, comp, refitting, after)` takes on a refit (./ddl.ts) of a
  table of `BIG` rows or more: the table is built beside it as
  `_yaks_refit_<comp>`, `COPY` (20,000) rows a window, with triggers carrying
  each write behind the cursor across; once every row is there one window swaps
  the names and raises `after` (the indexes and triggers the composed schema
  puts on the table) on the new one, owing each big index. The old rows wait as
  `_yaks_old_<comp>` and are deleted `CLEAR` (10,000) a window.
  `install(beside)` on the store passes the rest of the composed schema for
  `after`, and a pass that no longer needs a rebuild gives it up (`forgo`).
  `_yaks_` names no component table.

`BIG`, `FILL`, `COPY`, `CLEAR`, `SLACK` and `RECLAIM` are one value, `SIZES`,
which `build`, `filler`, `reshape`, `work` and the store's `sizes` option take
in their place, so a test shrinks them to a few rows instead of building
thousands.

Owed work sits in `server_meta` as `owed:<kind>:<name>`, its statements as data,
so any process can finish it. `work(driver, now?, daily?, sizes?, chores?)` does
one window of the first that is due (indexes, then fills, then refits, then
clearing); a window that throws is kept with its error and tried again an hour
later. A window of any kind refused the write lock is not at fault: it returns
that error, unmarked, and `tend` asks again for up to a minute without holding
its thread, then reports it and leaves it until its next look, a minute on.

With none due, a window does the first **chore** (`Chore`, `{name, run}`) in
`chores` that finds work: work the rows owe rather than the schema, found in
them each time, such as the pieces of a long text's substring index (@yaks/fts
`pieces`). `run` takes one window in one unit and answers whether it found any.
One that throws waits an hour, kept in `server_meta` as `chore:<name>`.

With no chore to do, a window analyzes the first table the receipt owes
(`analyze`); one that throws waits an hour, kept in `server_meta` as `analyze`.

With nothing owed or to analyze, `work` **reclaims**: on a file in incremental
mode whose free pages pass `SLACK` (16,384, 64 MiB of 4 KiB pages), one window
gives back up to `RECLAIM` (1,000) of the rest with
`pragma incremental_vacuum(n)`, and the next checkpoint shortens the file. So a
bulk delete, such as the daily expiration's, gives its space back within
minutes, without a `VACUUM`. A window that throws waits an hour, kept in
`server_meta` as `reclaim`.

With nothing owed or to reclaim, `work` does the first **upkeep** (`Daily`,
`{name, run}`) in `daily` that is due: each runs in one unit once a day, and one
that throws is tried again an hour later; `server_meta` keeps when each is next
due as `daily:<name>`. `statistics` is one: it owes the analyses the tables
lack, and is due again as soon as an owed index or a rebuilt table is in place.
Opening a file whose print is recorded does neither.

When the vocabulary retires a word, the install classifies the entities whose
archetype named it, up to `STRAYS` (128) of them. More are left pointing where
they did, which reads the same, and `tend` classifies them `STRAYS` a window
(`restray`).

`tend(driver, {signal, daily?, chores?})` works windows and the statistics, with
the host's `daily` and `chores` beside them, until the signal aborts; on yak.sh
the process serving the effects role runs it under the `@yaks/sqlite/schema`
lease, with a daily @yaks/fts `heal` that refills a drifted text index in
windows, and @yaks/fts `pieces` as a chore. A database in memory owes nothing.

## Grouped imports

Stop the source writer and leave the source unchanged across restarts. Give the
destination graph `importDoc` from `@yaks/sqlite/import`. A CLI host can pass
`docs: [importDoc]` and call `importGroups` in the `start` option of `compose`.
A failing startup closes the host before it can serve requests.

`importGroups(graph, path, { name, table, key, before, map, count })` opens the
source read-only. Reserve `derivedEid(name)` for this import. The optional
`before(source)` supplies shared records once. Each `map(source, row)` returns
one batch of trusted graph patches for a parent row, ordered by its unique,
non-null `key`. Preserve timestamps with `$at`. Read indexed children with
`source.rows(table, match)`. For an unindexed table,
`source.group(table, column, value)` keeps the whole table in memory, grouped by
that column.

Each batch commits with `import_progress{source, groups}`. Restarting skips
committed groups. Completion replaces the checkpoint with
`imported{source, counts}`, including the parent row count and any additional
tables named in `count`. Subsequent starts skip the source file entirely. A
missing source or table is allowed on first use. A partial import still needs
its source.

## Preannounced migrations

A **migration control** (`MigrationControl`) coordinates an application
migration through one `_yaks_migration` table. A **generation** is the integer
incremented with each committed announcement. A **migration watch**
(`MigrationWatch`) polls a migration control and calls its callback once when
the generation changes, pending or failed work appears, or polling fails.

A writer adds the control table with the rest of its composed schema
(`migrationSchema()`, `follow()`). Applications bind `migrations(driver)` and
call `ready()` before opening their graph; binding never creates a table.
`run(name, change)` commits an announcement, waits without holding a write
transaction, then commits a synchronous migration and its completion record
together. `announce`, `apply`, and `fail` expose the stages separately.

This example uses a zero grace period and an explicit watch check because it
controls both sides, so it announces and applies where `run()` would also wait
out the grace. Cooperating applications use the same maximum polling interval:
`run()` defaults to one second plus a 100 ms margin, and `watchMigrations()`
defaults to one second. `watchMigrations(control, changed, intervalMs, clock)`
polls on the @yaks/fp `Clock` it is given, the runtime's by default.

```ts
import { open } from '@yaks/sqlite/db'
import { add, columns, migrations, migrationSchema } from '@yaks/sqlite'
import { equal, throws } from '@yaks/testing'

let app = open(':memory:')
add(app, migrationSchema())
let control = migrations(app)
try {
  equal(control.ready(), 0)
  let claim = control.announce('add-note', 0)
  await throws(() => control.ready(), 'pending')
  control.apply(claim, (db) =>
    db.query({
      t: 'create table',
      name: 'note',
      cols: [{ name: 'title', type: 'text' }],
    }))
  equal(control.ready(), claim.generation)
  equal(columns(app, 'note'), ['title'])
} finally {
  app.close()
}
```

A watch tells the application that a migration has been announced or finished:

```ts
import { open } from '@yaks/sqlite/db'
import { add, migrations, migrationSchema, watchMigrations } from '@yaks/sqlite'
import { equal } from '@yaks/testing'

let app = open(':memory:')
add(app, migrationSchema())
let control = migrations(app)
let notices: Error[] = []
let watch = watchMigrations(control, (reason) => notices.push(reason))
try {
  let claim = control.announce('add-note', 0)
  watch.check()
  equal(notices.length, 1)
  control.apply(claim, () => {})
  watch.check()
  equal(notices.length, 1)
} finally {
  watch.stop()
  app.close()
}
```

A callback that throws is recorded as failed, and the control refuses to be
ready until someone has inspected the work and acknowledged it:

```ts
import { open } from '@yaks/sqlite/db'
import { add, migrations, migrationSchema } from '@yaks/sqlite'
import { equal, throws } from '@yaks/testing'

let app = open(':memory:')
add(app, migrationSchema())
let control = migrations(app)
try {
  let failed = control.announce('abort', 0)
  await throws(() =>
    control.apply(failed, () => {
      throw new Error('abort')
    }), 'abort')
  equal(control.read()?.state, 'failed')
  // After inspecting and repairing failed or abandoned work:
  control.acknowledge(failed.generation)
  equal(control.ready(), failed.generation)
} finally {
  app.close()
}
```

The single row retains a generation, migration name, pending/applied/failed
state, announcement/deadline timestamps, and completion/error information. It is
not a migration history or a replacement for application migration markers.
Concurrent announcements serialize through `BEGIN IMMEDIATE`; a pending or
failed migration cannot be silently replaced. A failed callback rolls back its
DDL/data changes, then records failure separately. A crash may leave `pending`;
it requires operator investigation. `acknowledge(generation)` explicitly
releases a failed or abandoned announcement **after** repair/inspection; it does
not undo changes or determine whether replay is safe. All migration callbacks
must be synchronous and must not start external side effects or manage their own
transactions.

This is best-effort cooperation, not a corruption-prevention guarantee. A
suspended process, delayed timer, or long-running callback can outlast the grace
period. There are no peer acknowledgments. SQLite serializes write transactions,
but that does not establish application-level schema compatibility. Stop peers
explicitly for migrations that require guaranteed quiescence. A crash between
rollback and recording failure can also leave a pending announcement.

Deploy this protocol to all participating writers before depending on it.
Unaware clients, raw SQL, and migrations outside this API do not participate.
The control table must be initialized during that rollout. On a fresh open,
`ready()` cannot determine whether older application code understands a
migration that already completed; version compatibility still belongs to the
application. Data-only transformations are announced just like DDL when
performed via this API.

## History

A store opened with `history` (`storage(driver, vocab, { history })`) keeps
every version of every component row. Its live tables are exactly the ones a
store without history has. Beside each one, `<comp>$versions` holds its
versions, each the span of transactions it was true for, `[$from, $to)`: the
open one (`$to = 0`) is a copy of the live row, and a write closes it and opens
the next. It is made with the live table, by the first write that names the
component, so a word nobody has written has neither; an install drops an empty
one standing beside no live table, except in a file other processes write. The
table beside keeps the live table's column types and its vocabulary indexes,
none of them unique. Current reads, their plans and every trigger on a live
table are unchanged. A component declared `journal: false` keeps no versions on
main, and the tombstones always do. A store that begins to keep history takes
its live rows as their first versions, open from no transaction: in its install,
or, opened `paced`, a page of entities at a time through `maintain()`, for a
host whose writes are bounded by the minute (a Durable Object). History is kept
from the beginning on, so a row a write changed before its page was taken keeps
only what that write made. Until the last page the store makes no branch
(`Unseeded`; `seeding(driver)` says whether pages are owed).

A store whose past was recorded another way writes it as versions before it
opens with `history`: `beginVersions` makes the tables, and `chronicle` replaces
one entity's versions with the past it is given, ending in its live rows. A live
row that differs from what that past ends in opens at a new transaction.

The store does not mint transaction ids. `History` is two statements its history
plugin hands it (@yaks/journal's `history(options)`): `clock` takes the id of
the transaction a unit's versions name, run by the unit's first versioned write,
and `tip` reads the newest. So a unit writing only exempt components takes none.

The store lends its versions as data, `statements.versions.of(asked)`
(./lent.ts): each says its entity, component and value, and the transactions
`from` and `to` it held it between, `to` being 0 while it still does. They are
asked for by entity, by component, by the transactions they stood in, or by a
text they hold. A history plugin reads values there rather than from the tables.

A **mode** reads the past or a branch, through a driver of its own:
`moded(driver, vocab, { history }, mode)` with `{ at }`, main as of a
transaction, which refuses every write; or a branch from
`branch(driver, history)`, main as of its fork under the branch's own rows,
whose writes go to `<comp>$versions` rows of that branch and never reach main.
Each statement the mode's driver runs is given, for each component table it
names, a common table expression of that name holding the mode's rows, which
stands in front of the table everywhere in the statement. Nothing is made in the
database, so a mode needs no temporary object (a Durable Object refuses them)
and reads over any connection, the one its main store writes through included.
Binding the same driver to another mode answers the same store, reading the new
one, and a mode's store installs nothing: its schema is its main store's. Each
relation is one select over one table, which SQLite folds into any read that
names it; a compound one it would materialize whole for a left join. A branch's
exempt components are the exception, a compound of its rows and the live ones.
What an entity holds now is its archetype pointer's to say. The historical
archetype index (`$archetype$versions`) says what it lost: on main, a row for
each component removed from an entity, dated by its latest removal. A mode reads
the components the pointer names and those lost since, with the branch's own
rows overlaid, and each one's versions say whether it stood then. It asks no
other component's relation. A write that adds or edits a component on main
writes nothing there. Installation repairs a missing index from the versions
already held. Text search reads the live text. An entity's spine is not
versioned: one minted after the transaction a mode reads reads as an empty
identity.

A store with history has `branches` (./branches.ts): `make()` writes a row of
the branch table and copies nothing, `list()` answers active branches,
`list(true)` answers trash, `drop(id)` trashes the branch while keeping all its
versions, `restore(id)` returns it from trash, and `changes(id)` answers what
the branch changed since its fork: each entity's component it holds a row of, as
main held it at the fork, as the branch holds it, and as main holds it now, read
as any read is, so @yaks/journal can merge them. A component declared
`journal: false` is left out, since main keeps no value of it at the fork. An
entity a branch makes has a spine on main, pointed at the archetype of nothing,
since on main it holds nothing; `make()` makes sure main keeps that archetype.
Reading and writing on a branch is its host's: @yaks/cli composes a host on each
branch a call names, so every plugin binds to the branch's connection
(@yaks/graph `GraphBranches`). [history_test.ts](./history_test.ts) shows each.

## Limits

Graph admission, preconditions, plugins, and deletion decisions belong to
[@yaks/graph](../graph/README.md). Query parsing and SQL compilation belong to
[@yaks/query](../query/README.md) and [@yaks/sql](../sql/README.md). Full-text
indexes belong to [@yaks/fts](../fts/README.md); pass its extension in
`base.extend`. The root adapter accepts synchronous drivers; only `./db` and
`./read-db` open the platform's SQLite. Whole-entity reads require SQLite JSON
support.

## License

Apache-2.0

## Statement capability

`storage(driver, vocab).statements` is the adapter's stable
[statement capability](../sql/README.md#statement-capability).
`statements(driver)` binds the same capability for an index without a graph
store. Both participate in the driver's current transaction; `atomic` uses the
same nested units as graph writes. Transaction-control statements are refused at
this door. The adapter loads its named vector facility, never a path supplied by
a plugin.

`await sql.atomic(body)` retries a busy file before entering `body`, with its
busy timeout disabled for that entry. The wait uses timers; the body and an
uncertain commit are never retried. Complete external work before entering it.

```ts
import { open } from '@yaks/sqlite/db'
import { statements } from '@yaks/sqlite'
import { equal, throws } from '@yaks/testing'

let driver = open(':memory:')
try {
  let sql = statements(driver)
  equal(statements(driver), sql)
  equal(sql.ownership, 'exclusive')
  await throws(() => sql.query({ t: 'begin' }), 'storage owns transactions')
} finally {
  driver.close()
}
```

The repository's unpublished [testing.ts](./testing.ts) offers
`preparedStore(vocab, options?)`: a disposable store made from a **schema
snapshot**, the empty database after that vocabulary's schema was installed.
`snapshot(vocab, options?, extra?)` keeps that snapshot once per fitting
revision, rendered vocabulary schema, and auxiliary statements; `extra` lets a
host include its own tables, indexes, triggers, and fixed schema metadata.
`textual()` gives an engine stand-in the same preparation. Each store restores a
private SQLite buffer, mints its own epoch, and enforces foreign keys; writes
and rollbacks stay in that store, and closing it releases its native buffer.
Kernel fixtures use snapshots of the app, directory, or git vocabulary,
including their search, embedding, journal, and write-log schema. Production
opens and installs keep their existing behavior.

The store also offers `checks`, bound diagnostics used by `@yaks/sqlite/tools`,
and `migrations`, its cooperative migration control. Hosts lend only the
migration monitor to portable plugins; operators use the adapter's migration
control with a dedicated connection.

## Cache budgets

`@yaks/sqlite/service` maintains rebuildable database caches without unlinking
an inode another process may still use. Configure its `caches` option with
absolute database paths, byte budgets, and each rebuildable table's file-URL
column:

```json
{
  "use": "@yaks/sqlite",
  "with": {
    "caches": {
      "/home/me/.cache/deno/v8_code_cache_v2": {
        "most": 2000000000,
        "tables": { "codecache": "specifier" }
      },
      "/home/me/.cache/deno/dep_analysis_cache_v2": {
        "most": 1000000000,
        "tables": { "moduleinfocache": "specifier" }
      }
    }
  }
}
```

Every hour (or `every` milliseconds), a cache over budget loses entries whose
local source files are gone, then runs `VACUUM` and a truncating WAL checkpoint.
If it remains over budget, its declared rebuildable tables are cleared and
compacted. Other tables, including version metadata, remain intact. A missing
cache stays absent. Processes with open connections continue using the same
file. Failures reach the host's telemetry and are retried on the next pass.

A cache is opened through the SQLite built into Deno (`node:sqlite`), never the
package's own library. Deno keeps its caches open in the trimming process, and
POSIX locks belong to the process: a second SQLite closing the same file would
drop the locks Deno's copy holds and could corrupt the cache.

`@yaks/sqlite/cache` exposes `trim(path, cache)` for a single pass, `held(path)`
for its database and WAL bytes, and `prune(driver, tables, gone?)` for deleting
missing sources through an existing connection.

### Trash

Every storage transaction retains before-images when it removes entities,
components or property values, including direct `tx.remove()` calls. The
`_yaks_trash` table keeps these independently of the optional journal. Its
reference to the identity prevents orphan collection from erasing recoverable
rows. The snapshots use the graph's JSON wire format, including binary values.

A text the store keeps under an address (@yaks/blob's `store: "blob"`) is saved
as that address, in the snapshot's `$text`: `{"content.body": "<sha>"}`. Reading
trash puts the text back, and a text that can't be found fails the read. So
whatever deletes from the blob table either counts the addresses trash names as
holders (`store.retained(values)` finds them) or first puts those texts in an
archive the store reads (its `kept` option, @yaks/blob `packedText`). A whole
snapshot can go there too, leaving `{"$kept": "<sha>"}` in its row.

In a store with [history](#history), clearing or deleting also closes a version
holding the same value. The snapshot then leaves the value out and names the
transaction that closed the version: `{"$versions": {"doc": 412}}`. Reading
trash takes it from there. References stay in the snapshot, by eid. Purging
trash leaves the version; purging history first puts the values back in the
snapshots that name it.

#### Archive

A component declaring `archive: true` (@yaks/blob's keyword) sends its deleted
rows out of the database. `archiving(o, {signal})` from `@yaks/sqlite/archive`
takes the saved rows in the order they were written and puts each, with the
texts it names, in a gzipped pack in the host's byte store. It reads the pack
back before it changes the database. One transaction then leaves a stub in the
row's place and deletes each packed text that no live row names from the blob
table. `archive(o)` is one step of it.

A text named while its pack is written stays. The log of written entities tells
of rows on main, versions included, and a branch's rows are looked up
themselves.

Trash, restore, `history` and undo read a packed text as they read any other. A
`_change` queried from a journal that records values shows the text's address
instead, because SQL cannot open a pack. A pack that is missing fails the read.

A confirmed purge unlists what it erases in its own transaction. The archiver's
next look rewrites the pack without it and removes the old object. A backup that
already copied that object keeps its copy.

`aging(o, {signal})` from `@yaks/sqlite/archive-live` moves text that live rows
still name. It walks the rows its `query` matches from the oldest to those
`days` old, and packs each text that no other row names. The rows keep their ids
and addresses, so a connection with the packed reader answers the same text.
Texts under 512 characters stay. So does text on a row added later with a date
the walk has already passed. `age(o)` is one step of it.

#### Erasing old values

`erase(o, eids, fields, mark, clear)` from `@yaks/sqlite/erase` takes named
fields of these entities out of every copy the file keeps, in one transaction,
and leaves the rest of each row. `clear` writes the live rows. The versions,
saved deletions and any `Keeper` lent as `also`, such as a journal, are emptied
beside them, and `mark` says what a saved deletion carries in the values' place.
`eraseTrash(o, {before, goes, fields, mark})` does the same for entities already
deleted. With `check` it only counts.

An erased address goes into `blob_loose`. `sweep(driver, holders, {also})` then
lets go of each text there that no row, version, branch, saved deletion or
keeper names, and `repack` rewrites the packs without them. This can't be
undone, except from a backup.

An erased reference to a whole file is written down there too, by the file's
address. `eraseFiles(o, {file, holders, tx, remove, …})` from
`@yaks/sqlite/erase-files` deletes each such file nothing names any longer: its
bytes, and its address in its own row, versions and saved deletions. Run it
before `sweep`, which empties the list.

`store.trash(eids, {after, id, limit})` reads complete retained transactions as
`{id, at, bundles}`; `restoreTrash(graph, entry, options)` from
`@yaks/graph/trash` restores them through ordinary graph writes.
`store.purgeTrash(id)` removes one archive only after the person explicitly
chooses to purge it through the confirmation page. Neither restoring a row nor
its age purges its archive.

An exact `id` reads a retained transaction without an age limit. Discovery
continues from the previous page's last id through `after`. A composed host can
page several stores against the same `before: {at, id}` boundary. Passing entity
eids to `store.purgeTrash(eids)` purges only their snapshots, preserving
unrelated members of a retained transaction.

`purgeEntities(graph, eids)` from `@yaks/graph/trash` is the explicit permanent
purge of saved entity data. The caller first removes the live data through its
confirmed purge flow. The helper erases only those entities' trash snapshots,
every version (including branches and retired properties), and their journal
values. Other subjects in the same trash group or recorded transaction remain.
Plugin `purged` callbacks then release pooled content only when no live row,
version, archive or journal value still references it. This path is reserved for
a person's confirmed purge or intentional security redaction; housekeeping never
calls it. `store.purgeTrash(id)` alone removes just that retained group, leaving
ordinary edit history intact.
