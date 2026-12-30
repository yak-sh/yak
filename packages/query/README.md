# @yaks/query

Parses query strings into a serializable AST, builds the same AST from code, and
completes query text against a loaded vocabulary. Use it for query input, query
builders, and interpreters that need one shared format.

`@yaks/query/core` exports the AST builders, parser, traversal, and time values
without loading completion or grammar teaching. The root export includes both.

## Queries as writes

`adopt(parse('.book.pages=500'), vocab)` returns `{ book: { pages: 500 } }`. The
vocabulary decides the type: numbers and booleans become their native values;
text, enums and references stay strings, even when they look numeric. `null`
(including quoted `"null"`) clears a property, `!book` removes a component, and
`.book` ensures it. Structured JSON and binary properties use bundles instead.

Board drops use `adopt` to inherit scalar equalities and the target of a forward
reference walk (`.filed.project-><id>`). Lists, ranges, comparisons, reverse
walks, and other filters pin down no single value and are ignored. With
`{ strict: true }`, explicit writes reject these instead of silently applying a
partial patch; they also reject unknown fields, invalid scalar types, duplicate
assignments, and removal mixed with patching. A value with spaces is quoted
(`.doc.title="two words"`); left bare, it ends at its first space, and the
strict refusal for the word after it says so and shows the value quoted. `adopt`
returns a grouped component patch; entity addressing and applying the patch
remain the caller's job. A computed `status` is read-only; its refusal names the
components in that component's vocabulary status ladder to write instead.

## Query model

A **query** describes which [entities](../graph/README.md#data-model) to select
and how to shape the answer, such as `.task.status=open .limit=20`. An **AST**
(abstract syntax tree) is the query's plain JSON representation:
`{ kind: 'and', clauses: [...] }`. A **clause** is one AST node, such as
`{ kind: 'text', value: 'crash' }`; `and` and `or` clauses contain other
clauses.

A **path** is a sequence of raw dotted names, such as `task.status` or
`review.book.doc.title`. A **predicate** is a clause with a path, an operator,
and a value, such as `.task.status=open`. The parser keeps paths as segments; a
[vocabulary](../vocab/README.md#vocabulary) determines what they name. A
[property](../graph/README.md#data-model) is named with its
[component](../graph/README.md#data-model): `.task.status`, never `.status`. A
name alone names a component: `.task`. Two forms say one thing however they are
written, so the parser reads them as it: `.eid=T-12` is `.entity.eid=T-12`,
since every entity has one eid, and a component written as a bundle writes it
with one property given one value, `.space{slug="chata"}`, is
`.space.slug="chata"`. `kinded(vocab, query)` reads a kind's name tested for
alone, where no component has it, as the components the kind is. With an app or
space selector, `.slug` reads the selected kind's slug, as in
`.app .slug=recipes`. If the selector leaves the kind ambiguous, use `.app.slug`
or `.space.slug`.

A read can use a short handle such as `#3b5bc70420` or prefix a full UUID with
`#`. Both forms are identity predicates and can be combined with filters. In a
strict rule match, the same spellings bind singleton resources.

A **name** in a path is a bare label (`cost`), a full label, which is a
namespace's label, a colon and the word (`yourname/trip:cost`, `media:failed`,
`@yaks/model:cost`), or an identity, a canonical UUID. Any of them may head a
clause under every prefix and in a directive's path:
`.yourname/trip:cost.euros>10`, `!@yaks/model:cost`,
`.fields=yourname/trip:cost.euros`, `.<comp uuid>.<prop uuid>>10`. The parser
keeps each as written; the vocabulary says what it names. `complete` offers a
word by the name its vocabulary lists it under, which is a full label only where
two namespaces share the label.

A query the graph keeps (a board's, a builder's) is stored with identities:
`identified(q, v)` writes each component, property and kind it names as its
identity, read as `v`'s reader reads it
([@yaks/vocab](../vocab/README.md#reading-in-a-namespace) `in`), and refuses a
bare label that means several words. `labeled(q, v)` writes a kept query back in
`v`'s reader's labels, so it reads the same after any of its words is renamed.

A **value** is the right-hand side of a predicate. A **scalar** keeps its raw
text (`{ kind: 'scalar', raw: 'open' }`); a **list** holds alternative values
(`open,done`); a **range** holds two ends (`1..5`, inclusive, or `1...5`,
excluding the end). The vocabulary determines whether a scalar is a number, a
[reference](../vocab/README.md#vocabulary), an enum member, or a time.

`parse()` checks syntax, not whether a property exists or an evaluator supports
it. [@yaks/sql](../sql/README.md) compiles the AST to SQL;
[@yaks/match](../match/README.md) evaluates it over
[bundles](../graph/README.md#data-model) in memory. This package stores no
entities and opens no database.

## Install

```sh
deno add jsr:@yaks/query
# or: npx jsr add @yaks/query
```

## Parse and build

Builders construct the same AST as the parser. They accept strings, numbers, or
value nodes; `coerce()` turns strings and numbers into scalars.

```ts
import { and, eq, le, list, parse } from '@yaks/query'
import { equal } from '@yaks/testing'

const query = parse(
  '.task.status=open .task.priority<=1 .task.team=frontend,backend',
)
equal(
  query,
  and(
    eq('task.status', 'open'),
    le('task.priority', 1),
    eq('task.team', list('frontend', 'backend')),
  ),
)
equal(JSON.parse(JSON.stringify(query)), query)
```

`stringify()` is the inverse: a tree written as the text `parse()` reads back to
it, for a door that carries only text. A value the grammar cannot say (an
equality on `a,b` or `1..5`) throws rather than become another query.

```ts
import { and, eq, parse, stringify, want } from '@yaks/query'
import { equal } from '@yaks/testing'

const tree = and(eq('doc.title', 'Two words'), want('entity'))
equal(stringify(tree), '.doc.title="Two words"&?entity')
equal(parse(stringify(tree)), tree)
```

## Exports

All exports are available from `@yaks/query`. `@yaks/query/paged` reads every
match of a query a page at a time (`directoryPages`, `directoryEach`, and
`batching`, which sends lines asked together as one batch).

| Part                      | Exports                                                                                                        |
| ------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Parsing                   | `parse`, `stringify`, `parseDot`, `tokens`, `untokens`, `conjoin`, `valued`, `cursor`, `ParseOpts`             |
| Predicates                | `eq`, `ne`, `contains`, `lt`, `le`, `gt`, `ge`, `present`, `absent`, `want`, `pred`, `bare`, `compares`        |
| Values and text           | `coerce`, `scalar`, `list`, `range`, `time`, `text`, `never`                                                   |
| Composition               | `and`, `or`, `map`                                                                                             |
| Walks                     | `walk`, `cutOf`, `WALK_LIMIT`, `WALK_DEPTH`                                                                    |
| Directives and references | `order`, `near`, `refs`, `hasRefs`, `count`, `distinct`, `tally`, `fields`, `field`, `every`, `limit`, `after` |
| Accessors                 | `clauses`, `directive`, `orderOf`, `nearOf`, `windowOf`                                                        |
| Batches                   | **`batch`**, `bundles`, `Join`, `Joined`, `Slot`                                                               |
| Rule instructions         | **`ensure`**, `gate`, `mutable`, `gone`, `resource`, `variable`, `declared`, `Declares`, `Set`                 |
| Multi-entity matches      | `parseMatch`, `MatchPart`                                                                                      |
| Time literals             | `isTimeLiteral`, `timeSpan`, `timeInstant`, `timeEdges`, `unitMs`, `Span`, `Edge`                              |
| Completion                | `complete`, `Completion`, `Cand`, `Source`                                                                     |
| Kept queries              | `identified`, `labeled`                                                                                        |
| Format help               | `OPERATORS`, `DIRECTIVES`, `FORMAT`, `Taught`                                                                  |
| AST types                 | `Query`, `Clause`, `Op`, `Value`, `Input`, and the node types in [ast.ts](./ast.ts)                            |

## Predicates and text

A **text term** is a clause containing search text, such as `crash`,
`"two words"`, or the prefix term `lemo*`. A bare word is a text term; a
component prefix or an operator identifies a clause. Malformed clauses throw
`SyntaxError` rather than becoming text terms.

| Written                       | Meaning                                   |
| ----------------------------- | ----------------------------------------- |
| `.p=v`                        | equals                                    |
| `.p=a,b,c`                    | equals any list member                    |
| `.p=1..5` / `.p=1...5`        | inclusive range / range excluding the end |
| `.p!=v`                       | not equal                                 |
| `.p~=v`                       | contains a literal substring              |
| `.p<v` `.p<=v` `.p>v` `.p>=v` | comparisons                               |
| `.comp` / `.comp.prop`        | present                                   |
| `!comp` / `!comp.prop`        | absent                                    |
| `?comp` / `?comp.prop`        | requested when present, without filtering |

On an entity's id, contains reads 6 to 64 hex digits as a piece of an id, the
way one is copied: a handle without its `#`, a short commit SHA, the first
groups of a UUID. `.entity.eid~=47e9678bdf` is the ids starting with it, with or
without a UUID's dashes (`idFragment`), which an index finds; hex from inside an
id names nothing.

A quoted value is one literal, as its author typed it: commas and `..` inside
quotes are text. Contains keeps its entire value as one scalar, quoted or not.
The other operators read list and range structure only outside quotes.

```ts
import {
  absent,
  and,
  bare,
  contains,
  eq,
  parse,
  parseDot,
  present,
  range,
  text,
  valued,
  want,
} from '@yaks/query'
import { equal } from '@yaks/testing'

equal(
  parse('crash .task.priority=1...5 !task.closed ?doc'),
  and(
    text('crash'),
    eq('task.priority', range(1, 5, true)),
    absent('task.closed'),
    want('doc'),
  ),
)
equal(parse('.doc.title~="two words"'), and(contains('doc.title', 'two words')))
equal(parse('lemo*'), and(text('lemo*')))
equal(parseDot('.task'), [present('task')])
equal(parseDot('task'), null)
equal(bare(present('task')), true)
equal(bare(present('task.status')), false)
equal(valued('.task.status=open'), true)
```

### Separators, grouping, and quoting

Whitespace, `&`, and commas between clauses mean AND. `|` means OR and binds
more loosely; parentheses group clauses. A comma inside a value makes a list,
with no spaces and no empty members. `.p=a,b` is one predicate; `.p=a, b`
throws. A comma between valued clauses can follow whitespace: `.p=a, .q=b`.

Quote values containing spaces, using single or double quotes; a backslash
inside quotes escapes the next character. A quoted value is one literal:
`.doc.body="Hi, there."` equals that sentence, and `.priority="1..5"` equals the
text `1..5`. A list of quoted values quotes each member, with the commas between
them outside the quotes: `.doc.title="Hi, there.","Bye"` selects either title,
and `.entity.eid=a,b` either id. A range quotes each end the same way, with its
`..` outside: `.created.at="30s ago"...now`. Code that builds a list from values
writes it with `listed()`, which quotes each member as it needs:
`` `.doc.title=${listed(titles)}` ``. Quoting the joined list instead makes it
one literal that matches nothing. A written word (`+comp.prop=`, `*comp.prop=`)
takes one value, so a list or range there is refused with a message saying to
quote it, never written as nothing. Unquoted `.doc.title~=two words` is a
predicate containing `two` followed by the text term `words`. Paths with
operators may omit the leading dot: `task.status=open` and `.task.status=open`
parse alike. Without an operator, `task` is a text term and `.task` tests
presence.

`conjoin()` combines query strings so each narrows the whole of the others,
grouping a string with a top-level `|` before joining it. `untokens()` writes a
line's tokens back as one line.

```ts
import { and, conjoin, eq, or, parse, tokens } from '@yaks/query'
import { equal } from '@yaks/testing'

equal(
  parse('.task.status=open (.task.priority=1|.task.priority=2)'),
  and(
    eq('task.status', 'open'),
    or(eq('task.priority', 1), eq('task.priority', 2)),
  ),
)

equal(tokens('.doc.title="two words" .count'), [
  '.doc.title="two words"',
  '.count',
])
equal(conjoin('.task|.note', '.doc', ''), '(.task|.note)&.doc')
equal(parse('task.status=open'), parse('.task.status=open'))
```

### Strict parsing and empty queries

`parse(q, { text: false })` refuses bare words. Quoted text terms remain
allowed. Suffix presence `.p!` and optional `.p?` are translated to `.p` and
`?p` for callers in kept app releases, including strict queries. The `.edges`
rider those releases send (`.edges`, `.edges[type,via]`, `.edges.peers=`,
`.edges.limit=`) asked for each row's edges, which no server fetches, so it
reads as no clause at all; an edge is an entity, read as a row
(`.cites&.edge.from=T-1`). `retired(parse(q))` lists the retired spellings a
query was written in, so a door can note who still sends them. `!=` requires a
value. If you write `.comp.prop!=`, the refusal suggests `.comp.prop` to test
presence. The form `.p=` throws with the accepted spelling. A spelling that can
mean only one thing reads as it: `!.p` as `!p`, `.p~v` as `.p~=v`, `.a?b` as
`.a&?b`, `.a{}` as `.a`, `.fields:a.b` and `.fields(a.b)` as `.fields=a.b`, and
`.order=a.b:desc` as `.order=-a.b`. An empty query has a `never` clause, which
selects nothing.

Parsed ASTs are frozen throughout and cached by query string and strictness.
Treat them as immutable; construct a different AST with builders or `map()`.

```ts
import { and, never, parse, text } from '@yaks/query'
import { equal, throws } from '@yaks/testing'

equal(parse(''), and(never()))
equal(parse('.drill!&.doc?'), parse('.drill&?doc'))
equal(parse('"crash"', { text: false }), and(text('crash')))
equal(
  (await throws(() => parse('crash', { text: false }))) instanceof SyntaxError,
  true,
)
equal(
  (await throws(() => parse('.task.status=open, done'))) instanceof SyntaxError,
  true,
)
equal(parse('!.task'), parse('!task'))
equal((await throws(() => parse('.doc.title='))) instanceof SyntaxError, true)
equal(Object.isFrozen(parse('.task').clauses[0]), true)
```

## Walks and qualifiers

A **walk** is a clause selecting entities reached by repeated traversal of a
path. `.requires->item-42` selects entities that reach `item-42`;
`.requires<-item-42` selects what `item-42` reaches. The vocabulary determines
whether the path names a relation, a reference property (`fork.from`), or a
chain of reference properties (`fork.from.entry.session`). The target is one
entity, by eid or human id.

A **qualifier** is an argument in brackets on a path. It can be an operator and
value (`<=3`), a key and value (`key=value`), or a bare word. A walk accepts one
depth cap (`[<=3]`) or the word `cut`; other clauses refuse qualifiers. Brackets
after an operator belong to the value, so `.doc.title~=x[1]` contains the
literal `x[1]`.

Without a depth qualifier, a walk carries no hop cap. It goes on from at most
`WALK_LIMIT` (10,000) entities, the target included, nearest first, which stops
a walk over a huge graph. Only an entity that something leads to counts, so a
walk with few of those answers everything it reaches, however many that is: a
project keeps all its tasks, since few of them have anything filed under them.
`.requires[cut]->item-42` asks whether that limit cut the walk short: it selects
`item-42` when it did, and nothing when the walk reached everything. `cutOf`
turns a query into the one asking this of its walks. `WALK_DEPTH` is an exported
constant of 16; `parse()` does not apply it to walks without a qualifier.

```ts
import { and, parse, walk } from '@yaks/query'
import { equal, throws } from '@yaks/testing'

equal(
  parse('.requires[<=3]->item-42'),
  and(walk('requires', '->', 'item-42', 3)),
)
equal(parse('.fork.from<-S-7'), and(walk('fork.from', '<-', 'S-7')))
equal(
  (await throws(() => parse('.task.status[<=3]=open'))) instanceof SyntaxError,
  true,
)
```

## Directives

A **directive** is a clause shaping the answer rather than selecting entities:
ordering, projection, aggregation, or pagination. `directive()` identifies these
clauses. Under OR, the parser lifts directives to the query's top-level clause
list, so `.task|.note&.limit=2` limits the combined selection. `.refs=<id>`
selects backlinks. The SQL and in-memory evaluators require a target id for
`.refs`. Use a property such as `.comment.target` or `!comment.target` to test
for a particular reference.

| Written                  | Requested answer                                                                |
| ------------------------ | ------------------------------------------------------------------------------- |
| `.order=hot`             | order by a ranking or a property path (`-created.at` descends)                  |
| `.order[last]=doc.title` | order by a property, the entities with no value last either way                 |
| `.near=42`               | similarity ranking relative to one entity                                       |
| `.refs=42`               | references to 42                                                                |
| `.count`                 | number of matches                                                               |
| `.distinct=comp.prop`    | distinct property values                                                        |
| `.tally=comp.prop`       | each property value with its count                                              |
| `.fields=pin.x,pin.z~`   | selected properties; `~` excludes that property from subscription notifications |
| `*` / `?*`               | every component of each selected entity                                         |
| `.limit=200`             | at most 200 entities; `0` requests none                                         |
| `.after=13882`           | continue past one entity, by number, human id, eid, or unique eid prefix        |

`.with=` and `.select=` are aliases for `.fields=`. `.sort=` is an alias for
`.order=`, including the `[last]` qualifier. `.take=` is an alias for `.limit=`.
Each `.fields=` entry may start with a dot, as in `.fields=.doc.title`. Write
filters directly, as in `.task.status=open`.

A property path through a reference in `.fields` requests what it reaches as its
own bundle, and a marker at the end of one (`.fields=member.space.featured`) is
read as whether the entity reached wears it. See
[graph projections](../graph/README.md#projections). The graph locates the
entity named by `.after` in the requested order, even if the entity is outside
the query's filter. A short eid prefix must name one visible entity. Use `#`
before a prefix of six or seven hex digits or a prefix that would be read as an
entity number. A missing or ambiguous anchor produces an error. An aggregate
uses every match and ignores `.order`, `.limit`, and `.after`.

An entity with no value for the ordered property sorts first ascending and last
descending, as SQL's `ORDER BY` puts NULL. The `[last]` qualifier puts it last
either way, so a column of titles ends with the entities that have none, and a
`.after` page past the last titled one reaches them. A ranking leaves nothing
without a value and refuses the qualifier.

```ts
import { order, parse, stringify } from '@yaks/query'
import { equal } from '@yaks/testing'

equal(parse('.order[last]=-doc.title').clauses, [order('-doc.title', true)])
equal(
  stringify(parse('.task .order[last]=-doc.title')),
  '.task&.order[last]=-doc.title',
)
```

A component with no properties is a **marker**. A direct marker selection such
as `.fields=doc.title,native` carries `native{}` where present, while keeping
`doc` narrowed to `title`. Raw row readers receive `1` or `0` for marker
presence. A read through a graph takes a component with properties
(`.fields=form`) as every property it has (`projection` in @yaks/graph); a raw
row reader still needs a property selection. `.fields=*` is `*`.

```ts
import {
  after,
  and,
  clauses,
  count,
  cursor,
  directive,
  distinct,
  every,
  fields,
  hasRefs,
  limit,
  near,
  nearOf,
  order,
  orderOf,
  parse,
  refs,
  tally,
  windowOf,
} from '@yaks/query'
import { equal } from '@yaks/testing'

equal(
  parse('.order=hot .near=T-42 .fields=pin.x,pin.z~ * .limit=2 .after=T-3'),
  and(
    order('hot'),
    near('T-42'),
    fields('pin.x', 'pin.z~'),
    every(),
    limit(2),
    after(3),
  ),
)
equal(
  parse('.count .distinct=task.status .tally=task.status'),
  and(
    count(),
    distinct('task.status'),
    tally('task.status'),
  ),
)
equal(parse('.refs=T-42 .refs !refs'), and(refs('T-42'), hasRefs(), refs()))
const query = parse(
  '.task|.note&.order=hot&.near=T-42&.limit=2&.after=book:dune',
)
equal(clauses(query).filter(directive).map((c) => c.kind), [
  'order',
  'near',
  'limit',
  'after',
])
equal(orderOf(query), 'hot')
equal(nearOf(query), 'T-42')
equal(windowOf(query), { limit: 2, after: 'book:dune' })
equal(cursor('T-3'), 3)
equal(cursor('book:dune'), undefined)
```

## Batches

A **batch** is several queries in one line, separated by `;`. Each is a
**bundle**, describes one entity, and has an answer of its own. A **variable**,
`$name`, joins them: alone in a bundle it is the bundle's entity, sugar for
`.entity.eid=$name`, and as a value it is that property's. A name used twice is
an equality; used once it constrains nothing.

```
$post .post .comments>=1 .limit=10; .comment.target=$post
```

The first answer is the posts, the second the comments on any post the first
bundle's filters match. The order of the bundles does not matter to the join,
and bundles sharing no name are read independently. A directive shapes its own
bundle's answer after the join, so the `.limit` above cuts the posts listed and
not the comments.

A `;` separates bundles where it ends a term and every bundle opens with a
clause. One inside quotes, a group or a word is text, so `don't stop; now` is a
search and `.a.b=x;y` a value. A variable joins on `=` alone, as a clause of its
own: one inside `( | )` is refused.

`bundles()` splits a line and `batch()` parses it, answering one query per
bundle. Each carries the others as a `join` clause, so an evaluator answers it
as it answers any query. @yaks/sql and @yaks/match compile that clause, and
[@yaks/graph](../graph/README.md#batches) `answers()` reads the whole batch. A
joined query has no text of its own; `stringify()` refuses it. `parse()`, a
subscription and a saved query take one bundle.

```ts
import { batch, bundles, parse } from '@yaks/query'
import { equal } from '@yaks/testing'

equal(bundles('.task; .doc.title="a; b"'), ['.task', '.doc.title="a; b"'])
equal(batch('.task; .doc'), [parse('.task'), parse('.doc')])
equal(
  batch('$t .task; .comment.target=$t').map((q) => q.clauses.at(-1)!.kind),
  ['join', 'join'],
)
```

## Rule instructions

A **rule instruction** is a clause that declares what a
[rule](../graph/README.md#rules) adds, writes, reads as a
[resource](../graph/README.md#rules), or binds as a variable. These clauses need
a rule engine; ordinary evaluators reject them when passed directly, with
`instruction()`'s sentence: what the clause is and the filter a query writes
instead (`$total` names no value, so a query writes `.order.total=5`).
`declared()` separates instructions from the **filter**, the query an evaluator
can answer.

| Written                 | AST node      | Rule instruction                                                       |
| ----------------------- | ------------- | ---------------------------------------------------------------------- |
| `+comp`                 | **`ensure`**  | add the component before the rule runs                                 |
| `+!comp`                | **`gate`**    | require absence, then add the component so the rule runs once          |
| `*comp`                 | **`mutable`** | declare the component in the rule's write set, also requiring presence |
| `-comp`                 | **`gone`**    | match removal by the current write                                     |
| `#Name`                 | `resource`    | name a singleton resource; an eid fragment may also follow `#`         |
| `$name` / `$name=value` | **`var`**     | name a variable / bind its value                                       |

`+comp.prop=value` and `*comp.prop=value` also declare property assignments;
`+!comp` accepts only a component. An ensure or gate supplies a component that a
mutable instruction writes without requiring its prior presence. A gone clause
differs from absence: it requires removal information from the write. A
committed bundle alone cannot answer it.

```ts
import { absent, and, declared, parse, present, scalar } from '@yaks/query'
import { equal } from '@yaks/testing'

const rule = declared(
  parse('$item .task +!created *created +result.call=$item #Config'),
)
equal(rule.filter, and(present('task'), absent('created')))
equal(rule.gates, ['created'])
equal(rule.writes, ['created'])
equal(rule.ensures, ['result'])
equal(rule.sets, [{ comp: 'result', prop: 'call', value: scalar('$item') }])
equal(rule.resources, ['Config'])
equal(rule.vars, ['item'])
equal(declared(parse('*task.status=done')).filter, and(present('task')))
equal(declared(parse('$priority=1')).values, [['priority', scalar('1')]])
equal(declared(parse('-task')).filter, and({ kind: 'gone', comp: 'task' }))
```

## Multi-entity matches

A **multi-entity match** joins entity queries by shared variables. A **pattern**
is one entity query in that match. A **collection** is a bracketed sequence of
patterns or nested collections whose matches belong to the surrounding
[binding](../graph/README.md#rules-over-more-than-one-entity) rather than
multiplying it. A **none collection**, written `![…]`, is one whose matches must
not exist: the surrounding binding holds only while it is empty. Semicolons
separate patterns outside brackets and quotes; shared variables join their
matches. A collection can yield no matches, but its syntax must contain at least
one pattern.

`parseMatch()` parses these parts, using strict parsing by default.
[@yaks/graph](../graph/README.md#rules-over-more-than-one-entity) plans and
evaluates the match.

```ts
import { parse, parseMatch } from '@yaks/query'
import { equal } from '@yaks/testing'

equal(parseMatch('$region .region; [$sfx .sfx .sfx.region=$region]'), [
  { kind: 'pattern', query: parse('$region .region') },
  {
    kind: 'collection',
    parts: [
      { kind: 'pattern', query: parse('$sfx .sfx .sfx.region=$region') },
    ],
  },
])
```

## Mapping clauses and reverse associations

`map(ast, f)` visits every clause, children before parents, including boolean
composition and nested
[reverse association](../vocab/README.md#routing-and-references) conditions.
Returning each clause unchanged preserves the AST's identity. Interpreters use
it to rewrite paths without mutating a parsed AST.

The parser preserves the `!` that negates a reverse association's child test:
`.reviews!.review.rating!=5` carries `not: true`. Nested tests use a predicate's
`where` clause. Whether a name is a reverse association, and how to interpret
its cardinality or child test, belongs to the vocabulary and evaluator.

```ts
import { and, eq, map, parse } from '@yaks/query'
import { equal } from '@yaks/testing'

const query = parse('.task.status=open (.task.priority=1|.task.priority=2)')
equal(map(query, (c) => c) === query, true)
equal(
  map(
    parse('.task.status=open'),
    (c) => c.kind == 'pred' ? { ...c, path: ['session', 'status'] } : c,
  ),
  and(eq('session.status', 'open')),
)
equal(parse('.reviews!.review.rating!=5').clauses, [
  {
    kind: 'pred',
    path: ['reviews', 'review', 'rating'],
    op: '!=',
    value: { kind: 'scalar', raw: '5' },
    not: true,
  },
])
```

## Time literals

A **time literal** is text recognized by `timeSpan()` (@yaks/vocab's
[time grammar](../vocab/README.md#time-phrases), re-exported here, which a
tool's `date` and `date-time` arguments are read in too), such as `today`,
`1 hour ago`, `in 5m`, `9am`, or an ISO date or timestamp. A **span** has
`start` and `end` in epoch milliseconds and an optional `at` for the moment
named by a relative time literal. Day boundaries and clock times use the
runtime's local time zone. A timestamp with a zone uses that zone, and one with
no zone (`2026-07-25T09:00`) is UTC. Pass `now` to fix the clock.

The parser emits scalars even for `today`; only a vocabulary-aware compiler can
decide that a property holds time. `time()` builds an explicit time value.
`timeInstant()` takes `at` when present, otherwise `start`; `timeEdges()`
produces alternative sets of comparisons for an evaluator. An **Edge** is one
operator and epoch-millisecond boundary, such as `['>=', start]`. For equality,
each alternative describes a span with an inclusive start and exclusive end.
Comparisons against a moment use that moment; comparisons against a span use the
appropriate boundary. Unrecognized text returns `null`. `unitMs()` returns fixed
unit lengths; calendar months and years have no fixed length.

```ts
import {
  and,
  eq,
  isTimeLiteral,
  parse,
  time,
  timeEdges,
  timeInstant,
  timeSpan,
  unitMs,
} from '@yaks/query'
import { equal } from '@yaks/testing'

const now = +new Date(2026, 6, 15, 12)
equal(timeSpan('1 hour ago', now), {
  start: now - 3_600_000,
  end: now,
  at: now - 3_600_000,
})
equal(timeInstant('in 5m', now), now + 300_000)
equal(timeSpan('today', now), {
  start: +new Date(2026, 6, 15),
  end: +new Date(2026, 6, 16),
})
equal(timeEdges('>', '1 hour ago', now), [[['>', now - 3_600_000]]])
equal(timeEdges('=', 'now,1 hour ago', now), [
  [['=', now]],
  [['>=', now - 3_600_000], ['<', now]],
])
equal(isTimeLiteral('open', now), false)
equal(unitMs('m'), 60_000)
equal(unitMs('mo'), undefined)
equal(parse('.created.at=today'), and(eq('created.at', 'today')))
equal(time('today'), { kind: 'time', raw: 'today' })
```

## Completion

A **completion** is the replacement span (`from`, `to`), candidates, and `whole`
flag returned by `complete(vocab, text, caret?, source?)`. A **candidate** is
the complete replacement text with a `kind` label describing its origin. `whole`
says the text already forms a whole word; that word is excluded from the
candidates. Extensions of a whole word precede replacements.

Completion offers components, qualified properties, reverse associations,
operators, directives, enum members, boolean values, and time literals.
Reference and stamped property labels carry `· ref` and `· stamped`. An exact
name comes first, then a property whose component the rest of the query names;
this orders candidates without changing the query's meaning.

```ts
import { complete } from '@yaks/query'
import { completionVocab as vocab } from './completion_fixture.ts'
import { equal } from '@yaks/testing'

equal(complete(vocab, '.sta'), {
  from: 0,
  to: 4,
  cands: [{ text: '.task.status', kind: 'task' }],
  whole: false,
})
equal(complete(vocab, '.task.status=o').cands, [{
  text: '.task.status=open',
  kind: 'status',
}])
equal(complete(vocab, '.task.status').whole, true)
equal(complete(vocab, '.task').cands[0], { text: '.task.', kind: 'comp' })
```

A completion **source** supplies what only a graph knows: `ids(ref, prefix)`
returns reference targets, `values(comp, prop, prefix)` returns property values,
and `ranks` lists supported `.order` rankings. These return candidates whose
text is the value rather than the whole replacement. A promise from a source
makes that completion asynchronous; synchronous answers stay synchronous.
[@yaks/filter](../filter/README.md) builds browser and terminal query fields on
this interface.

```ts
import { complete } from '@yaks/query'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

const vocab = loadVocab({
  $defs: {
    task: { component: true, properties: { team: { type: 'string' } } },
  },
})
const source = {
  values: (_comp: string, _prop: string, prefix: string) =>
    ['frontend', 'backend'].filter((text) => text.startsWith(prefix))
      .map((text) => ({ text, kind: 'team' })),
  ids: async (_ref: string, prefix: string) =>
    ['T-42'].filter((text) => text.startsWith(prefix))
      .map((text) => ({ text, kind: 'entity' })),
  ranks: ['hot'],
}
equal((await complete(vocab, '.task.team=f', undefined, source)).cands, [
  { text: '.task.team=frontend', kind: 'team' },
])
equal((await complete(vocab, '.refs=T-', undefined, source)).cands, [
  { text: '.refs=T-42', kind: 'entity' },
])
equal((await complete(vocab, '.order=h', undefined, source)).cands, [
  { text: '.order=hot', kind: 'rank' },
])
```

## Format help

`OPERATORS` and `DIRECTIVES` describe syntax as `Taught` entries with `spell`,
`word`, and `means`. `DIRECTIVES` also includes the reserved `.refs` filter and
walk syntax. `FORMAT` composes these tables into help text for a CLI or MCP
server. Callers add their vocabulary's property names, types, and rankings.

```ts
import { DIRECTIVES, FORMAT, OPERATORS } from '@yaks/query'
import { equal } from '@yaks/testing'

const contains = OPERATORS.find((entry) => entry.spell == '~=')!
equal(contains.word, 'contains')
equal(FORMAT.includes(contains.means), true)
equal(DIRECTIVES.some((entry) => entry.spell == '.fields='), true)
```

## Limits

Schema-dependent interpretation belongs to the vocabulary and evaluator:
resolving property paths and reference ids, refusing a property named alone,
coercing scalar values, interpreting reverse associations, expanding kinds, and
validating directive paths and rankings. See
[@yaks/vocab](../vocab/README.md#routing-and-references),
[@yaks/sql](../sql/README.md), and [@yaks/match](../match/README.md). Rules and
multi-entity matches require a rule engine such as
[@yaks/graph](../graph/README.md#rules). Completion uses the loaded vocabulary
and the source supplied by its caller; it does not read stored entities itself.

## Query URLs

A query page carries its query directly in the URL's query string:
`/?.result&.result.call.call.to.tool.name=Bash&.created.at=2026-10-27`. A bare
ISO date names that whole local day, just as `today` does.

`querySearch` writes the search string and `queryAt` reads it. Parameters
starting with a grammar sigil (`.`, `!`, `?`, `+`, `-`, `*`, `$`, `#`, or a
parenthesized group) carry the query. Other parameters belong to the page:
`/?.bug&side=yaks.app&bug=<eid>`. `@` is reserved for the query language;
parameters such as `@side` carry no page state.

Bare words are full-text terms in the grammar, but standalone unsigiled URL
parameters are page state and are ignored by the query.
`querySearch('two words')` uses a grammar group: `?(two%20words)`. Text
following a clause stays inside that parameter: `.task&cake` is written
`?.task%26cake`. Literal ampersands inside quoted values or groups, percent
signs, fragments and whitespace are escaped at the URL boundary; clause
separators and comparison operators stay readable. A plus stays literal. Kept
`?q=` page links redirect to this form, carrying plain page state and dropping
`@` state. The API's `GET /query?q=…` remains its transport format.

```ts
import { equal } from '@yaks/testing'
import { queryAt, querySearch } from '@yaks/query'

let search = querySearch('.bug&.created.at=2026-10-27', { side: 'yaks.app' })
equal(search, '?.bug&.created.at=2026-10-27&side=yaks.app')
equal(queryAt(search).query, '.bug&.created.at=2026-10-27')
equal(queryAt(search).state.get('side'), 'yaks.app')
```
