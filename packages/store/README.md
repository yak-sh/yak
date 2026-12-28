# @yaks/store

An app's Store on yaks.app, from both sides: what the app's Worker uses to reach
it (reads, writes and guarded writes through its binding, the caller yaks.app
vouched for, and the app's path below its mount), and what a host composes to
serve one ([A Store on a host](#a-store-on-a-host)).

A **Store** is an app's graph on yaks.app. yaks.app gives the app's Worker a
**binding** to it (`env.APP`) and calls the Worker with the caller it vouched
for in the request headers. A **refusal** is an error to show the caller, at an
HTTP status (`Refusal`).

## A Worker

```ts
import { store, was } from '@yaks/store'
import { allowed, principal, who } from '@yaks/store/caller'
import { relative } from '@yaks/store/request'

export default {
  async fetch(request: Request, env: { APP: { fetch: typeof fetch } }) {
    request = relative(request) // the path below the app's mount
    let caller = who(request)
    let graph = store(env.APP)
    let [draft] = await graph.query('.draft&.limit=1')
    if (!draft) {
      await graph.apply([{ draft: { text: '', ...principal(caller) } }])
    } else if (allowed(draft.draft as { owner?: string }, caller)) {
      let saved = await graph.guarded([{
        entity: draft.entity,
        draft: { text: 'hello' },
        $was: was(draft, ['draft']),
      }])
      if (!saved) return new Response('Changed meanwhile', { status: 409 })
    }
    return new Response('ok')
  },
}
```

## Reading and writing

`store(binding)` returns a client with three calls:

| Call               | What it does                                               |
| ------------------ | ---------------------------------------------------------- |
| `query(line)`      | the rows a [query](../query/README.md) line matches        |
| `apply(bundles)`   | writes [bundles](../graph/README.md#data-model)            |
| `guarded(bundles)` | writes bundles that carry `$was`; false when one was stale |

`was(row, components)` makes that `$was` from a row as read, so of two requests
racing on one row, one write applies and the other answers false.

```ts
import { store, was } from '@yaks/store'
import { equal } from '@yaks/testing'

let row = { entity: { eid: 'n1' }, note: { text: 'first' } }
let graph = store({
  fetch: (path) =>
    Promise.resolve(
      path.startsWith('/query')
        ? Response.json([row])
        : Response.json({ error: 'Stale' }, { status: 409 }),
    ),
})

equal(await graph.query('.note'), [row])
let saved = await graph.guarded([{
  entity: row.entity,
  note: { text: 'second' },
  $was: was(row, ['note']),
}])
equal(saved, false)
```

## Errors

A Store's refusal of a write or a query is thrown as a `Refusal` with the
Store's text and status. A status of 500 or above throws an `Error` named for
what failed (`Store read failed (503)`), so failures group by it, with the
status, request id and body in its `cause`. `answered(response, message?)` and
`json(response, message?)` read any other yaks.app response the same way.
`identifier(id)` returns an entity id a caller sent, or throws a `Refusal` (403)
when it is not a UUID or a SHA.

```ts
import { identifier, json, Refusal } from '@yaks/store'
import { equal, throws } from '@yaks/testing'

equal(await json(Response.json({ n: 1 })), { n: 1 })
let no = await throws(
  () => json(new Response('Choose a name', { status: 422 })),
  'Choose a name',
)
equal([no instanceof Refusal, (no as Refusal).status], [true, 422])
await throws(
  () => json(new Response('', { status: 503 }), 'Store read failed'),
  'Store read failed (503)',
)
await throws(() => identifier('drafts'), 'not available')
```

## The caller

`@yaks/store/caller` reads who is calling. `who(request)` returns the signed-in
`person`, the browser (`via`) a visitor uses, and, for a person, the `browsers`
they signed in from. `allowed({owner, via}, caller)` says whether they may read
a row kept for that owner: its person, or the visitor whose browser started it,
who keeps it after signing in ([@yaks/member](../member) `owns`).
`principal(caller)` is who a new private row is kept for, and throws a `Refusal`
(401) when the request names neither.

```ts
import { allowed, principal, who } from '@yaks/store/caller'
import { equal } from '@yaks/testing'

let visitor = who(
  new Request('https://ada.yaks.app/', { headers: { 'x-yak-via': 'b1' } }),
)
equal(principal(visitor), { via: 'b1' })
equal(allowed({ via: 'b1' }, visitor), true)
equal(allowed({ owner: 'someone' }, visitor), false)
```

## The mount

The **mount** is the path yaks.app serves an app under: its slug, or what
`x-yak-mount` says. `@yaks/store/request` reads it. `relative(request)` is the
request with its path below the mount, keeping its body, and `address(request)`
the public URL the person asked for. `root(request)` is the app's public root,
for links and payment returns. `signIn(request)` is the app's own sign-in page,
which returns to the address asked, or to the page named second.

```ts
import { address, relative, root, signIn } from '@yaks/store/request'
import { equal } from '@yaks/testing'

let request = relative(
  new Request('https://ada.yaks.app/recipes/list', {
    headers: { 'x-yak-app': 'recipes' },
  }),
)
equal(new URL(request.url).pathname, '/list')
equal(address(request).href, 'https://ada.yaks.app/recipes/list')
equal(root(request).href, 'https://ada.yaks.app/recipes/')
equal(
  signIn(request),
  'https://ada.yaks.app/recipes/_yaks/signin?return=https%3A%2F%2Fada.yaks.app%2Frecipes%2Flist',
)
```

## A Store on a host

A host composes these, beside other packages' words, into the stores it keeps,
so any host can serve an app's graph the same way. What one of them reads of a
space, an app or the directory, its host lends it. The words a hosted store
keeps are [@yaks/platform](../platform/README.md)'s (`app-vocab`).

As a plugin, `@yaks/store` has the facets `vocab` and `tools`, the tools that
work on whole stores, and `routes`, the client an app's pages import.

- `app-words`: an app store's refusal of a word its app does not declare, in the
  app's own words, and where the platform keeps a word callers guess (`.timing`,
  `._tx`)
- `manifest`: `manifest(source, file)`, an app's `vocab.json` (or `vocab.yml`,
  `VOCABS`) read as one document by the rules every host loads it by, refused in
  a sentence where it is wrong (`EXAMPLE`, `KINDS`, `joinErrors`, `kindErrors`);
  `OPENS`, the words that open a spend to an app's visitors; `owns(doc)` and
  `owned(vocab, file)`, its permission and owner names refused where they do not
  resolve in the words its store composes, which a deploy and
  `yak release serve` both ask before a store opens; and `appDocs(doc)`, what an
  app's store speaks beside its plugins' words
- `lent`: `Lent`, what a host lends an app store's own graph facets (its name,
  the `kernel` a child stack reports to, the app's `manifest`, the `graph` its
  own effects write through, and in the store that keeps the platform's
  schedules the `job` a rule's row asks for); `maintenance(run)`, which marks a
  handler as the store's upkeep and not anyone's use; `bare(name, manifest)`,
  what a host that keeps no ledger beside the store lends; `lends(store)`, the
  options that give each of a store's plugins the store. `Kernel` is what a
  child tells it: the bytes it holds and that its data changed
  (@yaks/directory/graph), and the words it holds (@yaks/fts/graph)
- `lens-rule`: the move of an app's stored rows to the words its lenses declare.
- `lenses`: the lens versions a hosted page speaks, its app's own and the
  session's (`ownSpeaks`, `latestSpeaks`), and the header a store is told them
  in (`spoken`); the lenses themselves are @yaks/lens's and @yaks/session/lens's
- `routes`: the plugin's routes facet: the store client at `./api/client.js`,
  bundled where it is served, and its `query`, `apply` and `vocab.json` routes
  in the page's wire (`page-wire`), each asked again of the store's own;
  yaks.app serves the client from its built assets and answers those routes
  itself
- `client`: the app binding of `@yaks/client` (`watch`, `readOnce`, `apply`),
  with app services and compatibility exports
- `vouches`: `vouches(vouchOf)`, whom the kernel vouched for at one store, by
  person, agent and browser
- `caller-standing`: `callerStanding(host)`, who is calling a store and what
  they may do there
- `kernel-writes`: `kernelWrites(graph)`, the platform's own writes to a store,
  past that guard
- `store-guard`: `storeGuard(app, vocab, manifest, host)`, @yaks/member's write
  guard over those vouches, which stands down for the kernel's own writes
- `app-writes`: `vouching`, the graph plugin that mirrors a vouched person;
  `grantEid` and `staleGrant`
- `app-read`: `appRead`, an app's query route: listings, aggregates and ranked
  answers
- `app-subs`: `kinded` and `naming`, a page's subscriptions in the same rows as
  its query route
- `query-line`: `confirmedRefusal`, a store's refusal of a query line checked
  against the caller's own vocabulary while a deploy is half out
- `store-schema`: `shapesOf(lending)`, the shape each kind of store stands at
  (its words, schema and search indexes) over the words a host lends;
  `fitSchema`, which brings a standing file to it; and `slotsOf`, the store's
  own key and value slots
- `store-memory`: `storeMemory(host)`, what a store object remembers of itself,
  and the transactions that forget what a rollback took back
- `store-marks`: `StoreMark`, the keys that memory is kept under
- `store-plans`: `storePlans(host)`, which config a store composes, by its kind
  and whether it keeps versions, and each one's plan once its facets are
  imported
- `stored`: `Stored` and `storedOf(host)`, what a store lends its plugins'
  facets: its graph as the kernel writes it, a write as somebody, its app's
  commands and its clock
- `write-doors`: `writeDoors(host)`, a store's write log and apply doors, under
  the authority each caller holds
- `store-traces`: `storeTraces(host)`, a store object's request traces, whose
  they are and how they leave it
- `call-work`: `callWork(host)`, what a store answers a kernel that runs its
  recorded calls
- `store-fitting`: `storeFitting(host)`, one store's file held to its words and
  its branches', and whether it already stands there
- `store-selection`: `storeSelection(host)`, a store brought to the release each
  request names, or left on the one before when that release will not build
- `app-storage`: `eraseStore(host)`, a store emptied and planted again under its
  own name and kind
- `mover`: a store's rows brought into a new shape while it serves, a batch at a
  time. A `Rule` is data its host lists; `step` moves one batch, and `rehearse`
  runs rules in a transaction that is rolled back
- `moving`: `movingOf(host, held, rule)`, the store as a mover's rule reaches
  it, reading the retired words the rule's source still holds
- `store-physical`: what a store answers its inspection from, counts and timings
  read without opening its graph
- `query-cache`: a read's answer kept until the data's revision moves
- `app-rewind`: `appRewind(host)`, an app's store put back to a bookmark with
  the sales made since carried across, which its next start puts back before it
  answers anyone
- `release-doors`: `releaseDoors(host)`, the `/vocab` and `/seed` doors a
  release prepares its store through. Each is tried against the rows the store
  holds and rolled back, then kept until the directory selects the release
- `homes`: the apps whose words an app borrows. `homesOf` finds them with the
  caller's standing at each, `reachIn` makes the store and its homes one reach,
  and `unlent` refuses a read naming words of a home the caller may not read
- `branch-doors`: `branching(host)`, a store's draft branches made, listed,
  read, written, trashed, restored and merged into main
- `branch-openings`: `branchOpenings(host)`, each branch's pages, composed once
  when first asked for
- `branch-pages`: `branchPages(host)`, the doors a draft's pages reach on its
  branch: its rows, sockets, words, seed and page storage
- `store-doors`: `storeDoors(host)`, the routes a store answers beside its reads
  and writes: its words and slots, its log, its moves, its alarm and its end.
  `kernel-door` makes a route only the kernel reaches, and `kernelOnly` makes
  another package's routes so
- `graph-trash`: `trashDoors(host)`, a store's trash read, restored, erased and
  purged
- `caller-left`: `callerLeft(host)`, the report of a request whose caller gave
  up at its deadline, with what the store was waiting on
- `log-doors`: `logDoors(host)`, the store's half of `write-log`: kept writes
  listed, retried and dry-run, and failed effect runs retried
- `tool-door`: `toolDoor(host)`, the store's half of `callStored`: one declared
  tool run and recorded as its caller's
- `moves`: `moves(host)`, the mover rules a store owes, how far each got, and
  the batches an alarm moves
- `across`: `across(host)`, an app's store answering its reads, writes, page
  words and watches across itself and those homes
- `heralding`: `heralding(host)`, the borrowing stores and Operators a store
  tells of its commits, each remembered when it asks and forgotten once nobody
  there watches
- `lexicons`: `LexiconStore`, the one object holding every app store's lexicon,
  and `narrowed`, which leaves out of a search the stores that could hold none
  of its words
- `trash-wire`: the retained-trash request and answer a Store's clients share:
  `trashSearch`, `Restored`
- `door`: the kernel's requests to one store:
  `storeOf(ns, name, app?, wait?, vocab?, clock?)` builds every request to an
  object, resent across a reset; `vocab` is what the store speaks, handed by its
  host (the directory's is composed from the Worker's config), which a refusal
  an older store gave mid-deploy is checked against
- `starting`: `wake` boots a store ahead of a page's scripts, once in ten
  seconds from each isolate, and `start` starts a new store's object ahead of
  its first write. Nobody waits on either, and a failure is reported.
- `meta`: `metaOf(door)` adapts one store's HTTP endpoints to `query`, `apply`
  and trash operations. `meta(env, vocab?)` adapts the directory store and
  coalesces reads. This is the transport for one store;
  [`@yaks/reach`](../reach/README.md) composes reads and writes across stores
  and takes each member's transport as input.

An app's manifest is checked before a store opens on it:

```ts
import { manifest } from '@yaks/store/manifest'
import { equal, throws } from '@yaks/testing'

let source = {
  $defs: { recipe: { properties: { serves: { type: 'number' } } } },
}
let doc = manifest(source)
equal(Object.keys(doc.$defs ?? {}), ['recipe'])
throws(() => manifest('[]'), 'vocab.json is an object')
```

### The page's wire

- `page-storage`: the keys one person keeps for a walled page, over the memory
  its host supplies.
- `page-notice`: the packets that tell every open page of a release or a draft.
- `app-dormancy`: a store stopped while its app is in the trash, and started
  again.
- `page-wire`: the `/api/*` wire an app's pages speak and its translation to the
  store's: `lineOf`, the line a page's `query` route was asked; `lined`, a
  page's filter line in the store's grammar; `batched`, a page's batch either
  way it was sent; `receipt`, the batch as applied in the wire it was sent in;
  `minted`, a batch's aliases; `resend`, a write's resend identity

```ts
import { lined } from '@yaks/store/page-wire'
import { equal } from '@yaks/testing'

// a page's query string as the store's query line
equal(lined('.doc.title~=two%20words'), '.doc.title~="two words"')
```

### Releases and seeds

- `release-seed`, `reseed`, `seed`: the rows a release plants, and how a changed
  seed brings them up to date
- `parts`: the batches a store takes a large write in
- `declaration`: a release's declared tools and words, read without its Store
- `manifest-words`, `store-words`: what an app's `vocab.json` says, and the
  words each kind of store speaks
- `app-worker`, `app-worker-config`, `app-migrations`: an app's own Worker, what
  of its Wrangler configuration the platform carries, and its pending Durable
  Object migrations
- `graph-pages`: `graphPages(host)`, the sockets and the write and read doors a
  page reaches of one graph, main's or a branch's
- `row-names`, `teach-query`: person names and kinds on query results and
  subscription frames, and advice for refused app queries
- `versions-switch`: `versionsSwitch(host)`, a store turned to keeping versions
  by its first branch, or left as it was
- `first-versions`: `firstVersions(host)` takes a store's live rows as their
  first versions, a page at a time, once it makes its first branch
- `lens-install`: `owedLenses(graph, doc)`, the lens rows a deployment pass
  still owes an app's store
- `store-binding`: binds main and branch assemblies to their storage and search
  indexes, with effects disabled on branches.
- `light-listing`: reads an app's fitted tables without opening the writable
  graph, falling back to full startup when the request needs it.
- `alarm-recovery`: restores a store's alarm from recorded work at startup or
  after a lightweight listing.
- `store-answer`: the order a ready store asks its doors, branches, socket,
  queries and writes in.
- `store-held`: holds each answer until the storage and the directory's serving
  copy confirm it, and says how long the store had the request.
- `store-rewinds`: puts a store back to a moment, and settles what it carried
  before it answers again.
- `store-deployment`: installs what a release ships, once a release, and leaves
  the alarm the planner statistics and rows it still owes. A platform store
  installs again a minute after it first hears from a newer kernel, whose code
  does its start-up work.
- `store-refusal`: keeps why a store would not start, answers its doors with it,
  and starts it again where the runtime failed the start.
- `store-resuming`: owes a started store a run for each call, text and lexicon
  left without one.
- `store-graphs`: composes the main and branch graphs with host-supplied
  plugins. Main holds writes to the serving fence; branches have independent
  storage and no serving fence.
- `store-opening`: prepares the write log and binds the graph in a transaction
  with the first request's capabilities.
- `store-stall`: `storeStall(host)`, a binding's call that never answered:
  filed, then the object restarted
- `store-start`: opens a store and, once a rewind has settled, recovers the
  alarm and outstanding runs without making the request wait for them.
- `store-works`: runs the store's alarm obligations in order, taking account of
  expiry, pending writes, dormancy and exclusive draft bindings.
- `store-schedule`: fires a store's wakes from its own alarm, arms it for the
  next instant its rows owe, and answers the directory's hourly check.
- `store-merge`, `store-listing`, `query-refusal`, `write-owner`: the plan of
  one store folded into another, what a listing answers, the advice a refused
  query carries, and the person a queued write is kept for

- `friends-at`: the signed-in person's yaks.app friends at an app and inviting
  one (`friendsAt`, `friendsOver`, `ranked`), which the client offers app pages
  as `friends`
- `app-letters-handed`: the sender, texter, chatters and notice links an app's
  `letters` worker is lent, served by the process that holds the keys
- `fencing`: which directory writes raise the serving fence
- `fenced-graph`: the commit hooks and `apply` that hold a store's writes to its
  serving fence, for the directory (`directoryFence`) and an app (`appFence`)
- `route-memory`, `erasure`, `local-worker-type`: route answers held until a
  write could change them, what stays of a thing erased for good, and what a
  local host runs an app's Worker as

## Tools that work on whole stores

A tool that works on a whole store takes a `Reach`
([@yaks/platform](../platform/README.md)'s `tool-reach`), whose `app` also
answers the app's `store`, `vocab()`, `kept()` (where its uploads' bytes are)
and `outside()` (its mail address and connections). This plugin's `store_attach`
and `store_merge` do.

`store_inspect`, `store_writes`, `store_retry` and `store_effect_retry` let a
space's owner see a store's size and the writes it kept, and retry a write or a
failed effect. `store_trace` and `admin_store_inspect` are the platform admin's.
`admin_store_inspect` with `recovery` answers the bookmark of where a store
stands (`mark`, `@yaks/store/store-recovery`) and moves nothing.
`admin_directory_restore` puts the platform's directory back to such a bookmark
(`putDirectoryBack`). They ask the store through `@yaks/store/store-inspect` and
`@yaks/store/write-log`.

## Rows from a CSV

`sheet(file, text, {as, props, map})` (`@yaks/store/csv`) reads a CSV as one
bundle per row. A header names a property of `as`, `title` and `body` land in
`doc`, and an `id` column names the row, so loading the file again patches it.

```ts
import { sheet } from '@yaks/store/csv'
import { equal } from '@yaks/testing'

let rows = sheet('cities.csv', 'name,pop\nOslo,709037\n', {
  as: 'city',
  props: { name: 'text', pop: 'number' },
})
equal(rows[0].bundle.city, { name: 'Oslo', pop: 709037 })
```

## An app store's declarations

`@yaks/store/app-declarations` keeps the slots an app's vocabulary, connections
and tools are declared in, stages a release's own, and selects the ones the
serving release reads. The host lends atomic storage and its vocabulary words.
