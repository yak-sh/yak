# @yaks/inspect

Inspect views: graph entities, vocabulary components, packages, properties,
query rows and the map, drawn through the host's shared
[@yaks/render](../render) registry, in browsers and terminals.

## Terms

[Entity, component, bundle](../graph/README.md#data-model) are @yaks/graph's and
a [vocabulary](../vocab/README.md#vocabulary) is @yaks/vocab's.

- A **view** is a registration selected for a bundle, with the queries it needs
  and a renderer (`View`).
- An **ask** is one query a view needs, by the name its answer is read under; an
  **answer** is its rows, count or refusal (`Asks`, `Answer`).
- A **host** is what a browser or terminal supplies once: the vocabulary, the
  answers, the writes, links and names (`Host`). It is not the host of
  [@yaks/host](../host).
- **Io** is a view's way out: the host's functions, other views, asks and page
  state (`Io`).
- The **page graph** is the small graph holding the inspector's own state, never
  the graph it inspects (`front`).

Inspect owns the reading; [@yaks/browse](../browse) owns the app, sidebar and
history stack.

## Example

`inspectViews()` (`@yaks/inspect/views`) loads the views a host registers.

```ts
import { inspectViews } from '@yaks/inspect/views'
import { equal } from '@yaks/testing'

const all = await inspectViews()
equal(all.some((v) => v.view === 'Inspect.Query'), true)
equal(all.some((v) => v.view === 'Inspect.Map'), true)
```

## Views

| name                                            | draws                                                                                      |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `Inspect.Page`                                  | a `_comp`, `_namespace`, `_prop` or `_effect` vocabulary entity                            |
| `Full.Body`                                     | the same page under another head (a Full page's): its words, facts and parts               |
| `Inspect.Head`, `Inspect.Body`, `Inspect.Facts` | name, provenance, words and component values                                               |
| `Inspect.Links`, `Inspect.History`              | references both ways and recorded changes                                                  |
| `Inspect.Query`                                 | query rows with shared component columns, count or tally                                   |
| `Inspect.Map`                                   | the schema: a package tree, components, kinds, relations and archetypes, with their counts |
| `Inspect.Note`                                  | a note under a heading, selected through the registry                                      |
| `Tile`, `Inline`                                | vocabulary entities (`_kind` among them) in any screen that asks for them                  |

Hosts adapt `View.Render` to their query and edit interfaces; `asks` declares
which answers the renderer needs.

## Past versions

`Past` reads an entity as it was: what it held just after one of its
transactions, or what a deleted entity held just before deletion. The host can
supply a snapshot from kept versions. Without versions, `Past` reconstructs the
snapshot from journal changes. The page identifies incomplete snapshots. Its
history list still shows journal changes and links to versions through the
host's `past(eid, tx)` door.

```ts
import { version, versions } from '@yaks/inspect'
import { equal } from '@yaks/testing'

// One entity's recorded changes, oldest first: written, edited, then deleted.
const history = versions([
  { tx: 't1', comp: 'doc', value: { title: 'Draft' } },
  { tx: 't2', comp: 'doc', value: { title: 'Final' } },
  { tx: 't3', comp: 'entity', value: null },
])
equal(version(history, 't1')?.held, { doc: { title: 'Draft' } })
equal(history.at(-1)?.deleted, true)
// With no transaction named: the last version before it was deleted.
equal(version(history)?.held, { doc: { title: 'Final' } })
```

## Editing, notes and tables

Inspect pages are read until the reader asks to edit. Values use @yaks/ux
editing; changes are emitted as bundles. Notes are comments and tasks about the
entity and heading where they were left. Page-only table order, paging, editing
and refusal state use the `/front` vocabulary.

A **note** is a comment on an entity that is also an open task. `note` builds
the batch that leaves one and `notesOf` the query that reads them.

```ts
import { note } from '@yaks/inspect'
import { equal } from '@yaks/testing'

const [left] = note('t1', 'T-1', 'Facts', 'Say who owns it')
equal(left.comment, { target: 't1' })
equal(left.doc, {
  title: 'T-1 · Facts: Say who owns it',
  body: 'Say who owns it',
})
```

A table's sortable heading is a button: pressing it runs the rows by that
column, again the other way, then as they came, and `aria-sort` and an arrow say
which. A query's rows are run by the graph (`.order[last]=`, the rows with no
value last either way), each component's column by the first property it shows,
and the order is the query line's own, so the page's address keeps it through a
reload or a shared link. A line typed with a plain `.order=` runs as written
until a heading is pressed. A table holding every row sorts it through @yaks/ux
`sortRows`: numbers as numbers, an empty value last.

## What an entity holds, in order

`Held` draws what an entity holds by its links as an ordered list edited in
place, for any package's page: each row is the entity a link leads to, drawn by
the view the caller names (`tile`), in the order the caller gives the links.
Where the host takes edits, a row dragged between two others is put there, which
writes the links' positions (`edge.ord`, @yaks/edge's `placed`), and an entity
dragged from elsewhere (@yaks/ux's `drag`) joins the list where it is dropped,
linked by `tag`; `join` says what else that writes, or refuses it. Each row
opens in place on the title and body of what it leads to, typed over where they
stand (@yaks/ux's `Edit.Text`). An open row is no drag handle: selecting its
text, clicking into it and typing never pick it up. @yaks/topic's page draws its
lists with it.

It draws into a mounted page, so this sketch is not run:

```ts ignore
h(Held, {
  io,
  from,
  links,
  ends,
  tile: 'Topic.List.Tile',
  tag: 'contains',
  empty: 'nothing yet',
})
```

## What an entity says, where it stands

`Words` draws a body (`comp.prop`, markdown) the way browse draws every body:
read as markdown, and typed over in its source on a double-click (@yaks/ux's
`Edit.Text`), written when the person leaves it. Where the host takes no edits
it is only read. Where typing is what a page is for (`click`), one click types
into it and it says so under the pointer. `Held`'s rows and @yaks/persona's
pages draw their documents' bodies with it.

It draws into a mounted page, so this sketch is not run:

```ts ignore
h(Words, { io, e, comp: 'doc', prop: 'body' })
```

## Code written for a storage, in a view

A view can run a function written for a storage, such as a package's composer,
over what the view holds. `useReading(io, read)` hands `read` a **reader**, a
storage that only reads (`read` a query, `get` some entities), whose every read
is one of the view's asks, kept live while the view is mounted. A read not
answered yet reads as nothing; as each answer lands the function runs again and
reads on, and when a write moves anything it read, it runs again with that. It
returns the function's value and whether every read was answered (`ready`).
@yaks/persona's Markdown view composes a persona this way, with the code the
server composes it with.

It is a hook, so it runs only inside a mounted view:

```ts ignore
let { value, ready } = useReading(io, (r) => voice(vocab)(wear(r, vocab)(eid)))
```

The function must stay synchronous over synchronous input, as @yaks/fp's `after`
and `each` do.

## Exports

| export    | provides                                                        |
| --------- | --------------------------------------------------------------- |
| `.`       | host/view contracts, helpers, notes and inspector registrations |
| `./views` | `inspectViews()` loads query-backed registrations               |
| `./front` | page-only state vocabulary                                      |

## Mounting views

`inspector(registry, host)` turns a host into the door every view in a registry
is drawn through. Browse uses its own shared registry instead; it never creates
a second one for Inspect.

```ts
import { type Host, inspector } from '@yaks/inspect'
import { docs } from '@yaks/inspect/front'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

// A host with no views and nothing to answer: every door is still there.
const front = {
  vocab: loadVocab(docs),
  mutate: () => {},
  watch: () => ({ value: [], subscribe: () => () => {} }),
  ent: () => undefined,
}
const host = {
  vocab: front.vocab,
  front,
  edits: false,
  useAnswers: () => ({}),
} as unknown as Host
const door = inspector({ views: [] } as never, host)
equal(typeof door.Door, 'function')
```

## Limits

Inspect serves no page or terminal app, and owns no stack or URL. Browse
integrates these views into its app.

The schema map shows one slice at a time: a tree of packages, the components and
effects each declares, and the properties of each component; every component;
every kind; the relations; or the archetypes. Names and what each is come from
the loaded vocabulary, so the map paints before any count, except the kinds,
which are listed from the `_kind` rows the graph describes them in; the slice,
open rows and table order stay in the page graph.

The map and the detail pages share a census of archetype rows and populations
rather than running a count for each component. SQLite and the Cloudflare Store
answer the unfiltered population tally and component counts from maintained
metadata; filtered counts still run their candidate query.
