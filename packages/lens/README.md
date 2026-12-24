# @yaks/lens

Pure, compiled changes between JSON document versions. `document(ops)` gives
`put` (old to current) and `get` (current to old); it, `documentChain`,
`history` and `timestamp` are [@yaks/fp/lens](../fp), below the packages whose
formats declare changes, and this package re-exports them. Graph batches add
patch and read-view semantics through `compile(rows, speaks)`, plus `ask` for
old query ASTs, `schema` for old vocabulary declarations, and `find` for stored
rows still carrying old properties. This package owns the private
`_lens{package, step, ops}` declarations and the graph plugin.

## Terms

- An **op** is one change to a JSON document, such as a rename.
- A **lens** applies a list of ops in both directions: `put` from old to
  current, `get` from current to old.
- A **step** is one dated list of ops, numbered by a UTC timestamp written
  `YYYYMMDDHHMMSS`.
- A caller **speaks** the timestamp of the last step it knows, one per package.
- A **view** is an op that retires a whole
  [component](../graph/README.md#data-model) while old reads and writes of it
  still work.
- The **mover** is whatever rewrites stored rows to the current shape.

| Export    | What it offers                                                                                                              |
| --------- | --------------------------------------------------------------------------------------------------------------------------- |
| `.`       | `document`, `documentChain`, `compile`, `lensesIn`, `described`, `versions`, `packageEid`, `history`, `timestamp`, `lenses` |
| `./vocab` | Private `_lens{package, step, ops}` declarations                                                                            |
| `./graph` | The graph's write normalization and read translations, over the renames a stack's manifest declares                         |

JSON paths use dots, or arrays of keys for names containing dots and array
indexes. A compiled operation list snapshots its declarations and copies only
changed document ancestors; inputs and defaults are never mutated. A missing
path stays missing, and JSON null stays data.

| Operation                            | Forward                                                                            | Inverse                   |
| ------------------------------------ | ---------------------------------------------------------------------------------- | ------------------------- |
| `rename: {from, to}`                 | Move a value                                                                       | Move it back              |
| `hoist: {from, to}`                  | Move to a shallower path                                                           | Plunge                    |
| `plunge: {from, to}`                 | Move to a deeper path                                                              | Hoist                     |
| `add: {path, default}`               | Fill a missing value                                                               | Remove that default       |
| `remove: {path, default}`            | Remove that default                                                                | Fill it back              |
| `concat: {from, to, separator?}`     | Join string paths and `{value}` literals                                           | Split                     |
| `scatter: {from, to, keyword, key?}` | Spread a map into each destination entry's keyword                                 | Gather                    |
| `in: {path, ops}`                    | Apply operations within existing children, with `*` matching keys or array indexes | Reverse within each child |

```ts
import { document } from '@yaks/lens'
import { equal } from '@yaks/testing'

let lens = document([
  { rename: { from: 'options.positional', to: 'positional' } },
  {
    scatter: {
      from: 'options.short',
      to: 'input',
      keyword: 'short',
      key: 'value',
    },
  },
  {
    concat: {
      from: ['options.rest', { value: '...' }],
      to: 'positional',
      append: true,
    },
  },
  { remove: { path: 'options', default: {} } },
])
let old = {
  options: { positional: ['app'], rest: 'files', short: { n: 'limit' } },
  input: { limit: { type: 'number' } },
}
let current = lens.put(old)
equal(current, {
  positional: ['app', 'files...'],
  input: { limit: { type: 'number', short: 'n' } },
})
equal(lens.get(current), old)
```

`in` applies ops within existing children:

```ts
import { document } from '@yaks/lens'
import { equal } from '@yaks/testing'

let lens = document([
  { in: { path: '*', ops: [{ add: { path: 'done', default: false } }] } },
])
let old = { tea: { qty: 1 }, milk: { qty: 2, done: true } }
equal(lens.put(old), {
  tea: { qty: 1, done: false },
  milk: { qty: 2, done: true },
})
```

A change to the vocabulary's own declaration format is one of these steps: see
[@yaks/vocab](../vocab), "Older documents".

## What each op can invert

Inverse domains are explicit. Add/remove cannot reconstruct arbitrary removed
data: removing a value different from its declared default refuses. Concat
requires strings and a separator between multiple variable parts, and refuses
values containing that separator; literals allow reversible prefixes/suffixes.
`append: true` consumes the last matching array entry on inverse, so an ordinary
positional without a rest suffix remains unchanged; `absorb: true` with it drops
what the list already says for a joined part. `in` takes `where`, the values a
child holds for its operations to apply, and names the child that refused.
Scatter requires existing destination objects and unique gathered keys;
`key: 'value'` turns `{n: 'limit'}` into `input.limit.short: 'n'`. Conflicting
destinations refuse. Empty containers survive moves. Inverses canonicalize
omitted defaults and empty maps/lists rather than inventing metadata to
distinguish equivalent empty declarations. Hoist/plunge destinations must be
strictly shallower/deeper; paths cannot contain their own source. Array index
moves address the resulting array after source consumption; `in` is useful for
transforming array entries.

## Steps and timestamps

Calendar dates are validated, as in `20261003140000`; steps need not be
contiguous or authored in declaration order. Speaking a timestamp means knowing
every step up to it. Translation applies only later steps, sorted by timestamp;
the inverse runs them in reverse. Steps are immutable once landed. Re-stamp a
branch's new step before landing if another branch has already landed a later
timestamp; inserting an earlier step would change what an existing timestamp
means.

For JSON file formats, `documentChain(steps, speaks)` compiles that suffix. An
omitted `speaks` (or zero) means before all changes. A file format that says in
the document which steps it holds is `format(name, steps)` of @yaks/fp/lens.
`history(steps).version` returns the current timestamp, or zero for an empty
history. `document(ops)` remains the primitive for one operation list.

```ts
import { documentChain, history, type Op } from '@yaks/lens'
import { equal } from '@yaks/testing'

let steps: { step: number; ops: Op[] }[] = [
  { step: 20261003140000, ops: [{ rename: { from: 'title', to: 'name' } }] },
  { step: 20261004102000, ops: [{ rename: { from: 'name', to: 'heading' } }] },
]
let lens = documentChain(steps, 20261003140000)
equal(lens.put({ name: 'Cake' }), { heading: 'Cake' })
equal(lens.get({ heading: 'Cake' }), { name: 'Cake' })
equal(history(steps).version, 20261004102000)
```

## Graph changes

The graph stores steps as `_lens` rows and authors them with `lensesIn`. That
registration accepts graph renames and declared component views. Declaration
documents use the JSON operation lists above and require no graph rows. Graph
and JSON histories share the timestamp ordering and cutoff rules; JSON file
changes remain independent of graph component views.

A graph change can rename a comp.prop or retire a component with a declared
view. A declaring vocabulary carries its package name and an ordinary `$defs`
entry:

```ts
import { compile, lensesIn, versions } from '@yaks/lens'
import { equal } from '@yaks/testing'

let docs = [{
  label: 'kitchen',
  $defs: {
    title: {
      lens: true,
      step: 20261003140000,
      ops: [
        { rename: { from: 'recipe.title', to: 'doc.title' } },
      ],
    },
  },
}]
let lens = compile(lensesIn(docs))
equal(lens.put([{ entity: { eid: 'cake' }, recipe: { title: 'Cake' } }]), [
  { entity: { eid: 'cake' }, recipe: {}, doc: { title: 'Cake' } },
])
equal(Object.values(versions(docs)), [20261003140000])
```

`lensesIn` reads entries ignored by `loadVocab`, derives the namespace's row
(@yaks/vocab `labelled`) and step identities, and validates each package's
timestamp history. `described` produces missing rows. Steps are append-only:
changing operations at an existing step or inserting a new step before a
retained later step refuses instead of reinterpreting an old caller.
`compile(rows, speaks)` composes the remaining steps and caches against their
content and the package version map. Without `speaks` it starts at zero, for the
mover. With current versions it returns identity functions.

## The graph plugin

`lenses()` translates writes and reads at the graph:

```ts
import { lenses, lensesIn, packageEid } from '@yaks/lens'
import { docs } from '@yaks/lens/vocab'
import { type Bundle, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab, metaDoc } from '@yaks/vocab'
import { equal } from '@yaks/testing'

let text = { type: 'string' }
let kitchen = {
  label: 'kitchen',
  $defs: {
    recipe: { component: true, properties: { title: text } },
    doc: { component: true, properties: { title: text } },
    title: {
      lens: true,
      step: 20261003140000,
      ops: [{ rename: { from: 'recipe.title', to: 'doc.title' } }],
    },
  },
}
let vocab = loadVocab([metaDoc, ...docs, kitchen])
let g = graph({ vocab, storage: ram(vocab), plugins: [lenses()] })
let pkg = packageEid('kitchen')
await g.apply([
  { entity: { eid: pkg }, _namespace: { name: 'kitchen' } },
  ...lensesIn([kitchen]),
], { trusted: true })

// A caller that knows no step of `kitchen`.
let speaks = { [pkg]: 0 }
await g.apply([
  { entity: { eid: 'cake' }, recipe: { title: 'Cake' }, $speaks: speaks },
])
let [now] = await g.get(['cake'])
equal(now.doc, { title: 'Cake' })
let [old] = await g.read('.recipe', { speaks }) as Bundle[]
equal(old.recipe, { title: 'Cake' })
```

The plugin declares `$speaks`, a package-eid to latest-timestamp map on writes.
Reads carry the same map in `ReadOpts.speaks`. No map means current: without
pending component views, normalization returns the exact inputs and reads no
rows. Pending views expand stored sources for current callers, including
version-pinned pages, until the mover consumes them.

A stack composes the plugin as `@yaks/lens/graph`. Its `store{name, manifest}`
is lent by the host, and the renames the manifest declares are read at the
package `@app/<name>`. Its `pending` option lists labelled documents whose steps
stored rows may not have moved past, such as @yaks/session/lens's `sessionLens`.
Given neither, it reads the `_lens` rows its graph keeps.

`lensDocAt(name, manifest)` is a manifest as the document those steps are named
by. `retainedLenses(was, next)` is what a deploy keeps when its code rolls back,
and `contractedLenses(manifest)` is the schema left once every step has moved.

A history may also begin with contiguous steps `0..n-1`, spoken as a count
`0..n`. Timestamp steps may follow them; the current version is then the
greatest timestamp, and a count selects its own suffix plus every timestamp
step.

For a rename, Omission is preserved, null clears a property, and moving a
property retains `recipe{}`. Removing the source aspect clears its moved
property without deleting the target's unrelated properties. Conflicting writes
to both names refuse before storing anything; `$was` preconditions translate by
the same mapping. Old reads copy `doc.title` back only onto entities carrying
`recipe{}`; `doc.title` remains readable because it existed in the old
vocabulary too. Raw subscription patches carry `ReadOpts.patch`: the adapter
reads stored source membership, without copying other stored properties, and
translates target removals into alias clears. A within-component rename removes
its replacement from the old view. For a subscription patch,
`get([patch], {facts: [held], patch: true})` uses the held row only to learn
whether an omitted source component exists; it never copies held properties.
Explicit source component removal stays a removal, and destination component
removal clears the old aliased property.

The mover uses `find` and `put`, explicitly clearing the old stored property
through its expanded vocabulary. `sources` names consumed properties and
excludes a name a later step restores; `find(admits)` skips sources that earlier
steps have already removed. A patch translation alone cannot clear a column the
new vocabulary no longer admits. The mover expands the vocabulary while rows
still carry that property, then drops the old column as soon as no rows need it.
The immutable lens chain remains in the graph: old reads and writes translate at
its boundaries even though the source property is no longer declared. A rollback
serves older code with the newest vocabulary and retained chain, so it does not
reintroduce the old column. This package owns neither storage movement nor kept
app versions, reload policy, rollback decisions, envelopes or tool arguments.

The mover reads the rows `find()` selects and writes what `put` makes of each.
Here the vocabulary still declares `recipe.title`, so the old column can be read
and cleared:

```ts
import { compile, lensesIn } from '@yaks/lens'
import { type Bundle, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

let titled = { component: true, properties: { title: { type: 'string' } } }
let kitchen = {
  label: 'kitchen',
  $defs: {
    recipe: titled,
    doc: titled,
    title: {
      lens: true,
      step: 20261003140000,
      ops: [{ rename: { from: 'recipe.title', to: 'doc.title' } }],
    },
  },
}
let vocab = loadVocab([kitchen])
let g = graph({ vocab, storage: ram(vocab) })
await g.apply([{ entity: { eid: 'cake' }, recipe: { title: 'Cake' } }])

let lens = compile(lensesIn([kitchen]))
let move = async () => {
  let rows = await g.read(lens.find()) as Bundle[]
  await g.apply(rows.map((row) => {
    let [next] = lens.put([row])
    return { ...next, recipe: { title: null } }
  }))
  return rows.length
}
equal(await move(), 1)
equal(await move(), 0)
let [cake] = await g.get(['cake'])
equal(cake.doc, { title: 'Cake' })
```

## Limits

The package moves no storage, keeps no app versions and decides no rollback.
Queries are rewritten for renames and component views only: the other ops
transform documents.

## Component views

A `view` op retires a whole component while preserving its old doors. It
declares `from`, the old `declaration`, a canonical membership `match`, and
`props`. Each property maps to a canonical `path` (optionally converting ISO
strings to numeric milliseconds with `convert: "milliseconds"`), an explicit
`retired` default, or an `ack` relation naming a request `component`, its source
`ref`, the companion `mark`, and the deterministic latest-row `order` path. An
omitted acknowledgement preserves it; null clears the represented marks; a
non-null write marks only a request addressed to the source entity.

Here `recipe{name, serves, rating}` is retired into `doc{title}` and
`dish{serves}`:

```ts
import { compile, lensesIn } from '@yaks/lens'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

let dishes = {
  doc: { component: true, properties: { title: { type: 'string' } } },
  dish: { component: true, properties: { serves: { type: 'integer' } } },
}
let kitchen = {
  label: 'kitchen',
  $defs: {
    ...dishes,
    recipe: {
      lens: true,
      step: 20261003140000,
      ops: [{
        view: {
          from: 'recipe',
          declaration: {
            component: true,
            properties: {
              name: { type: 'string' },
              serves: { type: 'integer' },
              rating: { type: 'integer' },
            },
          },
          match: '.dish',
          props: {
            name: { path: 'doc.title' },
            serves: { path: 'dish.serves' },
            rating: { retired: 0 },
          },
        },
      }],
    },
  },
}
let lens = compile(lensesIn([kitchen]))
let vocab = loadVocab({ $defs: dishes })

// An old write of `recipe{}` becomes the current components.
let [cake] = lens.put([
  { entity: { eid: 'cake' }, recipe: { name: 'Cake', serves: 8 } },
])
equal(cake, {
  entity: { eid: 'cake' },
  doc: { title: 'Cake' },
  dish: { serves: 8 },
})

// An old read sees `recipe{}` again.
let [old] = lens.get([cake], { vocab })
equal(old.recipe, { name: 'Cake', serves: 8, rating: 0 })
```

The graph interface translates whole changes: `put(bundles, {facts, vocab})` can
emit patches on more than one entity, and `get(bundles, {facts, vocab})` can
reconstruct a virtual source from related entities. The graph shell supplies
facts and repeats translation inside the write transaction. The core validates
old `$was` values against the old view and emits canonical transaction guards. A
graph read view selects canonical candidates, reconstructs whole old bundles,
then runs the caller's original query, projections and aggregates with its old
schema and supplied moment. Subscriptions include the relation's dependencies.

View sources are whole component names in `sources`; contracting one removes its
membership too. During expansion, unmoved source rows reconstruct through the
same pure migration for current and old reads. Normal partial writes consume a
pending source atomically, preserving its other values and historical marks;
explicit clears consume it too, so old data cannot reappear. Migration mode
preserves an equal or newer canonical saved moment and existing marks, and uses
the source's historical attribution for an acknowledged request. A lens step
with `live: false` remains rehearsal-only in the hosted mover.
