# @yaks/reach

Reads and writes several graphs as one: a read asked of every member is merged
into one bundle per eid, and a write is split by component and sent to the
member that declares each one.

## Terms

An [eid](../graph/README.md#data-model) names one entity everywhere, so a book
one graph holds and a loan another holds about it are one entity wearing two
[components](../graph/README.md#data-model).

- A **word** is a component name a [vocabulary](../vocab/README.md#vocabulary)
  declares.
- A **member** is one graph taking part (`Member`).
- A **composition** is the set of members one call names. `reach(words)` gives
  the operations over any composition (`Reach`).
- A word's **home** is the member that holds that component of an entity. A
  merged bundle names homes in `_stores`.

## Two graphs as one

```ts
import { type Member, reach } from '@yaks/reach'
import { type Bundle, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import { whole } from '@yaks/query'
import { equal, throws } from '@yaks/testing'

let text = { type: 'string' }
let core: VocabDoc = {
  $defs: { doc: { component: true, properties: { title: text } } },
}
let member = (at: string, own: VocabDoc): Member => {
  let vocab = loadVocab([core, own])
  let g = graph({ vocab, storage: ram(vocab) })
  return {
    at,
    read: async (line) => await g.read(whole(line)),
    apply: async (bundles, check) => await g.apply(bundles, { check }),
    vocab: async () => own,
  }
}
let members = [
  member('me/books', {
    $defs: {
      book: { component: true, properties: { pages: { type: 'number' } } },
    },
  }),
  member('me/loans', {
    $defs: { loan: { component: true, properties: { to: text } } },
  }),
]
let fan = reach({ core: loadVocab([core]) })

await fan.written(members, undefined, [
  { entity: { eid: 'dune' }, book: { pages: 412 }, loan: { to: 'Ann' } },
  { entity: { eid: 'emma' }, book: { pages: 300 } },
])

let [lent, ...more] = await fan.read(members, '.book&.loan') as Bundle[]
equal([lent.entity.eid, more.length], ['dune', 0])
equal([lent.book, lent.loan], [{ pages: 412 }, { to: 'Ann' }])
equal(lent._stores, { book: 'me/books', loan: 'me/loans' })
```

## Members

A member is a value:

- `at`: where it is, the name a merged bundle gives a component's home;
- `read(line, {said, live})`: the bundles a filter line selects, or a reduction
  such as `{count}`. It throws to refuse;
- `apply(bundles, check)`: the batch as applied, or rehearsed and kept nowhere
  when `check` is set;
- `vocab()`: the words it declares as its own;
- `space`, `name` and `sandboxed`, optional: the members whose words agree on
  their shapes, what a caller calls it, and whether it takes only the writes
  aimed at it;
- `remote`, optional: a graph other than the caller's own, such as another host,
  whose pieces a bundle always names in `_stores`.

The caller decides where a member runs: a Durable Object, a remote host, a graph
in memory.

`reach(words)` takes what all the members share. `words.core` is the vocabulary
every member speaks. `union`, `hidden`, `silent`, `stops` and `now` are
optional: the members' words as one vocabulary, a listing rule's hidden
components, a report of a member left out of a read, which refusals fail a read
instead, and the clock.

## Reads

With one member, a read is that member's own answer. With several:

1. The line is cut on its `&` seams into one part per component named, and each
   part is asked of the members that declare that word (every member, for a word
   none declares).
2. Conjunctions intersect matching eids. Disjunctions (`|`) take the union
   across alternatives before counting or applying a result window. A part that
   only asks for a component (`?loan`) is fetched, never intersected. A part
   that only leaves entities out (`!archived`, `.loan.to!=Ann`) is never asked
   on its own, since it selects nearly everything a member holds: it rides with
   the other parts, and the eids they find are then asked of the members that
   speak its word, so a piece held in another member leaves its entity out too.
   A line of nothing but such parts is asked as it is. A backlink (`.refs=X`) is
   asked of every member, since any of them may hold a reference to X, and the
   other parts are asked only about the eids it finds.
3. Each eid is gathered from every member and composed into one bundle. The
   first member in reach order to answer a component owns it, and the first to
   hold the entity gives its spine. `_stores` names each component's home when a
   bundle spans two members or wears a remote member's piece, and names
   `entity`'s home too when the spine, and so its `num`, is a remote member's: a
   `num` is its store's own (@yaks/id), so `homeOf(bundle)` says whose it is,
   and the yak CLI shows it as `T-12@yaks.app`. A member that is itself composed
   (yaks.app across its stores) has its own `_stores` said within it, as
   `yaks.app/nora/lending`.

Ranked hits interleave member by member. An `.order=` and its window run over
the merged bundles with @yaks/match, in the union of the members' words, since
the property sorted by may live in another member. With a `.limit=`, every match
is read for that property alone, and only the rows the window keeps are gathered
whole. `.count` counts the composed set. A word two spaces declare with
different properties is two words, so a bundle wearing both is answered once per
space.

A member that refuses or fails is left out of the answer, and reported through
`silent`. One that answers 503 fails the read, and so does a line every member
refuses.

`watch` is the read, live. With one member it is that member's own watch; with
several, each member watching its part of the line sends news, and the line is
read again, whole, and sent with `reset` when it moved. A member's frames say
its store's revision as one number; a watch says each under the member's `at`
(`named`), and a read again says the newest each member's news had said when it
began, which its rows are no older than.

A member that can push gives `watch(line, sink)` and returns the function that
stops it. Here each one serves it with @yaks/api's `subscriptions`:

```ts
import { type Frame, type Member, reach } from '@yaks/reach'
import { subscriptions } from '@yaks/api'
import { type Bundle, graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import { whole } from '@yaks/query'
import { equal, until } from '@yaks/testing'

let member = (at: string, word: string): Member => {
  let own: VocabDoc = { $defs: { [word]: { component: true } } }
  let vocab = loadVocab([own])
  let g = graph({ vocab, storage: ram(vocab) })
  g.install()
  let subs = subscriptions(g)
  return {
    at,
    read: async (line) => await g.read(whole(line)),
    apply: async (bundles, check) => await g.apply(bundles, { check }),
    vocab: async () => own,
    watch: (line, sink) => {
      let to = (frame: Frame) => void sink(frame)
      void subs.open(to, 'w', line)
      return () => void subs.drop(to)
    },
  }
}
let members = [member('me/books', 'book'), member('me/loans', 'loan')]
let fan = reach({ core: loadVocab([]) })
await fan.written(members, undefined, [
  { entity: { eid: 'dune' }, book: {} },
])

let rows: Bundle[] = []
let stop = fan.watch(members, '.book&.loan', (frame) => {
  rows = frame.bundles ?? rows
})
await fan.written(members, undefined, [
  { entity: { eid: 'dune' }, loan: {} },
])
await until(() => rows.length == 1)
equal(rows[0]._stores, { book: 'me/books', loan: 'me/loans' })
stop()
```

## Writes

`routed` splits a batch into one part per member. Every `$alias` is minted once
for all of them, so a bundle landing in two members lands under one eid. A
component goes to the member that declares its word (the one already holding it,
else the named one, else the first declarer). A word no member declares goes to
the named member, the one already holding it, or the member whose own words are
in the same bundle. A core word is one no member declares, even a member that
held it before the core said it. A death goes to every member holding the
entity. A write aimed at a named member stays in that member's space: no part
goes to a member of another space, whatever it declares or holds.

`written` also takes `outside`, a lookup for a store beside the members. When a
write only patches rows named by id, in core words, and no member holds any of
them, it is asked for the one store that holds them all, and the whole write
goes there.

`written` rehearses every part, then commits them. A refusal in the rehearsal
leaves every member unwritten; one after it is marked `partial`, because another
part may have committed.

`routed` answers the parts without writing them:

```ts
import { type Member, reach } from '@yaks/reach'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import { equal } from '@yaks/testing'

let holding = (at: string, word: string): Member => {
  let own: VocabDoc = { $defs: { [word]: { component: true } } }
  return {
    at,
    read: async () => [],
    apply: async (bundles) => bundles,
    vocab: async () => own,
  }
}
let fan = reach({ core: loadVocab([]) })
let { parts, aliases } = await fan.routed(
  [holding('books', 'book'), holding('loans', 'loan')],
  undefined,
  [{ entity: { eid: '$new' }, book: {}, loan: {} }],
)
equal(parts.map((p) => p.member.at), ['books', 'loans'])
equal(parts.map((p) => p.entities[0].entity.eid), [aliases.$new, aliases.$new])
```

## Rows that moved

An entity that left a graph for another store stays behind under its eid and its
number, wearing `moved{host, space, into, app, num}`: the host that holds it
now, the space and app it is filed under there, that space's entity, and its
number there. A rename changes a space's address and keeps its entity, so the
space is opened by `into`. Links, edges and an id like `T-123` still resolve to
it. List `@yaks/reach` in a stack to use it:

- `@yaks/reach/vocab` declares `moved`, and `carried{}` for the copy in the
  store that took it: work somebody already has in hand.
- `@yaks/reach/graph` adds a line to `graph_show` saying where the entity went,
  as `T-45@yaks.app (jeff/recipes)`. A tool refused the entity because it is no
  longer the kind it takes says the same, with the `yak` command that calls that
  tool there. The option `as` names the saved account that command runs as.
- `@yaks/reach/views` draws it as a link to the space's Tasks page, in a browser
  and a terminal.
- `movedTo` (`@yaks/reach/moved`) reads the label and the link off a bundle.

`task_move` (@yaks/task) is what marks a task `moved`.

## Rows carried to another graph

Who wants a row is a subscription: `wake{for}` with `watch{query, carry: true}`
([@yaks/wake](../wake/README.md)). What writes the row names nobody and no
place.

- `wanting()` (`@yaks/reach/wanted`) is the rule that owes each such
  subscription its rows: a write that makes one match adds a delivery,
  `carry{row, wanted}`, in the same commit, once for each subscription and row.
  It matches the whole store, whoever the rows belong to, so the host decides
  who may write such a subscription.
- `carry_send` (`@yaks/reach/effects`) sends the row after the write commits and
  stamps `carry.at` once the other graph has taken it. The host lends `reach`,
  which answers a `fetch` to the person's graph. While the graph is away the run
  waits without spending a try, so the row is kept until it returns.
- `POST /carried` (`@yaks/reach/routes`) takes the entity in under the same eid,
  so sending it twice makes one row. It answers only the persona the config
  names, `{"use": "@yaks/reach", "with": {"from": "<persona>"}}`, and with none
  there is no such route.
- Components the receiving graph does not declare, and properties only a server
  writes, are left out.
- A row lands only as what the receiver takes: a package's `./carried` facet, or
  the components the config names in `takes`
  (`{"from": "<persona>", "takes": ["note"]}`). A row neither takes is refused,
  so a sender can never make a call, a step or a persona land here.
- A row makes a new entity, or changes one the same giver carried before. An
  entity held here on anyone else's word is refused (409) and left as it is.
- A package that works out part of a row locally exports a `./carried` facet,
  whose `taking(host, options)` answers what to record instead. @yaks/mail's
  finds a letter's recipient, thread and author from its addresses and
  Message-ID.

## Skipping members by eid

`@yaks/reach/filter` lets a member say which ids it may hold, so a read by eid
leaves the others asleep. `eidFilter(eids)` is a Bloom filter as bytes, and
`mayHold(filter, eid)` is false only where none of that eid is held. A member
answers it from `holds()`.

```ts
import { eidFilter, mayHold } from '@yaks/reach/filter'
import { ok } from '@yaks/testing'

let held = 'a3f19c02-4b00-4000-8000-000000000001'
let filter = eidFilter([held])
ok(mayHold(filter, held))
ok(!mayHold(filter, 'b4f19c02-4b00-4000-8000-000000000002'))
```

## Other exports

- `homeOf(bundle)`: the remote member `entity`, and so `num`, came from. Code
  that only draws bundles imports it from `@yaks/reach/home`, which loads none
  of the routing.
- `sideBySide(sources, silent)` from `@yaks/reach/side`: lists from several
  graphs that share no rows, such as each graph's own tasks, asked at once and
  left unjoined. A row from another graph names it in `_stores`, and one that
  fails is told to `silent`.
- `borrowed(line, uses)`, `borrows(line, uses)` and
  `withBorrowedDocs(own, homes)`: for a page that uses components another graph
  declares. `uses` maps each borrowed word to where it lives, `borrowed` lists
  the ones a filter line names, and `withBorrowedDocs` puts the home's
  declarations in place of the page's own.

```ts
import { borrowed, homeOf } from '@yaks/reach'
import { equal } from '@yaks/testing'

equal(borrowed('.fire&?doc', { fire: 'probe' }), ['fire'])
equal(homeOf({ entity: { eid: 'a' }, _stores: { entity: 'far' } }), 'far')
```

## Limits

A batch is not one transaction across members: a refusal after the rehearsal can
leave some members written, and is marked `partial`. The package opens no store
and no connection; the caller supplies every member.

Reach joins no `$variable` between members: a variable a query binds in one
member is not matched against another's rows. A peer lacking a word keeps the
rest of a read or write, and is not sent that word later.
