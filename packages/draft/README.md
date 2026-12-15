# @yaks/draft

What a person has typed and not yet sent. A draft is graph data like anything
else: kept by the store, one per person and place, and seen by every interface
the person uses (another tab, a terminal, another device) until it is sent or
discarded. It is never swept or given a lifetime; it ends when its text is
emptied, and the journal keeps every text it held, so a discard can be undone.

## Components

| component | what it is                                                                  |
| --------- | --------------------------------------------------------------------------- |
| `draft`   | `by` (the person), `place` (where it is typed), `text`, `rev` (stamped)     |
| `typed`   | an event beside a write of `draft.text`: `over`, the text it was typed over |

A draft's entity is `draftEid(by, place)`, so every interface finds the same
one. A place is whatever the interface names it: `<eid>.comment`,
`edit:<eid>:doc.title`, `search`.

## Two interfaces at once

Each write of a draft's text says what it was typed over. The store's hook
(`merging`, in `drafts()`) merges that write with what the store holds
(`merge`): changes to different parts of the text both apply; changes to the
same part keep both versions, the incoming first, unless one already holds the
other (a write sent again, or typed on from what the other side has), which is
taken once. Nothing either side typed is dropped. Every write counts one more
`rev`, so an interface hearing two answers keeps the newer.

## An interface's side

```ts ignore
import { desk } from '@yaks/draft'

let drafts = desk(client, { by: () => person, stash: localStorage })
drafts.type('T-5.comment', 'looks good') // text() answers at once
drafts.text('T-5.comment') // 'looks good', here and, soon, everywhere
drafts.spend('T-5.comment', commentBundles) // sent: emptied in one batch
```

A keystroke costs no round trip. The text is kept in the stash (Web Storage,
which answers at once) until the store has it, so a crash, a closed tab or a
store out of reach loses nothing: the next load finds it there and sends it. The
store is written at most once a pace (`pace`, 500 ms) per draft, one write in
flight at a time; what was typed while one flew is merged onto its answer, and
so is every text another interface makes the store hold. A spend goes at once,
in the same batch as the send it went into, so a refused send leaves the draft.
Use `spend(place, bundles, { with: [otherPlace] })` to send related drafts
together. The desk clears and restores them together, keeping each place's
edits. A spend keeps its emptied text in the stash until its write is accepted,
even while the person types the next draft. A refusal or an unknown transport
outcome restores those words; a reload recovers them from the stash.

`spend` resolves to `true` on acknowledgement or `false` on refusal or an
unknown outcome, which is also passed to `report`. `restore(place, text, over)`
imports preserved text from another source, merging its changes over `over`
(empty by default) with the current draft.

`client` is anything with a `mutate` answered by the server-applied bundles and
a `watch`: a @yaks/client `client()` is one. `by` is read reactively; while it
is unknown, typing is kept and written once it is.

## Files

| file         | owns                                           |
| ------------ | ---------------------------------------------- |
| `vocab.json` | the `draft` component and the `typed` event    |
| `merge.ts`   | `merge`: two texts typed over one, made one    |
| `plugin.ts`  | `drafts()`: the plugin, and its `merging` hook |
| `desk.ts`    | `desk`, `draftEid`: an interface's drafts      |

## Compatibility

Deno, browsers and Workers: the package reaches no runtime API beyond
`setTimeout` and the Web Storage a caller passes it.

## Interface drafts

`./input` owns the interface's `drafts`, `lone` and `useDraft` hook. Its **draft
host** supplies the desk's watch/write client, actor, person query and storage
through `configureDrafts`; it has no dependency on the application.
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

A stable place finds the person's text on every device and tab. The binding
listens for typing, preserves composition, and mirrors newer store revisions. It
returns an unbind function: call it before replacing the element, then bind its
replacement to the same place. Keep the desk across rerenders; `close()` unbinds
its fields and stops its subscription and timers when the page unmounts. Every
input is stashed synchronously, so closing before a paced write completes leaves
a recovery copy for the next load. Accepted text lives in the store;
localStorage holds only pending recovery, scoped to this app's API address and
person. Each pending field retains its owner through sign-in recovery. A failed
target copy leaves that person’s copy readable in place; later guest input at
the same field is separate, so another person cannot inherit it.

`has(place)` distinguishes an existing empty edit from a place never held.
`text(place)`, `type(place, text)` and `restore(place, text, over)` are the
desk's same methods, and `places()` lists every place holding text. A page that
draws drafts itself rather than into a field calls `follow(fn)`: `fn` runs now
and again whenever a text or place it read changes, here or on another device,
until the function it returns is called. `ready` settles once it is known who is
typing and typing is kept. A visitor `me()` names no person for types too: their
text is kept in the page and in this browser's recovery copy under `GUEST`
(`'guest'`), never written to the store as a draft, and `spend` writes only the
bundles it is given. `spend(place, bundles)` clears a draft in the same write as
the thing made from it, and resolves to a boolean: a refusal restores the text.
The public client retries pending receipts with the same write identity; a watch
never substitutes for durable acceptance. Pass `drafts({report(error) {
… }})`
to show a persistence refusal; without one it is raised for the page's error
reporter. `by`, `stash` (or `false`) and `pace` may be supplied when a host
already knows identity, supplies its own recovery storage, or needs a different
write pace. The ordinary app needs none of them.

A host that vouches an earlier principal may pass `recover: [principal]`, for
example the same browser's guest instrument after sign-in. Each pending field
changes ownership before recovery tries another storage location. The desk can
keep using that copy in place until the store accepts it. Fresh guest input in
the same field has separate ownership; it can pass to a later signed-in person
without exposing the earlier person's pending text. Recovery merges copies held
by the current person and never opens another app's scope.

Private app Workers relay their draft route through the caller's `STORE` binding
at `/drafts`. Its GET snapshot and POST `{principal, place, text, over}` use the
platform-vouched identity, not the app's own grant. Personal drafts keep
`draft.by`; guest drafts keep `draft.via` and retain guest authorship until the
directory's sign-in receipt attributes it. Explicit logout starts fresh guest
work, while earlier receipts and recovery copies remain with their person.
