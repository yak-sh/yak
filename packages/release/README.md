# @yaks/release

Drafts, previews and releases of hosted apps. A draft keeps file edits before a
release; a release records the files and worker served as a version of an app.
The host supplies storage, compilation and deployment operations.

## App tests

`@yaks/release/app-tests` runs an app's `*_test.ts` and `*_test.js` files
through functions its host supplies: `runSuite(suite, doors)` compiles every
file once through one generated entry (`testEntry`), runs each in its own Worker
on its own branch of the app's store, a few at a time, and counts the SQL
statements each test ran in the store. `ratcheted(best, each)` holds each test's
count to its best with @yaks/benchmark's `past`. `onFail` reads an app's `tests`
setting: `report`, `gate` or `rollback`. yaks.app's `app_test` and `app_deploy`
tools run the same suite.

```ts
import { ratcheted } from '@yaks/release/app-tests'
import { equal } from '@yaks/testing'

let { slower, best } = ratcheted({ adds: 4 }, { adds: 30, reads: 2 })
equal(slower.map((s) => s.test), ['adds'])
equal(best.reads, 2)
```

## A version's page

`./version-view` draws one version of an app: who put it out and when, its
release notes, and links to it and the versions beside it. `./ui` is its card in
the kit and style guide.

`./preview-scripts` names the scripts an app's preview links run, for a host
that binds connections to each. Each worker a draft is built with is a script of
its own, tagged with its app and link, and goes when the draft is released or
discarded.

## Compiling a release

`./compiler` is what yaks.app lends @yaks/esbuild's compile: a release's
compiled files are kept in the app's own prefix in the bucket, read through its
release's index, and served as modules from the platform's origin. `./stale`
asks whether a release in the bucket is to be made again by the toolkit serving
now, apart so that serving a page loads no compiler.

`./stages` names the time a tool idled because its caller asked it to, which its
budget does not count.

## Serving public pages

`./public-serving` is the Worker that answers a public page and a release's
files without the kernel. `publicServing` returns its two entrypoints, `Site`
and `Files`, over the runtime's entrypoint class, the directory's stack and the
documentation pages its host lends. A page it can't answer is passed back to the
kernel.

## Local release server

```sh
yak release serve path/to/app
```

It serves a **release directory**, an app's files and its **manifest** (the
directory's `vocab.json` or `vocab.yml`, which declares the app's own words), as
an app of the stack the command is run against. The stack's config lists the
machine that runs child stacks, the routes that find an app, and the `app` kind:

```json
{
  "plugins": [
    "@yaks/platform",
    "@yaks/process",
    "@yaks/release",
    { "use": "@yaks/serving", "facets": ["routes"] }
  ],
  "stacks": { "app": { "use": "@yaks/release/app-stack" } }
}
```

The command writes `app{space, slug, access, version}` in that stack's graph,
says what the child serves in `release.json` beside the child's own graph
(`app-stack` `Placed`), and starts the child, ending one already up. It prints
the app's address, `/<slug>/` on the address `yak serve` listens on, and
returns: the stack's listener starts the child again whenever it is asked for.
`--slug` names the address (default the directory's name), `--space` the space
(default `local`), and `--access` who may open it (default `private`, which is
the config's `person`). Pages and scripts are read from the directory as it
stands. Run the command again after changing `vocab.json`.

`app-stack` is the module the `app` kind names ([@yaks/cli](../cli/README.md)).
It composes `appConfig`'s plugins, the ones yaks.app composes an app's store
from, with the app's doors beside them:

- its files and worker, through [@yaks/serving](../serving/README.md)'s
  `routes`: its inside (vocab.json, worker.js, seeds) answers nothing, and what
  a page's reporter posts to `./api/report` reaches the host's telemetry;
- the client its pages import at `./api/client.js`, through @yaks/store, and the
  store's own doors under `/api`;
- its forms, uploads and documents. `./api/documents/ask` answers 503 with no
  model lent;
- its commands, the manifest's and the two each of its kinds is worth
  (@yaks/connector `commandsOf`), as the store's own
  [tools](../graph/README.md#data-model).

The parent stack says who is asking. A write is held to the app's access by
@yaks/member's guard, as on yaks.app: a stranger writes an `open` app and no
other. A person whose only roles are the app's own reads and writes just the
rows those roles' abilities select. Effects that need a loan this machine lacks
(letters, models) owe no run.

Uploads are read with no model, so a scanned PDF is left unread and a picture is
kept as it is. `--model-url <base> --model <name>` names a vision model on an
OpenAI-compatible server that asks no key. Scans and pictures are read through
it and `./api/documents/ask` is answered by it, each page read and each question
costing its tokens:

```sh
yak release serve path/to/app \
  --model-url http://127.0.0.1:11434/v1 --model gemma3:4b
```

The app's own server code runs only with `--worker`. Without it, a command whose
template calls the worker answers that the worker is unavailable. With it,
@yaks/serving asks the worker ahead of the files, by the config's
`run_worker_first`, and a 404 from it passes the request to them.
`@yaks/release/released-worker` builds the source and its imports into one
module inside the platform's wrapper, again when a file it read changes, and
`@yaks/native/app-runner` runs each request in a Deno Worker with no
permissions. `@yaks/release/local-worker` seals the grants behind `env.STORE`
(the visitor, who is nobody here), `env.FILES` and `env.APP` (the app), and
calls carrying one are answered in this process. Every other call goes out
through @yaks/egress, which lends no connection here and refuses a call carrying
a connection's sentinel. `env` also holds the config's `vars`; a release whose
config asks for D1, R2, Vectorize, Durable Objects, a tunnel or models is
refused, naming them.

Turn it on only for code you trust. A call is limited in wall time and in how
many requests it makes, but not in CPU or memory, and it can call any address
this machine reaches, private ones included.

Its scripts are modules of their own, as yaks.app releases them
(`@yaks/esbuild/hashed`): `modulesOf(dir, kept, catalog, origin)` compiles each
script alone with sucrase and each package its lock pins with native esbuild
(@yaks/esbuild/compile `compilePackage`), keeps them in the folder `kept`
(`folder`; `modules` beside the app's graph unless `--modules` names one that
releases share), and reads the directory's scripts again on each page
(`sourcesIn`), compiling only what changed. Each page gets the same import map
and preloads a page on yaks.app gets, its module scripts load beside their own
paths, as `.js` with `?v=` naming the compiled module, and package modules
answer at `/__m/`, here on the page's own origin. A release whose lock does not
pin every package it names loads its scripts as written, as does one naming a
@yaks package without `--catalog`, the toolkit catalog bin/compiler-packages.ts
writes. An npm package's own files (its home under `__packages/`) are not served
here. A page's own modules are packed (`packFor`) the first time the page is
asked for, which it waits for, and it loads the pack from then on; on yaks.app
the page of a new release loads its modules until the pack made behind it is
kept. A live version made again (`recompileRelease`) has its pages packed before
it goes live, so its visitors go from one pack to the next.

```ts
import { release } from '@yaks/release/released'
import { equal } from '@yaks/testing'

let dir = new URL('./fixtures/recipes', import.meta.url).pathname
let { name, vocab } = await release(dir)
equal(name, 'recipes')
equal('recipe' in (vocab.$defs ?? {}), true)
```

### Testing a release directory

```sh
yak release test path/to/app [hub_test.ts ...]
```

It runs the directory's `*_test.ts` and `*_test.js` files as yaks.app's
`app_test` runs a draft's, through the same `suiteRan`. A test is handed
`store`, `as` (a made-up person in a role, or a stranger), `mail` (a made-up
letter with attachments, which the app's immediate builders and `worker.js`
answer) and `role`. It exits 1 when a test fails.

`@yaks/release/local-tests` `testsRan(dir)` gives each file a store of its own:
the app's child stack in memory, composed without its effects, so nothing is
sent and nothing is kept. The store starts empty, where `app_test` starts from a
branch of the app's live rows. The file and the app's worker run in a process
denied every permission, network included (`@yaks/code-mode/deno`).

## App Worker configuration

`@yaks/store/app-worker-config` reads an app's Wrangler configuration, reports
unsupported options, and prepares upload metadata. `@yaks/store/app-migrations`
computes pending Durable Object migrations and retains retired classes until
their owner confirms deletion.

`@yaks/release/app-worker-shim` generates and versions the entry module that
provides the scoped `STORE`, `FILES`, and `APP` bindings.

`@yaks/release/app-worker-grant` issues and verifies the one-minute grants that
scope those bindings to one app store.

`@yaks/release/app-worker-answer` reads what a worker answered a page: its 404
is a pass, another 4xx its own no, and a 5xx or a throw a break, recorded
through the host and answered with its page.

`@yaks/release/app-worker-run` prepares page and command requests, then invokes
the runner supplied by the host. It applies the app-worker deadlines and sends
scoped grants without forwarding the visitor's platform credentials.

## A new kernel

`@yaks/release/kernel-started` is what a newly deployed kernel starts with: it
wakes the recently used app Stores, compiles the toolkit packages nobody has
compiled yet, and purges the apex pages the kernel before it drew.

## Clones and pushes

`@yaks/release/git-door` answers a space's repository and each of its apps' over
@yaks/git's door: which app an address names, whether the caller may read or
write its source, and where its refs and objects are. `gitDoor(host)` takes the
host's directory, sessions and object store.

`@yaks/release/git-push` applies an authenticated push. One to an app's
repository becomes that person's draft; one to a space's repository releases
each app it changed, and puts back what it made live when another push moved the
branch first.

`@yaks/release/draft-ref` says whether an app's draft branch is listed: while an
open draft holds its commit, or the app serves it. A released or discarded
draft's branch is not, so pushing its commit again opens a new draft.

## Saving from the page

`@yaks/release/page-save` releases the words a member edited on an app's own
page: it sets them in the app's copy.json or a language's file, merges against
the live release, and answers the version made. It also proposes them, adds a
language, applies a note on a translation, and undoes a save that is still live.
`pageSaves(lend)` binds those to a host's callers.

## Dropping a file

`@yaks/release/app-drop` is the door a zip or a single page of HTML is posted
to. `received` pins its files as they arrive, within the room the space has, and
`dropDoor(host)` makes the app where its name is new, writes the draft and
releases it.

## A member's acts on a draft

`@yaks/release/draft-actions` opens a draft's preview, releases it or discards
it, as the member who asked from a page.

## Running an app's tests

`@yaks/release/app-test-run` runs an app's suite over the files a release would
serve: `suiteRan` compiles it once and runs each file in its own isolated
Worker, on a private branch of the app's store, and `testsLanded` records what a
live release's tests found and rolls it back where the app asks for that. A
deploy cut off by a restart after its release went live finishes as it is
recovered: `app_deploy` answers the recorded result, or runs the suite then if
none was recorded and that release is still live, and counts the preview's rows.
`@yaks/release/app-test-draft` answers what a test asks beyond its rows: made-up
people in the app's roles, the store and upload doors its worker reaches as each
of them, and a made-up letter its immediate builders answer. The worker runs in
the test's isolate, and everything it reaches is the test's branch.

## Retired storage

`@yaks/release/durable-retirement` keeps a Durable Object class an app's
migration deleted until a space owner confirms its erasure. `retirements(host)`
takes the host's rows and its confirmation letters.

## Serving a preview

`@yaks/release/socket-standing` says whether a socket a store holds, a preview
link's included, may still be answered.

`@yaks/release/app-preview` serves a draft at its private link and builds each
state it reaches: `appPreviews(host)` takes the host's directory, stores, pages
and app workers. `@yaks/release/preview` holds the rules it follows: where a
link is mounted, whom it admits and which job builds a state.

## Making a release again

`@yaks/release/remake` compiles a live release again once the toolkit that made
it has moved on: `remaking(host)` queues one remake per release, makes it, and
leaves a release already being deployed to its deploy.

## An app's operations

`@yaks/release/app-operations` runs what an app's calls and matches owe: a
request sent out as the app, and commands and files in its workspace.
`operationsOf(host, app)` answers them by name. The host lends outbound calls,
uploads and workspaces.
