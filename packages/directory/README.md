# @yaks/directory

The **directory** is the store that keeps spaces, apps and their shared state.
This package composes its graph, reads and writes directory rows, and implements
space and app management tools. Shared vocabulary, row types and host
composition are in [@yaks/platform](../platform/README.md).

## Directory clients

`directory(fetcher, options)` serves the client interface over a directory
binding and can read through a serving copy. `directoryRows(rows)` is the same
client over whatever reads and writes the rows. The host gives the client
storage or transport; the client does not own either.

## Store configuration and tools

- `directory-config`: `directoryConfig` composes the directory graph;
  `directoryConfigWith(audit)` also includes the hosted audit vocabulary.
- `directory-vocab` and `directory-graph` are the directory's words and the
  rules for writing its spaces, seats and transfers. The host supplies
  post-commit delivery for directory changes, including the payment, support,
  and sweep effects it uses.
- `directory-git` is what this host lends
  [@yaks/git](../git/README.md#app-source-and-who-held-each-path) to keep an
  app's source: `gitLoan` over the bucket and the object store, `held` for the
  directory's refs and release rows, and `recordingIn` for both.
- `vocab`, `graph` and `effects` are the `@yaks/directory` facets. In the stack
  that keeps the directory they hold its words and rules, date trash marks, fire
  its sweeps (`sweeps-graph`), purge the pages a write changes and deliver each
  mark (`notify_trash`) to the child stacks it puts to sleep or wakes, through
  the children the host lends (`Lent.directory.children`). In a child stack lent
  its `kernel`, `graph` reports the bytes the child holds (`weigh`), read from
  its storage's `size()`, and that its data changed; `effects` tells the space's
  other apps of an entity that died (`notify_deaths`, lent `mourn`) and
  withdraws an upload no row names any more (`delete_upload`, lent `withdraw`).
- `deaths` tells a death to the space's other apps: `mourning(host)` posts it to
  the `MOURN` door of each whose release declares a reference with a death rule,
  read from the declaration so no other store wakes.
- `directory-doors`: `directoryDoors(host)`, the routes only the directory's
  store answers, to the kernel alone
- `query-answers`: `queryAnswers(host)`, what a store answers at `/query`, and
  the copies filled from it
- `move-commit`: `moveCommit(host)`, a batch of a store's moved rows committed
  under its fence
- `store-fences`: `storeFences(host)`, the serving copy's fences over one
  store's writes: its copy, the revision each write commits under, and what the
  copy has confirmed
- `slow-requests`: `slowRequests(host)`, the report of a request the directory
  held a second or more, with what it waited on and what ran meanwhile, in the
  directory and in the other objects of its isolate
- `eid-door`: `eidDoor(host)`, the directory's `/eids` door, where stores say
  which eids they may hold and a read across apps asks
- `eid-filter` tells the directory which eids a store may hold (`tell`) and
  reads back what a reach's stores say (`namedFilters`, `holding`), so a read by
  eid asks only the stores that may hold it. `eid-keeper` keeps a store's own.
- `store-directory`: `storeDirectory(host)`, the directory as an app's store
  reaches it: its client, one transport an invocation, and what an erase for
  good drops and records
- `store-eids`: `storeEids(host)`, that keeper over the store object of an app:
  whether it keeps a filter, when one is owed, and what follows each write
- `store-uses`: `storeUses(host)`, the receipts an app's store sends of its use,
  and whose work each request is
- `store-object`: `StoreObject`, the Durable Object class every app's store and
  the directory run in. A host extends it and answers `lends`.
- `store-lends`: `StoreLends`, what that host lends its stores: its config and
  words, its providers, mail and forms, and its ways to its other stores.
  `StoreBindings` names the bindings a store reads itself.
- `store-routes`: `routeKind(request)`, what a request to a store is called in
  its row profile and reports
- `store-frames`: `storeFrames(host)`, what a store notes of each frame its page
  sockets send
- `store-kernel`: `storeKernel(host)`, what an app's store tells the directory
  of itself, its bytes and that its data changed
- `used` keeps the hourly receipts of an app's or person's last use, an app's
  last change and error, and the retired query spellings its code still sends.
  `scheduleUse`, `scheduleBy`, `scheduleMark` and `scheduleRetired` send one per
  key an hour from each colo, through the children and cache the host lends.
  `taking` answers them in the directory's store, and `using` stamps a use on
  what a person writes there.
- `person-watch`: `personWatch(graph, host)` keeps a signed-in person's lines
  (`person-lines`) live, asking again only those a commit changes
- `page-presence`: `pagePresence(host)` says where a person is on a store's
  pages, from the tabs their open sockets report
- `store-alarm` finds a store that lost its alarm. Each app store and Operator
  tells the directory when its alarm is next due (`alarmTelling`, `tellAlarm`),
  kept as `store_alarm{at}` on its app or space row. The hourly `check_alarms`
  effect asks each store whose time has passed (`checkStores`). One that holds
  no alarm starts, sets it again for the work it owes and reports the loss.
- `erasure-outbox` records what is erased for good, for a restored backup to
  leave out ([@yaks/backup](../backup/README.md#erasures)). `record` writes a
  numbered exclusion in the commit that claims the erasure, `finish` marks its
  rows, history and bytes gone, and `cut` stops before the oldest one unsent or
  unfinished. The `send_erasures` effect publishes them in order through the
  `erasures` the host lends, with no last try, and reports one still unsent
  after an hour. The day's trash pass finishes one cut off partway. `resume`
  goes on from the witness's tail in a restored directory. A `credential` is
  named `<connection eid>/<digest>`, the SHA-256 of the value as the vault
  stores it: a restore deletes the rows of both `yak_vault` and
  `yak_vault_trash` whose `v` has that digest. The hosted vault's own `erase`
  (`@yaks/connections/vault`) records every value it erases this way, so a
  removed browser sign-in or phone account key stays out too. Finishing one cut
  off partway erases only the values recorded, since a browser sign-in is saved
  again under the same eid. A standalone `number` or `hostname` exclusion names
  the released `phone_line` or `hostname` entity by eid, not the reusable number
  or hostname. The exclusion is recorded in the transaction that marks the line
  returned or tombstones the hostname, after provider confirmation. If releasing
  the last hostname also removes its DNS zone, the same exclusion includes
  `domain_zone` by eid. The cut cannot pass it until retained trash has been
  purged. Releases made as part of a space erasure use the `space` exclusion.
- `scrub` takes what was erased since a backup's cut out of what was restored
  from it, given the `Exclusions` the restore returns. Ask `erasedSecrets`
  first: it writes nothing, and names the vault rows that go with an erased
  space, person or domain, for `keptVaultRows` (@yaks/d1) to leave out. Then
  `scrubDirectory` removes the directory's live rows, saved copies and history,
  and moves the outbox on. `scrubStore` does the same for one app's store.
  Running either again changes nothing, and an unknown kind is refused. An app
  that had moved out of an erased space is kept in no space and named in
  `unplaced`, since the backup doesn't say where it went.
- `whereabouts` keeps where each person is available now, and `located` roughly
  where they are, over the directory its host lends.
- `newcomer` is a stranger's one free build: the space opened for it, what its
  Operator may do, and handing it to the account that keeps it (`newcomersOf`).
- `closing` is the pages that close a space, do an act only a person may confirm
  and move a space to another address (`closingOf`).
- `schedules` is what a release seeds the directory's sweeps with, and `work`
  the directory's effects that reach stores, Operators, mail and payments
  (`directoryWork`), over what its host lends. `work-names` lists them without
  loading them.
- `people-reach` is what `member_add`, `member_remove`, `grant` and the app role
  tools (@yaks/member) reach for one caller (`peopleReachOf`), over the stores,
  letters and Operators its host lends.
- `trashing` puts an app, a space or a number in the trash and takes it back out
  (`trashingOf`), over the stores and declarations its host lends.
- `erasing` erases an app, a space or a saved credential for good, `trash-pass`
  is the day's pass over what is due (`trashDue`, `trashed`) and the test spaces
  nobody uses (`idle-spaces` says which), and `account-trash` ends an expendable
  test account. Each takes an `ErasingHost` (`erasing-host`): a `DomainsHost`
  with the buckets, stores, releases, numbers and sign-in its host lends. Each
  ends in `purgeTrashEntities`, which also removes every row a declared cascade
  ties to what died: a delete's own cascade leaves the rows only server code
  writes.
- `domains` is how a space's domains stand, are pointed, offered and renewed,
  `domain-zone` the ones connected by their nameservers, `domain-trash` their
  trash and release, and `domain-work` the work `domains-effects` asks for. Each
  takes a `DomainsHost` (`domains-host`): the host's Cloudflare settings, and
  the directory, mail and payments it lends. `preview-lift` finds the preview
  marks a verified hostname lifts.
- `directory-door` serves requests and seeds the directory before its first
  write. `tools` implements space settings, selling and trash, `named` in
  `vocab`. The host lends each tool the actions the caller can perform.
- `vocab` declares only `notify_trash` to a config that lists the package whole.
  The directory's own words are `named`, taken by name (`words` lists them),
  since `member`, `email` and others are other packages' words elsewhere.
- `trash-view` draws a space's Trash page from its `binned` rows
  (@yaks/dashboard/space-pages), and `trash-browser` keeps it current and
  restores from it. `trash-page` is the page as the server sends it.
- `space-page-rows` reads and writes what a space's Settings, Domains and Trash
  pages show, as its owner, over a `SpacePagesHost`: a `DomainsHost` with the
  tools, trash, numbers and logo its host lends.
- `pages-graph`, `pages-effects` and `pages-vocab` are the edge purge a
  directory write owes (`purge_pages`), through the purge the host lends its
  effects (`pages`).
- `seats-effects` is what a seat moving owes: its space's Operator told
  (`tell_seats`) and a departed owner's softphone sign-ins revoked
  (`revoke_softphones`), through the host's `seats`.
- `publishing-graph` keeps the paths an app published files at on its row as
  `publishing{paths}`, in the transaction that writes its `public_file` rows
  (`pathsOf`).

## Connection work

`./connections-effects` declares what the directory owes its spaces'
connections, and `./connection-work` does it on the host that holds the vault:
`connectionWorks` takes that host's connection reads, mailboxes and letters.

## Friends, listings and letter links

- `friend-relationship`, `friend-standing`, `friend-recipient`: a friendship two
  people each confirm, where everyone stands with a person, and the address a
  tool's `friend` names. The friends pages are
  [@yaks/friends'](../friends/README.md).
- `directory-route`: what a page's read of a space and its apps asks for.
- `app-serving-authority`: which requests an app's store admits, by the
  directory's word on the app and the caller, never behind a revision it has
  accepted.
- `app-test-setting`: what an app does when its tests fail.
- `letter-links`: the invite, QR code and unsubscribe addresses in yaks.app's
  letters.
- `upstream`: `hostable(licence)`, whether something written outside the
  platform may be hosted as a copy; `linked`, a listing that is only a link.

```ts
import { hostable } from '@yaks/directory/upstream'
import { equal } from '@yaks/testing'

equal(hostable('MIT'), true)
equal(hostable('All rights reserved'), false)
```

## In a browsing app

`./views` draws a person, a space and an app by name in @yaks/browse, and offers
the sidebar's People, Spaces, Apps and Test accounts pages, each most recently
active first. A test account and what is only its own are listed on the last
page alone. A space's page links to its Operator's store, its visits, its
support contract and its Connections as each owner; an app's, to its visits.

## Restoring the directory

`directoryRewind(host)` (`@yaks/directory/directory-rewind`) puts the directory
back to a recovery bookmark. It keeps the serving revision, the regional epoch
and the way back in a bucket, and `settle`, run by every start, commits above
every revision given out before the directory answers. `storeRewind(host)`
(`@yaks/directory/store-rewind`) makes it over the store object that holds the
directory.

## Directory write fences

The directory has a serving copy that answers reads from copied answers. A
**fence** is raised on that copy before a directory write commits, so it stops
answering from before the write, unless nothing the write holds is read by an
authorization. Each word says which where it is declared, with the `fence`
component keyword (`@yaks/directory/fence`): `"none"` raises no fence, `"own"`
marks a row only the directory's own work reads (its stamps raise none either),
and `"hold"` is what a hold on a space's budget commits, which the hourly
meter's readings and a month's turn write unfenced too. A word without it
fences. `fences(vocab)` reads a write's class from a vocabulary loaded with
`fenceKeywords`.

While the directory is paused under a fence, the copy answers from before it
only when the write can withdraw nobody's access. `"keep"` marks such a word: a
cost, a letter, a title. Under the fence of any other write the copy drops its
earlier answers, so a seat, grant, session or app visibility whose withdrawal
committed but was never confirmed admits nobody.

A committed write whose fence stood longer than an answer waits for it (4 s) is
kept in the directory once the copy confirms it, as
`serving_fence{revision, words, raised, committed, confirmed}`. To ask whether a
withdrawal overlapped an unconfirmed fence, read
`.serving_fence.confirmed>=<time>&.serving_fence.raised<=<time>`. An app's
visibility changes are dated by the directory's journal:
`._change.target=<app>&._change.component=app`.

```ts
import { fenceKeywords, fences } from '@yaks/directory/fence'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

let text = { type: 'string' } as const
let vocab = loadVocab([{
  $defs: {
    tally: { component: true, fence: 'none', properties: { text } },
    seat: { component: true, properties: { text } },
  },
}], [fenceKeywords])

let { unfenced } = fences(vocab)
equal(unfenced([{ entity: { eid: 'a' }, tally: { text: 'x' } }]), true)
equal(unfenced([{ entity: { eid: 'b' }, seat: { text: 'x' } }]), false)
```

## Physical store backups

`storeBackup(namespaces, options)` (`@yaks/directory/backup-source`) provides an
`@yaks/backup` source over private `STORE` and `BUILDER` namespace bindings. Set
`id` to a stable identifier for both namespaces and `directory` to the physical
directory name. Pass `git: GIT_STORE` if the Git index shares the namespace and
is part of the restore. No route, schedule or credential is installed. Object
hosts refuse backup calls unless `STORE_BACKUP=on`.

The first entry streams the directory at one instant and derives the remaining
entries from that same stream. Each names its kind and physical `handle`, with
owning `space`, `app` and `visit` eids where applicable. It includes recoverable
trash, uses the current store handle recorded in the cut, and reads adopted
visits only through their app. Branches are part of their store, not separate
entries. Durable Object classes that an app's own worker declares are not
copied, whether live or retired, so erasing retired storage records no
exclusion. Nor are the platform's other classes: `Tracker` (bug records), `Wire`
(connector streams and recent activity), `Chats`, `Outlast`, `Repl`, `Room`, and
the serving copies and search index, which are made again from the stores. An
`exclude` callback can omit a store before any request to that store. The
directory itself is not filtered by that callback. A refused or interrupted
store throws `StoreNotCopied` with its address and reason; the backup cannot
publish a complete inventory. Retry with a fresh directory cut if a store moved
between enumeration and export.

`pagedStoreBackup` gives the same stores a page at a time. A store it can't copy
is left out with its reason instead of failing the backup, but a directory or
Git store it can't copy fails it.

`nightlyBackup(host)` (`@yaks/directory/nightly-backup`) puts the platform's
night together for `step`
([@yaks/backup](../backup/README.md#one-backup-a-night)): the stores, the
vault's sealed rows with the export that opens them, the workbenches, then the
files, which therefore include whatever a store's copy names.
`publisher(target)` sends one recorded erasure. The daily `run_backup` effect
takes the steps through the `backup` its host lends, one run for the whole
night.

`bookmarks` defaults off. Enable it only for a backend proved to take stable
bookmarks covering SQL, KV and alarm state. The directory always streams so that
its inventory and its bytes agree. A changed store streams a new cut on cache
miss; a quiet store can cache that copy under its post-cleanup bookmark.

## Platform backup recovery

`recoverPlatform(options, identity, workspace)`
(`@yaks/directory/restore-platform`) uses the independent anchors and exclusion
witness in `@yaks/backup`. Give it a new, private workspace for every attempt.
The workspace's `reserve` must verify exclusive access to empty resources; its
`discard` must remove all resources written by that attempt, including vault,
buckets and workbench heads. A failed discard stops recovery. Never bind a
workspace to the source or to a serving account.

`localWorkspace` (`@yaks/directory/restore-local`) stages store snapshots in a
private temporary directory on the owner's machine. It takes the matching
build's vocabularies and SQLite options for the directory, Git and apps. It
needs no Operator runtime or app code. Keep the temporary directory on a private
encrypted volume. Close the workspace after installation or discard it on
failure. The remaining storage comes from the **target** (`Target`) it is given,
the place the night is put. There are two:

- `diskPlatform` (`./restore-disk`) is a new directory on this machine. It holds
  each store as a SQLite file, each bucket as files named by digest
  (`@yaks/file/bucket`), the workbenches' current archives, and the vault's rows
  and the platform's keys, both still encrypted. Only its owner can read it.
- `remotePlatform` (`./restore-remote`) is a held Worker's empty account: its
  buckets, a blank D1 vault, and workbench namespaces with no running
  containers.

The original vault key is taken from the encrypted yak export; the other Worker
credentials are not installed by this API.

After `recoverPlatform` succeeds, `installStores` (`./restore-stores`) streams
scrubbed stores to an empty destination namespace via private `restoreStorage`
RPC. The destination build maps each logical handle to its object name. A failed
install may have partially filled the destinations: discard them, do not retry
into the same namespace. The result retains recorded alarm times separately.

One Worker variable, `RESTORE=on`, holds a restored platform (`restoreHold`,
`./object-backup`). A **held** Worker refuses every page, letter, queue batch,
alarm and object call. It takes store imports, and answers only the restore door
(`./restore-door`), to the holder of its `RESTORE_KEY`. Removing `RESTORE` is
the promotion: it starts serving and ends imports together.

`restoreNight` (`./restore-run`) is the whole restore from an owner's machine
into a target. Before it installs anything it lists what each store still owed
at the cut (`owedAcross`, `./restore-settle`): effect runs, open calls, and
wakes due before the source stopped. Any of them may have happened after the
cut, so once the caller agrees, `settleAcross` marks the runs failed, ends the
calls as interrupted and moves the wakes on. It also asks for each app's worker
to be made again and clears the old account's resource ids.

`checkRestored` (`./restore-check`) reads a restored directory back from the
disk alone: it opens every store, compares every file with its digest, finds
every workbench's archive and opens every credential. It answers how many of
each it read and names what it could not. Nothing serves a restored directory.

`bin/restore-yak.ts` restores a night of yaks.app to a directory and checks it;
the steps around it are in [the runbook](../../docs/yaks-disaster-restore.md).

### Restoring the files

`./backup` leaves out of a restore what was erased after the backup's cut (see
[Erasures](../backup/README.md#erasures)). Four kinds of address name files:

| kind     | id                                                      | leaves out                                                                    |
| -------- | ------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `app`    | the app's eid                                           | its files, uploads, releases, declarations, model calls and visitors' uploads |
| `space`  | the space's eid                                         | everything else under the space's handle, and its workbenches                 |
| `upload` | `erasedUpload(app, sha)` from `@yaks/blob/upload-erase` | one upload in one app, with its sizes and posters                             |
| `person` | the person's eid                                        | the uploads of visits no app took over                                        |

A space's erasure also names every app erased with it. An app with no address of
its own had moved to another space, and its files come back. An address that
names nothing in the backup is harmless.

1. `platformFileFilter(directory, exclusions)`: make it from the staged
   directory before its erased rows are purged, since those rows say whose each
   file was.
2. `restoredFiles(entry, filter)`: the files to put back from each entry. Read
   every entry through it. `restoreWorkbench` takes `filter.workbench`.
3. Purge the staged directory (`scrubDirectory`, `@yaks/directory/scrub`) and
   clean its Git histories (below). Ask `erasedSecrets` for the vault's rows
   before this, since it reads the rows this removes.
4. `filter.content(held)`: the keys under `sha/` that only erased apps named.
   These files are shared by content, so which ones go is known only after every
   release's index was read. Delete them from the staged bucket before anyone
   can reach it. `held` answers which ones a Git history still needs.

What no filter leaves out:

- **Git histories.** A space's packs (`<handle>/.git/`) and the objects under
  `git/` mix its apps' history, so an app erased from a space that stands is
  still in them. Remove it with `@yaks/git/app-source` and
  `@yaks/git/app-collect`, as erasing it live does.

An app's hosted model calls are in the `model-receipts` bucket under
`inference/apps/<app eid>/` (`callsPrefix`, `@yaks/model/inference-keys`), each
with the artifacts it made. The key alone says whose a call is.

A backup made after an erasure needs no filter. It copies what the bucket holds,
and a pack that lost a file is made again without it. Shared files an erased app
named are copied until the daily sweep deletes them, and the restored
directory's own sweep deletes them again.

### Staging a platform backup

`stagePlatform(copy, target)` (`@yaks/directory/restore`) consumes a verified
backup in inventory order. Obtain `copy` through `recover` (`@yaks/backup`),
which rechecks the exclusion witness and expiry after staging and discards
failed attempts before trying the next night. `stagePlatform` verifies store
addresses against the directory cut, requires both vault entries and both bucket
settlements, filters erased material, and asks the target to scrub rows and
shared files. It answers what the night is missing: stores it lists as not
copied, and named files already gone. A store absent without a listed reason, or
a missing directory or Git store, is refused. It does not publish data, arm
alarms or start effects.

## Putting the directory back while held

A directory whose graph won't start can't answer its own `/restore`. While the
platform is held (`RESTORE=on`, above), the restore door also takes
`/_restore/directory`, which works on the directory's file without starting its
graph (`./held-directory`). It can say where the file stands, copy it, put it
back to a bookmark, and land changes.

`recoverHeld` (`./recover-held`) is the whole procedure from an owner's machine:

1. Copy the file as it stands, put the directory back to the bookmark, and copy
   it again.
2. Compare the two copies entity by entity (`changes`, `./reconcile`). A
   deletion, a cancelled credential or a finished effect is found from the rows
   themselves, not from a time.
3. Replay the changes on a local copy and check that it reads as the later file
   did. Nothing is landed unless it does and `agree` accepts the plan.
4. Land the changes, copy the directory once more and compare it with the local
   result.

The hold stays on throughout. Lifting it is a deploy made afterwards. If a
deploy lifts it early, the directory still refuses every request: a mark kept in
the bucket from before the rewind closes it until the last comparison passes.

The file carries a second mark (`./unreconciled`), for a start that can't reach
the bucket and for builds that don't read the first one. It is a plugin the file
requires and no build composes, so any build that checks a store's requirements
(@yaks/host `meet`) refuses to start the directory. A rewind undoes whatever was
written before it, so the first call after the restart writes this mark, and
`recoverHeld` stops if it can't. Until that call, only the bucket's mark closes
the directory. A file with neither mark still starts when the bucket fails.

**When the file can't be read**, pass `unread` with a bookmark from before the
damage. The changes up to that moment are kept, but nobody is let in on them:
`closing` removes every seat, link and unanswered transfer offer, cancels every
sign-in and grant, makes every app private and shuts every tunnel, except the
rows named in `verified`. What it took out is answered in `held`. Effects still
owed are marked failed, since they may have run already. `verified` has to name
an owner of the platform's own space besides its admin: a platform nobody else
belongs to is given to whoever signs in next, so without one nothing is landed.

**What a replay doesn't carry:**

- Who made each change and when. The journal records the replay as its own.
- The write log (`yak_writes`) and trash copies made since the bookmark.
- Anything outside the directory's file, such as the vault and `OAUTH_KV`.
