# @yaks/vocab

Loads and checks component vocabularies expressed as JSON Schema, and reads
their property types, references, display ordering, tool declarations, rules and
effects. Use it to share declarations between a graph, its storage and its
consumers. It creates no tables and stores no entity data.

## Vocabulary

A **vocabulary document** is a JSON Schema 2020-12 document whose `$defs`
entries declare [components](../graph/README.md#data-model) (`component: true`),
[tools](../graph/README.md#tools) (`tool: true`),
[rules](../graph/README.md#rules) (`rule: true`) or
[effects](../effects/README.md) (`effect: true`).

A **vocabulary** is the in-memory `Vocab` loaded from one or more vocabulary
documents. It answers which components and
[properties](../graph/README.md#data-model) are declared, what their values can
hold, and how to resolve a [query](../query/README.md).

A **reference** is a string property that names an
[entity](../graph/README.md#data-model), declared with `ref` and `death`, such
as `{ type: 'string', ref: 'book', death: 'detach' }`. `ref: 'entity'` (or
`ref: true`) accepts any entity; another component name requires that component
on the target.

A **kind** is a named shape: the components that make an entity that kind of
thing, and what a whole one also carries. A document declares its kinds beside
`$defs` (see [Kinds and status](#kinds-and-status)); a component marked
`kind: true` is the kind of its own name. A **mark** is a component with stamped
`at` and at least one of stamped `by` or `via`; it records what happened to an
entity. The [graph](../graph/README.md#stamps-and-actors) fills these
properties.

## Use

```ts
import { loadVocab, storable } from '@yaks/vocab'
import { equal } from '@yaks/testing'

const catalog = {
  $defs: {
    book: {
      component: true,
      type: 'object',
      properties: {
        title: { type: 'string', search: true },
        price: { type: 'number' },
      },
    },
  },
}
equal(storable(catalog), [])
const vocab = loadVocab(catalog)
equal(vocab.aim('book.price'), [{ comp: 'book', prop: 'price' }])
equal(vocab.prop('book', 'price')?.scalar, 'number')
equal(vocab.check('book', { price: 12 }), [])
equal(vocab.check('book', { price: 'twelve' }).length, 1)
equal(loadVocab(catalog) === vocab, true)
```

`loadVocab` accepts one vocabulary document or an array. It checks component
markers, duplicate names, property types, status and component search lists.
Call `storable` separately for the checks a storage adapter needs. The same
documents and keywords load into the same vocabulary, so what a package works
out per vocabulary is worked out once. A document is not edited once loaded; an
edit is a new document.

## Exports

| Export                    | Provides                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@yaks/vocab`             | `loadVocab`, `Vocab`, declaration and loaded metadata types; `storable`, `reserved`; routing errors and messages; `kindOrder`, `kindsIn`, `orderKinds`, `kindsIndex`, `Kind`, `KindDecl`, `With`, `pick`, `cast`, `typesOf`, `jsonb`, `composite`; `syncOf`, `durableOf`, `paceOf`, `saveOf`, `expireOf`, `ms`, `lives`, `said`, `kept`, `paced`, `saved`, `SYNC`; `rulesIn`, `effectsIn`; `same`, `changed`; `CORE_URI`, `coreVocabulary`, `metaSchema`, `extendMeta`, `Keywords`, `JsonSchema`; `metaDoc`, `toBundles`, `fromBundles`, `labelled`, `rowsOf`, `Labelled`, `Bundle` |
| `@yaks/vocab/runtime`     | `loadVocab`, `Vocab`, `pick`, `kindsIndex`, routing errors, keyword and loaded metadata types; excludes document validation and bundle conversion                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `@yaks/vocab/vocab`       | `docs`, containing `metaDoc`, and the package `description`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `@yaks/vocab/tools`       | `ToolDefinition`, `Role`, `toolDefinition`, `toolGrammar`, `toolDefinitionSchema`, `toolsSaid`, `toolsIn`, `slotted`, `Outlasts`, `validateToolInput`, `validateToolOutput`, `toolCheck`, `Check`, `errorsText`, `publicToolSchema`, `legacyOptions`                                                                                                                                                                                                                                                                                                                                |
| `@yaks/vocab/time`        | `timeSpan`, `timeInstant`, `isTimeLiteral`, `unitMs`, `Span`: the time grammar (see [Time phrases](#time-phrases)); @yaks/query re-exports them                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `@yaks/vocab/constraints` | `Factor`, `Term`, `Score`, `NumericConstraint`, `numberOf`, `constraintErrors`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `@yaks/vocab/minted`      | `minted`: a vocab.json's text with a `$id` minted for each word that has none                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

## The format

Each `$defs` entry declares what it is. `component: true` marks an object schema
whose `properties` declare the component's properties. `loadVocab` skips tool,
rule and effect entries and unmarked scalar schemas. An unmarked entry with
`type: 'object'` or `properties` throws: it looks like a component whose marker
was omitted.

A document's top-level `rankings` says what each ordering its package compiles
(`.order=<name>`) reads: `reads` on each entity it orders, `across` on other
entities. A subscription ordered by a declared ranking is read again only for a
write to one of those components; by an undeclared one, for every write.
`vocab.ranking(name)` answers it.

A document's top-level `nouns` gives each command group (noun) its one-line
description, which a page draws in place of the group's verbs. `nounsIn` reads
them. A group with no line shows `(no description)`, and a test fails on it.

### Older documents

The format's own changes are lens steps (format.ts, `vocabFormat`), and every
reader of a document (`loadVocab`, `toolsIn`, `rulesIn`, `effectsIn`,
`toBundles`) runs them first. So a document written in an older shape loads as
the current one, and no reader handles both. `$speaks` says which steps a
document holds (`{"@yaks/vocab": "2026-10-02T19:43:29Z"}`); `$schema` stays the
JSON Schema meta-schema. Code that writes a document writes
`vocabFormat.write(doc)`. A change to the format ships as a step in the same
change.

### Bytes

A byte-valued property declares JSON Schema's binary content annotation:

```json
{ "type": "string", "contentEncoding": "base64" }
```

This property holds a `Uint8Array` in code and a BLOB in storage, not JSON text
or binary JSON. Empty arrays, zero bytes, non-UTF-8 bytes and subarray views
keep exactly their bytes. `null` clears it like any other property. Binary
properties have no defaults, references, enums or full-text indexes.

The annotation describes its JSON representation, not a requirement that every
transport use base64. Admission takes bytes. JSON doors decode bare base64
strings or explicit `{ "$bytes": "…", "encoding": "base64" }` and
`{ "$bytes": "00ff", "encoding": "hex" }` values at declared binary properties
before applying the bundle. Responses encode bytes with the base64 tag. Tags at
ordinary JSON properties remain ordinary JSON; existing app payloads do not
change meaning. In-process calls pass `Uint8Array` directly.

Raw-byte apply bodies use `application/vnd.yaks.bundle+binary`; WebSockets also
accept this envelope as a binary frame. `binary(value)` from `@yaks/vocab/wire`
writes a four-byte unsigned big-endian UTF-8 JSON header length, the JSON
header, then concatenated raw bytes. At binary properties the header references
the payload with `{ "$bytes": offset, "length": count }`; offset is measured
from the start of the raw payload. Bounds are checked and the referenced bytes
copied before admission. `unpack` and `decode` read the same envelope. JSON/text
replies remain the default, so existing clients need not change framing.

Binary query equality and list operands use standard base64 text. Byte values
compare by content; ordering is lexicographic by unsigned byte, and ordinary
text operations on binary properties are refused.

Every property declares `type`. References use `type: 'string'`. An enum lists
values of its declared type, which can be string, number or integer. Numeric
enums store and query their members as numbers. An authored component name
starts with a lowercase letter and contains letters, digits or underscores, up
to 40 characters. Property names follow the same rule and cannot be `entity` or
`eid`. CamelCase component names are accepted only with `sync: 'none'`, for
[@yaks/ux](../ux/README.md) state. Names starting with `_` belong to the
[meta vocabulary](#a-vocabulary-as-entities), and `storable` refuses them in
authored vocabulary documents.

The native JSON Schema keywords include `type`, `format`, `enum`, `const`,
`default`, `description` and `examples`. `coreVocabulary` declares the yaks
keywords under `CORE_URI`, `https://yak.sh/vocab/core`. A **meta-schema** is a
JSON Schema for vocabulary documents; `metaSchema` is the bundled meta-schema.
Use a JSON Schema validator with it for full document validation.

| Keyword                               | On                    | Meaning                                                                                                                                                                                        |
| ------------------------------------- | --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `component`, `tool`, `rule`, `effect` | entry                 | The entry's declaration marker                                                                                                                                                                 |
| `extends`                             | component             | Adds properties, required properties or status rungs to another document's component                                                                                                           |
| `ref`, `death`                        | property              | Reference target and deletion behavior                                                                                                                                                         |
| `computed`                            | component or property | Derived and never stored; a computed component uses another package's backing                                                                                                                  |
| `whole: false`                        | computed property     | Leave the property out of whole-component reads, including `.fields=component`. A read naming the property includes it.                                                                        |
| `reads`                               | computed property     | Components on other entities it reads; `[]` means its own entity; `comp.ref` identifies a reference back to it                                                                                 |
| `stamped`                             | property              | Server-owned: clients read it and cannot write it                                                                                                                                              |
| `status`                              | component             | Ordered components and the statuses they give, with a default                                                                                                                                  |
| `kind`, `before`, `prefix`            | component             | The kind of its own name, the kinds it sorts before, and the letter its human ids use                                                                                                          |
| `search`                              | property or component | Stored text to index, or another component's text property names                                                                                                                               |
| `contains`                            | property              | Stored text a substring index answers `~=` on                                                                                                                                                  |
| `prose`                               | property              | Stored text a person reads as Markdown: ids typed in it are stored as eids, drawn as ids or short handles; a list names the components an entity carries for that                              |
| `embed`                               | component             | `false` excludes entities carrying it from embedding                                                                                                                                           |
| `found`                               | component             | `false` keeps entities carrying it out of every search, by words and by meaning                                                                                                                |
| `journal`                             | component             | `false` keeps its writes, and deletions of entities holding nothing else, out of the journal's history; `{"except": ["entry"]}` does so only on an entity carrying one of the components named |
| `trash`                               | component             | Whether a cleared value keeps a recoverable copy. Default true, but false beside `journal: false`; deleting the entity keeps all of it either way                                              |
| `aliases`                             | enum property         | Input forms mapped to enum members                                                                                                                                                             |
| `unique`, `index`                     | property or component | An individual property flag or composite index declarations                                                                                                                                    |
| `required`                            | component             | Properties every stored component must hold                                                                                                                                                    |
| `default`                             | property              | A scalar fallback, or `{ now: true }` on a `date-time` property                                                                                                                                |
| `identity`                            | property or component | Properties from which an eid is derived                                                                                                                                                        |
| `wire`                                | component             | `false` allows clients to read but not write it                                                                                                                                                |
| `sync`, `durable`, `pace`             | component             | Who receives writes, how long values live, how often a writer's values are taken                                                                                                               |
| `expire`                              | component             | The query selecting rows of this component to remove in a generic daily sweep                                                                                                                  |
| `save`                                | component             | The query allowing the server to store a permanent peer-relayed value                                                                                                                          |
| `validate`, `tree`                    | property              | Full JSON Schema checking and flat-tree checking by a schema plugin                                                                                                                            |
| `constraints`                         | component             | Numeric bounds over the complete component                                                                                                                                                     |

The vocabulary reports declarations; the consuming packages implement storage,
search, embedding, synchronization and write behavior.

### Property types and checks

A **scalar** is a loaded property's type name reconstructed from `type` and
`format`: `text`, `number`, `priority`, `bool`, `query`, `time`, `url`, `json`
or `jsonb`, or `binary` (`type: 'string'` with `contentEncoding: 'base64'`).
`Prop.category` distinguishes `scalar`, `enum` and `ref`.

`jsonb` holds a JSON value: an object, array or type union. `json` holds JSON
text in a string. A null clears a property; the string `'null'` is JSON text
holding JSON null. `check` checks declared properties and their types, not
nested structures, numeric bounds or required properties. `cast` converts
non-null values of string properties to text, including JSON text for objects
and arrays, and leaves references alone.

```ts
import { cast, loadVocab, reserved, storable } from '@yaks/vocab'
import { equal } from '@yaks/testing'

const doc = {
  $defs: {
    note: {
      component: true,
      properties: {
        text: { type: 'string' },
        settings: { type: ['string', 'object'] },
        raw: { type: 'string', format: 'json' },
      },
    },
  },
}
const v = loadVocab(doc)
equal(storable(doc), [])
equal(v.prop('note', 'settings')?.scalar, 'jsonb')
equal(v.prop('note', 'settings')?.affinity, 'blob')
equal(v.check('note', { settings: { color: 'blue' }, raw: 'null' }), [])
equal(v.check('note', { settings: 5 }).length, 1)
equal(cast(v, 'note', { text: 12, raw: { ready: true } }), {
  text: '12',
  raw: '{"ready":true}',
})
equal(reserved(doc, ['note']).length, 1)
```

`storable` returns errors for missing types, property `$ref`, invalid indexes,
defaults, identities, search declarations, constraints and state lifetimes. It
also checks that a component carrying all of `at`, `by` and `via` stamps all
three. `reserved(doc, names)` reports `$defs` names the caller already owns.
Neither function writes storage or migrates data.

A property with `validate: true` asks a schema plugin to check its full JSON
Schema. An array may declare `tree: { key: 'name', parent: 'parent' }`: unique
string keys and parents appearing earlier in the array. `admitSchema` from
[@yaks/graph/schema](../graph/README.md#admission-and-schema-checks) implements
these checks, refusing a write that fails one; its `tree` says whether an array
is such a tree. SQLite binary JSON storage and filtering limits belong to
[@yaks/sql](../sql/README.md).

```ts
import { graph } from '@yaks/graph'
import { admitSchema, tree } from '@yaks/graph/schema'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { equal, throws } from '@yaks/testing'

const root = { name: 'root' }
const leaf = { name: 'leaf', parent: 'root' }
equal(tree([root, leaf], 'name', 'parent'), true)
equal(tree([leaf, root], 'name', 'parent'), false)

const v = loadVocab({
  $defs: {
    drawing: {
      component: true,
      properties: {
        nodes: {
          type: 'array',
          validate: true,
          tree: { key: 'name', parent: 'parent' },
          items: {
            type: 'object',
            required: ['name'],
            properties: {
              name: { type: 'string' },
              parent: { type: 'string' },
            },
          },
        },
      },
    },
  },
})
const g = graph({ vocab: v, storage: ram(v), plugins: [admitSchema(v)] })
await throws(
  () => g.apply([{ entity: { eid: 'd1' }, drawing: { nodes: [leaf] } }]),
  'parents must precede',
)
```

## Routing and references

A **hop** is a component/property pair returned by `aim`, such as
`{ comp: 'review', prop: 'book' }`. `aim` resolves a
[path](../query/README.md#query-model) into hops; a component at the end has an
empty property name. `entity.eid` is built in, even when no vocabulary document
declares `entity`.

A **reverse association** is a reference seen from its target, represented by
`Assoc` as `{ comp, prop }`. `review.book` gives the name `reviews`; multiple
references on one component use the property name, as in `loans_book`. Forward
component names win, and a plural already taken names the property too:
`_lens.package`, whose plural is `_lens` itself, gives `_lens_package`. Plurals
are derived mechanically: `y` becomes `ies`, a final `s` stays, and every other
name gains `s`. A path walked forward can turn back: `turn` finds where a
reverse association stands in place of a hop's component, as in
`.grant.app.members_space.member.person`. The name after a component is always
its property, even one spelled like an association.

```ts
import { loadVocab, Unknown } from '@yaks/vocab'
import { equal, throws } from '@yaks/testing'

const v = loadVocab({
  $defs: {
    book: { component: true, properties: { title: { type: 'string' } } },
    review: {
      component: true,
      properties: { book: { type: 'string', ref: 'book', death: 'detach' } },
    },
  },
})
equal(v.aim('review.book.book.title'), [
  { comp: 'review', prop: 'book' },
  { comp: 'book', prop: 'title' },
])
equal(v.aim('book'), [{ comp: 'book', prop: '' }])
equal(v.aim('entity.eid'), [{ comp: 'entity', prop: 'eid' }])
equal(v.assoc('reviews'), { comp: 'review', prop: 'book' })
equal(v.refProps(), [['review', 'book']])
equal(v.deaths('detach'), [['review', 'book']])
equal((await throws(() => v.aim('title'))) instanceof Unknown, true)
```

A property must be named with its component. `Unknown` identifies a failed
lookup; `unqualified`, `unknownProps`, `unknownComps` and `shapeOf` provide the
messages shared by readers and writers.

`death` says what the graph does when a reference target is deleted: `cascade`
deletes the referencing entity, `detach` clears the property, `release` removes
the referencing component and `keep` retains the reference without a foreign-key
constraint. `deaths` includes only client-writable references.

`sustains: true` on a reference says its target exists only while something
points at it through that property, as a household does by the people living in
it; `sustainers(vocab)` lists them. @yaks/graph deletes the target with the last
such reference and brings it back when one is written again
([Sustained entities](../graph/README.md#sustained-entities)).

`part: true` on a reference says the entity carrying it is a part of the one it
names, as a transcript entry is of its session; `parts(vocab)` lists them. A
search answers the whole with the parts that matched (@yaks/graph/hit
`gathered`), and a query naming the whole with words or `.near` reads its parts'
text ([@yaks/fts](../fts/README.md#finding-a-whole-by-its-parts)). `refProps`
includes stamped references too, but excludes computed components, whose
references cannot be found by reading stored components.

## Kinds and status

`all` lists every loaded component alphabetically; `comps` excludes components
that are computed or `wire: false`. `props` follows property declaration order;
`comp` separates writable and stamped properties.

A document declares its kinds under `kinds`, beside `$defs`:

| Key                                | Meaning                                                                                          |
| ---------------------------------- | ------------------------------------------------------------------------------------------------ |
| `is`                               | The components an entity carries to be this kind; left out, the component of the kind's own name |
| `with`                             | What a whole one also carries: `true` when the writer supplies it, or the values a rule gives it |
| `before`                           | Kinds it sorts before, where containment does not settle the order                               |
| `prefix`                           | The letter its [human ids](../id/README.md#human-ids) use                                        |
| `title`, `description`, `examples` | What it is called and means, and whole bundles of one                                            |

A component marked `kind: true` or declaring a `prefix` is the kind of its own
name, `is: [name]`, with its `before` and `prefix`; a vocabulary written before
the section loads as it always did. A kind names only components of its own
package and the packages that one depends on. A name declared as a kind twice
throws.

`kinds` lists every kind in the order they name an entity: alphabetical,
adjusted by `before`, and by containment: a kind sorts before every kind whose
`is` its own `is` and `with` contain. A cycle throws. A `before` naming an
unloaded kind has no effect. A mark follows every kind it does not sort before,
so a marked comment is still displayed as a comment. `kindOf` chooses the first
kind whose `is` components are all present, or `entity` when none is. `kind`
answers one kind's declaration by name.

`kindsIndex(vocab)` is the text an agent is told on connect (@yaks/mcp, the
native harness): a `# Kinds` heading, then one line for each kind that declares
an example, alphabetical, with every component its examples carry and the
properties they give each, as `- task (T-): task{} doc{title, body}`. A kind the
graph writes itself declares no example and is left to `graph_schema`.

```ts
import { kindOrder, loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

const v = loadVocab({
  $defs: {
    doc: { component: true, kind: true },
    task: { component: true, kind: true, before: ['doc'], prefix: 'T' },
    decision: { component: true },
    completed: { component: true, wire: false },
  },
  kinds: { decision: { is: ['task', 'decision'], with: { doc: true } } },
})
equal(v.all, ['completed', 'decision', 'doc', 'task'])
equal(v.comps, ['decision', 'doc', 'task'])
equal(v.kinds, ['decision', 'task', 'doc'])
equal(v.kindOf({ task: 1, doc: 1 }), 'task')
equal(v.kindOf({ task: 1, decision: 1, doc: 1 }), 'decision')
equal(v.kind('task')?.prefix, 'T')
equal(
  kindOrder(
    ['doc', 'memory', 'task'],
    (k) => k == 'memory' ? ['doc'] : [],
    (k) => k == 'memory',
  ),
  ['task', 'memory', 'doc'],
)
```

A **ladder** is a component's computed status declaration, returned as
`{ rungs, default }`. A **rung** is `{ comp, status }`: an entity carrying that
component reads as that status. The first matching rung wins; no matching rung
gives the default; an entity without the ladder's component has no status.

```ts
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

const v = loadVocab({
  $defs: {
    task: {
      component: true,
      status: { cancelled: 'cancelled', completed: 'done', default: 'open' },
    },
    cancelled: { component: true },
    completed: { component: true },
  },
})
equal(v.comp('task')?.ladder, {
  rungs: [
    { comp: 'cancelled', status: 'cancelled' },
    { comp: 'completed', status: 'done' },
  ],
  default: 'open',
})
equal(v.prop('task', 'status')?.values, ['cancelled', 'done', 'open'])
equal(v.comp('task')?.writable, [])
```

The `status` keyword supplies a computed, read-only enum property. A rung whose
component is not loaded is omitted; a rung naming a computed component throws.
[@yaks/sql](../sql/README.md) and [@yaks/match](../match/README.md) evaluate the
same ladder.

## Identity and labels

A document carries identities in JSON Schema's own `$id`, as `urn:uuid:…`: the
document's `$id` is its namespace's identity, each `$defs` entry's its
component's, each property schema's its property's, and each `kinds` entry's its
kind's. The keys they are written under are labels, which may change while the
identity stays.

Nobody writes a `$id` by hand. `minted(text, mint)` from `@yaks/vocab/minted`
gives a vocab.json's text a `$id` for every word that lacks one, the document's
included, and keeps the rest of the text as written. The tools that read a
checkout's vocabularies run it over each vocabulary document under packages/
with @yaks/graph's `mint()`, like a lockfile: `yak serve`, the test runner and
`deno task vocab` (packages/cli/vocab-ids.ts). The author commits the ids with
the word. An `extends` entry gets none, since it is the component it adds to; a
kind of its own component's name shares the component's. Nothing refuses a word
without a `$id`.

A namespace's label is the package's name (`@yaks/model`) or the app's address
(`yourname/trip`), written into the document as `label` by the host that loads
it. `comp(name).id`, `prop(comp, name).id` and `kind(name).id` give a word's
identity, `comp(name).namespace` the namespace that declared it, and `word(id)`
what an identity names.

```ts
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

let id = crypto.randomUUID()
let v = loadVocab({
  label: '@example/catalog',
  $defs: { book: { $id: `urn:uuid:${id}`, component: true, type: 'object' } },
})
equal(v.comp('book')?.id, id)
equal(v.comp('book')?.namespace, { label: '@example/catalog' })
equal(v.word(id), { comp: 'book' })
```

Two namespaces may declare one label. Each is then a word of its own, held under
its full label, the namespace's label, a colon and the word
(`yourname/trip:cost`), or under its identity where its namespace has no label.
A word one namespace declares again under the same identity is one word, and the
first declaration is kept: a page may read a package's words from its store and
import the package too. Otherwise a label one namespace declares twice, or that
words with no identity share, is refused, as are two properties of one label on
one component. A word with no `$id` is held under its label.

### Reading in a namespace

Every name a vocabulary takes (`comp`, `prop`, `aim`, `kind`, `held`) may be a
bare label, a full label or an identity. A full label means its word to every
reader, and an identity always does. A bare label is read in its reader's
namespace, and `in(ns, { uses, former })` is the vocabulary as that reader reads
it. Read in namespace N, a bare label means, in order:

1. the word N declares by that label, else one of N's words that `former` says
   was called it before a rename, until another of N's words takes it;
2. a word of a namespace N `uses`, such as another app of its space;
3. the one other word by that label.

Read in no namespace (the vocabulary itself, or `in()`), a bare label means the
one word by that label. A tier that holds several refuses the label with
`Ambiguous`, an `Unknown` that names the full labels; `comp()` finds nothing for
it. Each name a reading gives back (`all`, `comp(name).name`, `word(id)`,
`aim`'s hops) is the bare label where it reads back to that word, and the full
label otherwise. A reader that reads every name as the vocabulary does gets the
vocabulary itself.

```ts
import { Ambiguous, loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'
import { assertThrows } from '@std/assert'

let word = () => ({
  $id: `urn:uuid:${crypto.randomUUID()}`,
  component: true,
  type: 'object',
})
let v = loadVocab([
  { label: '@yaks/model', $defs: { cost: word() } },
  { label: 'yourname/trip', $defs: { cost: word() } },
])
assertThrows(
  () => v.aim('cost'),
  Ambiguous,
  '.cost is ambiguous (@yaks/model:cost, yourname/trip:cost) — use ' +
    '.yourname/trip:cost',
)
let trip = v.in({ label: 'yourname/trip' })
equal(trip.aim('cost'), [{ comp: 'cost', prop: '' }])
equal(trip.all, ['@yaks/model:cost', 'cost'])
equal(v.in() === v, true)
```

A query the graph keeps is written with identities and read back in each
reader's labels: @yaks/query's `identified` and `labeled`.

## Composition

A component has one declaring vocabulary document. `pick(doc, names)` selects
its declarations without copying them into another package. Duplicate component
declarations throw, except across namespaces (above).

An **extension** is a component entry marked `extends: true` that adds
properties, required properties or status rungs to another vocabulary document's
component. It names the component by its label, or, where two namespaces share
that label, by carrying the component's `$id`. Existing properties and rungs
cannot be overridden. Other metadata belongs to the declaring vocabulary
document. Property extensions are applied after all declarations; status rungs
append in load order and cannot change the default. A status-only extension of
an unloaded component is skipped; other extensions of unloaded components throw.

```ts
import { loadVocab, pick } from '@yaks/vocab'
import { equal } from '@yaks/testing'

const base = {
  $defs: {
    task: { component: true, status: { default: 'open' } },
    unused: { component: true },
  },
}
const more = {
  $defs: {
    task: {
      component: true,
      extends: true,
      properties: { priority: { type: 'number' } },
      required: ['priority'],
      status: { claimed: 'wip' },
    },
    claimed: { component: true },
  },
}
const v = loadVocab([more, pick(base, ['task'])])
equal(v.all, ['claimed', 'task'])
equal(v.prop('task', 'priority')?.required, true)
equal(v.comp('task')?.ladder, {
  rungs: [{ comp: 'claimed', status: 'wip' }],
  default: 'open',
})
```

## Identity and indexes

An **identity** is an ordered property list from which the graph derives an
entity's eid. Declare `identity: true` on a property or
`identity: ['space',
'slug']` on a component. Repeated values identify the same
entity. Use [@yaks/key](../key/README.md) when values find an entity whose eid
should stay independent of those values.

An **index** is `{ props, unique, present? }`, describing the ordered properties
of a component's storage index. A **composite** is its declaration form: a
property list or `{ props, present? }`. `present` makes an index partial, so
only components holding those properties participate.

```ts
import { composite, loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

const v = loadVocab({
  $defs: {
    guide: {
      component: true,
      unique: [{ props: ['key'], present: ['key'] }],
      properties: {
        slug: { type: 'string', identity: true },
        key: { type: 'string' },
        owner: { type: 'string', ref: 'entity', death: 'keep' },
      },
    },
  },
})
equal(v.identity('guide'), ['slug'])
equal(v.indexes('guide'), [
  { props: ['key'], unique: true, present: ['key'] },
  { props: ['slug'], unique: true },
  { props: ['owner'], unique: false },
])
equal(composite(['slug']), { props: ['slug'] })
```

Stored references are indexed automatically, including stamped references and
`death: 'keep'`. `index: false` does not opt out. A reference already leading an
index needs no extra index. Computed properties have no storage index.
`required` and `default` are reported to storage adapters; `integer` uses
integer affinity, while `number` uses real affinity.

## Search declarations

`search: true` selects stored text properties for [@yaks/fts](../fts/README.md).
`storable` rejects it on numbers, references, enums, computed properties and
strings formatted as `date-time`, `uri`, `query` or `json`.
[@yaks/match](../match/README.md) searches text directly and does not consult
this declaration. `contains: true` includes a stored text property in its
component's substring index for `~=`. `contains: "property"` keeps a separate
index for that property. Both accept the same types as `search: true`.

On a component, `search: ['content.body']` selects another component's text. All
names must belong to that one component and hold stored text. It cannot coexist
with searched properties of its own. Unloaded components in the list are
omitted.

```ts
import { loadVocab, storable } from '@yaks/vocab'
import { equal } from '@yaks/testing'

const doc = {
  $defs: {
    content: {
      component: true,
      properties: { body: { type: 'string', search: true } },
    },
    entry: { component: true, search: ['content.body'] },
  },
}
equal(storable(doc), [])
const v = loadVocab(doc)
equal(v.prop('content', 'body')?.search, true)
equal(v.comp('entry')?.search, ['content.body'])
```

## State lifetimes

**sync** says who receives a write: `none`, `server` (default) or `peers`.
**durable** says how long a value lives: `forever` (default), `connection` or a
duration such as `5s`. **pace** says how often a writer's value is taken, as a
positive duration. **save** is the query a stored entity must match before the
server stores a permanent peer-relayed value, such as
`!position | .updated.at<="30s ago"`. It reads the stored entity before the
incoming write; the query can select the first value or a value old enough to
replace. See [Time literals](../query/README.md#time-literals) for relative
times.

```ts
import {
  durableOf,
  lives,
  loadVocab,
  ms,
  paceOf,
  saved,
  saveOf,
  storable,
  syncOf,
} from '@yaks/vocab'
import { equal } from '@yaks/testing'

const v = loadVocab({
  $defs: {
    cursor: {
      component: true,
      sync: 'peers',
      durable: 'connection',
      pace: '100ms',
    },
    draft: { component: true, sync: 'none', durable: 'forever' },
    position: {
      component: true,
      sync: 'peers',
      durable: 'forever',
      pace: '100ms',
      save: '!position | .updated.at<="30s ago"',
    },
  },
})
equal(syncOf(v, 'cursor'), 'peers')
equal(durableOf(v, 'cursor'), 'connection')
equal(paceOf(v, 'cursor'), 100)
equal(syncOf(v, 'undeclared'), 'server')
equal(durableOf(v, 'undeclared'), 'forever')
equal(paceOf(v, 'draft'), null)
equal(saveOf(v, 'position'), '!position | .updated.at<="30s ago"')
equal(saveOf(v, 'undeclared'), null)
equal(saved('.position.x>5'), '.position.x>5')
equal(saved('30s'), null)
equal(storable(v.docs[0]), [])
equal(ms('5s'), 5000)
equal(ms('connection'), null)
equal(lives('2m'), true)
```

`said`, `kept`, `paced` and `saved` normalize the declarations. `ms` converts
`ms`, `s`, `m`, `h` and `d` durations; `forever` and `connection` return null.
An **event** is a component with `durable: '0s'`: rules and the applied bundles
see it, but it is not stored. A `sync: 'none'` component cannot declare pace,
and `sync: 'peers', durable: 'forever'` without `save` is refused by `storable`.
`save` is refused with any other sync or lifetime. `saved` refuses blank strings
and durations; the graph evaluating the query checks its grammar. `saveOf`
returns the query, or `null` when none is declared or the component is unknown.

[@yaks/sync](../sync/README.md) relays the latest value at most once per pace,
including the final value, and clears immediately. For stored components,
[@yaks/member](../member/README.md) refuses writes beyond the per-writer pace. A
component with `sync: 'peers'` and `durable: 'forever'` declares `save`, a
query. The peers still hear the latest value at its pace;
[@yaks/api](../api/README.md) stores a relayed value when its stored entity
matches that query. A pending last value remains eligible after the writer's
connection ends; disconnect never overrides the query. That stored write goes
through admission as the writer, with their `via`; the page sends nothing extra.
A relay without `save` only hands values on.

### Expiration

**expire** is a regenerable cache component's query selecting its rows to
remove. A component that declares none expires nothing. Unique records,
transcripts and person-authored content have no expiration declaration. The
[effects worker](../effects/README.md) sweeps every declaration in the composed
vocabulary on startup and daily. It walks the component's rows a page at a time
in storage order, tests each page against the query, and removes the matches in
batches through `apply()`, so no read of the sweep costs more than a page
however large the table. Other components on the entity remain; the graph
deletes an entity left with only `created` and `updated` provenance stamps. A
body's bytes stay after its value expires
([@yaks/blob](../blob/README.md#retained-bodies)), and the journal keeps its
record of the write, an address in a body's case.

```ts
import { expireOf, loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

let v = loadVocab({
  $defs: {
    cache: {
      component: true,
      expire: '.cache.at<="7d ago"',
      properties: { at: { type: 'string', format: 'date-time' } },
    },
  },
})
equal(expireOf(v, 'cache'), '.cache.at<="7d ago"')
equal(expireOf(v, 'undeclared'), null)
```

`expire` is a nonempty filter query, not a duration or an aggregate. The sweep
checks its grammar and restricts matches to entities carrying the declaring
component, including when the query has alternatives. Computed components have
no rows to expire.

This package does not store, expire, relay, pace or save values.

## Extension keywords

A **keyword vocabulary** is a `Keywords` registration: a URI, component and
property keyword names, and optional schemas describing those keywords.
`loadVocab(docs, keywords)` copies registered keywords into loaded metadata;
unregistered extension keywords are dropped. `extendMeta` adds them to the
meta-schema. Their owning packages implement their behavior.

```ts
import { extendMeta, loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

const shelf = {
  uri: 'https://example.com/vocab/shelf',
  comp: ['shelf'],
  prop: ['unit'],
  doc: { $defs: { shelf: { type: 'string' }, unit: { type: 'string' } } },
}
const v = loadVocab({
  $defs: {
    book: {
      component: true,
      shelf: 'fiction',
      properties: { weight: { type: 'number', unit: 'gram' } },
    },
  },
}, [shelf])
equal(v.comp('book')?.keywords.shelf, 'fiction')
equal(v.prop('book', 'weight')?.keywords.unit, 'gram')
equal(
  (extendMeta([shelf]).$vocabulary as Record<string, boolean>)[shelf.uri],
  true,
)
```

Examples include [@yaks/id](../id/README.md)'s `prefix`,
[@yaks/names](../names/README.md)'s `by_name`, [@yaks/blob](../blob/README.md)'s
`store`, [@yaks/edge](../edge/README.md)'s `edge` and
[@yaks/key](../key/README.md)'s `key`.

## Time phrases

`@yaks/vocab/time` is the one grammar a time is written in, wherever it is
written: a query's time literal and a tool's `date` or `date-time` argument.
`timeSpan(text, now?)` gives the span a phrase names, or null for text that is
no time: `today`, `last week`, `1 hour ago` (or `1-hour-ago`), `in 5m`, `9am`,
`9am tomorrow`, or an ISO date or timestamp. `timeInstant()` takes the moment a
phrase names, or its start. Day boundaries and clock times use the runtime's
local time zone. A timestamp with no zone (`2026-07-25T09:00`) is UTC. What a
comparison against a phrase asks of a stamp is @yaks/query's
([Time literals](../query/README.md#time-literals)), which re-exports these.

## Tools

Import tool helpers from `@yaks/vocab/tools`. `toolsIn` reads `$defs` entries
marked `tool: true`, converts their `input` maps to object schemas, and checks
metadata, schemas, positional arguments and short flags. `toolsSaid` performs
the same read without those checks; both refuse duplicate tool names. The entry
name identifies its implementation, joined by
[@yaks/graph/tools](../graph/README.md#tools).

```ts
import {
  toolsIn,
  validateToolInput,
  validateToolOutput,
} from '@yaks/vocab/tools'
import { equal, throws } from '@yaks/testing'

const [tool] = toolsIn({
  $defs: {
    book_list: {
      tool: true,
      noun: 'book',
      verb: 'list',
      description: 'List books',
      input: {
        limit: { type: 'integer', minimum: 1, default: 20, short: 'n' },
      },
      outputSchema: { type: 'array', items: { type: 'string' } },
      readOnly: true,
      surfaces: ['cli', 'mcp'],
    },
  },
})
const args = {}
equal(tool.name, 'book_list')
equal(validateToolInput(tool, args), { limit: 20 })
equal(args, {})
validateToolOutput(tool, ['Dune'])
await throws(() => validateToolInput(tool, { limit: 0 }))
await throws(() => validateToolOutput(tool, [12]))
```

`surfaces` selects `cli`, `mcp`, both when omitted, or neither with `[]`.
`served: true` lets a command line have the running server run a tool offered
only to command lines, instead of opening the graph itself; declare it where the
tool needs nothing of the process it was typed in. `roles` declares process
roles: `graph`, `web` or `effects`. `page: true` says the answer is one entity
to read whole (`graph show`, `mail show`), so a person is shown a lone one as
its page; any other answer reads a line per entity, a list of one included.
These are metadata for consumers; this package does not run tools or expose a
command line.

These describe a tool to the door that serves it:

- `security` lists who may call it, `noauth`, `oauth2` or both, where that is
  not what the door asks of every tool.
- `outlasts` says it may take longer than a client waits: `by` names the
  arguments that identify the run a repeated call joins, `progress` is what a
  caller is told meanwhile, `resumable` lets a run interrupted before its first
  effect start over, and `recovers` says its code can read how an interrupted
  run ended.
- `slots` names the `{{name}}` holes in its description and its arguments'.
  `slotted(tool, values)` fills them, and throws for a hole with no value.
- `guessed` lists names callers reach for that no tool has.
- `role` is the least a caller must hold where it acts: `owner`, `editor`,
  `viewer`, or `self` for what only the person may do, as themselves.
- `if` and `then` are JSON Schemas over the arguments together: arguments that
  match `if` must match `then` too.
- `account: true` says it acts on the caller's whole account, so a credential
  narrowed to one space is refused it.
- `meta` is sent to the client beside the tool's schemas, as written.

An argument of type `object` states its own `properties`, `required` and
`additionalProperties`.

`noun` and `verb` are lowercase words with digits and hyphens allowed. Either
may stand alone or both may be supplied. `positional` orders input property
names; only its last entry may end in `...` for remaining words. `short` is one
letter on an input property. `forward` names an array-of-strings input for
unmatched words. `toolDefinition` validates the same metadata authored in code.
`toolGrammar(properties, positional, forward)` checks just the grammar against
the input properties and returns the positional inputs; it compiles no argument
schemas.

```ts
import {
  legacyOptions,
  publicToolSchema,
  toolDefinition,
} from '@yaks/vocab/tools'
import { equal } from '@yaks/testing'

const tool = toolDefinition({
  noun: 'find',
  description: 'Find named books',
  positional: ['names...'],
  inputSchema: {
    type: 'object',
    properties: {
      names: { type: 'array', items: { type: 'string' } },
      limit: { type: 'integer', short: 'n' },
    },
  },
})
equal(legacyOptions(tool), {
  positional: [],
  rest: 'names',
  short: { n: 'limit' },
})
equal(
  (publicToolSchema(tool.inputSchema!).properties as Record<string, unknown>)
    .limit,
  { type: 'integer' },
)
```

`toolDefinitionSchema` describes the metadata. `validateToolInput` clones
arguments and supplies defaults before checking them. An argument sent as a
string holding JSON (`"[…]"`, `"true"`, `"20"`) is read as the value it spells
when the schema admits that value but not a string. If the schema also admits a
string, only a JSON array can be read as a value instead of text. If the schema
admits an array but not a string, a bare value such as `"a"` is read as `["a"]`.
A date or time argument is declared `"type": "string"` with `"format": "date"`
(a day) or `"format": "date-time"` (an instant), and is written in the grammar a
query's time literal is ([`timeSpan`](#time-phrases)): `2026-10-13`,
`yesterday`, `3 days ago`, `in 5m`. It is read here once into one form, a `date`
as the day the phrase falls on (`2026-10-13`) and a `date-time` as the UTC
instant (`2026-10-13T04:00:00.000Z`), so no tool parses a date. Text that names
no time is refused:
`at: wants a day, like 2026-10-13, yesterday or 3 days ago, not
"someday"`. Its
optional third argument constructs the error for invalid arguments; tool callers
supply `CallError` and declaration readers use the default `Error`. The fourth
is the clock a relative phrase is read against, `Date.now()` unless given. The
refusal says, for each argument at fault, what it wants and what it was given:
`Invalid tool arguments: bundles: wants an array,
not a string`. A string that
meant to be JSON and is not says why, at which character, with the text around
it marked `<here>`, and that the array or object itself can be sent instead.
Invalid schemas still throw `Error`. `validateToolOutput` checks without
applying defaults. `toolCheck(schema)` returns a reusable check whose empty
error list means valid; `errorsText(errors, schema?, value?)` says its errors in
those words, or in the validator's own when the schema and value are not given.
Validators are cached by schema object, so registered schemas must remain
immutable.

```ts
import { validateToolInput } from '@yaks/vocab/tools'
import { equal, throws } from '@yaks/testing'

const tool = {
  inputSchema: {
    type: 'object',
    properties: { ids: { type: 'array', items: { type: 'string' } } },
  },
}
equal(validateToolInput(tool, { ids: '["a", "b"]' }), { ids: ['a', 'b'] })
equal(validateToolInput(tool, { ids: 'a' }), { ids: ['a'] })
equal(
  (await throws(() => validateToolInput(tool, { ids: '[1]' }))).message,
  'Invalid tool arguments: ids.0: wants a string, not a number',
)
```

Schemas use 2020-12 by default; `$schema` can select draft-07, 2019-09 or
2020-12. Other dialects are refused. Local references work; remote references
are not fetched. A code declaration's `inputSchema` cannot be combined with
`input`. Vocabulary documents declare argument schemas through `input`.

## Rules and effects

`rulesIn` and `effectsIn` read declarations separately from `loadVocab` and
refuse duplicate names. Rules require a nonempty `match` in the
[query grammar](../query/README.md). `before` orders rules; `optimistic: true`
asks [@yaks/client](../client/README.md#rules) to run one before its server
answers.

A kind's `with` entry that carries values is a rule too, named for the kind and
the component: `design: { with: { proposed: {} } }` reads as `design.proposed`,
`.design, +!proposed`, and `product: { with: { shelf: { aisle: 'Z' } } }` as
`.product, +!shelf, +shelf.aisle=Z`. A write of the kind's `is` components then
comes out whole through any door; one that already carries the component keeps
what it gave. An entry of `true` is the writer's to supply and makes no rule. A
value is a string, number or boolean; anything else, or a string starting with
`$` or `#`, throws.

```ts
import { effectsIn, loadVocab, rulesIn } from '@yaks/vocab'
import { equal } from '@yaks/testing'

const doc = {
  $defs: {
    mail: { component: true },
    settle: {
      rule: true,
      match: '.mail, +!queued',
      before: ['sweep'],
      optimistic: true,
    },
    send_mail: {
      effect: true,
      created: ['mail'],
      tries: 3,
      option: 'sending',
      target: '.mail',
    },
  },
}
equal(loadVocab(doc).all, ['mail'])
equal(rulesIn(doc), [{
  name: 'settle',
  match: '.mail, +!queued',
  before: ['sweep'],
  optimistic: true,
}])
equal(rulesIn({ kinds: { mail: { with: { queued: { at: 'now' } } } } }), [{
  name: 'mail.queued',
  match: '.mail, +!queued, +queued.at=now',
  description: 'a mail carries queued',
}])
equal(effectsIn(doc), [{
  name: 'send_mail',
  created: ['mail'],
  tries: 3,
  option: 'sending',
  target: '.mail',
}])
```

Effect declarations carry `created` and `removed` component lists, `changed`
component or property lists, `match`, `start`, `active`, `target`, `eligible`,
`option`, `tries`, `idempotent`, `priority`, `resource` and `fifo`. At least one
of `created`, `changed`, `removed`, `match` or `start` must owe work.
[@yaks/effects](../effects/README.md) defines their execution;
[@yaks/graph](../graph/README.md#rules) executes rules. These loaders read
declarations without parsing queries or running either kind of work.

`option` names a boolean option of the declaring plugin: `option: 'sending'`
owes runs only with `with: { sending: true }`. Graph writers and effects workers
apply the same gate. `target` limits commit triggers to subjects matching its
query before or after the write; a matching subject losing a component or moving
out of the query still owes its reconciliation. An `eligible` query must match
the subject after the write and when the run is dispatched.

## A vocabulary as entities

The **meta vocabulary** is `metaDoc`, the components that describe a vocabulary
as [bundles](../graph/README.md#data-model) in a graph. Its `./vocab` export
lets a host compose it alongside [@yaks/doc](../doc/README.md) and
[@yaks/edge](../edge/README.md).

| Component    | Describes                                                       |
| ------------ | --------------------------------------------------------------- |
| `_namespace` | A vocabulary document's namespace: a package or an app          |
| `_comp`      | A declared component and its namespace                          |
| `_kind`      | A declared kind: what it is, what it carries with, its prefix   |
| `_extends`   | A component extension, its namespace and its added status rungs |
| `_prop`      | A property, its component, order and namespace                  |
| `_effect`    | A declared effect, its namespace and what owes it a run         |
| `_before`    | An edge from a `_kind` to a `_kind` it sorts before             |
| `_vocab`     | A mark left by stored descriptions; nothing writes it           |

These components are `wire: false`. `_namespace`, `_comp`, `_kind`, `_extends`,
`_prop` and `_effect` carry `doc` for their name and description; a `_kind`'s
`doc.title` is its `title` where it has one. Keywords without their own meta
vocabulary property are retained verbatim in `keywords`, including extension
keywords and native JSON Schema keywords. Type unions remain lists.

Each row's eid is its word's identity, the `$id` its document gives it: the
namespace's, a component's, a property's, a kind's declared under `kinds`, an
effect's. A rename changes `name` and keeps the row. A word without a `$id` is
where its labels derive (`labelled`), as every row was before identities; a
component's own kind derives from the component's identity. An `_extends` is no
word: it derives from its component and namespace.

`toBundles(doc, derive, vocab?)` projects component, kind and effect
declarations; tools and rules are omitted. `derive` hashes a sentence into an
eid (@yaks/graph `derivedEid`). An `extends` entry names its component by the
`$id` it carries, else by the one `vocab` holds by that label; a `before` names
a kind the same way. A kind is a
`_kind{name, namespace, is, with, prefix, examples}` row whichever way it is
declared, under `kinds` or as a component of its own name, so
`._kind.name=decision` answers what makes a decision; the component row does not
repeat its `kind`, `prefix` or `before`. `fromBundles` reconstructs one
vocabulary document per namespace, including extensions, kinds and effects, each
with the `$id` its row gives. A kind that is only the component of its own name
comes back on that component (`kind: true`), any other under `kinds`. A
`_before` edge naming an absent kind is omitted. `_vocab` is not produced by
`toBundles`.

```ts
import { derivedEid } from '@yaks/graph/identity'
import { docs } from '@yaks/vocab/vocab'
import { fromBundles, loadVocab, metaDoc, toBundles } from '@yaks/vocab'
import { equal } from '@yaks/testing'

const doc = {
  label: '@example/catalog',
  $defs: {
    book: {
      component: true,
      kind: true,
      properties: { title: { type: 'string', minLength: 1 } },
    },
  },
}
const rows = toBundles(doc, derivedEid)
const [restored] = fromBundles(rows)
equal(docs, [metaDoc])
equal(restored.label, '@example/catalog')
equal(restored.$defs?.book.properties?.title.minLength, 1)
equal(loadVocab(restored).all, ['book'])
```

## Comparing declarations

`same` compares type unions as sets and compares formats, ignoring description
and other keywords. `changed` compares `$defs`, including tool entries, and
reports `dropped`, `added` and `retyped` names. A property is named
`definition.property`; a retyped name is also added.

```ts
import { changed, same } from '@yaks/vocab'
import { equal } from '@yaks/testing'

equal(same({ type: ['string', 'array'] }, { type: ['array', 'string'] }), true)
const was = {
  $defs: {
    book: {
      component: true,
      properties: {
        price: { type: 'number' },
        title: { type: 'string' },
      },
    },
  },
}
const next = {
  $defs: {
    book: {
      component: true,
      properties: {
        price: { type: 'string' },
        pages: { type: 'integer' },
      },
    },
  },
}
equal(changed(was, next), {
  dropped: ['book.title'],
  added: ['book.price', 'book.pages'],
  retyped: ['book.price'],
})
```

These helpers read no stored data. The store decides which populated
declarations can change and how to migrate them.

## Numeric constraints

A **score** is a finite weighted sum declared as `{ sum: [...] }`. Each **term**
selects the complete component or bounded array members with `each`, filters
exact fields with `where`, and multiplies its `product` of **factors**. A factor
is a number or `{ field, default?, inverse? }`; an inverse divides by a positive
field value. A **numeric constraint** declares
`{ name, value, maximum, message }`, with a score as `value`.

```ts
import { constraintErrors, numberOf } from '@yaks/vocab/constraints'
import { equal } from '@yaks/testing'

const value = {
  sum: [{
    each: 'effects',
    where: { kind: 'damage' },
    product: [{ field: 'scale' }, { field: 'hits', default: 1 }],
  }],
}
equal(
  numberOf(value, {
    effects: [
      { kind: 'damage', scale: 2, hits: 3 },
      { kind: 'damage', scale: 4 },
      { kind: 'healing', scale: 20 },
    ],
  }),
  10,
)
equal(
  constraintErrors([
    { name: 'damage', value, maximum: 12, message: 'Damage exceeds 12' },
  ]),
  [],
)
```

`numberOf` bounds scores to 100 terms, products to 16 factors and selected
arrays to 100 objects. It refuses non-finite factors, invalid reciprocals and
negative scores. `constraintErrors` checks declaration shape; a schema plugin
checks the maximum on the complete patched component.

## Limits

The root export has no platform-specific storage or external runtime dependency.
`@yaks/vocab/tools` uses `@cfworker/json-schema` without generating code,
including in Cloudflare Workers. Both can run in Deno and Node through JSR.

This package declares and reads metadata. Storage belongs to
[@yaks/ram](../ram/README.md), [@yaks/sqlite](../sqlite/README.md) and other
adapters; writes and rule execution belong to [@yaks/graph](../graph/README.md);
full instance checking belongs to `admitSchema` from
[@yaks/graph/schema](../graph/README.md#admission-and-schema-checks). References
do not grant access or restrict who may read an entity.
