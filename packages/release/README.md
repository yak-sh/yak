# @yaks/release

Drafts, previews and releases of hosted apps. A draft keeps file edits before a
release; a release records the files and worker served as a version of an app.
The host supplies storage, compilation and deployment operations.

## App tests

`@yaks/release/app-tests` runs an app's `*_test.ts` and `*_test.js` files
through functions its host supplies: `runSuite(suite, doors)` compiles every
file once through one generated entry (`testEntry`), runs each in its own Worker
on its own branch of the app's store, all at once, and counts the SQL statements
each test ran in the store. `ratcheted(best, each)` holds each test's count to
its best with @yaks/benchmark's `past`. `onFail` reads an app's `tests` setting:
`report`, `gate` or `rollback`. yaks.app's `app_test` and `app_deploy` tools run
the same suite.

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
yak release serve path/to/app --port 8000
```

Add `@yaks/release` to the CLI config’s `plugins` list. A config that loads all
facets of `@yaks/platform` also loads the release command.

`yak release serve <dir>` (the `./cli` facet) opens a release directory as the
store yaks.app keeps for its app and serves it through @yaks/api. A **release
directory** holds an app's files and its **manifest**, the directory's
`vocab.json` (or `vocab.yml`), which declares the graph's own words. The words
are read by `manifest`, over `appConfig`'s plugins with the `yak/*` ones
resolved through `facets` and lent the store by `bare`. The commands its
manifest declares, and the two each of its kinds is worth (`app-commands`
`commandsOf`), are the store's own [tools](../graph/README.md#data-model),
called through its runner like any host's. Its commands run through @yaks/tools
and its effects through @yaks/effects, and its own files answer at their
addresses through the `yak/files` routes facet, read from the directory as it
stands, by the rules yaks.app serves them by (`@yaks/serving/files`): its inside
(vocab.json, worker.js, seeds) and `.yak/` answer nothing. Each page is given
its base and the tracker's page reporter (`@yaks/serving/woven`), told it is
release 0, as yaks.app gives an app's pages theirs, and what the reporter posts
to `./api/report` reaches the host's telemetry. Its pages import `@yaks/client`
from `./api/client.js`, which the `@yaks/store/routes` facet bundles as the host
warms. The same facet answers the client's `query`, `apply` and `vocab.json` in
the page's wire (`@yaks/store/page-wire`), asking each of the store's own route,
and the store's own routes answer beside it under `/api` as well as at the root
(@yaks/api `under`), so `ws` and `who` are the store's own and a page's `query`,
`apply` and `subscribe` reach this store. `./api/documents/search` searches its
uploads and rows by words through @yaks/documents/routes, whoever asks;
`./api/documents/ask` needs a model to answer and, with none lent, answers 503.
`./api/pdf?page=` reads and draws one page of a posted PDF in this process. The
forms its pages link answer at `./api/form/<name>` through @yaks/forms/routes,
as on yaks.app, though nobody here is known as one of the app's own people and a
form's file question takes no upload (no `./api/blob`). The store is kept in
`.yak/store.db` in the directory unless `--db` names another file or `:memory:`;
`--port` and `--hostname` say where it listens.

`@yaks/release/released` is the same in code: `release(dir)`, the directory's
app name and manifest; `releaseConfig`, what its store composes; `reader(dir)`,
the directory's files as `Lent.file` reads them; `opened(dir, roles)`, its store
composed by @yaks/cli's host; and `serve`. Of the effects an app's store
declares, a release served here keeps its builders with their provenance
([@yaks/builders](../builders/README.md)) and reads each upload and its metadata
([@yaks/documents](../documents/README.md)); the rest (letters, models, the
trash sweep, attribution) are the Worker's Cloudflare work, which its own facets
run beside these, and here they owe no run. A command's `floor` is not asked:
this machine's store has no members.

Uploads are read with no model, so a scanned PDF is left unread and a picture is
kept as it is. `--model-url <base> --model <name>` (`model: {url, name}` in
code) names a vision model on an OpenAI-compatible server that asks no key.
Scans and pictures are read through it and `./api/documents/ask` is answered by
it, each page read and each question costing its tokens:

```sh
yak release serve path/to/app \
  --model-url http://127.0.0.1:11434/v1 --model gemma3:4b
```

The app's own server code runs only with `--worker` (`worker: true` in code).
Without it, a command whose template calls the worker answers that the worker is
unavailable. With it, the `yak/worker` routes facet asks the worker ahead of the
files, by the config's `run_worker_first`, and a 404 from it passes the request
to them. `@yaks/release/released-worker` builds the source and its imports into
one module inside the platform's wrapper, again when a file it read changes, and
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
(`@yaks/esbuild/hashed`): `modulesOf(dir, kept, catalog)` compiles each script
alone with sucrase and each package its lock pins with native esbuild
(@yaks/esbuild/compile `compilePackage`), keeps them in the folder `kept`
(`folder`; `.yak/modules` in the directory unless `--modules` names one that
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
the page loads its modules until the pack made behind it is kept.

```ts
import { release } from '@yaks/release/released'
import { equal } from '@yaks/testing'

let dir = new URL('./fixtures/recipes', import.meta.url).pathname
let { name, vocab } = await release(dir)
equal(name, 'recipes')
equal('recipe' in (vocab.$defs ?? {}), true)
```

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
