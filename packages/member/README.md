# @yaks/member

Access control for [@yaks/graph](../graph). The package stores space
memberships, permission grants and access modes as graph components. It checks
writes inside `apply()`, provides app-level admission checks, and scopes
person-owned data inside graph reads and transactions.

It also holds what a hosting platform shows about who has a place in a space:
[invitations and the People page](#invitations-and-the-people-page),
[app roles and authority](#app-roles-and-authority), passes as links and
[sign-up referrals](#sign-up-referrals).

It does not authenticate callers or open storage. The caller supplies verified
identity at the graph boundary.

## Install

```sh
deno add jsr:@yaks/member
# or: npx jsr add @yaks/member
```

The complete example below also uses `@yaks/graph`, `@yaks/vocab`, `@yaks/ram`
and `@yaks/doc`.

## Terms

A **principal** is the entity making a request: usually a person, or a grant
entity behind a share link. It is `null` for an anonymous caller. An **app** is
the entity whose access rules apply to the graph. A **space** groups people.

A **membership** (`member`) puts a person in a space. A **grant** (`grant`)
gives a principal a level on one app. A **level** is `viewer`, `editor` or
`owner`. An app's **mode** (`access.mode`) says what a principal with no level
may do.

The **guard** is the write check `members()` installs. A **floor** is the least
a component asks of whoever writes or reads it: `person` (anyone signed in) or a
level. A **visitor** is a principal an `open` app admits and no level does.

[Entity, component, bundle, batch, plugin, hook and
actor](../graph/README.md#data-model) are [@yaks/graph](../graph)'s terms, and a
[mark](../vocab/README.md#vocabulary) is [@yaks/vocab](../vocab)'s. The
application supplies app, space and principal ids: this package declares no
component for them and does not infer an app's space.

## The three components

These components are stored by the graph's storage adapter, alongside the
application's other data:

| Component                           | Purpose                                                                                                                                                         |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `member{space, person, role}`       | Associates a person with a space. `role` defaults to `member`; `owner` supplies owner permission to policies configured for that space.                         |
| `grant{app, person, token, access}` | Gives a principal permission on an app. `access` defaults to `viewer`, with `editor` and `owner` also supported. A share link uses `token` instead of `person`. |
| `access{mode}`                      | Sets an app's access mode. A missing or unreadable mode reads as `private`.                                                                                     |

Memberships and grants are separate entities. The `access` component is stored
on the app entity. References from `member` and `grant` use `death: cascade`, so
deleting a referenced person, space or app removes the dependent entities. Use
qualified query names such as `.grant.person=dana` and `.grant.access=editor`
for properties whose short names are disabled.

The modes determine access:

| Mode      | Read                                  | Write ordinary data                                                         |
| --------- | ------------------------------------- | --------------------------------------------------------------------------- |
| `public`  | Anyone                                | Owner or editor                                                             |
| `open`    | Anyone                                | Anyone adds rows; a principal holding no writing level changes only its own |
| `private` | Any principal with a permission level | Owner or editor                                                             |

## Membership is not permission

An ordinary membership supplies no permission. A grant can authorize a person
who has no membership at all. Removing a membership removes any owner permission
derived from that membership, but **does not revoke explicit grants**. Remove
the grants separately when revoking those permissions.

Permission resolution checks these cases in order:

1. An anonymous principal has no permission level.
2. If the principal entity itself carries a grant for this app, use that grant's
   access level. This supports share links.
3. If the principal is an owner in the configured space, use `owner`.
4. Otherwise, use the first matching grant naming that person and app, or no
   level if none exists.

Space-owner permission is computed from membership, without storing a grant for
every app. Omitting `space` from the policy or guard disables this source of
permission. The package does not combine multiple grants by taking their highest
level; avoid conflicting duplicate grants for a person and app.

## The pure checks

`reads(mode, level)` allows reading when the mode is not `private` or the
principal has a level. `edits(mode, level)` allows writing when the mode is
`open` or the level is `owner` or `editor`, and `writes(level)` asks the level
alone. `reaches(level, floor)` compares levels and `stands(who, level, floor)`
tests a floor. `callsOut(anyone, level)` is egress-use: calling out through a
credential an app uses, when the app opened that credential to anyone or the
principal has a level, whatever the mode. [@yaks/egress](../egress) asks it
before it swaps a sentinel. `mode`, `level` and `role` read a stored value with
its least default.

```ts
import {
  callsOut,
  edits,
  level,
  mode,
  reaches,
  reads,
  role,
  stands,
  writes,
} from '@yaks/member'
import { equal } from '@yaks/testing'

equal(reads('private', null), false)
equal(reads('public', null), true)
equal(edits('public', 'viewer'), false)
equal(edits('open', null), true)
equal(writes('editor'), true)
equal(reaches('editor', 'viewer'), true)
equal(stands('kim', null, 'person'), true)
equal(callsOut(false, null), false)
equal([mode(undefined), level('admin'), role(null)], [
  'private',
  'viewer',
  'member',
])
```

A `friends` mode also lets a confirmed friend of a space owner read:
`reads('friends', null, true)`. The caller says who is a friend.

## Where each check runs

This example creates the first owner, then installs the guard:

```ts
import { loadVocab } from '@yaks/vocab'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { docDoc } from '@yaks/doc'
import { Denied, memberDoc, members, policy } from '@yaks/member'
import { equal, ok, throws } from '@yaks/testing'

let vocab = loadVocab([memberDoc, docDoc])
let storage = ram(vocab)
let g = graph({ storage, vocab })

await g.apply([
  { entity: { eid: 'club' }, doc: { title: 'Book club' } },
  { entity: { eid: 'dana' }, doc: { title: 'Dana' } },
  { entity: { eid: 'kim' }, doc: { title: 'Kim' } },
  {
    entity: { eid: 'notes' },
    doc: { title: 'Club notes' },
    access: { mode: 'private' },
  },
  {
    entity: { eid: 'membership' },
    member: { space: 'club', person: 'dana', role: 'owner' },
  },
])
g.use(members({ app: 'notes', space: 'club', vocab }))

let write = (by: string) =>
  g.apply([{
    entity: { eid: 'notes' },
    doc: { body: 'Next meeting: Thursday' },
    $actor: { by },
  }])
await write('dana')
ok(await throws(() => write('kim')) instanceof Denied)

let may = policy(storage, { space: 'club' })
equal(await may.canRead('dana', 'notes'), true)
equal(await may.canRead(null, 'notes'), false)
equal(await may.levelOf('dana', 'notes'), 'owner')
equal(await may.modeOf('notes'), 'private')
```

The guard takes the first nonempty `$actor.by` in the batch as its principal and
applies the configured app's rules to the whole batch. It is not a per-entity
filter for a graph holding several separately protected apps.

`members()` registers a `precondition` hook: it reads permissions inside the
transaction, and throwing `Denied` or `Paced` rolls the batch back. It takes the
vocabulary the graph was loaded with, whose components may declare who writes
them and how often. A batch with no actor is anonymous, so ordinary writes are
allowed only when the app is `open`.

A host migrating instrument identities may pass `instrument`, a function from a
`via` to its canonical eid. Ownership, companion permission and pacing compare
both the writer's `via` and the stored one through it.

The code receiving a request must authenticate the caller and replace any
client-supplied actor before applying bundles. [@yaks/api](../api) uses
`signed()` for that replacement. This package trusts the actor it receives.

Reads do not pass through `apply()`. Call `policy(storage, { space }).canRead`
before returning results. `policy()` also exposes `modeOf`, `levelOf` and
`canWrite`. These methods return values for synchronous storage and promises for
asynchronous storage; `await` works with either.

## Only an owner edits the access rows

Batches that write or remove `member`, `grant` or `access` components require
owner permission on the configured app. An editor can change ordinary data but
cannot write these access-control components. This additional check also runs
for an `open` app.

## Floors: who writes a component

A component may declare a `floor`, asked of whoever writes it, whatever the
app's mode. The keyword is this package's, so load the vocabulary with
`memberKeywords` for the loader to keep it; `floorsIn(vocab)` reads the floors
back, and `floored(doc)` lists a document's floors that are not one.

This example declares a floor and a pace, and writes against both:

```ts
import { loadVocab } from '@yaks/vocab'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { Denied, memberDoc, memberKeywords, members, Paced } from '@yaks/member'
import { equal, ok, throws } from '@yaks/testing'

let vocab = loadVocab([memberDoc, {
  $defs: {
    person: {
      component: true,
      type: 'object',
      properties: { name: { type: 'string' } },
    },
    line: {
      component: true,
      type: 'object',
      floor: 'person',
      pace: '1h',
      properties: { text: { type: 'string' } },
    },
    // who made a row, so a visitor may change its own
    created: {
      component: true,
      type: 'object',
      properties: { by: { type: 'string', stamped: true } },
    },
  },
}], [memberKeywords])
let storage = ram(vocab)
let setup = graph({ storage, vocab })
await setup.apply([
  { entity: { eid: 'chat' }, access: { mode: 'open' } },
  { entity: { eid: 'kim' }, person: { name: 'Kim' } },
  { entity: { eid: 'kim-phone' }, person: { name: 'Kim’s phone' } },
])
let g = graph({
  storage,
  vocab,
  plugins: [members({ app: 'chat', vocab })],
})
let say = (eid: string, by?: string) =>
  g.apply([{
    entity: { eid },
    line: { text: 'hi' },
    ...by ? { $actor: { by, via: `${by}-phone` } } : {},
  }])

let refused = await throws(() => say('a'))
ok(refused instanceof Denied)
equal([refused.need, refused.comp], ['person', 'line'])

await say('a', 'kim')
ok(
  await throws(() =>
    g.apply([{
      entity: { eid: 'a' },
      line: { text: 'again' },
      $actor: { by: 'kim', via: 'kim-phone' },
    }])
  ) instanceof Paced,
)
```

A batch that writes or removes a floored component is refused for anyone below
the floor, with a `Denied` naming the component (`need` is the floor, `comp` the
component). A program installing the guard names floors for words it did not
declare with `floors`, which win over declared ones:
`members({ app: 'shop', space: 'club', vocab, floors: { product: 'editor' } })`.
The access rows ask `owner` whatever either says.

## Readers: who reads a component

A `readers` declaration takes the same values as `floor` and asks them of
whoever reads the component, whatever the app's mode: an entity wearing it is
seen only by a reader standing on that floor. Form sign-ups declare
`"readers": "editor"`, so anyone reads a `public` form and only the app's
editors and owners read the sign-ups. `readersIn(vocab)` reads the declarations
back, and `floored(doc)` reports a `readers` that is not a floor too.

`readers` can also map floors to queries on the component's own properties,
`{ "editor": ".individual.status&.individual.status!=member,attender" }`: an
entity asks the highest floor whose query its own bundle matches (run in memory
by @yaks/match, where `_privacy` is reckoned), and nothing when it matches none.
`!=` matches an absent property, so the example names `.individual.status` first
to leave an entity with no status to every reader. The conditions are part of
the declarations' `hash`, so changing one has every entity re-reckoned and a
string-only declaration hashes as it always has. `floored(doc)` refuses a key
that is no floor and a query that does not parse or tests another component,
`conditioned(vocab)` one naming a property the vocabulary lacks, and
`personal(vocab)` refuses conditions in a vocabulary that keeps no `_privacy`.

`shown` takes the same values and keeps only its own component: a reader below
the floor reads an entity wearing it without that component, and a query on it
finds nothing, while the entity's other components read as they otherwise would.
A directory keeps what a person ticked on a sign-up form to its editors by
declaring `interests` `"shown": "editor"` beside a members' `individual`. Like
`readers`, it also takes an object of floors to queries on the component's own
properties, which keeps the component back only on the entities a query matches:
@yaks/mail's `email` declares `{"editor": ".email.private=true"}`. Such a query
is asked in reverse to choose what a reader sees, so it may not use `~=`.
`shownIn(vocab)` reads the declarations back, and `floored(doc)` reports a
`shown` that is neither.

The [person-owned data](#person-owned-data) plugin, `personal(vocab)`, enforces
both, at the same reads and with the same bypasses. Each external read supplies
`ReadOpts.level` beside `ReadOpts.person`: the level the host verified the
person holds on the app, or none. A guest, a stranger signed in and an unknown
level stand below every floor. These declarations keep rows from readers only;
writes keep their floor and mode.

```ts
import { loadVocab } from '@yaks/vocab'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { memberDoc, memberKeywords, personal } from '@yaks/member'
import { equal } from '@yaks/testing'

let vocab = loadVocab([memberDoc, {
  $defs: {
    signup: {
      component: true,
      type: 'object',
      readers: 'editor',
      properties: { email: { type: 'string' } },
    },
    person: {
      component: true,
      type: 'object',
      properties: { name: { type: 'string' } },
    },
    interests: {
      component: true,
      type: 'object',
      shown: 'editor',
      properties: { list: { type: 'string' } },
    },
  },
}], [memberKeywords])
let g = graph({ storage: ram(vocab), vocab, plugins: [personal(vocab)] })
await g.apply([
  { entity: { eid: 's1' }, signup: { email: 'kim@example.com' } },
  {
    entity: { eid: 'p1' },
    person: { name: 'Raj' },
    interests: { list: 'choir' },
  },
])
let guest = { person: null }
let editor = { person: 'dana', level: 'editor' as const }
equal((await g.get(['s1'], undefined, guest)).length, 0)
equal((await g.get(['s1'], undefined, editor)).length, 1)
equal((await g.get(['p1'], undefined, guest))[0].interests, undefined)
equal((await g.get(['p1'], undefined, editor))[0].interests, { list: 'choir' })
```

## Permits: the owner of a referenced entity may mark it

A component may declare `permit`: companion mark names mapped to local reference
properties. On an existing row, the owner of the stored reference's target may
add or remove the named mark. The target belongs to its `created.by`, or, when
it has no byline, to its `created.via`. The app must still admit the writer; the
mark's floor and pace apply too.

Here an app owner writes `request{target, text}`, and the person who made the
target answers it with `completed{}`:

```ts
import { loadVocab } from '@yaks/vocab'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { Denied, memberDoc, memberKeywords, members } from '@yaks/member'
import { equal, ok, throws } from '@yaks/testing'

let stamps = {
  component: true,
  type: 'object',
  properties: {
    at: { type: 'string', stamped: true },
    by: { type: 'string', stamped: true },
    via: { type: 'string', stamped: true },
  },
}
let vocab = loadVocab([memberDoc, {
  $defs: {
    person: {
      component: true,
      type: 'object',
      properties: { name: { type: 'string' } },
    },
    created: stamps,
    completed: stamps,
    page: {
      component: true,
      type: 'object',
      properties: { title: { type: 'string' } },
    },
    request: {
      component: true,
      type: 'object',
      floor: 'owner',
      permit: { completed: 'target' },
      properties: {
        target: { type: 'string', ref: 'page', death: 'keep' },
        text: { type: 'string' },
      },
    },
  },
}], [memberKeywords])
let storage = ram(vocab)
let setup = graph({ storage, vocab })
await setup.apply([
  { entity: { eid: 'site' }, access: { mode: 'open' } },
  { entity: { eid: 'kim' }, person: { name: 'Kim' } },
  { entity: { eid: 'mo' }, person: { name: 'Mo' } },
  {
    entity: { eid: 'home' },
    page: { title: 'Home' },
    $actor: { by: 'kim' },
  },
  { entity: { eid: 'r1' }, request: { target: 'home', text: 'Add a map?' } },
])
let g = graph({ storage, vocab, plugins: [members({ app: 'site', vocab })] })
let answer = (by: string) =>
  g.apply([{ entity: { eid: 'r1' }, completed: {}, $actor: { by } }])
ok(await throws(() => answer('mo')) instanceof Denied)
await answer('kim')
equal((await g.get(['r1']))[0].completed?.by, 'kim')
```

The graph fills the mark's `at`, `by` and `via`. Repeating the mark keeps its
history, and `completed: null` removes it under the same ownership.

Load declarations with `memberKeywords`. `permitted(vocab)` reports malformed
maps, undeclared companions, companions with writable properties, and properties
that are not stored references. Companions must be marks containing only stamped
properties; `created`, `updated` and `tombstone` cannot be companions.
`permitsIn(vocab)` reads valid declarations and throws on invalid ones.

This permission changes only the named mark. It grants no request edits,
rebinding, request component removal or entity deletion, including changes split
across several bundles in one batch. A missing or deleted target grants nothing,
and a newly created request cannot supply its own permission. Owners and editors
retain their ordinary rights; floors and access-control words remain protected.

## `within`: rows a visitor writes only inside its own

`within` names components a visitor writes only inside a row of its own, each
with the reference property naming that row: `within: { entry: 'session' }` lets
an `open` app's visitor add lines only to transcripts they started. The parent
belongs to its `created.by`, or, with no byline, to its `created.via`; a parent
created in the same batch is the writer's. Owners and editors write anywhere.

```ts
import { loadVocab } from '@yaks/vocab'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { Denied, memberDoc, members } from '@yaks/member'
import { ok, throws } from '@yaks/testing'

let vocab = loadVocab([memberDoc, {
  $defs: {
    person: {
      component: true,
      type: 'object',
      properties: { name: { type: 'string' } },
    },
    created: {
      component: true,
      type: 'object',
      properties: { by: { type: 'string', stamped: true } },
    },
    session: { component: true, type: 'object', properties: {} },
    entry: {
      component: true,
      type: 'object',
      properties: {
        session: { type: 'string', ref: 'entity', death: 'cascade' },
      },
    },
  },
}])
let storage = ram(vocab)
let setup = graph({ storage, vocab })
await setup.apply([
  { entity: { eid: 'help' }, access: { mode: 'open' } },
  { entity: { eid: 'kim' }, person: { name: 'Kim' } },
  { entity: { eid: 'mo' }, person: { name: 'Mo' } },
  { entity: { eid: 's1' }, session: {}, $actor: { by: 'kim' } },
])
let g = graph({
  storage,
  vocab,
  plugins: [members({ app: 'help', vocab, within: { entry: 'session' } })],
})
let say = (eid: string, by: string) =>
  g.apply([{ entity: { eid }, entry: { session: 's1' }, $actor: { by } }])
await say('e1', 'kim')
ok(await throws(() => say('e2', 'mo')) instanceof Denied)
```

## Pace: how often a component is written

A **pace** is how often one instrument may write one entity's component,
declared with [@yaks/vocab](../vocab)'s `pace` keyword (the floor example above
declares one). On a stored component this guard holds it by the bundle's
`$actor.via`, for guests and signed-in writers alike. Writers with no `via`
share a clock on each entity's component, even when their `by` differs. Another
entity, component or `via` keeps its own clock, so one batch may write many
entities. Owners keep the pace too.

A write inside its clock's interval is refused with `Paced`, carrying `actor`
(the `via`, or null), `entity`, `comp`, `pace` and `wait` (milliseconds until
the writer may try again). Writing the same values is a retry and starts no
clock. Clearing a component goes at once and preserves its clock; deleting the
entity removes its clocks with it. `pacesIn(vocab)` reads the stored paces back.
The guard's `now` is the time its clocks are kept by (default `Date.now`).

The package also declares `_pace{writes}`, a server-owned component on each
paced entity. Its JSON ledger keeps independent component/via clocks; changing
another component or alternating instruments cannot erase one. Accepted clock
patches commit with their values, and expired clocks are removed on that
entity's next paced write. Clients cannot write or clear the ledger, and its
`sync: none` keeps it off transports in either direction. A row without a ledger
has no clocks running; entity stamps never influence pacing.

`pacing(paces, tx, bundles, now?)` returns the accepted bundles with clock
patches, and derives each entity's writer from the bundles as the graph does.
The hook supplied by `guarding()` therefore needs `memberDoc` in the graph's
vocabulary when any component declares a stored pace.

A pace is kept per entity, so it can't hold rows that are each new, such as the
lines of a transcript that ask for a model's turn. The guard's `asking` option
(`{comp, within, unless, pace}`) holds those for a visitor: a row carrying
`comp`, and not `unless`, is taken once every `pace` ms from one `via`,
whichever `within` parent it names, and one batch may ask in one parent only.
Its clock is `_asked{at}`, server-owned, on the instrument's entity, or on the
app for writers with no `via`. Deleting that entity ends the instrument's asks
rather than clearing its clock. Members and owners are not held to it.

## `naming`: what a visitor's reference may name

`naming` (`{comp, prop, floor, admits}`) refuses a writer below `floor` a
reference that `admits` says no to. An app's store sets it on `call.to`, so an
`open` app's visitor may store a call to one of the app's own commands and to
none of the platform's tools, whose answers are written with no floor asked.

## Visitors add, and change only their own rows

A visitor (an anonymous caller, a viewer, a stranger signed in to an `open` app)
may create entities, and may change or delete an existing entity when its
`created.by` names that principal, or when the entity is the principal itself. A
row without `created.by` belongs only to the caller whose `$actor.via` matches
its `created.via`; a guest with only `via` may change and delete those rows. A
matching `via` grants no permission on a row carrying someone else's
`created.by`, and supplies no signed-in identity or permission level. A caller
with neither `by` nor `via` owns nothing, so it only adds. A batch that leaves
every property it names as it was is admitted on any row, so a retried write of
the same values is not refused. Owners and editors are not affected.

```ts
import { loadVocab } from '@yaks/vocab'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { Denied, memberDoc, members } from '@yaks/member'
import { ok, throws } from '@yaks/testing'

let vocab = loadVocab([memberDoc, {
  $defs: {
    person: {
      component: true,
      type: 'object',
      properties: { name: { type: 'string' } },
    },
    created: {
      component: true,
      type: 'object',
      properties: { by: { type: 'string', stamped: true } },
    },
    note: {
      component: true,
      type: 'object',
      properties: { text: { type: 'string' } },
    },
  },
}])
let storage = ram(vocab)
let setup = graph({ storage, vocab })
await setup.apply([
  { entity: { eid: 'book' }, access: { mode: 'open' } },
  { entity: { eid: 'kim' }, person: { name: 'Kim' } },
  { entity: { eid: 'mo' }, person: { name: 'Mo' } },
])
let g = graph({ storage, vocab, plugins: [members({ app: 'book', vocab })] })
let sign = (eid: string, text: string, by: string) =>
  g.apply([{ entity: { eid }, note: { text }, $actor: { by } }])
await sign('n1', 'Lovely', 'kim')
await sign('n1', 'Lovely!', 'kim')
ok(await throws(() => sign('n1', 'Awful', 'mo')) instanceof Denied)
```

Create the first owner membership before installing `members()`: with the guard
installed, writing it would require an owner who does not exist yet.

## Person-owned data

A component's `personal` declaration names who owns its data. A local reference
property, such as `"personal": "by"`, makes the entire entity private to the
person that property names. `"personal": "entity"` makes just the component
private on the person's entity; its public name and other public components
remain visible.

```ts
import { loadVocab } from '@yaks/vocab'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { memberDoc, memberKeywords, personal, unowned } from '@yaks/member'
import { equal } from '@yaks/testing'

let vocab = loadVocab([memberDoc, {
  $defs: {
    person: {
      component: true,
      type: 'object',
      properties: { name: { type: 'string' } },
    },
    draft: {
      component: true,
      type: 'object',
      personal: 'by',
      properties: {
        by: { type: 'string', ref: 'entity', death: 'keep' },
        text: { type: 'string' },
      },
    },
  },
}], [memberKeywords])
equal(unowned(vocab), [])
let g = graph({ storage: ram(vocab), vocab, plugins: [personal(vocab)] })
await g.apply([
  { entity: { eid: 'ada' }, person: { name: 'Ada' } },
  {
    entity: { eid: 'd1' },
    draft: { by: 'ada', text: 'unsent' },
    $actor: { by: 'ada' },
  },
])
equal((await g.read('.draft', { person: 'ada' })).length, 1)
equal((await g.read('.draft', { person: 'bob' })).length, 0)
equal((await g.read('.draft', { person: null })).length, 0)
```

Register `memberKeywords` when loading these declarations. `personal(vocab)`
protects them as a graph plugin; `personalsIn(vocab)` reads them, refusing the
vocabulary while `unowned(vocab)` finds any that names no owner, each as a
sentence saying what to write instead. A host refuses a deploy by the same rule.
The `@yaks/member/graph` facet composes this plugin through `@yaks/host`. Hosts
can also supply a component-to-owner map in the facet's `personal` option. The
shared draft vocabulary declares its own `by` policy.

Every external read supplies `ReadOpts.person`: the verified person eid, or
`null` for a guest, and `ReadOpts.browsers`: the instruments the host verified
the reader holds (a guest's one browser, or each browser a signed-in person
claims). Reads with no person are internal. Visibility applies before filters,
projections, references, aggregates and subscription membership, even for native
reads. Whole-entity ownership also protects every component and the entity's
deletion. Private entity ownership is chosen at creation; an ordinary write
cannot make an existing public entity private. Creation binds an omitted owner
to the writer, and nobody can transfer that owner or remove its ownership
component. Removing the entity is the owner's act.

A component whose `floor` asks a writing level (`editor` or `owner`) is the
app's to keep on anyone's private entity: a seller's review of a customer's
order. A write touching only such components, and the stamps it leaves, is the
guard's to decide by that floor; it never reaches the owner's own components,
the ownership component or the entity's deletion.

A guest's own rows work the same way before anyone signs in. A guest writing
through a browser (an actor with `via` and no `by`) creates a private entity
bound to nobody, and the browser it was made through (`created.via`) holds it,
as `owns` says: that browser reads, edits and removes it, and so does the person
who signs in through it, by the browser their sign-in claims. The first write
that person makes to it through that browser binds the owner to them, so it is
theirs from then on, from any browser, and the browser alone no longer holds it.
A private entity bound to nobody and made through no instrument reads to nobody.
Private components on a person's entity are writable only by that person. Rules
and reference cascades pass through the same transaction checks.

App editors and space owners gain no authority over another person's private
data. Explicit `ReadOpts.administrative` grants administrative reads only when
the host has verified that authority. Ordinary administrative writes still
respect ownership; trusted server transactions are the explicit repair boundary.
In yaks.app the kernel vouches administrative reads and strips caller-supplied
administrative headers.

## Share links

A grant can identify a link token instead of a person:

```ts
import { loadVocab } from '@yaks/vocab'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { memberDoc, policy } from '@yaks/member'
import { equal } from '@yaks/testing'

let vocab = loadVocab([memberDoc])
let storage = ram(vocab)
let g = graph({ storage, vocab })
await g.apply([
  { entity: { eid: 'notes' }, access: { mode: 'private' } },
  {
    entity: { eid: 'share' },
    grant: { app: 'notes', token: 'a-secret-token', access: 'viewer' },
  },
])
let may = policy(storage)
equal(await may.levelOf('share', 'notes'), 'viewer')
equal(await may.canRead('share', 'notes'), true)
equal(await may.canWrite('share', 'notes'), false)
await g.apply([{ entity: { eid: 'share' }, $delete: true }])
equal(await may.canRead('share', 'notes'), false)
```

The authentication layer validates the token and identifies the caller as
`share`, the grant entity's id. Permission lookup then reads that entity's own
grant. Deleting the grant revokes its permission. Its permission applies only to
the named app; that app's mode still applies, including unrestricted ordinary
writes when the mode is `open`.

This package does not generate tokens, validate incoming tokens, or implement an
HTTP route for opening a link.

## Passes

A **pass** (`pass{read, write, uploads, from, until}`) opens part of a private
app to whoever holds its link, with no account and no seat: a guest's way into
one album, scanned from a QR code.

```ts
import { loadVocab } from '@yaks/vocab'
import { memberDoc } from '@yaks/member'
import { passLeft, passOpen, passReads } from '@yaks/member/passes'
import { matcher } from '@yaks/match'
import { equal } from '@yaks/testing'

let vocab = loadVocab([memberDoc, {
  $defs: {
    photo: {
      component: true,
      type: 'object',
      properties: { album: { type: 'string' } },
    },
  },
}])
let pass = {
  read: '.photo.album=party',
  uploads: 10,
  from: '2027-06-12T14:00:00Z',
  until: '2027-06-13T14:00:00Z',
}
let during = Date.parse('2027-06-12T20:00:00Z')
equal(passOpen(pass, during), true)
equal(passOpen(pass, Date.parse(pass.until)), false)
equal(passLeft(pass, 4), 6)

let opened = passReads(vocab, [{ entity: { eid: 'p1' }, pass }], during)
let photos = [
  { entity: { eid: 'a' }, photo: { album: 'party' } },
  { entity: { eid: 'b' }, photo: { album: 'other' } },
]
equal(matcher(opened, vocab)(photos).map((b) => b.entity.eid), ['a'])
```

- `read` is a query, as a role's read ability takes. A holder reads what it
  selects and nothing else. Absent, the pass opens no rows.
- `write` is a query, as a role's write ability takes, and `appRoles` holds a
  holder's writes to it by the same check: a row matches before the write and
  after. Absent, the pass changes no rows.
- `uploads` is how many files each browser holding the pass may add. Each file
  it adds is marked `attachment{pass}`, so `read` can open what came in through
  it.
- `from` and `until` bound when it works. Deleting the row ends it at once.

A holder has the `viewer` level, so a component with a higher `floor` stays
closed to it whatever `write` names. Only an app's owners and editors write a
pass. The host checks the link, keeps the passes a browser opened, and names
them on each read (`ReadOpts.passes`). This package answers what they open
(`passReads`) and change (`passWrites`), whether one works now (`passOpen`) and
how many uploads one has left (`passLeft`). @yaks/member/pass-links is the
yaks.app side: the sealed link, the cookie and the upload count.

## A letter when somebody joins

[@yaks/mail](../mail) supplies invitation handling through
[@yaks/effects](../effects). A `created('member')` handler runs after commit, so
a delivery failure does not roll back the membership write: an application
registers `fx.created('member', run)` on its effects registry `fx`, where `run`
reads `event.comp?.person` and `event.comp?.space`. This package registers no
invitation handler.

## Invitations and the People page

What a hosting platform shows people about who has a place in a space. A page is
split by what runs where: `./people-rows` is the rows it is drawn from,
`./people-writes` does an owner's acts on it over the tools and letters a host
lends (`PeopleHost`), `./people-view` draws them and `./people-browser` runs it
in the browser. `./space-people` reads a space's roster from the directory the
host lends it. `./shared-view` and `./shared-browser` are the Shared with you
page.

`./invite` writes an invitation and answers its link, `./invite-view`,
`./invite-binding` and `./invite-browser` are the invite pane, and `./ui` is
that pane in the style guide. `./owner-seats` finds a space's owners, oldest
first.

```ts
import { recipient } from '@yaks/member/people-rows'
import { equal } from '@yaks/testing'

// what was typed in the invitation box
equal(recipient('(269) 555-0142'), { phone: '2695550142' })
equal(recipient('bo@example.com'), { email: 'bo@example.com' })
```

## App roles and authority

`./app-authority` is who a host vouches a request for (`Vouch`, `vouchOf`,
`authenticating`), the level each write needs (`FLOORS`, `floorsOf`),
`appGuard`, and `grantEid`, one mirrored grant for each app and person.
`./app-session-access` is what a person may see of an app's sessions, and
`./app-whose` is who an app's model call is for, which the host lends the model
turns. `./app-friend-permissions` is the access a person gives their friends on
an app.

The app role tools (`app_roles`, `role_set`, `role_remove`, `member_roles` and
`pass_link`, `named` in `./vocab`) take `reach.roles` (`RoleReach` of
`./app-role-tools`), one app's roles as its owner reads and changes them.
`./app-roles` is the rows both they and the People page write.

`./pass-links` is a [pass](#passes) as a link: the address that hands it out,
the cookie a browser keeps it in and the passes a request holds.

## Who a person is to the directory

`./person-naming` is the name on a person's row and how it was learned.
`./person-location` is where a person is, roughly, each place read from several
sources, strongest first.

## Sign-up referrals

`@yaks/member/referral` issues personal invite and public share codes and
records who brought each new account in. `./referral-link` carries the most
recent referral from a link to sign-up. Member share links can open any platform
page. Links from apps and space pages identify their source, so a sole owner
receives credit. Badges also retain the app and reward its space, including
shared spaces. [@yaks/billing](../billing)'s `referral-reward` gives the month
of the Plus plan when the new member builds their first original app.

```ts
import { referredBy, shareLink } from '@yaks/member/referral-link'
import { equal } from '@yaks/testing'

let link = shareLink('https://yaks.app/docs', 'abcde')
equal(link, 'https://yaks.app/docs?ref=abcde')
equal(referredBy(new URL(link)), { ref: 'abcde' })
```

## Exports

| Import path              | Exports                                                                                                                      |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| `@yaks/member`           | Component definitions, access helpers, policy, write guard, plugin and error listed below.                                   |
| `@yaks/member/vocab`     | `memberDoc` and `docs`, the array of vocabulary documents.                                                                   |
| `@yaks/member/words`     | `role`, `level`, `mode` and the access rules over them, without the rest of the package.                                     |
| `@yaks/member/seats`     | `seatRuns(host)`: `member_add` and `member_remove`, and the words they say.                                                  |
| `@yaks/member/grant`     | `grantRuns(host)`: `grant`, a sign-in token as the person, and its revoke.                                                   |
| `@yaks/member/tools`     | `runs`: those three and the app role tools, over the reach a host lends.                                                     |
| `@yaks/member/passes`    | `passOpen`, `passLeft`, `passReads` and `passWrites`: whether a pass works, its uploads left, and what it opens and changes. |
| `@yaks/member/directory` | `directoryMembership`: the roster, grant and invitation words of a directory.                                                |
| `@yaks/member/reach`     | `reachLine` and `appStanding`: what a person's seats and grants reach.                                                       |
| `@yaks/member/ui`        | `kits`: the invite pane in the style guide.                                                                                  |

The main export includes:

| Exports                                                                                                             | Purpose                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `memberDoc`                                                                                                         | Vocabulary document containing access components and pacing metadata.                                           |
| `MEMBER`, `GRANT`, `ACCESS`, `GOVERNED`                                                                             | Component names and the list requiring owner permission.                                                        |
| `Role`, `Level`, `Mode`; `ROLES`, `LEVELS`, `MODES`                                                                 | Value types and their supported values.                                                                         |
| `role`, `level`, `mode`                                                                                             | Read a value with its default: member, viewer or private.                                                       |
| `reads`, `edits`, `callsOut`, `writes`, `reaches`                                                                   | Pure permission checks.                                                                                         |
| `members(guard)`                                                                                                    | Graph plugin with the vocabulary, permission-read requirements and write hook.                                  |
| `guarding(guard)`, `wanting(guard)`, `actorOf`, `asks`                                                              | Write hook and supporting helpers.                                                                              |
| `policy(storage, where)`                                                                                            | Read and write checks bound to storage.                                                                         |
| `modeOn`, `levelOn`, `readsOn`, `writesOn`                                                                          | Checks using an existing graph transaction.                                                                     |
| `Guard`, `Floors`, `Viewer`, `Where`, `Policy`                                                                      | Configuration and policy types.                                                                                 |
| `Denied`                                                                                                            | Error with `actor`, `app`, `need` and `act` fields.                                                             |
| `owns(owner, who)`, `Owner`                                                                                         | Match verified `{by, via}` against a row's recorded owner; a bound person takes precedence over its instrument. |
| `memberKeywords`, `floorsIn`, `readersIn`, `shownIn`, `floored`, `conditioned`, `permitsIn`, `permitted`; `Permits` | Permission declarations, their validation and loaded forms.                                                     |
| `personal`, `personalsIn`, `unowned`; `Personal`                                                                    | Person-owned policy, its validated declarations and their refusals.                                             |
| `privacy`, `declarationsOf`, `kept`, `PRIVACY`; `Declared`, `Privacy`                                               | Each entity's kept privacy: how it is reckoned, written, found stale and read.                                  |

## The guest list and grants as tools

A **seat** is a person's place in a space or one app, at `owner`, `editor` or
`viewer`. `seatRuns(host)` (`./seats`) runs `member_add` and `member_remove`: a
seat on the space reaches every app in it, a grant on one app reaches that app
alone, and anyone not already in is invited, holding nothing until they accept.
Someone named by a phone number or a name alone gets no letter: `member_add`
answers an invite link (`Seats.link`) to hand them, and `member_remove(invite)`
withdraws it. Asking again revises the invitation that stands; removing
withdraws a pending invitation before it touches a seat. `host.open(args)`
answers `Seats`, the space the caller owns with its seats, grants and
invitations, the writes as the caller, the inviter's letter count and the letter
itself. `invitedWords`, `noteOf`, `seat` and `an` are the words and readings the
tools use.

```ts
import { an, noteOf, seat } from '@yaks/member/seats'
import { equal } from '@yaks/testing'

equal(seat('editor'), 'editor')
equal(an('editor'), 'an')
equal(noteOf('  See you Tuesday  '), 'See you Tuesday')
```

`grantRuns(host)` (`./grant`) runs `grant`: a token that signs a terminal in as
the person for a few hours, perhaps narrowed to one space. A grant revokes only
itself and never mints another, and a credential narrowed to one space manages
no grants. The host's `Ledger` keeps, mints and revokes them.

The three are `named` in `@yaks/member/vocab`, so a store that lists
`@yaks/member` whole takes none of them. A host names each one it offers and
gives `@yaks/member/tools` a reach made for the caller: `seats` (a `Seating`),
`grants` (a `Granting`) and `roles` (a `RoleReach`).

## Limits

Authentication belongs to the caller. App permissions, component floors and
person ownership are separate checks; this package supplies no per-grant query
filters. It supports exactly the `viewer`, `editor` and `owner` levels.

## Integration

`members()` is a graph plugin. It uses the same storage and hook interfaces as
application plugins. [@yaks/api](../api) maps `Denied` errors to HTTP 403; a
caller can choose its own response policy.

## Compatibility

Pure TypeScript with no platform API imports. It runs on Deno, Node, browsers
and Cloudflare Workers with suitable storage and package resolution.

## Derived rows and source visibility

A server-generated row can inherit its source's personal visibility. Pass
`through: { page: 'source' }` to the plugin, where `page.source` references the
source entity, or call `personal(vocab, owners, { page: 'source' })` directly.
Reads, counts, reference traversal and relayed patches then follow the source's
current owner; changing that owner changes the derived row's visibility too.
This controls disclosure. It does not give a client permission to edit the
source or the derived row.

## Each entity's privacy, kept

A vocabulary that loads this package's document keeps, on every entity wearing a
`personal`, inherited or `readers` component, what those declarations make of
it: `_privacy{person, shut, signed, floor, hash}` (./privacy.ts). `person` is
the one person it is kept to, `shut` says it is kept to nobody (it names more
than one person, or a page names no source), `signed` that a component asks its
readers to be signed in, `floor` the highest level one asks, and `hash` the
declarations it was reckoned under. The plugin writes it in the transaction that
changes what it is read from, and rewrites the entities that inherit from one
whose own part moved; a `_privacy` written by anyone else is put back.

A person's read is then screened by that one component, which @yaks/sql asks of
each row's owner in place: a derived property that reads many relations pays for
one join a relation, not for every declaration through every reference. A store
is read this way once it holds no entity whose privacy is missing or reckoned
under other declarations (`privacy(...).current`), and by the declarations
themselves until then, so a store written before it kept privacy, or one whose
declarations a deploy changed, is never read by a privacy it lacks. A pass over
`privacy(...).stale`, with `reckon`, brings it up to date; yaks.app runs one
from each app store's mover (`@yaks/member/privacy-move`).

## Directory membership and reach

`@yaks/member/directory` exports `directoryMembership` for a directory that
stores `member{space, person, role, own}`, `grant{app, person, access, build}`,
and invitations. A directory member holds `owner`, `editor` or `viewer` in the
space. An app grant can use a named app role. Directory vocabulary keeps the
identities used by existing directory stores, distinct from the standalone
app-store vocabulary.

`@yaks/member/reach` exports `reachLine`, a single query for a person's accepted
seats, spaces, and apps. Supply the space and app projections and any visibility
filters. Set `withGrants` to also read app grants and the apps and spaces they
reach. A pending invitation does not grant access.
