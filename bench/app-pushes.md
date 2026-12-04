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

## Vale with streamed receive-pack, 2026-12-04

On yaks.app, a new checks fixture with 500 files and 3.46 MB of file contents
went live in 73.4 s. Git finished in 72.0 s. Import took 2.1 s and the draft
took 23.9 s. The streamed response opened at 48.0 s during compilation. A
follow-up edit went live in 47.1 s, including 37.1 s of compilation and 1.5 s of
draft work.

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
