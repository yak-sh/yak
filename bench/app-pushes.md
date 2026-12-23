# App push timing

How long a `git push` of a real app takes from push to live on yaks.app, and
where the time goes.

```sh
deno run -A bin/app-push-time.ts                   # allfornothing, packing, church-website, vale
APPS=packing RUNS=3 deno run -A bin/app-push-time.ts
```

It clones the checks space's repository with a one-hour grant narrowed to that
space (the app-deploy bench's), copies each app's git-tracked files from `apps/`
into it as a new app, pushes (ship), then appends a line to the page's first
module script and to the page and pushes `RUNS` more times (edit). The clock
stops when the page answers with the push's marker. Each fixture's vocabulary is
local to its own store. One row per app is appended to `bench/app-pushes.jsonl`:
`ship{push, live}`, the median and p95 of `edit.push` and `edit.live`, and the
push's `Server-Timing` per stage. A push that never goes live is a row with
`error` and `after` (ms until it failed).

On a streamed push, Git receives the unpack status first and the ref status when
the release finishes. `Server-Timing` records the stages completed by the time
the headers were sent. `ship.push` and `edit.push` measure the full Git command.

The stages (workers/yak/git_door.ts, git_receive.ts, and the release's own,
workers/yak/tools.ts `released`):

| stage                        | what it is                                                                                           |
| ---------------------------- | ---------------------------------------------------------------------------------------------------- |
| `total − accept`             | receiving the pack in @yaks/git: `space`, `who`, `refs` the lookups before it, `unpack`, `advances`  |
| `import`                     | storing the pushed Git objects, beside `changes` and `revived`, which read the push's own            |
| `project`, `tree`, `pin`     | the app's commit made beside reading its tree and putting the files the serving release lacks        |
| `released`                   | the release: `fence`, `configured`, `list`, `serving`, `compile` (with its `compiler_*`), `vocab`, … |
|                              | `declare`, `snapshot`, and `prepare`, the release's rows and the app's history commit                |
| `record_push`, `finish`      | the space's commits and refs, and work after                                                         |
| `live − push` (from the row) | propagation: from the push's answer to the page answering                                            |

## 2026-12-04, yaks.app, from the fleet box

| app            | files | what it is                       | ship → live | edit → live | edit's biggest stages                                                      |
| -------------- | ----: | -------------------------------- | ----------: | ----------: | -------------------------------------------------------------------------- |
| allfornothing  |     7 | plain HTML and CSS               |      11.7 s |      12.5 s | receive 3.9, import 2.3, draft 1.9, released 2.7, record 1.0               |
| packing        |     7 | a page on @yaks/ui and Preact    |      15.6 s |      16.0 s | compile 3.0 (container 1.1), released 5.0 in all, import 2.6, receive 4.6  |
| church-website |    22 | 21 toolkit packages and a worker |      41.4 s |      25.2 s | compile 11.7 (resources 6.1, pages 2.5, plan 1.6), import 3.5, receive 5.1 |
| vale           |   500 | a three.js game on 20 packages   |     **504** |           — | the push answers 504 after ~55 s, twice                                    |

The same day the MCP path (`deno task app-deploy:time`, a 3-file plain app) took
5.6 s from `app_files` to live: write 1.8 s, `app_deploy` 3.5 s, of which the
bucket's put waits were 2.3 s. Cloning the checks space took 7 to 12 s.

## The path to live, step by step, 2026-12-04 afternoon (T-5548)

The plain app's and packing's edit, median of 2 to 4 pushes, after each change
went live. Runs of one build vary by a second or more.

| after                                                                        | allfornothing edit → live | packing edit → live |
| ---------------------------------------------------------------------------- | ------------------------: | ------------------: |
| the morning's measurement                                                    |                    12.5 s |              16.0 s |
| `no-thin`, and replaced objects proven from the trees a push replaced        |                     7.7 s |              10.8 s |
| words the store holds already not planted again                              |                     8.8 s |                   — |
| no draft between a space push and its release                                |                     6.6 s |                   — |
| a push's reads beside its import, its app commit beside its pins             |                     6.9 s |                   — |
| the release beside the import, its files listed from the push                |                     5.0 s |               9.5 s |
| pins beside the release                                                      |                     5.2 s |                   — |
| the space's words and the app's bindings read with the release's first reads |                     4.8 s |               7.3 s |
| the serving manifest, not the app's Git tree, for what to pin                |                     4.3 s |               7.7 s |
| packing's scripts as hashed modules in the checks space (T-5550)             |                         — |        4.4 to 5.3 s |
| no fence before a push to a live app; package records beside the compile     |              3.3 to 4.2 s |        3.6 to 5.0 s |

Where the plain app's 3.6 s push goes now (`accept` 3.2 s): `changes` 0.44 (the
trees the push replaced, read a level at a time; from memory when the same
isolate took the push before), `released` 1.0 (`fence` 0.11, `references` 0.10,
`serving` 0.13, `prepare` 0.20, and the declaration and the release index put
beside the rest), and `record_push` 1.1 to 1.3, one directory write. The import
(1.2 s) and the app's commit (0.3 s) run beside the release. Packing adds its
compile, 2.8 s, of which the container is 0.9.

What the directory reads under a push (`<stage>_rows` and `<stage>_heaviest` in
Server-Timing, 2026-12-04 evening): 46k to 55k rows across about 40 directory
calls. `record_push` reads 15k of them in its one write, none over 1.8k rows in
one statement. The heaviest are the live pages the write moved, read again (the
Manage page's `provenance`). Since cafe51f28 they start after the write commits,
but they still fall inside its wait for storage to sync. The import reads 11k to
21k, and listing the space's apps 5.4k. `record_push` takes 0.5 to 1.5 s for the
same plain edit run to run. That spread is the single directory object's queue
and its sync, not this push's rows: the allfornothing edit went live in 4.6 to
6.0 s and packing's in 7.1 to 10.6 s on the same evening.

Without the fence (2cfbac7a1), the push writes the directory once, in
`record_push` (0.7 to 1.1 s). What is left on an edit: receiving and `advances`
about 0.3 s, `import` 0.9 s beside the release, `released` 0.5 s for the plain
app and 1.1 s for packing (`modules` 0.2 to 0.7 s), and `record_push`. Directory
waits are 2.4 s of the 2.5 to 3.3 s `accept`.

## Live before the record, 2026-12-05 (T-5548)

Since 170f82f12 a push writes the directory twice. The first write (`live`)
holds the rows that select each release, its release row naming the pushed
commit, and the commit rows. It goes as soon as the files are pinned. Storing
the Git objects (`import`), the app's own commit (`project`) and the space's
branch move (`record_push`) follow, and the push answers after them. The bench
now asks for the page from the push's start, so `live` can be shorter than
`push`. Four edits each, the same evening, before and after the change went
live:

| app           | before: edit → live | after: edit → live | after: edit push |
| ------------- | ------------------: | -----------------: | ---------------: |
| allfornothing |        3.7 to 5.1 s |       2.8 to 4.1 s |     3.2 to 5.2 s |
| packing       |        3.7 to 4.6 s |       2.9 to 4.1 s |     4.0 to 5.5 s |

Where the plain app's edit goes on the way to live now, by the server's clock:
receiving and `advances` 0.25 s, `changes` 0.41 (the space's apps listed beside
it, 0.11), `revived` 0.08, `serving_files` 0.22, `released` 0.55 (`declare` and
`snapshot` 0.3 each, beside `references`, `modules` and `kept`), a `reacquire`,
and `live` 0.64. Directory waits are 3.3 s of the 3.6 s `accept`. The git client
spends about 0.8 s outside the server's clock (the ref advertisement, building
the pack, TLS).

## Server code and module workers as hashed modules, 2026-12-05 (T-5555, T-125012)

An app with a server source now releases on the checks space's hashed path too.
Its source and what it reaches upload to Cloudflare one compiled file at a time
(`server`), with no compile container. A module worker its page starts is linked
to the addresses the page's map would give. Edits are the bench's own edit to
the page's first module script, which leaves the server code alone:

| app            | before: ship → live | before: edit → live | now: ship → live | now: edit → live | edit's `server`, `worker_upload` |
| -------------- | ------------------: | ------------------: | ---------------: | ---------------: | -------------------------------- |
| church-website |              41.4 s |              25.2 s |     7.2 to 8.3 s |     4.6 to 7.4 s | 0.2 s, 0.4 to 0.6 s              |
| vale           |     504, never live |              47.1 s |           30.5 s |    6.6 to 10.7 s | 2.8 s, 0.8 s                     |

Vale's server source reaches 301 modules (1.6 MB) through the toolkit. Two fixes
came out of its pushes: a JSON file imported `with { type: 'json' }` uploads as
a module of its value, and a package module's `import.meta.url` in the upload is
its address under `/__m/`, since a Worker gives an uploaded module none. Vale's
ship includes the platform's first compile of its packages' subpaths (`modules`
16.7 s). An edit spent 2.8 s in `server` reading the 301 modules from the bucket
again for the upload.

Since 45b80f1a0 (T-5733) an upload keeps the module texts it read as one object
(`server-uploads/`), and the next release reads that once. Vale, three edits,
2026-12-05 04:15 UTC:

| app  | ship → live |  edit → live | edit's `server` | edit's `worker_upload`, `released`, `record_push` |
| ---- | ----------: | -----------: | --------------: | ------------------------------------------------- |
| vale |      28.3 s | 5.0 to 6.7 s |  0.22 s (2.8 s) | 1.2 s, 2.3 s, 1.0 s                               |

Vale's two module workers, started at their own addresses with no import map,
link and load in Deno: `grow.ts` reaches 70 modules (480 KB) and
`sprite-worker.ts` 5, with no bare specifier left.

## Vale with streamed receive-pack, 2026-12-04

On yaks.app, a new checks fixture with 500 files and 3.46 MB of file contents
went live in 73.4 s. Git finished in 72.0 s. Import took 2.1 s and the draft
took 23.9 s. The streamed response opened at 48.0 s during compilation. A
follow-up edit went live in 47.1 s, including 37.1 s of compilation and 1.5 s of
draft work.

## CrayonBloom, an app whose worker answers its pages, 2026-12-23 (T-153426)

`APPS=crayonbloom RUNS=3`, a copy in the checks space, one ship and the median
of three edits. Before is kernel 294f8114; after has ecdd27608, which asks for
the server's modules at once and reads no text the release before kept:

|        | ship → live | edit → live | edit's `released` | edit's `modules` | edit's `server` |
| ------ | ----------: | ----------: | ----------------: | ---------------: | --------------: |
| before |      14.8 s |       7.7 s |             4.4 s |            1.1 s |           1.0 s |
| after  |      13.5 s |       5.1 s |             2.8 s |            0.5 s |          0.14 s |

The compiler's container took 0.24 s of the first ship and no part of an edit.
What is left of an edit's release is mostly `worker_upload` (1.2 s), `snapshot`
(0.8 s) and `worker_start` (0.5 s). A ship has no release before it to take
modules from: `modules` was 3.3 s and `server` 2.5 s.

## Compiling file by file, on this machine

`deno run -A bin/app-modules-time.ts` bundles a page's entry with native esbuild
and strips each file it reaches on its own with sucrase (@yaks/esbuild/strip),
on the fleet box, warm, one thread. 2026-12-04:

| entry                  | modules (app / @yaks / npm) | bundle         | strip every file | the app's own | largest own file       |
| ---------------------- | --------------------------- | -------------- | ---------------: | ------------: | ---------------------- |
| vale/main.ts           | 641 (190 / 417 / 34)        | 379 ms, 1.8 MB |           245 ms |        107 ms | play.ts, 70 KB: 6.1 ms |
| packing/main.ts        | 137 (2 / 115 / 20)          | 44 ms, 164 KB  |            24 ms |         <1 ms | view.ts, 3 KB: 0.3 ms  |
| church-website/site.ts | 351 (2 / 328 / 21)          | 106 ms, 458 KB |           151 ms |          1 ms | site.ts, 12 KB: 1.5 ms |

The compile container takes 1 to 12 s for these apps on a push (above), and 9 to
25 s warm for Vale (bench/app-compile).

Compiled and kept on their own (@yaks/esbuild/file `compiledFiles`, an in-memory
keep), each file named from its address as a host holds it: every file a page
reaches cold, then an edit to the largest own file with the names before known.
Same machine, 2026-12-04 afternoon:

| entry                  | files |   cold | one edit |
| ---------------------- | ----: | -----: | -------: |
| vale/main.ts           |   622 | 268 ms |    14 ms |
| packing/main.ts        |   140 |  45 ms |     3 ms |
| church-website/site.ts |   341 | 123 ms |     6 ms |
