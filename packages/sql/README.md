# @yaks/sql

Build SQL as data and compile [query ASTs](../query/README.md#query-model)
against a [vocabulary](../vocab/README.md#vocabulary). Render the result as
SQLite text with bound parameters, or pass it to a driver. The package opens no
database; [@yaks/sqlite](../sqlite/README.md) supplies the storage adapter.

A **node** is a plain object with a `t` tag describing SQL, such as
`{ t: 'col', name: 'title' }`. An **expression** (`Expr`) is a node used as a
column value, condition or argument. A **statement** (`Stmt`) is a node an
engine can execute: a select, write or schema operation. A **parameter**
(`Param`) is a value bound to a statement's `?` placeholder.

**Raw** is SQL text with its parameters in order, made by this package:
`{ t: 'raw', sql: 'select ?', params: ['Dune'], … }`. `Compiled` is a type alias
for `Raw`. Callers build nodes; only this package constructs `Raw`, which can
also be embedded in another node.

## Compile a query

```sh
deno add jsr:@yaks/sql jsr:@yaks/query jsr:@yaks/vocab
```

```ts
import { bind, compile, render } from '@yaks/sql'
import { parse } from '@yaks/query'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab({
  $defs: {
    task: {
      component: true,
      type: 'object',
      properties: {
        status: { type: 'string' },
        priority: { type: 'number' },
      },
    },
  },
})
let ast = parse('.task.status=open .task.priority>=1')
let compiled = compile(ast, vocab)
equal(compiled.params, ['open', 1])
equal(render(bind(ast, vocab)).sql, compiled.sql)
```

`bind` resolves [paths](../query/README.md#query-model), coerces values to their
declared types, collects joins and returns a `Select`. `render` returns `Raw`;
`compile` calls both. Send `sql` and `params` together to the engine.
`BindOpts.now` fixes the moment relative time literals resolve against.
`BindOpts.absent` names component tables a file does not hold yet, for a reader
no writer has caught up: each reads as an empty relation of its columns, so a
query about it answers what it would before anyone wrote a row.

`@yaks/sql/core` provides SQL statements as data, rendering, and the driver
interface without loading query binding. `@yaks/sql/analytics` writes a select
as Cloudflare Analytics Engine SQL, which binds no parameters: every value is a
literal, and one holding a quote, a backslash or a control character is refused.
`@yaks/sql/query` adds query binding and compilation. The root export also
includes rule matching, death cascades, and statement batching.

`@yaks/sql/held` provides `held(limit, more)`, a cache bounded by the characters
it holds, which lets go of what was asked for longest ago. It is not the `held`
of `@yaks/sql`, which converts a boolean operand to its stored form.

## Exports

All exports are available from `@yaks/sql`; the table groups them by purpose.

| Part                  | Exports                                                                                                                     |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Query compilation     | `compile`, `bind`, `BindOpts`, `Compiled`, `screen`, `tallied`, `Unsupported`, `whole`                                      |
| SQL nodes             | `Expr`, `Query`, `Stmt`, `Select`, `Insert`, `Update`, `Delete`, schema-operation types, `Raw`, `Param`, and their builders |
| Rendering             | `render`, `shape`, `excerpt`, `isRaw`                                                                                       |
| Numeric lookup        | `lookup`                                                                                                                    |
| Drivers               | `Driver`, `Row`, `effect`, `scan`, `tally`, `revision`                                                                      |
| Property reads        | `Tag`, `tagOf`, `held`, `field`, `Derived`, `DerivedProp`, `ladders`, `derivedOf`, `worn`, `pinned`                         |
| Computed components   | `Backing`, `Backings`, `Held`, `eidOf`, `idOf`, `eidAt`, `visibleBacked`                                                    |
| Clause compilation    | `Extension`, `Compile`, `Site`, `OrderBy`, `Lead`, `Begin`, `Screen`, `claimed`                                             |
| Presence optimization | `ArchetypeSet`, `Matching`, `archetypeSet`                                                                                  |
| Rule compilation      | `rule`, `Plan`, `On`, `At`, `Gone`                                                                                          |
| Reference lookups     | `identity`, `Identity`, `walk`                                                                                              |
| Deletion lookups      | `doomSql`, `looseSql`, `narrow`, `DEEP`                                                                                     |
| Compound statements   | `Arm`, `arms`, `cut`, `ARMS`, `STOCK`                                                                                       |

[mod.ts](./mod.ts) lists every node type and builder.

## Build and render nodes

Builders such as `col`, `val`, `eq` and `select` make nodes. Queries support
joins, common table expressions, grouping, windows, compounds and subqueries.
Writes support upserts and `returning`. Schema operations include tables,
indexes, views, virtual tables, triggers, alterations, drops and pragmas;
transaction operations and `explain query plan` are statements too.

```ts
import {
  among,
  col,
  each,
  eq,
  excerpt,
  insert,
  render,
  renderStable,
  select,
  shape,
  table,
  val,
} from '@yaks/sql'
import { equal } from '@yaks/testing'

let read = render(select({
  cols: [col('title')],
  from: table('book'),
  where: eq(col('author'), val("O'Brien")),
}))
equal(read.sql, 'select "title" from "book" where "author" = ?')
equal(read.params, ["O'Brien"])
equal(render(insert('book', { title: 'Dune' })).params, ['Dune'])

// A short collection costs no parameters; a larger one uses one.
equal(render(among(col('id'), each([1, 2, 3]))).params, [])
let many = Array.from({ length: 1000 }, (_, i) => i)
equal(render(among(col('id'), each(many))).params, [JSON.stringify(many)])
// A host that keeps prepared statements by their text binds every one.
equal(renderStable(among(col('id'), each([1, 2, 3]))).params, ['[1,2,3]'])

let schema = render({
  t: 'create table',
  name: 'book',
  cols: [{ name: 'title', type: 'text', default: val("O'Brien") }],
})
equal(schema.sql, `create table "book" ("title" text default 'O''Brien')`)
equal(schema.params, [])
equal(shape(schema), 'create table "book" ("title" text default ?)')

// What a trace keeps: the shape, cut short with how many parameters it binds.
// A statement binds at most the engine's limit (100 by default); each value
// past it is written as a literal.
let batch = render(
  insert('book', ...Array.from({ length: 300 }, (_, i) => ({ title: `${i}` }))),
)
equal(
  excerpt(batch, 64),
  'insert into "book" ("title") values (?), (?), … (100 parameters)',
)
```

Nor is a statement longer than workerd reads, 100,000 bytes, for repeating a
relation. A common table expression marked `shared` reads nothing from the scope
it stands in, as a visibility scope's relations don't. Past that length, one
written in several scopes is written once at the statement's top.

SQLite keeps each table, index, view and trigger as the text that made it. To
make one again in another file, `definition` reads that text back into its node.
It throws on anything the nodes cannot say, such as a collation. `canonical`
gives the one text `render` writes for a definition, so two of them compare
however each was spaced or quoted:

```ts
import { canonical, definition } from '@yaks/sql'
import { equal } from '@yaks/testing'

let kept = 'CREATE TABLE book (title TEXT)'
equal(definition(kept).t, 'create table')
equal(canonical(kept), canonical('create table "book"("title" TEXT)'))
```

Compose queries from nodes without writing SQL text:

```ts
import {
  as,
  col,
  eq,
  fn,
  join,
  lit,
  over,
  render,
  select,
  sub,
  table,
  unionAll,
  val,
} from '@yaks/sql'
import { equal } from '@yaks/testing'

let titles = select({ cols: [col('title')], from: table('book') })
let query = select({
  with: [{
    name: 'titles',
    q: unionAll(titles, select({ cols: [val('Untitled')] })),
  }],
  cols: [
    col('title', 'titles'),
    as(over(fn('row_number'), undefined, [col('title', 'titles')]), 'position'),
  ],
  from: table('titles'),
  joins: [
    join(table('book'), eq(col('title', 'book'), col('title', 'titles'))),
  ],
  where: eq(col('title', 'titles'), sub(select({ cols: [val('Dune')] }))),
})
equal(render(query).params, ['Untitled', 'Dune'])
equal(render(query).sql.includes('row_number() over'), true)
equal(
  render(select({ cols: [lit(1)], from: { t: 'from', q: titles } })).params,
  [],
)
```

Writes are nodes too; upserts bind their update values after their inserted
values:

```ts
import { col, eq, insert, render, val } from '@yaks/sql'
import { equal } from '@yaks/testing'

let write = {
  ...insert('book', { title: 'Dune' }),
  upsert: [{ on: [col('title')], set: { title: val('Dune Messiah') } }],
  returning: [col('title')],
}
equal(render(write).params, ['Dune', 'Dune Messiah'])
equal(
  render({
    t: 'update',
    table: 'book',
    set: { title: val('Dune') },
    where: eq(col('id'), val(7)),
  }).params,
  ['Dune', 7],
)
equal(
  render({ t: 'delete', from: 'book', where: eq(col('id'), val(7)) }).params,
  [7],
)
```

Schema nodes inline values that SQLite stores for later execution. Transaction
nodes name the engine's transaction operations:

```ts
import { col, insert, render, select, type Stmt, table, val } from '@yaks/sql'
import { equal } from '@yaks/testing'

let statements: Stmt[] = [
  { t: 'create index', name: 'by_title', on: 'book', cols: [col('title')] },
  { t: 'create view', name: 'titles', q: select({ cols: [val('Dune')] }) },
  { t: 'create virtual table', name: 'search', using: 'fts5', args: ['title'] },
  {
    t: 'create trigger',
    name: 'added',
    timing: 'after',
    event: 'insert',
    on: 'book',
    body: [insert('log', { message: 'added' })],
  },
  { t: 'alter table', table: 'book', add: { name: 'author', type: 'text' } },
  { t: 'drop', kind: 'view', name: 'titles', ifExists: true },
  { t: 'pragma', name: 'journal_mode', value: 'wal' },
  { t: 'explain query plan', of: select({ from: table('book') }) },
]
equal(
  statements.map((statement) => render(statement).params),
  statements.map(() => []),
)
equal(render(statements[1]).sql, `create view "titles" as select 'Dune'`)
equal(render(statements[3]).sql.includes("values ('added')"), true)
equal(render({ t: 'begin', mode: 'immediate' }).sql, 'begin immediate')
equal(render({ t: 'savepoint', name: 'write' }).sql, 'savepoint "write"')
equal(render({ t: 'rollback', to: 'write' }).sql, 'rollback to "write"')
equal(render({ t: 'release', name: 'write' }).sql, 'release "write"')
equal(render({ t: 'commit' }).sql, 'commit')
equal(
  render({ t: 'pragma', name: 'incremental_vacuum', arg: 100 }).sql,
  'pragma incremental_vacuum(100)',
)
```

Identifiers are quoted. Function, type, pragma and module names are checked;
operators come from a fixed list. `val` binds a parameter except where SQLite
stores SQL to execute later (triggers, views, defaults, checks and partial index
conditions); there it renders a quoted literal. `lit` always renders a literal.
AND and OR nest in halves to stay within SQLite's expression depth limit.
`shape` masks literals as well as leaving parameter placeholders visible, while
keeping identifiers for diagnosis. `excerpt` is the shape a trace keeps of a
statement it ran: at most 512 characters, and past that its start and how many
parameters it binds. Treat built nodes as immutable: rendering caches
parameter-free parts.

### Numeric lookup

`lookup(key, arms, { stable: true }, missing)` is a **numeric lookup**: it
selects the value paired with a finite numeric key. The first duplicate key
wins. Null and non-numeric keys return `missing` (null by default). Only the
selected value or default is evaluated, in each row where it is selected.

```ts
import { as, lit, lookup, select } from '@yaks/sql'
import { open } from '@yaks/sqlite/db'
import { equal } from '@yaks/testing'

let db = open(':memory:')
try {
  equal(
    db.query(select({
      cols: [as(lookup(lit(7), [[7, lit('seven')]], { stable: true }), 'word')],
    })),
    [{ word: 'seven' }],
  )
} finally {
  db.close()
}
```

The required `{ stable: true }` capability permits reading the key more than
once. The caller guarantees its value and numeric type remain fixed during the
row, including after SQL query flattening. A stored integer owner id is stable;
a volatile function or a column derived from one is not. Numeric lookup uses
balanced comparisons, so a large map does not walk every earlier key.

## Driver

A **driver** (`Driver`) is the synchronous boundary that executes statements.
Its `query` returns **rows** (`Row`), objects keyed by column name. An optional
`run` returns the number of rows changed, excluding triggers. `effect` uses
`run` when available and otherwise `query`; `scan` selects rows and `tally`
counts them.

This example supplies a driver that records the rendered statement. A storage
adapter supplies the engine connection.

```ts
import { type Driver, effect, insert, render, scan, tally } from '@yaks/sql'
import { equal } from '@yaks/testing'

let sent: string[] = []
let driver: Driver = {
  query: (statement) => {
    sent.push(render(statement).sql)
    return statement.t == 'select' && statement.cols?.[0]?.t == 'as'
      ? [{ n: 2 }]
      : [{ title: 'Dune' }]
  },
}
effect(driver, insert('book', { title: 'Dune' }))
equal(scan(driver, 'book', undefined, ['title']), [{ title: 'Dune' }])
equal(tally(driver, 'book'), 2)
equal(sent[0], 'insert into "book" ("title") values (?)')
```

Optional driver capabilities include `tx` for synchronous transactions (its body
returns a `Settled` value, anything but a promise), `extension` for native SQL
extensions, `template` for reusable empty schemas, `file` for a database file
needing a write lock before reads, `watch` for hearing a file change soon after
another connection commits to it, and `arms` for the engine's compound-select
allowance. Async engines wrap execution at their own boundary.

A **revision** is a connection-local invalidation token for a schema, catalog,
or data snapshot. `revision(driver, 'schema')` changes after DDL and after a
rollback that undoes DDL. Single-owner drivers observe statements through
`query`, `run`, and `tx` without issuing SQL; file drivers additionally read
SQLite's version pragmas to observe peer connections. A raw statement counts as
the statement it was rendered from; one without that origin is a query the
compiler lowered, and moves nothing. Extension loading and schema templates
invalidate snapshots conservatively.

```ts
import { revision } from '@yaks/sql'
import { open } from '@yaks/sqlite/db'
import { equal } from '@yaks/testing'

let db = open(':memory:')
let before = revision(db, 'schema')
equal(revision(db, 'schema'), before)
db.query({ t: 'create table', name: 'example', cols: [{ name: 'x' }] })
equal(revision(db, 'schema') > before, true)
db.close()
```

## SQLite layout and value types

The compiler targets the layout maintained by
[@yaks/sqlite](../sqlite/README.md): the `entity` table holds integer `id`,
string [eid](../graph/README.md#data-model), optional `num` and `archetype`.
Each stored [component](../graph/README.md#data-model) has a table with an
integer `entity` owner column. [References](../vocab/README.md#vocabulary) store
the target's integer id; reads project it to an eid. Deleted entities keep their
identity row and are listed in `tombstone`; compiled queries exclude them,
unless the read asks for `graves`, which matches each as an entity holding
nothing (how a deleted entity's number still names it, @yaks/id). A presence
predicate tests for a component row, including one whose properties are all
NULL.

Under a `visibility` scope, a deleted entity is seen only by a scope that would
have seen it as it last was, its existence included (`ghostly`). It holds no
component left to test, so the scope is tested against what the store's history
(the backing with `held`) last told it held. Where it is seen, a get answers its
tombstone, a reference names it, a reference operand finds it and `graves`
selects it; anywhere else it is as if it never was. A person's deleted draft is
seen by its author, whose scope admits a draft by them, and by no one else; an
entity whose history tells of nothing it held, born before the history or
holding only what it leaves out, is seen by no scope.

A **Tag** is the type used to coerce comparisons: a vocabulary
[scalar](../vocab/README.md#the-format), `enum` or `eid`. `tagOf` derives it
from a loaded property. `held` converts boolean operands to their stored form.
`field` maps a property named `entity` to `$entity`, reserving the table's
`entity` column for its owner.

```ts
import { field, held, tagOf, tallied } from '@yaks/sql'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab({
  $defs: {
    task: {
      component: true,
      properties: { done: { type: 'boolean' } },
    },
  },
})
equal(tagOf(vocab.prop('task', 'done')!), 'bool')
equal(held('true', 'bool'), '1')
equal(field('entity'), '$entity')
equal(
  ['number', 'text', 'bool'].map((tag) =>
    tallied(tag as 'number' | 'text' | 'bool')
  ),
  ['number', 'text', 'number'],
)
```

## Derived properties

A **derived property** (`DerivedProp`) supplies an expression for reading a
property, keyed by `component.property` in a **Derived** map. It reads a
computed property or overrides a stored property's read. `expr(owner)` receives
the expression naming the entity's integer id. `tag` controls comparisons;
`values` supplies enum members and `deps` adds component joins.

`select(values)` optionally supplies the exact owner set for equality.
`test(owner, values)` supplies the same predicate for one owner, used by bounded
and correlated reads, and by a query that also filters a stored property by
value, whose rows that filter narrows first
(`.session.operator=true
.session.status=running` tests 876 sessions instead of
selecting among all 18,503). Both receive typed literal operands and may return
`undefined` to retain `expr`; projection and other operators always use `expr`.
Their table reads follow the caller's entity and component visibility. All three
hooks receive an optional final `scope` argument: `scope.masked` names
components with visibility policies. A stored archetype cannot prove their
visible presence, so a hook using archetypes must use component reads in that
scope.

```ts
import { compile, type Derived, lit, worn } from '@yaks/sql'
import { parse } from '@yaks/query'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab({
  $defs: {
    task: {
      component: true,
      properties: { rank: { type: 'number', computed: true } },
    },
  },
})
let derived: Derived = { 'task.rank': { tag: 'number', expr: () => lit(10) } }
equal(compile(parse('.task.rank>=5'), vocab, { derived }).params, [5])
equal(worn(vocab, derived)('task', 'rank'), true)
equal(worn(vocab)('task', 'rank'), false)
```

A derived property reads NULL without its component unless `worn: false` lets it
answer without the component. `text(stored)` optionally reads a replaced value
directly, for example when maintaining full-text indexes from old and new
trigger values.

`apart: true` marks an expression so long that compiling it costs more than
running a statement, as `session.status` is. A SQLite store reading whole
entities builds one statement for each set of components an entity wears; a
property read apart stays out of them, and its component has a statement of its
own, compiled once.

A vocabulary [ladder](../vocab/README.md#kinds-and-status) needs no caller
entry: `ladders` builds its status expression. `derivedOf` combines those
expressions with the caller's map, whose entries win.

```ts
import { derivedOf, ladders, lit } from '@yaks/sql'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab({
  $defs: {
    job: { component: true, status: { failed: 'failed', default: 'pending' } },
    failed: { component: true },
  },
})
equal(ladders(vocab)['job.status'].values, ['failed', 'pending'])
let override = { tag: 'enum' as const, expr: () => lit('pending') }
equal(derivedOf(vocab, { 'job.status': override })['job.status'], override)
```

A store fills in the rows a query selected by reading each property again.
`pinned(query, vocab, derived)` is the registry for that gather: a derived
property the query's conjuncts equate with one of its `values` reads as that
value, bound as a parameter, so `.session.status=settled` computes each
session's status once, in the filter. Any other filter leaves the property to
its expression.

## Computed components

A **backing** (`Backing`) supplies the rows of a component declared
`computed: true`, as a select with one row per entity, an integer `entity`
column and a column per property. `Backings` is keyed by component name. These
entities have no row in the entity table. The **spine** is the source a query
selects its entities from: the entity table, or the backing's rows when the
query requires that computed component.

```ts
import {
  as,
  type Backings,
  col,
  compile,
  eidOf,
  idOf,
  select,
  table,
  type Tags,
} from '@yaks/sql'
import { parse } from '@yaks/query'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab({
  $defs: {
    event: {
      component: true,
      computed: true,
      properties: { value: { type: 'number' } },
    },
  },
})
let tag = '3f1c9e0d7b5a4c2e8f6d1b3a5c7e9f0a'
let backed: Backings = {
  event: {
    rows: select({
      cols: [as(col('id'), 'entity'), col('value')],
      from: table('events'),
    }),
  },
}
let tags: Tags = { event: tag }
equal(compile(parse('.event.value>=2'), vocab, { backed, tags }).params, [
  tag,
  2,
])
equal(eidOf(tag, 42), '0000002a' + tag)
equal(idOf(tag, eidOf(tag, 42)), 42)
equal(idOf(tag, 'unrelated'), null)
```

The store gives `tags` beside the backings (`Tags`): per component, a
32-character hex suffix identifying the store and component. A statement binds
each tag it reads rather than writing it into its text (`tagged`, `tagIn`), so
every store of a vocabulary shares one registry and one statement. `eidOf`
prefixes the integer id in at least eight hex digits; `idOf` reads it back and
`eidAt` builds that read as an expression. Reference paths into backings follow
their integer ids. A backed spine has no numbers, archetypes or tombstones; its
entities carry only its computed component. Other components' predicates are
answered without joining across the two id spaces. Missing backings or tags are
refused.

A backing's entities have no row a visibility policy can test, so a backing says
what each row tells of: `about` is a select of `entity` (the row's id), `about`
(an entity-table id) and `component` (the name of the component whose values the
row tells, or null). Under a scope, a row is seen when the scope admits an
entity it tells of, under that component's own scope where it has one, and of a
deleted entity, where the scope sees it (above): a deleted task's history is
seen by whoever saw the task, and a person's deleted draft's by its author
alone. A backing without `about` has no row any scoped read sees. A backing
whose rows are the store's history also says what each entity held when it last
told of it: `held(comp, props)` is a select of that component's rows as they
were last told, one per entity whose last change to it wrote it, with an integer
`entity` and a column per property (`Held`), a reference as the referent's
integer id. `visibleBacked(vocab, opts)` is the backings as the read's
`visibility` sees them; a scoped query and a scoped gather both read through it.

## Clause compilation

An **Extension** is a named contribution that compiles another package's
[clauses](../query/README.md#query-model). A **Site** gives it the vocabulary,
current time, `owner` expression, `join(comp)` to add a LEFT JOIN, and
`from(comp, as)` to read the component's source under an alias. A clause
compiler returns an expression or `null` to decline. Extensions run before
built-in compilation, in registration order; the first answer wins.

```ts
import {
  among,
  col,
  compile,
  eq,
  type Extension,
  select,
  table,
  val,
} from '@yaks/sql'
import { parse } from '@yaks/query'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

let labels: Extension = {
  name: 'labels',
  compile: {
    text: (clause, site) =>
      clause.kind == 'text'
        ? among(
          site.owner,
          select({
            cols: [col('entity')],
            from: table('label'),
            where: eq(col('value'), val(clause.value)),
          }),
        )
        : null,
  },
}
equal(compile(parse('poetry'), loadVocab({}), { extend: [labels] }).params, [
  'poetry',
])
```

`few(q)` optionally names the clause kinds an Extension compiles to a short list
of owners in hand in query `q`, as `.near` compiles to the ids of its nearest
few, and words on a ranked first page to the page's owners. A statement that
must hold one is answered from those owners: every other clause tests each of
them, as it would a few eids named (`.entity.eid=a,b`), rather than selecting
owners of its own for the list to be found among.

`order(value, site)` optionally handles `.order=` values that name no property.
It receives the value without a leading `-`. Its expression renders with
literals, and the hook runs again for an `.after` anchor's owner.

`lead(value, site, n)` optionally says where the first page of `n` in that order
lies, for a ranking that would otherwise rank every row to cut it
(`.order=hot`). It returns `rows`, a relation of the owner ids that can open the
page, and `floor`, an ascending rank no other row ranks above. The page is
ranked among `rows`, and among every row only when fewer than `n` of them pass
the query or the last of them does not rank above `floor`.

A **screen** (`Screen`) is a lazy statement selecting the integer `id` of each
entity admitted by the other filters, without ordering, limits or projections.
`begin(screen, q)` runs once per bind, with the query being bound, and lets a
reused Extension reset its state. The screen excludes that Extension's clauses
and returns `null` when there are no remaining filters. Ranking among these ids
before limiting preserves the other filters. A clause's `Site.screen` supplies
candidates for its own root owner scope; it is absent inside child filters and
when compiling another extension's screen. Its `maximum` reports a proven upper
bound on owner count, so a short owner list can drive keyed reads.
`Site.share(query)` supplies a source for an uncorrelated relation, sharing its
bound values across the current statement. Erasing an extension's clauses widens
nested Boolean filters and negative child tests, preserving every possible
match.

```ts
import { among, col, compile, type Extension, lit, select } from '@yaks/sql'
import { parse } from '@yaks/query'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab({
  $defs: {
    doc: {
      component: true,
      properties: { title: { type: 'string' } },
    },
  },
})
let candidates: unknown[] = []
let ranking: Extension = {
  name: 'ranking',
  begin: (screen) => {
    candidates.push(screen()?.params ?? null)
  },
  compile: {
    text: (_clause, site) => {
      let within = site.screen?.()
      return within
        ? among(
          site.owner,
          select({ cols: [col('id')], from: site.share(within) }),
        )
        : lit(true)
    },
  },
  order: (value, site) => value == 'rank' ? site.owner : null,
}
compile(parse('poetry .doc.title=Dune .order=rank .limit=2'), vocab, {
  extend: [ranking],
})
equal(candidates, [['Dune']])
```

The exported `screen` builds this statement for a whole query, and answers
`null` when no filter is left:

```ts
import { screen } from '@yaks/sql'
import { parse } from '@yaks/query'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab({
  $defs: {
    doc: {
      component: true,
      properties: { title: { type: 'string' } },
    },
  },
})
equal(screen(parse('.doc.title=Dune .limit=2'), vocab)?.params, ['Dune'])
equal(screen(parse('.limit=2'), vocab), null)
```

## Presence optimization

An **ArchetypeSet** resolves a vocabulary
[presence](../vocab/README.md#routing-and-references) test to the integer ids of
matching [archetypes](../archetype/README.md). `archetypeSet` combines a cache's
`matching` with the caller's current eid-to-integer-id map.

```ts
import { Archetypes } from '@yaks/archetype'
import { archetypeSet, compile } from '@yaks/sql'
import { parse } from '@yaks/query'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

let cache = new Archetypes()
let descriptor = cache.intern(['task'])
let archetypes = archetypeSet(cache, new Map([[descriptor.eid, 7]]))
let vocab = loadVocab({ $defs: { task: { component: true } } })
equal(compile(parse('.task'), vocab, { archetypes }).params, [])
equal(compile(parse('!task'), vocab, { archetypes }).params, [])
```

A mandatory positive presence test drives its stored component table directly,
so catalog reads do not walk unrelated entity history. Other presence predicates
retain their archetype composition. Beside such a driving table, the other
presence tests are probes of their own tables per row, unless the resolver says
it is `held` (in memory, read for nothing): then they are one archetype list.

The resolver must describe a complete, current catalog. `undefined` declines;
`[]` means nothing matches. Presence can then read `entity.archetype` instead of
a component table, including boolean combinations, reference paths, reverse
associations and `.kind`. Value comparisons still read their columns. Without a
resolver, presence reads the component's owner ids.

## Ordering, paging and aggregates

[Directives](../query/README.md#directives) control projections, aggregates and
windows. `.order=book.price` is ascending and a leading `-` makes it descending.
Paths can follow references. Explicit ordering uses descending entity number and
then integer id to break ties. Without explicit ordering, a `.limit` or `.after`
window reads newest first; a complete result reads oldest first. Unnumbered
entities use integer id alone, and so does a `.limit` window without `.order` or
`.after` whose every match holds a component that no numbered entity holds, as
the store's census says (`Census.numbered`): a page of `.edge.to=<eid>` then
reads its own rows through the index its filter seeks, instead of sorting every
match by a number none of them has. A `.limit` window in the order of an indexed
property, `.entry .order=-created.at .limit=20`, walks that property's index in
its order and stops at the page, sorting only each run of equal values by the
number and id; the entities with no value are read only when the walk cannot
fill the page. A filter an index seeks, or a needle few rows hold, bounds the
sort already and keeps the single statement. Under a test no index answers, a
component whose owners are few beside the entities, as the census counts them
(`sorts`), is read instead of the index: `.session !session.ended` tests the
newest few pages of sessions first and sorts every session only when those
cannot fill the page, where a walk that never fills it reads the whole index. A
`.after` cursor is bound like any other value, so every page of one query is the
same statement. A `.limit` is written into the statement, because SQLite
prepares a statement again each time its limit is bound.

```ts
import { compile } from '@yaks/sql'
import { parse } from '@yaks/query'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab({
  $defs: {
    book: {
      component: true,
      properties: { price: { type: 'number' } },
    },
  },
})
equal(compile(parse('.book .order=book.price .limit=2'), vocab).params, [])
let page = (after: string) =>
  compile(parse(`.book .after=${after} .fields=book.price .limit=2`), vocab)
equal(page('b1').params, ['b1', 'b1'])
equal(page('b1').sql, page('b2').sql)
equal(
  compile(parse('.book .count'), vocab).sql.includes('count(*) as "n"'),
  true,
)
equal(
  compile(parse('.book .tally=book.price'), vocab).sql.includes('group by'),
  true,
)
equal(
  compile(parse('.book .distinct=book.price'), vocab).sql.includes(
    'as "value"',
  ),
  true,
)
```

`.after` reads the anchor's order value even if it no longer matches the
filters. NULL sorts first ascending and last descending; `.order[last]=` asks
for `nulls last` ascending too, which SQLite still reads from the property's
index, and a page past the last valued row reaches the NULLs. Ties include NULL
values. With explicit ordering, a missing anchor starts at the first page.
Numeric cursors require a vocabulary declaring `entity.num`; an eid cursor also
works without numbering.

`.count` returns `value: ''` and `n`. `.distinct` returns `value`, and `.tally`
returns `value` and `n` per group. `tallied` permits numbers, priorities and
booleans as numbers, binary as binary, and text, enum or eid as text; other
types are refused. Reference aggregates group by the stored integer and read
each group's eid once. Absent values and empty text are dropped.

## Identity, references and walks

An **Identity** is an operand list split into `eids` and `numbered` ids, each a
number and its letter (`''` for a bare number). `identity` uses
[@yaks/id](../id/README.md) to read display ids such as `B-7` as the entity
numbered 7 in the B series, so `J-7` names nothing while no J series reaches 7;
a bare `7` names any entity numbered 7. A list of text binds as one JSON
parameter however long it is, and integers are spelled out in the statement
(`spelled`), binding nothing: a list SQLite reads from JSON costs a row per
member. One eid is an equality. A host that keeps its statements by their text
(`stable`, as yak.sh's driver does: `Driver.stable`) binds every list of more
than one value as one JSON parameter, so a read's text is the same whatever its
ids, and is prepared once. One value is an equality there too: SQLite cannot
tell that a JSON array holds no null, so a negated test against one rereads it
for every row.

```ts
import { compile, identity } from '@yaks/sql'
import { parse } from '@yaks/query'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab({
  $defs: {
    entity: {
      component: true,
      properties: { num: { type: 'number' } },
    },
  },
})
equal(identity('eid', 'b1,B-7'), {
  eids: ['b1'],
  numbered: [{ prefix: 'B', num: 7 }],
})
equal(compile(parse('.entity.eid=b1,b2'), vocab).params, ['["b1","b2"]'])
equal(compile(parse('.entity.eid=b1'), vocab).params, ['b1'])
equal(compile(parse('.entity.num=3,4'), vocab).params, [])
equal(compile(parse('.entity.num=3,4'), vocab, { stable: true }).params, [
  '[3,4]',
])
```

A reference equality drives the statement from its column's index. So does an
equality at the end of a reference path, `.session.persona.persona.home=P-1`,
when indexes can answer every hop: it is read from the far end (the personas
homed at P-1, then the sessions wearing one), as one set the root reference is
sought in, whatever tests stand beside it. Any other path is read forward, one
correlated lookup per row.

[Reverse associations](../vocab/README.md#routing-and-references) compile to
correlated EXISTS or count subqueries, which preserve one outer row per entity.
A child filter whose path turns back again
(`.members_person.member.space.members_space.member.person=P`, the people seated
beside P) is read as the owners each child set names, innermost first, from the
child's own reference column. `.refs=<eid>` finds backlinks across reference
properties, one seek of each reference column's index, cutting compound selects
to fit the engine limit. Each backlink predicate binds its target once,
regardless of the number of reference columns, and reads about the rows that
point at it, however common another value is in the same column. A window of
backlinks in the default order (`.refs=<eid>&.limit=200`) costs about its page:
when the entity has more than 10,000 references the statement walks the newest
entities in order and keeps the referrers among them, and otherwise it looks up
each referrer and sorts them. [Walks](../query/README.md#walks-and-qualifiers)
compile reference chains to a recursive common table expression. The exported
`walk` accepts a one-step query projecting `from` and `to` integer ids; edge
packages supply their own step.

```ts
import { compile } from '@yaks/sql'
import { parse } from '@yaks/query'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab({
  $defs: {
    book: { component: true },
    review: {
      component: true,
      properties: {
        book: { type: 'string', ref: 'book' },
        stars: { type: 'number' },
      },
    },
    fork: {
      component: true,
      properties: { from: { type: 'string', ref: 'entity' } },
    },
  },
})
equal(compile(parse('.reviews>=5'), vocab).params, [5])
equal(compile(parse('.reviews.review.stars=5'), vocab).params, [5])
equal(compile(parse('.review.book.book'), vocab).sql.includes('"__pl"'), true)
equal(compile(parse('.refs=b1'), vocab).params, ['b1'])
equal(compile(parse('.fork.from[<=3]->b1'), vocab).params, ['b1', 3])
```

A walk with no explicit depth bound deduplicates on integer id to terminate
cycles, and its recursion holds only entities that lead further, at most the
query package's `WALK_LIMIT` of them. The answer is one hop from those and is
not limited itself. An explicit depth bound includes depth in the recursion.
Every step of a chained path traverses the whole chain; every hop must be a
reference.

A bundle of a [batch](../query/README.md#batches) carries a `join` clause. It
compiles to a test of the row's own slots against a select joining the other
bundles, each a derived table bound through the same dialect, so a visibility
scope covers them too. Variables that hold entities compare integer ids where
one of their slots is an entity the scope admitted, and eids elsewhere. A joined
query is lowered on every call rather than kept by shape.

## Rule compilation

A **Plan** is the shape `rule` accepts for a
[multi-entity match](../query/README.md#multi-entity-matches): patterns with
filters, gates, variable bindings and whether they only make entities. It is
structurally compatible with [@yaks/graph](../graph/README.md)'s `Match`. `rule`
produces one statement with `e0`, `e1`, … for matched eids and `v_<name>` for
variables. Shared variables equate stored integer ids or scalar values; mixing
those two forms is refused. The statement is not `distinct`: a binding it finds
twice is kept once by whoever reads the rows.

```ts
import { render, rule } from '@yaks/sql'
import { parse } from '@yaks/query'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab({
  $defs: {
    task: {
      component: true,
      properties: { priority: { type: 'number' } },
    },
  },
})
let statement = rule(
  {
    patterns: [{
      entity: 'task',
      filter: parse('.task.priority=1'),
      gates: [],
      binds: [],
      makes: false,
    }],
  },
  vocab,
  {},
  { touched: [7] },
)
equal(render(statement).params, ['[7]', 1])
equal(render(statement).sql.includes('distinct'), false)
```

`On.at` maps component names to tables or overlay sources; `On.gone` names the
removed-owner source for `-comp`. `On.touched` requires at least one pattern to
match an integer id the batch touched; each pattern starts from those ids in an
arm of its own, `union all`, so its cost follows the batch rather than the
tables. Within an arm each pattern is found in a select of its own, keyed on the
patterns before it, and comes back as JSON rows that `json_each` crosses into
the arm. SQLite reads an overlay by its key only by folding it into the select
naming it, which copies that select once per overlay arm, so a select holding
every pattern grew exponentially with them; one per pattern keeps a statement
proportional to its patterns times its arms. Each pattern is bound correlated,
testing the row in hand, and a gate is a `not exists`: an overlay read any other
way is copied whole. Omit it to read the whole committed graph. Collections are
evaluated by the storage adapter. Multi-hop variable bindings are not routed
through their full path yet.

## Deletion lookups and compound statements

`doomSql` selects entities deleted by reference
[death declarations](../vocab/README.md#routing-and-references), including the
seed, with `eid`, `num` and `depth`. `looseSql` selects surviving references
with `comp`, `prop`, `eid` and `ord` for the graph to detach or release. These
functions return lists of statements; the graph decides the writes. Both take
the file's **Lacks** (`{absent, lacking, unindexed}`, what a store's survey
finds it does not hold yet), so a store behind its vocabulary is read for the
tables, columns and indexes it has.

`cut` splits a list into groups of a compound select's width.

```ts
import { cut, doomSql, looseSql, narrow } from '@yaks/sql'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab({
  $defs: {
    note: {
      component: true,
      properties: {
        about: { type: 'string', ref: 'entity', death: 'cascade' },
        related: { type: 'string', ref: 'entity', death: 'detach' },
      },
    },
  },
})
equal(narrow(vocab), true)
equal(doomSql(vocab, ['p1'])[0].params, ['p1'])
equal(looseSql(vocab, ['p1'])[0].params, ['p1', 'note', 'related'])
equal(cut([1, 2, 3], 2), [[1, 2], [3]])
```

`ARMS` is 4, leaving one term for a recursive seed under workerd's five-term
compound-select limit. `STOCK` is 400 for embedded engines with a larger
allowance. Cascade depth saturates at `DEEP` (32) to terminate cycles; the
reachable set is not depth-limited.

If `narrow(vocab)` is true, each closure fits in one statement and `looseSql`
repeats it so both lookups can run together. For wider vocabularies, execute
`doomSql` in rounds seeded with all eids found until no new ones appear, then
pass that closed set to `looseSql`.

## Limits

`Unsupported` names a feature this compiler cannot answer exactly, with the
refusing package in `by`. Unknown names use the vocabulary's `Unknown` error.

```ts
import { compile, Unsupported } from '@yaks/sql'
import { parse } from '@yaks/query'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

try {
  compile(parse('poetry'), loadVocab({}))
  throw new Error('expected a refusal')
} catch (error) {
  equal(error instanceof Unsupported, true)
}
```

Text terms need [@yaks/fts](../fts/README.md) or another Extension; `.near`
needs [@yaks/embedding](../embedding/README.md); edge-typed walks need
[@yaks/edge](../edge/README.md). A nested reverse association other than a child
filter read as a set (a count, an absence, a negation) and reverse child
predicates reading entity metadata are unsupported. JSON-valued properties
permit presence tests and whole-value projections, but not comparisons, ordering
or aggregation. The `~=` predicate matches a literal substring of a text
property with or without a substring index. Non-ASCII needles scan the matching
component's values using Unicode lowercase.

The package is pure TypeScript and uses `@yaks/query`, `@yaks/vocab` and
`@yaks/id`. Execution requires a compatible driver and the expected layout;
[@yaks/match](../match/README.md) evaluates queries over bundles in memory.

## Statement code names

`statement(stmt)` names the statement's structural table and verb for runtime
spans. `writing(stmt)` distinguishes inserts, updates and deletes. Neither
helper inspects rendered SQL or bound values; a lowered statement retains its
origin's name.

```ts
import { col, eq, select, statement, table, val, writing } from '@yaks/sql'
import { equal } from '@yaks/testing'

let stmt = select({
  from: table('book'),
  where: eq(col('title'), val('private')),
})
equal(statement(stmt), 'book select')
equal(writing(stmt), false)
```

## Statement capability

A **statement capability** runs SQL AST statements over a host's storage without
exposing its driver, connection or files. `Statements` offers `query`, coherent
`revision` tokens, `ownership`, the engine's compound-select limit `arms`, and
`atomic` for a unit of work. Its body is synchronous (`Settled`), since an
adapter's transaction may commit when the body returns. Await its result: an
adapter may wait asynchronously for another writer before entering the body.
`statements(storage)` requires the optional capability on a storage adapter; it
refuses if none is offered.

`ownership: 'shared'` means other hosts can write this storage. Revision tokens
include their commits, schema changes and rollback. `atomic` participates in the
graph's transaction, nesting its rollback boundary rather than opening an
unrelated connection. Named `facilities` let an adapter supply engine features
without handing a plugin a native-library path.

```ts
import { statements } from '@yaks/sql'
import { equal, throws } from '@yaks/testing'

await throws(() => statements({}), 'this storage offers no SQL statements')
equal(typeof statements, 'function')
```

A **write log** (`WriteLog`) is the capability beside it: the rows
`@yaks/api/log` reads and writes on the graph's connection, in no vocabulary.
`@yaks/sqlite/writes` provides it.

The [SQLite adapter](../sqlite/README.md) binds these capabilities. Drivers stay
with adapters; plugins holding a statement capability do not control transaction
statements or load arbitrary extensions.
