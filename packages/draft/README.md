# @yaks/draft

Keeps what a person has typed and not yet sent in the graph, per person and
place, synced to every interface they use, and merged when two type at once.

## Terms

[Entity, component, bundle, patch, plugin, hook](../graph/README.md#data-model)
are @yaks/graph's.

- A **draft** is the text a person has typed in one place and not yet sent. It
  is never swept or given a lifetime: it ends when its text is emptied, and the
  journal keeps every text it held, so a discard can be undone.
- A **place** is where it is typed, whatever the interface names it:
  `<eid>.comment`, `edit:<eid>:doc.title`, `search`.
- An **interface** is one thing a person types into: a tab, a terminal, another
  device.
- A **desk** is one interface's drafts (`desk()`).
- A **stash** is the Web Storage a desk keeps text in until the graph has it.
- To **spend** a draft is to empty it in the same write as what it became.

## Components

| component | what it is                                                                           |
| --------- | ------------------------------------------------------------------------------------ |
| `draft`   | `by` (the person), `via` (a guest's), `place`, `text`, `rev` (counted by each write) |
| `typed`   | an event beside a write of `draft.text`: `over`, the text it was typed over          |

A draft's entity is `draftEid(by, place)`, so every interface finds the same
one.

## Example

The `drafts()` plugin merges a write with what another interface wrote
meanwhile.

```ts
import { draftDoc, draftEid, drafts } from '@yaks/draft'
import { graph, mint } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab([draftDoc])
let g = graph({ vocab, storage: ram(vocab), plugins: [drafts()] })
let ana = mint()
let entity = { eid: draftEid(ana, 'note.comment') }
await g.apply([{
  entity,
  draft: { by: ana, place: 'note.comment', text: 'ship it' },
}])
// Two interfaces, each typing over 'ship it'.
await g.apply([{
  entity,
  draft: { text: 'ship it now' },
  typed: { over: 'ship it' },
}])
await g.apply([{
  entity,
  draft: { text: 'Ship it' },
  typed: { over: 'ship it' },
}])
equal((await g.get([entity.eid]))[0].draft?.text, 'Ship it now')
```

## Merging two interfaces

Each write of a draft's text says what it was typed over. The plugin's hook,
`merging`, merges that write with what the graph holds (`merge`): changes to
different parts of the text both apply; changes to the same part keep both
versions, the incoming first, unless one already holds the other (a write sent
again, or typed on from what the other side has), which is taken once. Nothing
either side typed is dropped. A form's values, kept as one JSON object, merge
field by field; of two numbers or ticks set in one field, the incoming stands.
Every write counts one more `rev`, so an interface hearing two answers keeps the
newer.

```ts
import { merge } from '@yaks/draft'
import { equal } from '@yaks/testing'

equal(merge('ship it', 'ship it now', 'Ship it'), 'Ship it now')
equal(merge('abc', 'aXc', 'aYc'), 'aXYc') // one part changed twice: both kept
```

## A desk

A keystroke costs no round trip. `type` answers at once and keeps the text in
the stash until the graph has it, so a crash, a closed tab or a graph out of
reach loses nothing: the next load finds it there and sends it. The graph is
written at most once a pace (`pace`, 500 ms) per draft, one write in flight at a
time; what was typed while one flew is merged onto its answer, and so is every
text another interface makes the graph hold.

```ts
import { client } from '@yaks/client'
import { desk, draftDoc, drafts } from '@yaks/draft'
import { mint } from '@yaks/graph'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

let line = client(loadVocab([draftDoc]), [drafts()], { vault: false })
let ana = mint()
let mine = desk(line, { by: () => ana, pace: 0 })
mine.type('note.comment', 'looks good')
equal(mine.text('note.comment'), 'looks good')
equal(await mine.spend('note.comment', []), true)
equal(mine.text('note.comment'), '')
```

`spend(place, bundles)` writes the bundles and empties the draft in one batch,
so a refused send leaves the draft. `spend(place, bundles, { with: [other] })`
spends related drafts together; the desk clears and restores them together,
keeping each place's edits. A spend keeps its emptied text in the stash until
its write is accepted, even while the person types the next draft. It resolves
to `true` on acknowledgement, or to `false` on refusal or an unknown outcome,
which is also passed to `report`; either restores the words, and a reload
recovers them from the stash. `restore(place, text, over)` imports preserved
text from another source, merging its changes over `over` (empty by default)
with the current draft.

`client` is anything with a `mutate` answered by the applied bundles and a
`watch`; a [@yaks/client](../client) `client()` is one. `by` is read reactively;
while it is unknown, typing is kept and written once it is.

## Interface drafts

`./input` owns the interface's `drafts`, `lone` and `useDraft` hook. Its **draft
host** is the application, which supplies the desk's client, actor, person query
and stash through `configureDrafts`, so this package depends on no application.
`useDraft(place, ref)` mirrors durable text into a kit `Field`, and its
`spend(bundles)` clears that text in the same write as what it became.

Binding needs the interface's client and identity; this sketch is not run
because it stands in for a connected interface:

```ts ignore
import { configureDrafts, drafts } from '@yaks/draft/input'
configureDrafts({
  client,
  by: () => actor,
  people: () => people(),
  stash: () => storage,
})
drafts.type('task.comment', 'Please check the result')
drafts.spend('task.comment', [{
  entity: { eid: 'note' },
  comment: { target: 'task' },
  doc: { body: drafts.text('task.comment') },
}])
```

## Plain browser fields

The `./browser` entry binds an input or textarea to the same `desk`, without
requiring a UI framework. yaks.app publishes it through the app's existing
`./api/client.js` door:

```js ignore
import { drafts } from './api/client.js'
const desk = drafts()
desk.bind(document.querySelector('textarea'), 'recipe:notes')
```

`bind(field, place)` ties a field to a place. A stable place finds the person's
text on every device and tab. The binding listens for typing, preserves
composition, and mirrors newer revisions from the graph. It returns an unbind
function: call it before replacing the element, then bind its replacement to the
same place. Keep the desk across rerenders; `close()` unbinds its fields and
stops its subscription and timers when the page unmounts. Every input is stashed
synchronously, so closing before a paced write completes leaves a recovery copy
for the next load. Accepted text lives in the graph; localStorage holds only
pending recovery, scoped to this app's API address and person. Each pending
field retains its owner through sign-in recovery. A failed target copy leaves
that person’s copy readable in place; later guest input at the same field is
separate, so another person cannot inherit it.

`has(place)` distinguishes an existing empty edit from a place never held.
`text(place)`, `type(place, text)` and `restore(place, text, over)` are the
desk's same methods, and `places()` lists every place holding text. A page that
draws drafts itself rather than into a field calls `follow(fn)`: `fn` runs now
and again whenever a text or place it read changes, here or on another device,
until the function it returns is called. `ready` settles once it is known who is
typing. Text typed sooner is held in the page, drawn at once, and joins the
person's saved draft then; a bound field is read-only until then. A visitor
`me()` names no person for types too: their text is kept in the page and in this
browser's recovery copy under `GUEST` (`'guest'`), never written to the graph as
a draft, and `spend` writes only the bundles it is given.
`spend(place, bundles)` clears a draft in the same write as the thing made from
it, and resolves to a boolean: a refusal restores the text. The public client
retries pending receipts with the same write identity; a watch never substitutes
for durable acceptance. Pass `drafts({report(error) {
… }})` to show a
persistence refusal; without one it is raised for the page's error reporter.
`by`, `stash` (or `false`) and `pace` may be supplied when a host already knows
identity, supplies its own recovery storage, or needs a different write pace.
The ordinary app needs none of them.

A host that vouches an earlier principal may pass `recover: [principal]`, for
example the same browser's guest instrument after sign-in. Each pending field
changes ownership before recovery tries another storage location. The desk can
keep using that copy in place until the graph accepts it. Fresh guest input in
the same field has separate ownership; it can pass to a later signed-in person
without exposing the earlier person's pending text. Recovery merges copies held
by the current person and never opens another app's scope.

## The draft gateway

`draftGateway(db, who)` serves a desk for a caller who reaches the graph only
through a server, such as a private app's Worker, which relays its `/drafts`
route through the caller's `STORE` binding (yaks.app's name for an app's graph).
Its `snapshot()` and its `write` of `{principal, place, text, over}` use the
identity the server vouches for, not the app's own grant. A person's drafts keep
`draft.by`; a guest's keep `draft.via` and guest authorship until a sign-in
attributes them. Signing out starts fresh guest work, while earlier receipts and
recovery copies remain with their person.

```ts
import { draftDoc, draftGateway, drafts } from '@yaks/draft'
import { graph, mint } from '@yaks/graph'
import { provenanceDoc } from '@yaks/provenance'
import { ram } from '@yaks/ram'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'

let vocab = loadVocab([provenanceDoc, draftDoc])
let g = graph({ vocab, storage: ram(vocab), plugins: [drafts()] })
let ana = mint()
let door = draftGateway({
  query: (q) => Promise.resolve(g.read(q)),
  apply: async (rows) => ({ bundles: await g.apply(rows) }),
}, { person: ana })

await door.write({
  principal: ana,
  place: 'recipe:notes',
  text: 'more salt',
  over: '',
})
equal((await door.snapshot()).drafts.map((d) => d.draft?.text), ['more salt'])
```

## Exports

| export                | provides                                                             |
| --------------------- | -------------------------------------------------------------------- |
| `@yaks/draft`         | `desk`, `draftEid`, `drafts()`, `merging`, `merge`, `draftGateway`   |
| `@yaks/draft/vocab`   | the `draft` and `typed` declarations                                 |
| `@yaks/draft/graph`   | `plugins()`, for loaders                                             |
| `@yaks/draft/input`   | [interface drafts](#interface-drafts): `configureDrafts`, `useDraft` |
| `@yaks/draft/browser` | [plain browser fields](#plain-browser-fields)                        |

## Compatibility

Deno, browsers and Workers: the package reaches no runtime API beyond
`setTimeout` and the Web Storage a caller passes it. `./input` uses Preact, with
React as a peer.
