---
name: graph-reads-and-writes
description: >
  Use for graph bundles, queries, graph_apply/graph_query, database scripts
  or SQL, and debugging refusals, counts, missing components, writer stamps
  or returning deleted entities. Covers local graph read/write semantics.
  Query syntax is query-grammar; shapes are vocabulary; observation is
  platform-visualize.
---

# Writing to and reading from the graph

Everything passes through one door. The graph is entities carrying components: a
write applies a batch of bundles in one transaction, and a read is a query.
Behind the door sits everything nobody wants to think about on each write: the
stamps that say who did it, the journal that can undo it, the archetype pointers
that answer presence filters, the full-text and vector indexes, the rules that
run inside the transaction and the effects that run after it. A write through
the graph gets all of them. A write that reaches around it gets none, and
nothing says so. packages/graph/README.md is the reference ("Writes and reads",
"IDs and names", "Stamps and actors", "Rules"); this skill is the feel of it.

The graph is also shared and lasting. The box, every page, every yaks.app store
and every agent write into it at once, and the owner reads it as his working
memory. The owner, verbatim (M-39645): "assume that "the graph" is global and
boundless, hence UUIDs. the goal will be to converge towards a p2p (CRDT
perhaps) sync model. this is part of why we had a journal."

So write like a careful guest in a busy shared house: say only what you're
changing, show what you based it on, sign it as yourself, and ask only for what
you'll read. When the graph refuses, it is telling you something true (a word
the vocabulary lacks, a value that moved under you, an id that names nothing),
and the fix is where the refusal points.

## A write is a patch

A batch is an array of bundles applied all or nothing. Each bundle is a patch,
not a record: an omitted property is unchanged, `null` clears a property, a
`null` component removes it, `$delete: true` deletes the entity. Saying only
what changed is what lets two writers touch one entity without trampling each
other. What comes back is the applied batch (one composed patch per entity, with
whatever plugins and reference handling added), not a snapshot, so a cache that
keeps its own copy casts it in or keeps ghosts.

## Task and document tools

The tasks MCP tools accept the work directly. Their `yak` commands take the same
arguments; arrays and objects are JSON arguments, and `@path` reads a whole
argument from a file. `--clear blocked --clear priority` supplies JSON `null`
for nullable fields; `--body null` keeps the literal text `null`. File input
belongs to the client that owns the file. `yak mcp --host <host>` connects a
local MCP client over stdio; `"_files": true` expands `@/absolute/path` in its
declared string arguments, including nested task bodies and text edits,
before sending the values. Omit `_files` for literal `@` text. The HTTP door
never reads a path a caller names. The package READMEs hold the full examples:
packages/cli/README.md (local MCP file input), packages/task/README.md ("Create a task plan",
"Edit tasks") and packages/graph/README.md ("Field and relationship edits").

- `task_new` takes `tasks` to file a plan in one transaction, with shared filing
  defaults, local `$ids`, `parent` and `requires`. The CLI is
  `yak task
  new --project P-1 --tasks @tasks.json`.
- `task_update` changes several fields in one call and takes `updates` for
  several tasks. `accept`, `blocked` and cancellation `reason` are ordinary
  arguments too. `edit` changes only the body text you name:

```json
{
  "task": "T-12",
  "priority": 1,
  "edit": { "find": "old wording", "replace": "revised wording" }
}
```

```sh
yak task update T-12 --priority 1 --edit '{"find":"old wording","replace":"revised wording"}'
yak task update --status done --updates '[{"task":"T-12"},{"task":"T-13"}]'
```

`graph_apply` serves other entities and relationships with the same text
operations. `edits[].set` assigns dotted fields or removes a component with
`null`; `edits[].text` targets text properties, including a topic's
`content.body`. `links` adds or removes edges without calculating their ids.
Both arrays can be sent together atomically:

```json
{
  "edits": [
    {
      "id": "Q-12",
      "text": [{ "path": "content.body", "append": "\nA further detail." }]
    }
  ],
  "links": [{ "from": "T-12", "relation": "requires", "to": "T-13" }]
}
```

```sh
yak graph apply --links '[{"from":"T-12","relation":"requires","to":"T-13"}]'
yak graph apply --links '[{"from":"T-12","relation":"requires","to":"T-13","drop":true}]'
yak graph apply --id D-12 --text @body.md --was <read-token>
```

`find` matches once unless `all: true`; `prepend` and `append` add text. Text
edits automatically guard the stored version, and accept `was` when based on an
earlier read. `graph_apply`'s `id` and `text` replace a whole `doc.body`; `path`
selects another text property. A comment's body is `doc.body` too.

`land` records each commit it lands, on the task its first line names. A
commit landed some other way attaches through its existing entity, whose id is
its SHA. One `graph_apply` edit can set `commit.target` to the task and
`commit.message` to the full commit message:

```json
{
  "edits": [
    {
      "id": "<sha>",
      "set": {
        "commit.target": "T-12",
        "commit.message": "The full commit message."
      }
    }
  ]
}
```

`comment_new` files words on a `target`; `memory_save` saves or marks the words
and accepts an `id` to revise a memory; `topic_add` files `ids` under a `topic`,
with `drop` to take them out; `decision_answer` records a choice. Each has its
matching CLI command, such as `yak comment new T-12 @comment.md` and
`yak topic add Q-12 M-12 D-12`.

## Bundle patches

- `graph_apply` with `check: true` runs every phase and rolls back, answering
  what a write would do. `check` also works with `edits` and `links`.
- An argument that starts with `@` is read as a file path on every `yak` command
  (`inflate` in packages/cli/args.ts), so a title like "@yaks/fp on jsr" fails
  with "No such file". Phrase it so it doesn't start with `@`.
- `$name` as an eid is an alias local to one batch. A human id (`T-12`) is
  resolved at the door by `g.address`, and one that names nothing is refused
  rather than taken for an eid.
- Admission refuses a component or property no vocabulary declares, naming it.
  The vocabulary is the contract every reader relies on, so the fix is a
  declaration (`vocabulary`), not a bundle shaped to slip past it.
- An untrusted write naming a stamped property is refused with its name and
  server-owned reason. The identity is the exception: it is the row's address,
  so `{entity: row.entity, …}` copied from a read lands, and its stamps
  (`entity.num`, `entity.archetype`) are dropped.

## Show what you read: `$was`

A read-then-write says what it was based on. `$was` gives, per property, the
SHA-256 of the value you read (`token(value)` from @yaks/graph, `null` for "it
had none"); if any of them moved, the whole batch is refused with `Stale`,
naming the current value (packages/graph/guard.ts). It is compare-and-set: of
two callers claiming the same thing, one wins and the other learns why. The
guard rides inside the bundle, so a bundle passes through each hop whole;
rebuilding it from its components drops the guard without a sound. Memory edits
take it as `was` on `memory_save`: the `$was.doc.body` that `memory_recall`
handed back with the memory you read.

## Who wrote it

Each entity in a batch is stamped as the writer its own first bundle names in
`$actor`, else the batch's writer (`writers()` in packages/graph/stamp.ts;
`signed()` sets one), and the journal records one transaction per writer. `by`
names the actor, one of a handful, and `via` the instrument, a session among
them: a session's writes are `by` its persona and `via` itself (`speaking()` in
packages/session/who.ts, with its rare fallbacks). The owner, verbatim: "the
persona should always be the actor". A session is never in `by`. The owner,
verbatim (M-31958): "yeah, we can't have sessions as actors. then it will look
as if there are thousands of actors in the system when there is really a
handful". A person is the writer only of what that person typed or asked for: "i
think "closing the door" is probably a fleet-wide prompt clarifying they should
only mark me as the actor if i _explicitly_ ask them to do that exact thing. any
follow-ups or later things should be marked as the agent". A row stamped with
the wrong writer moves with `data-migration`, and the code that chose that
writer is fixed where it chose.

A process's own writes carry its `process` row in both `by` and `via`
(packages/cli/host.ts). `updated` says someone edited the row, so a pass that
corrects or observes rows it did not create writes with `stamp: false`, or every
row it touches sorts to the top of any list ordered by `updated.at`. A new row
still needs its stamps, so split the batch (`correct` in
packages/session/service.ts).

## Deleting

`$delete` tombstones the entity: `tombstone: {}` keeps its eid and number. A
later write whose `$was` was read before the delete raced it and is dropped; any
other write brings the entity back holding only what that write gives (M-17876).
A tombstone is kept 30 days, long past any race; then the daily expiration
prunes it (packages/effects/expire.ts) unless something still names it (the
journal, a `keep` reference), and its eid and number name nothing. References
follow their `death` keyword (packages/graph/cascade.ts): `cascade` deletes the
referrer, `detach` clears the property, `release` drops the referencing
component, `keep` leaves history. A reference declared `sustains: true` works the
other way (packages/graph/sustain.ts): its target is deleted with the last one
and comes back as it was when one is written again. Deleting an entity also deletes the edges that
point at it, so a delete can take more than it names, and `--check` counts it
first. The journal's `undo` brings a deleted entity back with what its delete
cascaded (packages/journal/README.md, "Undo"), but not its `created` stamp or
anything written before the journal began.

## Ids and edges

- `mint()` (packages/graph/mint.ts) is a random v4 uuid. A derived eid
  (`derivedEid`, `identityEid` in packages/graph/identity.ts, the `identity`
  keyword) makes the same facts land on the same entity, so a retried write is
  idempotent. Derived or minted, an eid means the same thing in every store
  (M-39645).
- `entity.num` (`T-12`) is a label for people, not an identity.
- An edge is an entity, `edge{from, to}` plus a relation component, with eid
  `edgeEid(from, relation, to)` (packages/edge): linking twice is one edge, and
  unlinking deletes that eid.
- A component with `durable: "0s"` is an event: rules see it and `apply()` hands
  it back in the applied bundles, but nothing stores, stamps or journals it
  (packages/graph/mutate.ts).

## Reading

How a query is written is `query-grammar`. How one is answered:

- Row reads are the cost, on the box and in a Durable Object alike, so ask for
  what you'll read: `.count` over rows, `.fields` over whole bundles,
  `g.get(eids, comps)` over a query by eid.
- A key seek says where a read starts, not how often it repeats. Reading each
  property in its own scalar lookup can keep every key plan and still bill the
  same component row many times. `EXPLAIN QUERY PLAN` under small statistics
  shows the plan. Check operation counts through the storage interface in
  process; billed rows are observed from the live platform after deployment.
  Returned-row counts and a live smoke check say nothing about billed rows.
- Computed properties (`task.status`, a component's `status` keyword,
  `build.cost`) are derived at read, never stored, and a filter on a status
  binds as presence.
- Presence tests and status filters are answered from the archetype index:
  `entity.archetype` names the set of tables an entity holds
  (packages/archetype, `byArchetype` in packages/sql/bind.ts). It is only as
  true as that pointer, which is why the next section matters.

## Scripts against the db

A script writes through the graph: it opens one, or hands bundles to
`graph_apply`. That is what keeps the stamps, the journal, the archetype
pointers and the full-text and vector indexes true. SQL is @yaks/sql's AST. The
owner, verbatim (M-39498): "nothing anywhere else should ever be writing raw sql
strings." A raw SQL writer that has to exist calls `reclassify(driver, eids)`
from @yaks/sqlite in the same transaction (packages/sqlite/README.md), or the
pointers go stale and presence filters, status filters and whole-entity reads
answer wrong; `archetype_check` finds the drift. The live ~/.yak/yak.db is the
owner's working graph, so experiments run on a copy made with `bin/copy-db`
behind a scratch config, in your own process (`end-to-end-checks`,
`data-migration`).

## Rules and effects ride along

A write is more than its bundles. Declared rules (packages/graph/README.md, "A
rule with no code at all") run inside its transaction, on @yaks/sqlite and
@yaks/ram alike: a `+` clause with a value writes it, the patches a rule makes
run the rules again, and a rule fires once per match, so its match has to stop
matching its own output. A server rule marked `optimistic: true` also runs in a
page's graph. Effects (@yaks/effects) run after the commit, can't undo it and
aren't exactly-once, so a retried one carries its own idempotency and its own
write never owes the effect again. Writing them is `effects-and-rules`.

## Files

A `/blob/<sha>/…` link in a comment or a body is a file a person attached: an
`artifact` row at the sha and an `attachment` row with its name. On this box,
read it with `curl -sL http://127.0.0.1:5173<link> -o <file>`.

## Looking at it

`graph_show` with ids `["<id>"]`, `graph_query` with q `<q>`, `graph_schema`
with component `<comp>`, `history` with entity `<id>` (the journal), and
`yak inspect` (the map, an id or a query) in a terminal, or
https://tasks.yak.sh/?page=map in a browser.

When this skill is wrong or missing something, fix it in the same change.
