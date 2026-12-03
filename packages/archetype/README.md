# @yaks/archetype

Tracks which components each entity holds, so presence queries and component
additions/removals can reuse cached sets. An entity is a record identified by
`entity.eid`; each component is stored in a corresponding table by SQL adapters.
An **archetype** is the record describing one distinct set of components, shared
by all entities with that set.

## Stored data

An archetype's **descriptor** is the set of its components' identities: the UUID
each one's `$id` gives (@yaks/vocab `identityIn`), or its label for a word that
has none yet. Its eid is `derivedEid('archetype|' + descriptor.join(','))`: the
shared graph derivation (a SHA-256 encoded as a version-8 UUID), with the
entries sorted bytewise by UTF-8. This is disjoint from blobs' full SHA-256 hex
addresses; `archetype.tables` stores the sorted descriptor as a JSON string, the
vocabulary's scalar JSON representation. Empty sets are valid. Duplicates
collapse. Entries containing `,`, `|` or NUL are rejected rather than producing
ambiguous hashes. Renaming a component changes no descriptor and moves no
entity.

In memory a set is held by the names its vocabulary holds its components under,
what bundles and presence tests write: `Archetypes`, given a vocabulary's
`namingOf`, writes descriptors by identity and reads them back to names, and
`tablesOf(value, vocab)` reads one stored descriptor. A descriptor written
before its words had identities holds their labels; it is read the same way,
keeps its own eid, and a presence test matches it, until the migration rewrites
it (T-162475). An entity pointed at one moves to the identity form when its set
changes.

```ts
import { archetypeDoc, archetypes } from '@yaks/archetype'
import { graph } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { ram } from '@yaks/ram'
import { docDoc } from '@yaks/doc'

const vocab = loadVocab([archetypeDoc, docDoc])
const g = graph({ storage: ram(vocab), vocab, plugins: [archetypes()] })
await g.install()
await g.apply([{ entity: { eid: 'note' }, doc: { title: 'Hello' } }])
console.log(await g.read('.doc'))
```

The example uses RAM; use [@yaks/sqlite](../sqlite) for persistent storage. The
root module exports `archetypeDoc`, `archetypes()`, `Archetypes`, `canonical`,
`eidOf`, `descriptorOf`, `tablesOf`, `namingOf`, `satisfies`, and the
`Archetype` and `Naming` types. `./vocab` and `./graph` provide the declarations
and plugin factory for loaders.

Both the vocabulary and the plugin are opt-in. A bundle is one entity's
components as a JSON object. `entity.archetype` appears in bundles as an eid;
SQLite stores the corresponding indexed integer entity id. A caller's supplied
pointer is ignored by the plugin. `Archetypes` interns immutable sets, caches
`(from, +/-table) → to` transitions, and caches the results of
`matching({all, none})`. `satisfies` evaluates the same presence predicate
against a single set. Learning a new set invalidates the predicate cache. No
query grammar or SQL lowering lives here.

## Writes and startup

The graph's transaction-local `track` callback sees every write, including
stamped properties, entities created only to be referenced, cascading deletes
and journal writes. It starts from the entity's state before the transaction,
loads an uncached archetype record once per process, and updates its table set
without rereading component tables. This preserves tables the writer's
vocabulary does not know. Value-only patches and net-zero changes do not move
the pointer.

Pending archetype assignments are written before the journal; new archetype
records are included in the journal's batch (a list of bundles applied in one
transaction). A second flush classifies writes made by journal/commit hooks
without recursively journaling the journal. Normally an entity gets one integer
update per transaction; a commit hook that changes its component set again
necessarily causes another move. Descriptor entities are not provenance-stamped
by this mechanism: their ordinary set is `['archetype']`, whose descriptor
points at itself. They may carry `retired`.

Caches contain content, **never** a claim that a row committed. Each transaction
checks the required archetype identities, creates only missing records, and
writes the pointer in that same transaction. Dry runs, late refusals, and
enclosing rollback cannot leave cache entries pointing at nonexistent database
rows.

`@yaks/sqlite` installs the integer column/index additively. When archetypeDoc
is loaded, install also runs `backfill`: table-sized presence scans over
incomplete owners, discovering actual component tables through SQLite's schema
(including unknown-vocabulary tables), not through `vocab.all`.
Virtual/shadow/infrastructure tables are excluded. Deleted entities whose ids
remain reserved (tombstones), and archetype entities are classified too.
Missing-table descriptors are marked `retired`, never deleted, and their owners
are reclassified. Repeated startup is idempotent. Legacy bare-SHA descriptors
are renamed atomically at startup, preserving internal integer entity ids,
integer references, tables and retirement marks. An occupied destination is
rejected, with no partial migration. Legacy descriptors carrying components
beyond `archetype` and `retired` also refuse migration: a shared blob/descriptor
cannot be renamed without stealing the blob address, and its references require
disambiguation first. External copies of legacy eids must reload the
descriptors; legacy ids are not accepted on new writes. Startup backfilling is a
storage migration rather than a graph apply; graph-time descriptor creations are
journaled when the journal plugin is composed in.

Use `g.apply()` for ongoing writes. A low-level storage `patch`, `remove` or
`revive` bypasses this plugin but not the pointer: every unit `@yaks/sqlite`
opens classifies, before it closes, each entity whose rows came or went without
a pointer written after, and points the dead it removed at the tombstone set
(`entomb`). So an effect hook writing through a detached transaction, a reap at
boot or a script patching through storage leaves no pointer behind, and the
graph's own writes pay nothing for it. Raw SQL is below every door: an
application that must write a component row that way calls `@yaks/sqlite`'s
`reclassify(driver, eids)` in that same transaction; there is no trigger or
queue to maintain. `drift` (the `archetype_check` tool) finds a pointer a raw
writer forgot. A later install classifies newly created entities lacking an
archetype. Arbitrary SQL and component-table drops require reopening/installing
before graph writes resume.

The `@yaks/archetype/sets` subpath exports the pure table-set helpers and
`Archetypes` cache, without loading the graph plugin.

## Compatibility

The package uses only portable TypeScript and web APIs: Deno, Node, browsers and
Workers. The browser type program checks the exports declared in `package.json`
without Deno or Node globals. SQLite and RAM support the pointer; remote
adapters must implement that storage metadata before composing in this plugin.
The benchmarks run in-memory and file-backed SQLite over the repository's shared
deterministic workload and join `bench:check`.
