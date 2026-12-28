# Store alarms, deployment and vocabulary

## Asleep is the normal state

Most apps, most of the time, have nobody in them, and an idle store is where
cost hides in work that feels free in code and is billed by the row: a store
that reads itself every minute with nobody playing (T-65228), a connector call
that wakes every app store in the caller's spaces (T-65378), a wake that asks
the directory about every trashed store on the platform (T-65467), a journal
written beside every app's rows (T-65227).

Good work here keeps a clear sense of who owes what: a deploy installs, an alarm
does what was recorded, a read reads, and a store nobody touches costs nothing.

Use receipts help the idle test-space sweep; they are background bookkeeping,
kept alive with the Store's `waitUntil` or the request's background context.
They never hold up a person's response or make it fail. A missed receipt cannot
cost a person's work because any space with a person in it stays outside this
sweep; report the receipt failure as a defect and serve the request. Reading app
listings, diagnostics or permissions through the platform is observation, not
use of those apps, and adds no activity hop to those reads.

- **An alarm does recorded work.** An app alarm fires its stored wakes, moves
  explicitly owed schema rows and rings the workers whose runs are due
  (`graph.ts`). A store runs no effect itself: it owes each run as a row, and
  the Worker that has its code claims it under a lease (workers/yak/README.md).
  Pending effects no worker takes don't arm it. A missing binding leaves its
  runs owed, and each ring for them is reported.
- **A read only reads.** It installs no descriptions, sweeps no sessions,
  reconciles no calls, re-owes no guest registration and joins no startup pool.
  Migration work is armed by a deploy or a mover command (`yak admin
  move`),
  never by a cold read.
- **A deploy installs.** Deployment POSTs materialize schema, lens descriptions,
  shipped rows, command identities and embedding queue triggers. The platform's
  own two stores have no deploy POST: every commit on main is their release, and
  the first request under a new Worker version arms their alarm for the pass
  (@yaks/store/store-deployment) and is served at an ordinary wake's cost
  (@yaks/durable-object's wake logic). The kernel goes live after the store and
  runs much of its start-up work, so a newer kernel's first request owes the
  pass again a minute later, once the kernel before has stopped answering. An
  app store's schema pages are derived from its vocabulary when read
  (@yaks/code/graph), so a deploy writes none. `schemaReady` trusts the physical `schema` stamp a completed
  installation leaves, epoch and archetypes included, and a cold
  ordinary request inspects no SQL schema signatures when it matches. The first
  request after a deploy that changed a store's words still inspects its
  standing schema (the catalogue and a pragma a table): rows in proportion to
  its vocabulary, never to what it holds.
- **App stores keep no journal until their first branch** (T-65227). They don't
  load @yaks/journal, and declaring journal names in an app manifest doesn't
  turn it on; their inspector reads schema and entities without history. A store
  holding journal tables from that window retains them even when its current
  vocabulary no longer writes history. Changing a declaration never purges
  stored journal data. A store's first branch (the kernel-only `/branches`
  doors, @yaks/store/branch-doors) records @yaks/journal as required, and from then
  on it composes config.ts `appVersionsConfig`: versions on, attribution and
  feed off. Its live rows become their first versions a page at a time from its
  alarm (`#seeding`, @yaks/sqlite `paced`), under the mover's share of its
  windows; until the last page it makes no branch and answers 503 with
  `retry-after`. Each branch reads and writes through a graph of its own over a
  driver of its own (@yaks/sqlite `moded`), running no effect. The versions sit
  in the store's file, so the bytes it tells the directory count them.
- **A trashed store sleeps.** Trashing or restoring an app or its space commits
  a `notify_trash` effect in the directory beside the mark
  (@yaks/directory/effects). It
  tells every affected store, retries until acknowledged, and reads the present
  state so an older retry can't undo a restore. A directory restart reconciles
  standing marks through its effect sweep; app wakes never ask the directory
  about trash. The store keeps a `dormant` object-storage mark, deletes its
  alarm and closes its sockets; every runtime entry checks that mark before
  graph boot or SQL, and a dormant fetch answers 404. Restore clears the mark
  and arms the store for owed wakes. Permanent erasure stays reachable while
  dormant.
- **A death wakes only the stores it can change** (@yaks/directory/deaths). A store applies a
  delete to its own rows, so its `notify_deaths` effect tells the space's other
  apps (`/mourn`), retried until each takes it, and each applies its references'
  death rules (@yaks/graph `bereft`). Only a sibling whose release declaration
  (R2) declares a reference that cascades, detaches or releases is told. The
  move sweep's wake (`/move`) tells the graves a store held before, once
  (`mourned`).
- **Discovery leaves stores asleep** (T-65378). An app's accepted vocabulary and
  commands are release metadata in R2 (`declaration.ts`), selected by the
  directory's source and declaration pointers. A deploy writes that snapshot
  before committing either pointer, including the retained words and
  borrowed-home declarations the Store accepted; they sit under the space's
  handle, so a space rename moves none. Trashing an app keeps them; a person's
  confirmed permanent erasure removes them. `initialize`, `tools/list` and the
  schema preparation before a named tool call read no app Store. Every release a
  pointer selects has a snapshot, so a missing one is a defect the tracker hears
  about, never a reason to rebuild one from files.

## An app's words

A store's vocabulary is the platform's core documents plus the app's own
`vocab.json` (`vocab.ts` `appVocab`), and today they share one namespace. A new
manifest can't declare a platform word (`RESERVED`, `unsaid`); a word the app
held before the platform took it stays the app's in its own store (`beneath`),
and only there: across stores it is still the platform's, so a write or read
spanning apps routes it as nobody's (@yaks/reach `spoken`), and a write naming
an app never leaves that app's space (`routed`).

So the platform taking a word reaches into everyone's apps, and a collision
breaks that app's store and every door that reads it. `deno task app-grep`
searches every app's live files and kept versions; it is how you find out
whether a word is free before you take it. Namespacing (D-338) is designed, not
built. Shaping the word is `vocabulary`'s ground.

An app's `"platform"` dependencies (its package.json) add their packages' words
on top (`vocab.ts` `lent`), as their code reaches its pages: the declaration a
deploy hands the store carries `packages` (`stated`), and every package's
`./vocab` is bundled into the Worker (vocab-load.ts) so a store composes them with no
list of its own. A dependency adds the components a store keeps (not page-only
`sync: none` ones, nor its rules, tools or effects), never changes a word the
store already speaks, and lends no `_` machinery word (no journal). Its word
declared in vocab.json too refuses the deploy (`unlent`), and one a package
takes later stays the app's in its store; a release that stops naming a
dependency keeps it while its words hold rows (`grew`).

An app-grep audit distinguishes live files, kept versions and published offers.
The mirror's `.releases` indexes are deployed versions; the directory's
`.published` rows name which pinned release an install serves. Follow those
pointers when saying what published code sends, rather than treating every kept
release as a published offer. What app-grep cannot see sends too: a page already
open runs the code it loaded and nothing reloads it, so rewriting a person's
files leaves their open tab sending the old form, and a store keeps queries of
its own. An old form a door stops reading breaks those first (M-37853). So a
store's query and socket doors note each retired spelling the grammar
translates, with the app that sent it and the hour it last did
(`translated{app, spelling, at}` in the platform store, @yaks/directory/used):
`admin_query` over `yak/platform` with
`.translated` lists who still sends
one. A translation goes only when app-grep finds no sender and that list has
none for a while.
