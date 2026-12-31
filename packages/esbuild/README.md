# @yaks/esbuild

Compiles a web app's TypeScript, npm and platform toolkit imports with esbuild,
at deploy: the server source (a Worker module) and each
`<script type="module" src>` a page loads. An app that needs neither plans
nothing and deploys as it is written.

Two halves, because compiling needs a process of its own (native esbuild) and
deciding does not:

- **`.`** decides, anywhere, a Worker included: which files an app's code
  reaches, and what must be compiled. It holds no compiler.
- **`./compile`** compiles, wherever a process can be started: it installs npm
  packages from the registry and builds each entry with native esbuild. It is
  handed every file it reads and holds no binding and no secret.

And `./strip`, sucrase reading TypeScript and JSX as JavaScript for the walk,
and `compiled`, one module as a browser runs it, which a host whose upload
cannot carry sucrase reaches elsewhere (yaks.app's kernel asks its compiler
Worker); `./file`, the name a compiled module is kept under and `compiledFiles`,
which compiles only what the release before did not use (below); `./unpack`, the
host's when it fills an npm package's home (below); and `./dependencies`,
`dependencies` and `Unplanned` alone, for a host that reads an app's
package.json without walking its modules.

The terms this README uses:

- A **host** is the program that composes this package: it reads an app's files,
  keeps what was compiled and serves it.
- An **entry** is a file a compile builds: a page script, a module worker or the
  server source.
- A **plan** says whether an app needs a compile, and of what (`Plan`).
- An **ask** is what a compile is handed: the text of every file it reads, and
  the entries to build (`Ask`).
- An **answer** is what a compile returns: one module per entry, the lock, and
  any errors, each a line an agent can act on (`Answer`).
- A **toolkit package** is a package a host ships with its compiler, such as
  `@yaks/client`, and the **catalog** is the map of them it passes to a compile
  (`Catalog`).

## Planning a compile

`plan` needs no compiler, so it runs in a Worker too. It returns `null` for an
app that deploys as it is written.

```ts
import { plan } from '@yaks/esbuild'
import { strip } from '@yaks/esbuild/strip'
import { equal } from '@yaks/testing'

let app = (files: Record<string, string>) => ({
  paths: Object.keys(files),
  read: async (path: string) =>
    path in files ? new TextEncoder().encode(files[path]) : null,
  strip,
})

let planned = await plan(app({
  'index.html': '<script type="module" src="./main.ts"></script>',
  'main.ts': "import { twice } from './twice.ts'\ntwice(21)",
  'twice.ts': 'export let twice = (n: number) => n * 2',
}))
equal(planned?.ask.pages, ['main.ts'])
equal(Object.keys(planned!.ask.files).sort(), ['main.ts', 'twice.ts'])
equal(await plan(app({ 'index.html': '<p>Hello</p>' })), null)
```

## Functions that decide

- `plan({paths, read, main, flags, strip})` returns
  `{ask, notes, inputs,
  reads}`, or `null` when nothing needs compiling.
  `main` is the server source, if the app has one; `flags` its compatibility
  flags; `strip` how its TypeScript and JSX are read as JavaScript. It throws
  `Unplanned` with a sentence the author can act on, such as a `package.json`
  that is not JSON. Its `inputs` name each compiled entry's source paths, so a
  host can reuse unchanged output across deploys. `reads` names every source
  examined to form the plan, including plain scripts and HTML. A host with an
  immutable file manifest can reuse the plan when its paths and the digests of
  these files are unchanged.
- `modules(read, entry)` and `sources(strip)(read, entry)` walk the module graph
  from one file: `modules` as the runtime links (a specifier names a file
  exactly, and a TypeScript or JSX file is a leaf), `sources` as esbuild
  resolves (extensions, `index` files, the `.ts` twin of a `.js` import),
  reading TypeScript and JSX through `strip`. Each returns the files reached,
  the packages named, and each Web Worker a file starts
  (`new Worker(new URL('./grow.ts', import.meta.url))`) as that file and the
  specifier: an entry of its own, not walked. Both parse: an import in a comment
  or a string names nothing, and `import type` is gone with the types.
- `loaded(page, html)` is the module scripts a page loads, and `mapped(html)`
  what its import maps name.
- `dependencies(text)` reads `package.json`'s `dependencies` (also
  `./dependencies`).
- `compile(ask, catalog, origin)`, from `./compile`, builds what an ask names
  and answers. It never throws for the app's own mistakes, which are the
  answer's `errors`.

```ts
import { loaded, mapped, modules, sources } from '@yaks/esbuild'
import { dependencies } from '@yaks/esbuild/dependencies'
import { strip } from '@yaks/esbuild/strip'
import { equal, throws } from '@yaks/testing'

let files: Record<string, string> = {
  'main.ts': "import './data'",
  'data.ts': 'export let n = 1',
}
let read = async (path: string) =>
  path in files ? new TextEncoder().encode(files[path]) : null
// As the runtime links, a specifier names a file exactly, and TypeScript is a
// leaf. As esbuild resolves, the extension may be left off.
equal([...(await modules(read, 'main.ts')).files.keys()], ['main.ts'])
equal([...(await sources(strip)(read, 'main.ts')).files.keys()], [
  'main.ts',
  'data.ts',
])

let html =
  '<script type="importmap">{"imports":{"three":"/three.js"}}</script>' +
  '<script type="module" src="app.js"></script>'
equal(loaded('index.html', html), ['app.js'])
equal(mapped(html), ['three'])

equal(dependencies('{"dependencies":{"three":"^0.180.0"}}'), {
  three: '^0.180.0',
})
await throws(() => dependencies('{'), 'package.json is not JSON')
```

## A file at a time

`compiled(path, source, {jsxImportSource})` (`./strip`) is one module as a
browser runs it: TypeScript and JSX stripped, its imports as written, its lines
where they were, so a stack trace names the source line. Automatic JSX comes
from `jsxImportSource`, classic `React.createElement` without one. It does not
minify: the lines are what a trace reads, and HTTP compression takes most of the
whitespace.

`compiledName(path, address, options)` (`./file`) names the output: the digest
of the compiler's version (`COMPILER`), the file's kind, the options and the
source's address, the SHA-256 of its bytes (`addressOf`), which a host already
keeps a file under. The same source compiles to the same name in any app at any
path. `compiledFiles(sources, compile, {known})` names every file and compiles
each name `known` lacks, reading a source (`Source.read`) only then; `known`,
the names the release before used, is taken without asking. What it compiled
(`fresh`) a host keeps as one batch, `keptBatch(store, fresh)`: one write named
by the names it holds, since a Worker holds six connections and a write a module
queued behind them. An app's own scripts are kept under `APP_MODULES`, apart
from package modules (`MODULES`), so the public `MODULES_AT` never answers one
and an app serves its own behind its access. An `AppModule` is a module's name
and the batch holding it, or none for one kept alone under its name (every
module from before batches, and every linked worker module); `appModules(store)`
reads them for one piece of work, each batch once, and `servedAppModule` answers
one. A page loads a script at `moduleHref`, beside its own path and ending in
`.js` (a filter on media refuses `.ts`, a video extension), naming both, so a
page open before a later release still finds every module it names. yaks.app
keeps them in its bucket and compiles through its compiler Worker
(@yaks/esbuild/hashed, with @yaks/esbuild/app-compiler `compiling`).

```ts
import { compiled } from '@yaks/esbuild/strip'
import { compiledFiles, sourcesOf } from '@yaks/esbuild/file'
import { equal, match } from '@yaks/testing'

match(compiled('app.ts', 'export let n: number = 1'), /export let n\s*= 1/)

let files = await sourcesOf([
  { path: 'app.ts', source: 'export let n: number = 1' },
])
let first = await compiledFiles(files, compiled)
equal(first.fresh.size, 1)
// The next release names the same source the same, and compiles nothing.
let again = await compiledFiles(files, compiled, {
  known: new Set(first.names.values()),
})
equal(again.names, first.names)
equal(again.fresh.size, 0)
```

## A package at a time

A package is compiled once for the whole platform, at one version: an npm
package at an exact version, a toolkit package at its catalog version.
`compilePackage({package: {name, version, toolkit?}, origin})` (`./compile`, and
the container's server for a job that names a `package`) installs the package
alone and builds every concrete browser export of it as an entry, the files
entries share split into chunks, minified. Every import of another package, and
of this one by its own name, stays bare as written, so its bytes never depend on
an app or on the versions of what it imports: the page's import map says where
each is. A CommonJS entry exports the names CommonJS assigns, and its `require`
of another package is that package imported bare. Each module is named for the
package's key and its place in the build, and its imports of the others are
rewritten to those names. A toolkit package's resources are kept beside its
modules, under its package's name, where its own `import.meta.url` finds them;
an npm package's are served from its home.

`keptPackage(store, key, compile)` (`./file`) answers a package version's
entries from its record, `modules/<packageName(key)>.json`, or compiles it,
keeps every module under `modules/`, and writes the record last.
`servedModule(store, file)` answers a kept module or resource, immutable and
readable from any origin; yaks.app serves them at `MODULES_AT`, `/__m/`, and
compiles each package a deploy's lock pins, and each toolkit package it was made
of, the first time a deploy names it (@yaks/esbuild/hashed `packageEntries`).
The record also says what each module imports statically (`links`), and
`scriptLinks` says the same of an app's own script; `packageLinks` puts the two
in one graph by address, which a page walks to preload every module it reaches
beside its first (@yaks/serving/asset-url `reached`).

```ts
import { keptPackage, packageKey, servedModule } from '@yaks/esbuild/file'
import { equal } from '@yaks/testing'

let held = new Map<string, Uint8Array>()
let store = {
  read: async (key: string) => held.get(key) ?? null,
  put: async (key: string, bytes: Uint8Array) => void held.set(key, bytes),
}
let module = 'a'.repeat(64) + '.js'
let compiles = 0
let compile = async () => {
  compiles++
  return {
    entries: { three: module },
    modules: { [module]: 'export let n = 1' },
    imports: [],
    links: {},
  }
}
let key = packageKey('three', '0.180.0')
await keptPackage(store, key, compile)
let kept = await keptPackage(store, key, compile)
equal(kept.entries, { three: module })
equal(compiles, 1)
equal((await servedModule(store, module))?.status, 200)
```

## Packs

A page of hundreds of modules loads slower than the same app bundled: each
module is a request at the host's door, and a package's entries cannot shed what
the page never uses. `./pack`'s
`packModules({roots, modules, packages, imports})` packs what a page's roots
reach, by import or literal `import()`, from the modules as compiled, with
native esbuild: one file a root and chunks the roots share. A bare specifier the
page's map (`imports`) names a package module of `packages` for is packed with
the rest, tree-shaken; any other stays bare for the map. Every file it writes is
served at the app's root, so an app's import the pack does not hold is written
by its path from there, and a module's `import.meta.url` is its own address, as
when it loaded alone. A module that computes a path it imports from (an
`import()` of anything but a `new URL(…)`), reads `import.meta` beyond its URL,
or that esbuild refuses throws `Unpackable`, and its page keeps its modules. A
host posts `{pack}` to the container's server, which answers the `Packed` or
422, naming its packer in `PACKED_BY` (`./container`). `PACKER` (`./file`) is
the packer's version, raised when the same modules would pack to other bytes; a
host keeps only an answer of its own packer's, since containers roll out after
it. @yaks/esbuild/hashed `packFor` keeps a pack: after a release is live, and
before a draft's preview is published.

An edit changes a few of the modules a page reaches, so the rest are not read or
parsed again. `packsFor` keeps the package modules a release names together as
one object, which the next pack of the same ones reads. `packModules` keeps
esbuild's context for the last few sets of roots (`Options.keep` in `./bundle`),
which parses only what changed and writes the same bytes as a first pack. A
container that restarts starts with none.

```ts
import { packModules } from '@yaks/esbuild/pack'
import { equal } from '@yaks/testing'

let packed = await packModules({
  roots: ['main.js'],
  modules: {
    'main.js': "import { a } from './a.js'\nexport let b = a + 1",
    'a.js': 'export let a = 1',
  },
})
// The two modules are one file.
equal(Object.keys(packed.entries), ['main.js'])
equal(Object.keys(packed.files).length, 1)
```

## Linked modules

A page's import map reaches neither a module worker nor a Worker's upload, so
`./link` writes a module graph with the addresses a map would give. A **linked**
module is kept under a name of its own: the digest of its module's name and of
everything it reaches, edges included, so the same graph links to the same names
in any app and an edit renames only the modules that reach it. A package module
that reaches no bare specifier needs no linking and keeps its name.

- `linkWorkers(release, {source, read, keep, previous})` finds each module
  worker a release's scripts start (`startsIn`) and keeps every module the
  worker reaches linked: an app's script at its own path with `?v=` naming its
  linked module, a package module at its address. It answers a `Linking`, which
  the next release passes back as `previous`, so only what changed is read and
  only what nobody kept is written. A script that starts a worker is kept again
  naming it at `?v=<linked>` (`Linking.starters`), which pages load in its
  place, so a page never starts another release's worker from a cache. For pages
  that name a worker without its module, yaks.app serves the worker's own
  address as `import "./grow.ts?v=<linked>"`
  (packages/release/release-files.ts), and `yak release serve` answers it with
  the linked module (@yaks/serving/files-routes).
- `serverUpload(main, release, files, read, source)` is a Worker's upload of
  what its server source reaches, each file compiled on its own: an app's script
  under its path, a package module under `__m/`, every specifier written as the
  name it links to. A JSON or text file imported with its type
  (`with { type: 'json' }`) uploads as a module whose default is its value. It
  answers undefined when nothing needs compiling, and null when the container
  must build the source: an import of another type, or a static import of a bare
  specifier the map does not name.

`linkNames`, `graphOf`, `resolver`, `rewritten` and `linkedTexts` are the parts.

```ts
import { linkWorkers } from '@yaks/esbuild/link'
import { equal } from '@yaks/testing'

let scripts: Record<string, string> = {
  'main.js': "new Worker(new URL('./grow.js', import.meta.url))",
  'grow.js': 'export let n = 1',
}
let held = new Map<string, string>()
let linking = await linkWorkers(
  { modules: { 'main.js': 'm1', 'grow.js': 'g1' }, imports: {} },
  {
    source: async (path) => scripts[path],
    read: async (node) => scripts[node.slice(2)],
    keep: () => ({
      has: async (name) => held.has(name),
      put: async (name, code) => void held.set(name, code),
    }),
  },
)
equal(Object.keys(linking.starts), ['./main.js'])
let { 'main.js': main } = linking.starters!
equal(held.get(linking.workers['grow.js']), 'export let n = 1')
equal(
  held.get(main.named),
  `new Worker(new URL("./grow.js?v=${
    linking.workers['grow.js']
  }", import.meta.url))`,
)
```

## The compile

```ts
import { equal } from '@yaks/testing'
import { compile } from '@yaks/esbuild/compile'

let answer = await compile({
  files: {
    'main.ts': "import { twice } from './twice'\n" +
      'export let n: number = twice(21)',
    'twice.ts': 'export let twice = (n: number) => n * 2',
  },
  pages: ['main.ts'],
})
equal(answer.errors, [])
let page = await import(
  `data:text/javascript,${encodeURIComponent(answer.pages['main.ts'])}`
)
equal(page.n, 42)
```

esbuild runs as a process beside the compile's own, started by the first build
and kept for the next. Every build reads from the ask's files and the installed
packages, never the disk. The same ask, catalog, npm pins and shared-module
origin compile to the same bytes on any host.

The module's default export is a server's `fetch`, for `deno serve`. A host
posts it a **job** (`Job`): `{ask, catalog, origin?, shared?}`, the app's ask
and the host's toolkit catalog (below). The server responds with the answer as
JSON, or with 503 when esbuild's process ended under the build. Its service
channel gives no exit reason, so `compile` throws `Stopped` and the next build
starts esbuild again. The container relay returns 507 if it observes the
container exit after a SIGKILL. yaks.app replays either interruption once on
another container with the same ask and catalog. If both runs are interrupted
and the final response is 503, a release remake stays queued for another try. A
job the server knows no shape of is answered 501 (`UNKNOWN`), never compiled: a
container rolls out after the host that posts a new kind of job, and yaks.app's
page packs ask again rather than fail.

A host opts into shared browser modules with `shared: true` once it can store
and serve `Answer.shared`. Jobs omitting this flag return fully bundled pages
and app-local resources, so a compiler rollout keeps answering older hosts.
Direct `compile` calls enable sharing by default; the fourth argument
`{shared: false}` selects fully bundled pages, and its `get` replaces `fetch`
for reaching the npm registry.

`serving()` is that `fetch`:

```ts
import { serving } from '@yaks/esbuild/compile'
import { equal } from '@yaks/testing'

let answer = await serving()(new Request('https://compiler.test/'))
equal(answer.status, 405) // a job is posted
```

## Compiler timing

The server always includes `Answer.timing`, measured with `performance.now()` in
the compiler process. Direct calls request it with the fourth argument
`{timing: true}`; calls without it retain the same answer shape.

`install`, `registry`, `shelf`, `worker`, `carried`, `used`, `groups`, `cache`,
`pages` and `total` are milliseconds. `install` includes seeding toolkit sources
and making the lock. `registry` is the wall time spent on registry requests and
their bodies during installation, counted once where requests overlap; `shelf`
is the same for reads from the shelf (below). `carried` measures the consumer
graph build and common-package analysis; `used` measures export trimming.
`groups` measures shared-group work excluding `carried` and `used`; `cache` is
the lookup and source-validation subset of `groups`, not another phase to add to
it. `pages` sums all page entry builds. `hits` and `misses` count shared-group
cache lookups, not milliseconds: a compile whose groups all come from one kept
result counts one hit. A phase that did not run is zero; app errors retain
timing for the work attempted. The timings contain no source text or package
names.

The server's `Server-Timing` header names these durations `compiler_install`,
`compiler_worker`, and so on. `compiler_parse` measures reading and parsing the
job, `compiler_serialize` measures serializing the answer, and
`compiler_request` spans both and the compile. These are separate from
`compiler_total`, which measures only the compiler work. The yaks.app host
forwards these metrics beside its own `compile` round-trip duration.
`compiler_start` appears when the container starts during the call.
`compiler_container` spans that startup and the wait for its response headers.
`compiler_call` spans the Worker in front of the container sending the job to
its answer's headers: the container's time and the wake of the Durable Object
that holds it, which the container's own clock never sees. `compiler_retry`
measures the first attempt when a job is replayed. A caller that knows a compile
is coming calls the binding's `warm` to start the container ahead of it. The
host reports `compiler_resources` for writing compiled assets and
`worker_upload` for uploading the executable. `worker_start` is the wait for the
uploaded worker to answer before its release goes live. Hit and miss counts
remain in the JSON answer.

## Platform toolkit sources

An app declares toolkit dependencies in `package.json` with the compiler-owned
version, not a registry version:

```json
{ "dependencies": { "@yaks/client": "platform", "preact": "^10" } }
```

`compile(ask, catalog = {}, origin = 'https://yaks.app')` accepts the catalog
and shared-module origin from its host wrapper. The app sends only its `Ask`; it
cannot supply a catalog. Existing npm-only callers need no second argument. A
toolkit dependency requires that its compiler has the package and rejects any
version other than `"platform"`, never fetching a stale `@yaks/*` registry
release.

`platform.ts` exports `Catalog`, a map from package name to
`{files, resources, dependencies, version}`. `files` are npm-shaped paths
relative to the package root, including `package.json` with its exports. The
host's generator normalizes source imports and includes runtime dependencies,
not test imports or unrelated server exports. `dependencies` maps toolkit
packages to `"platform"` and external npm packages to their ranges. `version` is
`sha256:<64 lowercase hex digits>` over the generated package's source bytes.

The pure `seed(files, catalog)` returns
`{files, assets, dependencies, platform}`: app files plus the declared toolkit
roots and their package-level dependency closure under `node_modules/`, npm
roots including every reached toolkit external, and toolkit names mapped to
exact source digests. Unused catalog entries stay out. External ranges from
multiple consumers must overlap because the installer is flat. Toolkit externals
are explicit npm roots because the installer keeps a preseeded package as it is,
without installing its dependencies or reporting it as installed.

`resources` holds runtime text files by package-relative path. The generator
reads each browser package's `package.json` resource globs (for example,
`"resources": ["**/*.css"]`); their bytes contribute to the catalog digest.
`seed` and `Answer.assets` place them under `__packages/<package>/<path>` for
server builds. The compiler rewrites parsed server package `import.meta.url`
references to the original package module's absolute logical location, such as
`file:///__packages/@yaks/ui/Button.tsx`. Hosts retain these assets beside
compiled output. Comments, strings and the app's own module URLs are unchanged.

`yaksMoved` in a package's `package.json` maps a browser subpath to the export
of another package that owns it, such as
`"yaksMoved": { "./operator-chat": "@yaks/operator/operator-chat" }`. The
generator adds a module at that subpath which re-exports the owner's, and the
owner to the package's catalog `dependencies`, so an app that imports the
subpath compiles. The workspace package itself has no dependency on the owner.

JSON has no module URL for another package to import it by. Where a package
imports another's exported JSON, the generator puts a copy in the importer's
`files`, under `carried/`, and points the import at it.

A page imports toolkit packages, Preact and Preact Signals as **shared
modules**: browser modules compiled separately from the app's entry. An npm
package is a shared module too when more than one of a page's **consumers**
imports it, directly or through npm packages bundled into it: the page scripts
are one consumer, and each toolkit package and each shared npm package is
another. A page and a toolkit package that both import `three` load one `three`.
A package only one consumer imports stays bundled into it, where esbuild keeps
only what it uses. So does one an ES module URL cannot stand in for: something
`require`s it, or an import of it names a CommonJS or non-script file. A toolkit
package's or Preact's concrete browser exports are the entries of its splitting
build, each keeping all it exports, so every app loads the same module. A shared
npm package's entries are the specifiers of it that anything imports, each
carrying only the exports of it the page's consumers use, so the one instance
costs what one bundled copy of their union would, and each package's subpaths
share it. esbuild decides what is used, as it does for a bundled copy: a
namespace read by property names uses those exports, and one passed along or
read by computed keys uses every export. Packages with cyclic dependencies share
one build. Dependency groups import one another through absolute URLs on
`origin`. A group's URL names its emitted bytes, so two apps with the same
sources, npm pins, imported specifiers and used exports reuse the same modules,
and another pinned version is another module. Preact's main, hooks, compat and
JSX exports share one instance; Signals and its core import that same Preact
instance. Preact server-rendering adapters need an optional renderer peer and
are refused as shared browser imports.

`Answer.shared` maps `__packages/<sha256>/<path>` to emitted modules and runtime
resources. Each group's `modules.json` records its exported specifiers, keeping
distinct packages' module state distinct even when their JavaScript is
identical. The SHA256 names the complete group's emitted bytes and resource
bytes, including its dependency URLs. Hosts store these files once, serve them
with `Cache-Control: public, max-age=31536000, immutable`, and keep them
available for retained versions and published releases. A package source's
`import.meta.url` resolves inside its group's
`resources/<package>/<original-path>` namespace, so
`new URL('./Button.css', import.meta.url)` keeps loading beside that source.

The compiler retains completed shared groups under a 16 MiB cache budget across
jobs, and every group of a compile together under another. Which npm packages
the pages share, and which of their exports are used, is read from each
consumer's entries apart, the pages' and each toolkit package's: a page edit
builds only the pages again, and a change to one toolkit package only that
package's entries. A cache key includes the actual catalog sources and
resources, dependency URLs and npm pins, and cache hits validate every source
file the group read; a claimed digest or unchanged npm manifest cannot conceal
changed source bytes. Every job carries the part of the catalog it can read,
`catalogFor(ask, catalog)`: the whole is megabytes of text a host would hold
while it waits. yaks.app reads the catalog as it streams and keeps only the
packages a compile reaches (`host/catalog-stream.ts`). Hosts need no compiler
redeploy when toolkit packages change, and include their catalog identity in
compile reuse fingerprints. A page's shared modules are the toolkit its compile
saw, for as long as its output serves, so a host that wants a toolkit fix to
reach output already made keeps what each compile was made of:
`toolkits(catalog)` is each toolkit package's source digest and the toolkit
packages it depends on, small enough to keep beside the catalog, and
`toolkitOf(packageJson, toolkits)` is the digest of each one a package.json
reaches. yaks.app records the latter with every compile and compiles a release
again when a page of it is served by a toolkit whose digests differ
(@yaks/esbuild/compiler-toolkit). An absent toolkit package or browser export
refuses the release, bundled or made of modules, naming the file, the import and
what the package does offer (`./unserved.ts`). App files cannot use the reserved
`node_modules/` namespace, and shared builds read only compiler-owned package
files, so an app's private source cannot enter public shared output.

```ts
import { seed, toolkitOf, toolkits } from '@yaks/esbuild'
import { equal } from '@yaks/testing'

let version = 'sha256:' + 'a'.repeat(64)
let catalog = {
  '@yaks/client': {
    files: {
      'package.json': '{"name":"@yaks/client","exports":"./mod.js"}',
      'mod.js': 'export let a = 1',
    },
    resources: {},
    dependencies: {},
    version,
  },
}
let pkg = '{"dependencies":{"@yaks/client":"platform"}}'
let setup = seed({ 'package.json': pkg }, catalog)
equal(setup.platform, { '@yaks/client': version })
equal('node_modules/@yaks/client/mod.js' in setup.files, true)
equal(toolkitOf(pkg, toolkits(catalog)), { '@yaks/client': version })
```

## The shelf

A container keeps its caches in memory, and loses them when it sleeps. The
**shelf** (`./shelf.ts`) is what it keeps beyond that: a key-value door over
HTTP, `GET` for a key's bytes (404 when there are none) and `PUT` to keep them,
which the host answers. `serving(compile, shelves)` takes two: `packages`, for
registry releases, whose tarball and dependencies a pinned install takes without
asking the registry, and `builds`, for the shared-module analysis and every
shared group of a compile, kept whole so a container that starts reads them at
once. A tarball is used only when its bytes are the SHA-256 its release names,
and a build only when every source it read is unchanged, as in memory.
`serve.ts` keeps builds under a digest of the compiler's own sources and Deno's
version, so another compiler never takes them. Puts run in the background, and a
shelf that fails is a miss and is left alone for a minute.

yaks.app's compiler Worker answers the shelf from its Compiler object's SQLite
(`workers/yak/esbuild` `Shelf`), beside the container, at a host name the
container's object intercepts (`./container.ts` `SHELF`), and starts the
container with that address in `SHELF`. A container started without it compiles
without a shelf.

## What is compiled

- The server source, when a file it reaches is TypeScript or JSX, or when it
  imports a package other than `cloudflare:` and `node:` ones.
- A page script, when a file it reaches is TypeScript or JSX, or when it imports
  a package `package.json` names. A package it does not name is left for the
  page's import map, and the plan says so when the import map of a page that
  loads the script does not name it.
- A module worker a page script starts, by the same rule as a page script,
  except that no import map reaches a worker: every package it imports by name
  must be one `package.json` names. The host serves it compiled at its source's
  address. esbuild leaves `import.meta.url` as written, so in a compiled script
  the worker's path resolves against the entry, not the file that names it. A
  release of modules compiled one by one links its workers instead (Linked
  modules, above), and they import what the page's map names.

A page script compiles to one minified file with `process.env.NODE_ENV` set to
`"production"`, importing its **pack** (`pack`): every shared module the page
scripts an HTML page loads together import, linked into one file under
`__packages/<sha256>/`, named by its bytes like a group. A shared group is many
small modules, and a cold page that imported them asked for each, 95 files for a
form; the pack is one. Scripts loaded together import the same pack, so a module
two of them import is one instance, and in the pack each module keeps its own
`import.meta.url`, so its resources load from its group. Any other script, a
module worker included, gets a pack of its own and evaluates only what it
imports. A release that changes only the app's own code keeps the pack its
browsers cached, and apps importing the same shared modules share it. Modules
evaluate in the order the pages first import them, and one imported lazily
evaluates when its import runs; its bytes come with the pack. A host compiles an
app's pages together, never keeping one from an older compile beside a new one,
and the plan's `together` names the scripts each HTML page loads together. The
server source compiles to one module; files it reaches that esbuild does not
load (text, WebAssembly) are named in `carry` for the host to upload beside it.
A file imported `with { type: 'text' }` is compiled in as its text, whatever its
extension, and a platform package's resources are importable that way
(`import sheet from '@yaks/ui/Button.css' with { type: 'text' }`), so a worker
answers a stylesheet composed of them without reading a file. An import esbuild
could not resolve is an error naming the package to add to `package.json`, never
a module left missing.

A package's file is an ES module or not as Node reads it: by its extension, or
for `.js`, `.jsx`, `.ts` and `.tsx`, by the `type` of the nearest package.json
within its package. That decides what an ES module's default import of CommonJS
reads, and it is `module.exports` from a package file typed as an ES module, as
in Node (tslib's `modules/index.js` imports `../tslib.js` that way). An app's
own files keep esbuild's reading, `exports.default` where CommonJS claims
`__esModule`.

## The installer

The compile installs what `package.json` names and what each package depends on,
one version of each name, flat under `node_modules/`. A package stays in its
gzipped tarball, and a file comes out of it the first time a build reads it, so
a compile holds the files its builds read rather than every file every package
ships: a page importing `three` reads 2 MB of the 20 MB of sources `three`
ships. Of a package's files, a build can read its text (scripts, JSON, CSS and
the like), never an image or a binary.

`./resolve` answers which version a declared range takes, from a package's
registry document:

```ts
import { resolve } from '@yaks/esbuild/resolve'
import { equal } from '@yaks/testing'

let meta = {
  'dist-tags': { latest: '2.0.0' },
  versions: { '1.0.0': {}, '1.2.0': {}, '2.0.0': {} },
}
equal(resolve('^1', meta), '1.2.0')
equal(resolve('latest', meta), '2.0.0')
```

## A package's files

A page that bundles an npm package reaches the package's files as shipped: a
`.wasm`, a font, an image, a worker script. They are served from the package's
**home**, `__packages/<sha256>/` on `origin`, where the SHA-256 names the
registry tarball they come out of, so every app and every compile that pins that
release shares one home. The `import.meta.url` of a package module names its own
file in its home, so `new URL('./draco_decoder.wasm', import.meta.url)` resolves
to the file as shipped, and a folder named from it holds its siblings. That
holds for a page script's own packages and for shared ones alike. Toolkit
packages have no home: their resources come from the catalog.

A compile carries none of a package's files. `Answer.tarballs` maps the SHA-256
of each home the compiled code names to the tarball that fills it, and the host
keeps that note. The host fills a home a file at a time, the first time a page
asks for one: `unpacked(tarball, path)`, from `./unpack`, reads the registry's
tarball as it streams in and answers the file's bytes, every path the tarball
holds, and its SHA-256, which must be the home's name before the bytes are
served. A home is served like the shared modules, immutable.

```ts
import { unpacked } from '@yaks/esbuild/unpack'
import { equal } from '@yaks/testing'

// A tarball as npm packs one: a 512-byte header, then the file's bytes.
let tar = new Uint8Array(2048)
let put = (text: string, at: number) =>
  tar.set(new TextEncoder().encode(text), at)
put('package/note.txt', 0)
put('00000000002', 124)
put('0', 156)
put('hi', 512)
let tgz = await new Response(
  new Blob([tar]).stream().pipeThrough(new CompressionStream('gzip')),
).bytes()
let sha = new Uint8Array(await crypto.subtle.digest('SHA-256', tgz)).toHex()

let out = await unpacked(new Blob([tgz]).stream(), 'note.txt')
equal(out.sha256, sha)
equal(out.paths, ['note.txt'])
equal(new TextDecoder().decode(out.bytes!), 'hi')
```

## The lock

`package-lock.json`, npm's lockfile version 3, top level only. Every locked
version installs exactly; a declared range installs only where the lock holds no
version satisfying it. The answer's `lock` is the lock rewritten from what the
declared packages reach, so the next deploy installs the same external code.
Toolkit entries instead hold the compiler's current exact source digest in
`version`, with `resolved: "platform"`. Old toolkit pins (including old registry
versions) are never passed to the npm installer. The current catalog replaces
that provenance on every compile, while external versions remain pinned.

The root exports the lock's three functions:

```ts
import { lockfile, pins, wanted } from '@yaks/esbuild'
import { equal } from '@yaks/testing'

let ranges = { three: '^0.180.0' }
let lock = lockfile('app', ranges, { three: '0.180.0' })
equal(pins(lock), { three: '0.180.0' })
equal(wanted(ranges, pins(lock)), { three: '0.180.0' })
```

## Inline scripts

`inline(source)` minifies a function's source for an HTML `<script>`. `scripts`
(`@yaks/esbuild/scripts`) is a plugin for a bundle that keeps names: it puts
each `script(fn)` (`@yaks/ui/script`) in its place as `fn`'s source compiled
apart. Keeping names wraps each function named inside `fn` in a helper the
bundle defines, which a page's inline script would call and not have. `fn` is a
name its module exports.

```ts
import { compactStyle, inline } from '@yaks/esbuild/inline'
import { equal } from '@yaks/testing'

let code = await inline('(n) => n * 2')
equal(new Function(`return ${code}`)()(4), 8)
equal(compactStyle('a {  color: red;  }'), 'a{color:red}\n')
```

The plugin goes in a bundle whose names are kept. It reads the module that
exports the function from disk, so this example does not run here:

```ts ignore
import { build } from 'esbuild'
import { scripts } from '@yaks/esbuild/scripts'

await build({
  entryPoints: ['page.ts'],
  bundle: true,
  keepNames: true,
  plugins: [scripts],
  outfile: 'page.js',
})
```

## Regrouping a split build

`regroup(dir, entry, output, options)` (`@yaks/esbuild/regroup`) rewrites what a
split esbuild build wrote. esbuild cuts a chunk for each set of `import()`ed
modules that share code, so a large program's entry loads dozens. `regroup`
makes one module of the chunks only ever loaded together. esbuild merges those,
and every other chunk keeps its code: only the text of its imports changes, and
its source map moves with it. `begins` is a script the entry runs first, and
`opens` an expression each `import()` evaluates before it loads.

```ts ignore
import { regroup } from '@yaks/esbuild/regroup'

await regroup('split', 'index.js', 'out', { external: ['node:*'] })
```

`groups(links, entry)` says which modules load together, and `edited` and
`shifted` make the same edits in a text and its source map.

## What a host runs

The files under `host/` are the other side of the compiler: what a platform that
deploys and serves apps runs around it. They read nothing of a space, an app or
a directory beyond what their host lends (`CompileHost` in `./app-compiler`:
where it serves, how it keeps an app's files, what a release holds), and the
compiler's image leaves them out. yaks.app lends it in
[@yaks/release](../release/README.md) `./compiler`.

- `./hashed`: a release's scripts as modules of their own, whichever host makes
  it: `hashedModules(modules, files, read, previous)`, each script compiled
  alone and each package version once, and what its pages' import map names
  (`Hashed`), with each module worker its scripts start linked
  (`Hashed.linking`, `./link`), `serverModules`, a server source's modules for a
  Worker's upload, `hashedAssets`, the same as a page's map reads it, and
  `ownAddress`, what a script's address with no `?v=` loads. `Modules` is how a
  host compiles and keeps them: `./app-compiler` `compiling`, over the compiler
  Worker and a bucket, or this machine's sucrase, native esbuild and a folder
  (@yaks/release/released `modulesOf`).
- `./packs`: `packFor` in `./hashed` packs a page's modules, its own and the
  package modules its map names, after its release is live (`./pack`), kept
  under `packKey` and read with `keptPack`; `pagePacks` is a host's memory of
  them. `./worker-packs` packs each module worker from its linked modules before
  the pages that start it, and a page's pack starts the worker's pack, served at
  the worker's own path. A page not packed yet, or whose worker will not pack,
  starts the linked worker.
- `./app-compiler`: what a deploy compiles, over the `ESBUILD` binding:
  `hashedRelease` makes an app's scripts modules of their own, and
  `compiled(host, count, refused)` and `compileEntry(host, count, refused)`
  bundle, handing `count` the seconds to put on the space.
- `./compiler-toolkit`: which toolkit a release was compiled with, and whether
  it is behind (`stale`).
- `./package-files` serves the modules compiles share, kept by `./shared-files`.
- `./compiler-worker`: the compiler Worker's object, shelf and door, over the
  runtime classes its entry lends.
- `./compiler-shelf`: `shelf(sql)` keeps what the compiler's container fetched
  and built in a Durable Object's SQLite, and `shelving(keeper)` is the door the
  container reaches it by.
- `./toolkit`: what a yaks app builds with, read from the packages' own
  manifests: the guide's list, the connector's brief, and the note a deploy adds
  when a page draws its own controls.
- `./built`: the names and shapes of what a release keeps of its compile
  (`Asset`, `IMPORTS`, `BUILT`), for a host that serves one and compiles
  nothing.
- `./stages`: the compiler's `Server-Timing` entries as stages of a call.

## Limits

This package keeps nothing, serves nothing on its own and chooses no toolkit: a
host supplies the files, the catalog and the stores. A page's shared modules,
packs and package homes are written by path for the host to keep
([@yaks/release](../release/README.md) does this for yaks.app). One version of
each npm package is installed, so two consumers that need ranges that do not
overlap cannot be compiled together.

## Exports

| import                       | has                                                                 |
| ---------------------------- | ------------------------------------------------------------------- |
| `@yaks/esbuild`              | `plan`, the module walks, the lock, `seed`, `toolkits`, `toolkitOf` |
| `@yaks/esbuild/plan`         | `plan` and its types                                                |
| `@yaks/esbuild/compile`      | `compile`, `compilePackage`, `serving` and the server's `fetch`     |
| `@yaks/esbuild/strip`        | `compiled`, `strip`                                                 |
| `@yaks/esbuild/file`         | compiled names, kept modules and packages, serving them             |
| `@yaks/esbuild/link`         | `linkWorkers`, `serverUpload` and their parts                       |
| `@yaks/esbuild/pack`         | `packModules`                                                       |
| `@yaks/esbuild/unpack`       | `unpacked`                                                          |
| `@yaks/esbuild/resolve`      | `resolve`, `resolved`, `metadata`                                   |
| `@yaks/esbuild/dependencies` | `dependencies`, `Unplanned`                                         |
| `@yaks/esbuild/inline`       | `inline`, `compactStyle`                                            |
| `@yaks/esbuild/scripts`      | `scripts`, `compiled`                                               |
| `@yaks/esbuild/regroup`      | `regroup`, `groups`, `edited`, `shifted`                            |

A host's side is listed under [What a host runs](#what-a-host-runs).
