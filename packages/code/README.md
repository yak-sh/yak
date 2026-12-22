# @yaks/code

Read a codebase into a graph, so its packages, files and exports can be
searched, linked and cited like anything else.

## Terms

A **package** here is a directory of the codebase with a `package.json` that has
a name. A **module** is one tracked file: source, markdown or a manifest. A
**symbol** is one export of a module. **Code sync** reads the checkout and
writes an [entity](../graph/README.md#data-model) for each, with an `imports`
[link](../edge/README.md) for each import between modules.

The **description** of a [vocabulary](../vocab/README.md#vocabulary) is the set
of entities that say which components and properties a graph is served with.

A **place** is a path, with a function name and line where known, from a stack
trace. The **catalog** is where the modules and symbols a place may name are
read from.

## Sync a checkout

```sh
yak --config yak.json code sync          # read what moved since the last sync
yak --config yak.json code sync --full   # read every file again
```

A config that lists `@yaks/code` needs `@yaks/file` (the `file` a module wears),
`@yaks/git` (the `repository` that file is rooted in), `@yaks/edge` (the
`imports` relation) and `@yaks/doc` (the searchable text) beside it.

## What it writes

```
package{name, version, manifest}   one per package.json with a name; id from name
module{blob, package}              one per file, wearing @yaks/file's
                                   file{path, root}, rooted in the
                                   repository; id from the file
symbol{module, name, kind, line}   one per export; id from module + name
imports                            @yaks/edge relation: module → module
```

## Reading a file

Code sync reads each file with pure functions, also exported from `@yaks/code`:

```ts
import { equal } from '@yaks/testing'
import { header, manifest, markdown, resolve, specifiers } from '@yaks/code'

let text = "// Owns the store.\nimport { a } from './a.ts'\n" +
  "export * from '@example/kit'\n"
equal(header(text), 'Owns the store.')
equal(specifiers(text), ['./a.ts', '@example/kit'])

let kit = manifest(
  'packages/kit/package.json',
  JSON.stringify({ name: '@example/kit', exports: './mod.ts' }),
)!
equal(kit.dir, 'packages/kit')
equal(resolve('./a.ts', 'src/main.ts', [kit]), 'src/a.ts')
equal(resolve('@example/kit', 'src/main.ts', [kit]), 'packages/kit/mod.ts')

equal(markdown('notes.md', '# Notes\n\nSoon.\n').title, 'Notes')
```

## Vocabulary description

Where the config also lists `@yaks/vocab`, the vocabulary the graph is served
with is described in it as
[@yaks/vocab](../vocab/README.md#a-vocabulary-as-entities)'s `_namespace`,
`_comp`, `_kind`, `_effect`, `_extends`, `_prop` and `_before` entities, by the
`vocab_describe` start-up effect (`start: true`, ./described.ts), owed each time
a process starts working the effects. It is the composed vocabulary, not the
files: a package the checkout holds and the config does not list is not
described. The graph's `_vocab` holds the hash of the rows as last described, so
a graph already describing it is checked by that hash and written nothing;
otherwise only the difference is written. The `_namespace` carries its name and
the description its package.json gives it (@yaks/cli `compose` writes it on each
document), and each row points at the `_namespace` that declares it, so
`._prop.namespace._namespace.name=@yaks/id` lists every property @yaks/id
declares, on its own components and on the ones it extends. Each row is its
word's `$id`, so a word renamed in its vocab.json patches the row it had, and a
`_comp` or `_prop` keeps the label it had before in `former`, oldest first. A
row the served vocabulary stops declaring is cleared like a gone export.

A host keeping many graphs on one vocabulary can store none of it: the
`describing` plugin (`@yaks/code/described`) answers every query that names a
description component or entity from the rows the served vocabulary describes,
the same ones `described` would write, read past any an earlier copy left. A
query naming neither, such as a search, finds only what storage holds.

`described(graph, docs)` returns the bundles that bring a graph's description
into line with `docs`, and none when the graph already matches:

```ts
import { equal, ok } from '@yaks/testing'
import { loadVocab, metaDoc } from '@yaks/vocab'
import { docDoc } from '@yaks/doc/vocab'
import { edgeDoc, edgeKeywords, edges } from '@yaks/edge'
import { fileDoc } from '@yaks/file/vocab'
import { gitDoc } from '@yaks/git'
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { codeDoc } from '@yaks/code/vocab'
import { described } from '@yaks/code/described'

let vocab = loadVocab(
  [edgeDoc, fileDoc, gitDoc, docDoc, codeDoc, metaDoc],
  [edgeKeywords],
)
let g = graph({ storage: ram(vocab), vocab, plugins: [edges(vocab)] })

let bundles = await described(g, g.vocab.docs)
ok(bundles.length > 0)
await g.apply(bundles, { trusted: true })
equal(await described(g, g.vocab.docs), [])
```

## Entity text and identity

Each one's text is in `doc`: a package's description, a module's opening comment
(the `/** */` block or the run of `//` lines it starts with), the whole of a
markdown file, and an export's doc comment. `doc` is what full-text search and
embeddings read, so `yak search declares an identity` finds @yaks/graph's
`identities` by its doc comment.

Every id is derived from a declared identity (`identity` in the vocabulary), so
reading the same tree twice writes one set of entities. Exports are read with
`deno doc --json`; a module `deno doc` cannot resolve is still read, without its
exports, and named in the report. Imports are read from the module's own
`import … from` and `export … from` lines, resolved relative to the file or
through a workspace package's `exports`.

## Incremental sync

`code sync` is a read-only [@yaks/mirror](../mirror) binding over the files Git
tracks in the checkout the command runs in. Each module records the Git blob id
of the text it was read from, and a sync reads a file again only when that blob
moved. Nothing is deleted: a file or export that is gone has its components
cleared, and a later sync fills them in when the path or name comes back.
Nothing runs a sync on its own: `yak code sync` reads what moved since the last
one.

A citation of code (`cites`, [@yaks/git](../git)) points at a `symbol`, and
`cites check` asks Git which commits touched that definition since the citation
was verified.

## Resolving stack frames

`@yaks/code/frames` exports `resolveFrames(catalog, repository, blobs, places)`:
a catalog with `get(eids)`, the repository eid, a path-to-blob map from the
failing commit, and `{path, function, line}` places. It returns
`{app, module,
symbol}` only for catalog records whose file identity and blob
agree. A symbol must name an exported definition of that same module, not an
inferred class member or anonymous function. Unknown or stale records leave
their eids absent.

```ts
import { equal } from '@yaks/testing'
import { fileOf } from '@yaks/file'
import { mint } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { resolveFrames } from '@yaks/code/frames'

let repository = mint()
let module = fileOf(repository, 'src/greet.ts')
let symbol = identityEid('symbol', [module, 'greet'])
let rows = [
  {
    entity: { eid: module },
    file: { path: 'src/greet.ts', root: repository },
    module: { blob: 'b10b' },
  },
  {
    entity: { eid: symbol },
    symbol: { module, name: 'greet', kind: 'function', line: 3 },
  },
]
let catalog = {
  get: async (ids: string[]) => rows.filter((r) => ids.includes(r.entity.eid)),
}

let blobs = new Map([['src/greet.ts', 'b10b']])
let at = { path: 'src/greet.ts', function: 'greet', line: 4 }
equal(await resolveFrames(catalog, repository, blobs, [at]), [
  { app: true, module, symbol },
])
// The commit's file differs from the one the catalog read.
let changed = new Map([['src/greet.ts', 'beef']])
equal(await resolveFrames(catalog, repository, changed, [at]), [{ app: true }])
```

`@yaks/code/source` supplies the box boundary:
`sourceFrames({cwd, url,
origins})` reads regular-file blobs from Git at the
reported commit and reads only requested records from the catalog's HTTP query
door. File URLs must be under that repository's known checkout roots; browser
module URLs must use an explicitly served origin. It reads no source path chosen
by a frame, follows no symlink blob, and never substitutes HEAD for an unknown
commit. Bundle URLs have no source module mapping without source maps and remain
unresolved. A resolver keeps what it read: the checkout once, each commit's
blobs per path, and the worktree roots until a file frame falls under none of
them (read again at most every five seconds), so a run starts no Git process
once its commit is known. Its catalog by default is `remembered(catalog)`, which
keeps each answer a minute and shares a request among callers asking at once.

Deno doc's zero-based locations become one-based `symbol.line` at ingestion.

`sourcePath` maps the file of a stack frame to a repository path, and returns
nothing for a file outside the known roots and origins:

```ts
import { equal } from '@yaks/testing'
import { sourcePath } from '@yaks/code/source'

let known = { roots: ['/srv/app'], origins: ['https://box.test'] }
equal(sourcePath('file:///srv/app/src/a.ts', known), 'src/a.ts')
equal(sourcePath('https://box.test/packages/a.ts?v=2', known), 'packages/a.ts')
equal(sourcePath('file:///etc/passwd', known), undefined)
```

## Describing from another host

A host that composes another runtime can reuse `described(graph, docs)` from
`@yaks/code/effects`: it returns the schema patches and final hash without
applying them. The host can commit them in bounded batches; writing the hash
last makes an interrupted description retryable.

## Anatomy

The **anatomy** of a host is a JSON description of what it composes: its
packages, roles, [facets](../host/README.md), components, tools, commands,
effects, rules, routes, views and so on, with the edges between them. It holds
no rows, options, function values or secret values. `@yaks/code/anatomy` builds
it from what a host has already loaded: `anatomyDocuments` reads vocabulary
documents, `anatomyPlugin` reads a plugin's registrations without running them,
and `anatomy` copies the allowed fields and links the parts.

```ts
import { equal } from '@yaks/testing'
import { anatomy, anatomyDocuments } from '@yaks/code/anatomy'

let parts = anatomyDocuments([{
  label: '@example/blog',
  $defs: { post: { component: true, type: 'object' } },
}])
let got = anatomy({
  host: 'example',
  packages: [{
    name: '@example/blog',
    configured: true,
    declared: true,
    loaded: true,
    bound: true,
  }],
  ...parts,
})
equal(got.comps.map((c) => [c.name, c.declared]), [['post', true]])
equal(got.edges.map((e) => e.kind), ['contributes'])
```

Each part says whether it is `declared` in a manifest or document, `loaded` and
`bound`; a declaration alone does not say its code was imported.
