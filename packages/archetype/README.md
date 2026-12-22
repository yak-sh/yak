# @yaks/archetype

Identifies each set of components by a hash of its members, maintains a pointer
from every graph entity to the set it carries, and caches presence matches and
transitions between sets, so queries reuse them.

## Terms

[Entity, eid, component, bundle](../graph/README.md#data-model) and
[vocabulary](../vocab/README.md#vocabulary) are defined by their packages.

- A **table set** is the set of components an entity carries, each held by SQL
  adapters in a table of its own.
- An **archetype** is the entity describing one distinct table set, shared by
  all entities carrying that set (`archetype{tables}`).
- A **descriptor** is a table set written as its components' identities, and is
  what `archetype.tables` stores.
- An **archetype pointer** is `entity.archetype`, the eid of an entity's
  archetype.
- A **presence predicate** names components an entity must carry (`all`) and
  must not carry (`none`).

## Example

The plugin moves the pointer as components come and go.

```ts
import { archetypeDoc, archetypes, tablesOf } from '@yaks/archetype'
import { docDoc } from '@yaks/doc'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab([archetypeDoc, docDoc])
let g = graph({ storage: ram(vocab), vocab, plugins: [archetypes()] })
await g.install()
await g.apply([{ entity: { eid: 'note' }, doc: { title: 'Hello' } }])

let [note] = await g.get(['note'])
let [set] = await g.get([note.entity.archetype as string])
equal(tablesOf(set.archetype?.tables, vocab), ['doc'])
```

The example keeps the graph in memory; [@yaks/sqlite](../sqlite) stores it in a
file. Both the vocabulary and the plugin are opt-in. A loader takes them from
`@yaks/archetype/vocab` and `@yaks/archetype/graph`.

## Descriptors and eids

A descriptor holds each component's `$id` UUID (@yaks/vocab `identityIn`), or
its label for a component that has none, sorted bytewise by UTF-8 with
duplicates collapsed. The archetype's eid is
`derivedEid('archetype|' + descriptor.join(','))`, a SHA-256 encoded as a
version-8 UUID, so it never collides with a blob's full SHA-256 hex address.
Renaming a component changes no descriptor and moves no entity. The empty set is
valid. An entry containing `,`, `|` or NUL is refused, since the joined string
would be ambiguous.

In memory, a set is held by the names its vocabulary gives the components, which
are what bundles and presence predicates name. `namingOf(vocab)` translates
between names and identities, and `tablesOf(value, vocab)` reads one stored
descriptor back to names. A descriptor that holds labels for components that now
have identities keeps its own eid and still matches presence predicates; an
entity it describes moves to the identity form when its set next changes.

## Table sets and presence predicates

`@yaks/archetype/sets` exports the pure helpers and the `Archetypes` cache,
without the graph plugin. `Archetypes` interns each set as one immutable object,
caches the `(from, +/-component) → to` transitions, and caches the answers of
`matching({all, none})` until it learns a new set. `satisfies` tests one set
against a presence predicate.

```ts
import { Archetypes, eidOf, satisfies } from '@yaks/archetype/sets'
import { equal } from '@yaks/testing'

let sets = new Archetypes()
let note = sets.intern(['doc'])
let task = sets.move(note, 'task', true)
equal(task.tables, ['doc', 'task'])
equal(task.eid, eidOf(['task', 'doc']))
equal(sets.intern(['task', 'doc']) === task, true)
equal(satisfies({ all: ['doc'], none: ['task'] }, note), true)
equal(sets.matching({ all: ['task'] }), [task.eid])
```

The package has no query grammar and lowers no SQL. Storage adapters use these
sets to do that.

## Exports

| export                  | provides                                                                                                                       |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `@yaks/archetype`       | everything in `./sets`, and the plugin `archetypes()`                                                                          |
| `@yaks/archetype/sets`  | `archetypeDoc`, `Archetypes`, `canonical`, `eidOf`, `descriptorOf`, `tablesOf`, `namingOf`, `satisfies`, `Archetype`, `Naming` |
| `@yaks/archetype/vocab` | the vocabulary document, for loaders                                                                                           |
| `@yaks/archetype/graph` | `plugins()`, for loaders; none for a storage read as of a transaction or on a branch, which keeps no pointer                   |

## Writes and startup

In SQLite, `entity.archetype` is stored as the archetype's indexed integer
entity id; a bundle carries its eid. The plugin ignores a pointer the caller
supplies.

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
causes another move. The plugin gives archetype entities no provenance stamps:
their set is `['archetype']`, whose archetype points at itself. They may carry
`retired`.

Caches contain content, **never** a claim that a row committed. Each transaction
checks the required archetype identities, creates only missing records, and
writes the pointer in that same transaction. Dry runs, late refusals, and
enclosing rollback cannot leave cache entries pointing at nonexistent database
rows.

`@yaks/sqlite` adds the integer column and its index when it installs. With
`archetypeDoc` loaded, install also runs `backfill`: presence scans of the
component tables over entities that lack a pointer, finding the tables in
SQLite's schema rather than `vocab.all`, so tables the vocabulary does not know
count too. Virtual, shadow and infrastructure tables are excluded. Deleted
entities whose ids stay reserved (tombstones) and archetype entities are
classified too. An archetype naming a missing table is marked `retired`, never
deleted, and its entities are classified again. Running it again changes
nothing.

An archetype stored under a bare SHA-256 eid is renamed to its derived UUID
during install, keeping its integer id, the references to it, its tables and its
`retired` mark. The rename is all or nothing: it is refused if the new eid is
taken, or if the row carries components beyond `archetype` and `retired`, such
as a blob sharing that address. A bare SHA-256 eid is not accepted on new
writes, so a copy of one kept elsewhere must read the archetypes again.
Backfilling is a storage migration, not a graph apply; the journal plugin
records only the archetypes a graph write creates.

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

## Compatibility

Deno, Node, browsers and Workers: the package uses only web APIs. SQLite and RAM
storage support the pointer; a remote adapter must keep that metadata before
this plugin is composed over it.
