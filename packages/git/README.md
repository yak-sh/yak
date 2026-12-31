# @yaks/git

Builds Git objects out of a file manifest, stores them as graph entities, and
serves clones and receives pushes over Git smart HTTP. A second entry point,
`@yaks/git/host`, tracks the Git checkouts on the machine it runs on, and a
third, `@yaks/git/land`, merges a branch in one of them.

The package separates Git object bytes from the graph data used to find and walk
them. File, tree, and commit bodies live in an `@yaks/blob` store. Graph
entities hold object type, size, byte-store address, tree entries, commit
parents, and refs.

[Entity, eid, component, bundle, batch, plugin and hook](../graph/README.md#data-model)
are @yaks/graph's terms. This package adds:

- A **Git object** is a blob, a tree, a commit or a tag, stored as one entity.
- An **oid** is an object's SHA-1 object id, 40 hex digits, and **oid256** its
  SHA-256 object id.
- A **file manifest** maps `path → sha256` for bytes already in an
  [@yaks/blob](../blob/README.md) store (`Files`).
- A **ref** is where one branch of one repository points.
- A **repository** is an object database, and a **worktree** is a checkout of
  one.
- A **door** is the addresses a clone or a push asks for.
- A **citation** is an edge `A cites B` recording that a document quotes code.
- The **host** is the program that composes this package. It decides where refs
  and objects are kept and who may read them.

## Install

```sh
deno add jsr:@yaks/git
# or: npx jsr add @yaks/git
```

Entry points:

- `@yaks/git`: object builders and storage, refs, packfiles, smart HTTP, and the
  commit plugin.
- `@yaks/git/door`: a repository's door, the clone and fetch addresses of
  repositories its host finds by name, with the credential challenge and the
  refusals.
- `@yaks/git/effects`: what a directory of apps owes the history of their
  source: release commits, clone packs, pruning and imports. A host lends it
  `app` (`AppGit`), and without that it runs nothing.
- `@yaks/git/workspace`: explicit filesystem transport discovery, creation and
  reclamation.
- `@yaks/git/host`: local checkout discovery, and creating, taking back and
  re-creating worktrees, using the `git` subprocess.
- `@yaks/git/service`: while a process is up, takes back the idle worktrees that
  hold nothing, in every repository the graph knows.
- `@yaks/git/land`: the filesystem-based branch landing operation.
- `@yaks/git/behind`: the lines a checkout has replaced since it left its base,
  and every commit that wrote them, through renames and moves.
- `@yaks/git/blocks`: the blocks of code a description in plain words is about.
- `@yaks/git/app-source`: an app's source as Git objects, written and read
  through what a host lends.
- `@yaks/git/app-history`: who held each path under `apps/`, and rewriting a
  space's history when an app is erased.
- `@yaks/git/app-collect`: which commits an erased app or space let go of, and
  the pass that removes the objects only they reach.
- `@yaks/git/prepare`: the commit origin's branch points at, and putting a
  commit in a new workspace on a branch of its own.
- `@yaks/git/cites`: how a citation stands against the code it names, derived
  from Git.
- `@yaks/git/tools`: graph-tool implementations — `land`, `edit list`,
  `cites check` and `cites verify`.
- `@yaks/git/vocab`: vocabulary documents without runtime behavior.
- `@yaks/git/push`: receive-pack, the server side of a push.
- `@yaks/git/address`: which paths a clone or push asks for.
- `@yaks/git/hold`: the lock on a checkout while it is landed into.
- `@yaks/git/source`: the blob ids a commit holds at given paths.

## Writing a commit

Git describes the files of a file manifest as blobs, trees and a commit, and
names each of those by the digest of its own bytes. So the oid is the entity's
eid, and no separate lookup is needed:

```ts
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { edgeDoc, edgeKeywords, edges } from '@yaks/edge'
import { keyDoc, keyKeywords, keys } from '@yaks/key'
import { address, encode, memoryBlobs } from '@yaks/blob'
import { gitDoc, index } from '@yaks/git'
import { equal, match } from '@yaks/testing'

let vocab = loadVocab([edgeDoc, keyDoc, gitDoc], [edgeKeywords, keyKeywords])
let plugins = [edges(vocab), keys(vocab)]
let g = graph({ storage: ram(vocab), vocab, plugins })

// Two files already in the byte store, named by their SHA-256.
let store = memoryBlobs()
let put = (text: string) => {
  store.put(address(text), encode(text))
  return address(text)
}
let sha = put('<h1>Hello</h1>\n')
let other = put('export let hello = 1\n')
let deployedAt = '2026-09-25T12:00:00Z'

let git = index(g, store)

let tree = await git.files({ 'index.html': sha, 'lib/app.js': other })
let head = await git.commit({
  tree,
  author: { name: 'Example User', email: 'user@example.com', at: deployedAt },
  committer: {
    name: 'Build Service',
    email: 'build@example.com',
    at: deployedAt,
  },
  message: 'deploy 7',
})

match(head.oid, /^[0-9a-f]{40}$/) // also the commit's eid
match(head.oid256, /^[0-9a-f]{64}$/)
let [stored] = await g.get([head.oid])
match(stored, { gitobj: { type: 'commit' } })
equal(await git.files({ 'index.html': sha, 'lib/app.js': other }), tree)
```

Writing the same manifest again produces the same ids, which are the same rows:
an object is stored once no matter how many versions, apps or runs mention it.

## How objects are stored

- **An object's entity id is its Git object id.** There is no `sha` property, no
  uniqueness constraint and nothing to reconcile: a `want` line in a fetch
  request is a lookup by primary key.
- **Every object also has a SHA-256 object id, from the first write.** `oid256`
  is the same object with its children's ids translated, stored as an @yaks/key
  of kind `compat` (Git's term for the id under the other hash function). The
  current HTTP server advertises and serves SHA-1 repositories only; the
  compatibility key is available to storage and application code.
- **Object bodies and traversal data use separate storage.** A tree or commit
  body is stored unchanged in the byte store because Git hashes those bytes. The
  graph stores `gitobj{type, size}`, `blob{sha}` and `parent` edges (commit →
  commit). Tree children are read from the body. The SHA-256-format tree is
  stored with its Git header under its SHA-256 object id; reading both formats
  supplies both child ids without looking up each child.
- **A Git blob is the blob you already have.** The bytes are already in the
  store under their SHA-256 address; the Git object is those same bytes with a
  header hashed over them. Nothing is re-encoded, and naming the same file twice
  costs one indexed read (`blob.sha`) and no read of the bytes.
- **A release reads and writes what it changed.** `files(manifest, base)` folds
  a manifest against the commit before it: `base` is that commit's tree and the
  manifest it was made from. A directory whose files all stand is the old tree
  again, read and written nowhere; a changed one reads its old entries and names
  only the files that moved. An object already stored is not written again.

A tree holding only its SHA-1-format body resolves its children's SHA-256 ids
through their compatibility keys when it is rebuilt. It stays unchanged in
storage; newly minted trees hold both formats.

## The components

```
gitobj{type, size}       one Git object — entity id = its SHA-1 object id
blob{sha}                where its bytes are, in the @yaks/blob store
tree_entry{name, mode}   retained tree-to-child links
parent                   @yaks/edge relation: a commit follows a commit
compat                   @yaks/key kind: the same object's SHA-256 object id
ref{app, name, commit}   where one branch of one repository points
```

The tree-to-child relation is called `tree_entry` rather than `entry` because
@yaks/session already declares an `entry` component for a transcript line.

`@yaks/git/vocab` exports these declarations on their own, with no storage and
no runtime behind them, for code that only needs to read the schema.

Components for source code, as the rest of a graph refers to it:

```
repository{common, origin}             a local object database, and its remote
worktree{repository, path, branch,…}   a checkout: where it is, what it is on
commit{target, repo, message}          a landed commit, attached to its work
```

A repository is the root of its files: a file in one is [@yaks/file](../file)'s
`file{path, root}` with the repository as its root, a path in its tree at any
commit, identified by both.

A `commit` stores the whole commit message, not just its first line, and its
entity id is the commit sha — so recording the same commit twice produces one
entity, and it carries no `sha` property that could disagree with its own id.
The `land` tool records each commit it lands this way, created through the
caller's session, its target the task its first line names (`T-12`), so a
failure a commit caused can find the session that landed it (bench/ci.ts).

## Citations

A document that quotes code goes out of date when the code moves, and nothing
says so. A **citation** is that reference written down: an edge `A cites B`.
What `B` is names the place: a `file` for a whole file, a **place** for some
lines of one (an entity wearing @yaks/file's `lines{file, start, end}`, with the
text it quoted as its `content{body}`), a [@yaks/code](../code) `symbol` for a
definition, and any entity at all otherwise.

```
cites{hash?}               @yaks/kernel relation: A refers to B; a graph
                           target's verified content hash
revision{commit}           the commit it was last checked against
verified{at, by, via}      @yaks/kernel's mark: somebody checked and it holds
```

Each fact is a component of its own because each is independent: the commit
moves whatever the citation points at. A definition is cited by pointing at its
`symbol` entity, which survives the file moving around it. Writing the same
citation twice writes one entity, because an edge's id is derived from
`from | cites | to` ([@yaks/edge](../edge)).

For a file of a repository, a place in one or a symbol, currentness is derived
from Git, in a checkout of that repository, by asking which commits after
`revision.commit` touched the place the citation names. For any other entity, a
file on a volume or the lines of one included, [@yaks/kernel](../kernel)
compares its content with the hash recorded when the citation was verified.
Server stamps do not affect that hash. Editing the cited content leaves the old
mark and hash in place, so the citation reads moved until checked again.

`@yaks/git/cites` derives that answer:
`status(cite, to, { checkout: { cwd, repository }, vocab }, file)` reads the
checkout at `cwd`, when `repository` is the root of `file`, and says one of

```
{ state: 'current' }
{ state: 'moved', changes: ['b8b0f89'] }   what moved under it
{ state: 'unverified' }                    nobody has checked it yet
{ state: 'unknown', why: '…' }             nothing could establish an answer
```

The question put to Git is `git log <revision.commit>..HEAD`, narrowed to
`-L :<symbol.name>:<path>` when it points at a definition (the path is its
module's) or `-L <lines.start>,<lines.end>:<path>` when it points at a place, so
a commit elsewhere in the same file is not reported. The commit is checked with
`cat-file` first: one this checkout does not have — rebased away, or from
another clone — reads `unknown`, never `current`. So does a file of another
repository than the checkout's. `tracked(to, get)` answers which file of a
repository, if any, a citation of `to` is checked against.

A citation of an entity uses the kernel's `status(cite, target, vocab)` and
needs no checkout or journal. A verified edge without a content hash reads
`unknown` until it is verified again.

This runs `status` with a stand-in for Git that reports one commit on the file:

```ts
import { status } from '@yaks/git/cites'
import { loadVocab } from '@yaks/vocab'
import { equal } from '@yaks/testing'

let file = {
  entity: { eid: 'file' },
  file: { path: 'src/db.ts', root: 'repo' },
}
let cite = { entity: { eid: 'cite' }, cites: {} }
let checked = {
  ...cite,
  verified: { at: '2026-01-01T00:00:00Z' },
  revision: { commit: 'a'.repeat(40) },
}
let ops = {
  checkout: { cwd: '.', repository: 'repo' },
  vocab: loadVocab([]),
  run: async (args: string[]) => ({
    ok: true,
    code: 0,
    out: args[0] == 'log' ? 'b8b0f89\n' : '',
    err: '',
  }),
}
equal(await status(cite, file, ops, file), { state: 'unverified' })
equal(await status(checked, file, ops, file), {
  state: 'moved',
  changes: ['b8b0f89'],
})
```

## Checking and verifying citations

`@yaks/git/tools` puts the two verbs on the command line, reading the checkout
the command runs in (an MCP caller names its checkout as `cwd`):

```sh
yak cites check                  # every citation that moved or was never checked
yak cites check D-295          # …only the ones that record makes
yak cites check '#b3865a5c40'  # …only that citation, by its own id
yak cites check --path=src/db.ts # …only citations of one file, its lines or symbols
yak cites verify <citation>…     # read and it holds: mark each, at this commit
```

`--path` names a file of the repository the command runs in, so the same path in
another repository is not reported. A scope that matches no citation says none
was selected.

`check` is a health check — a tool whose verb is `check`
([@yaks/tools](../tools/README.md#health-checks)) — so a citation that moved is
a `fail` finding, one nobody has checked and one nothing could establish an
answer for are `warn`, and a run with nothing to report still answers. It
enforces nothing: a document whose code moved is work somebody has to do, not a
transaction to reject.

A landing says which citations it moved. Once its commits are pushed, the `land`
tool asks the same question of every citation of a file those commits changed,
and its answer ends with each one a landed commit moved: the citation's id, the
document that cites, the place, and the commits. The agent that changed the code
reads it there and updates the document. Nothing is written for it, so `check`
stays the one account of what is stale, and a failure reading the citations goes
to the host's `report` without touching the landing.

`verify` takes citations by their own ids, the ones a landing and `check` print,
and never a record meaning every citation it makes: a mark says somebody read
that citation. It writes `verified{}` and, for a file of a repository, a place
in one or a symbol, `revision{commit}` for the commit the checkout is on; it
refuses a file of another repository than the checkout's. For another entity it
records `cites.hash` from the cited content. The mark is written empty because
`at`, `by` and `via` are the graph's to stamp. Verify a citation from the commit
that landed: a revision on a branch a landing rebased reads the rebased copies
of its own commits as later changes.

Load the components beside the packages whose mechanisms and words they use:

```ts
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { edgeDoc, edgeKeywords, edges } from '@yaks/edge'
import { keyDoc, keyKeywords, keys } from '@yaks/key'
import { kernelDoc } from '@yaks/kernel'
import { fileDoc } from '@yaks/file/vocab'
import { gitDoc } from '@yaks/git'

let vocab = loadVocab([kernelDoc, edgeDoc, keyDoc, fileDoc, gitDoc], [
  edgeKeywords,
  keyKeywords,
])
let storage = ram(vocab)
let g = graph({ storage, vocab, plugins: [edges(vocab), keys(vocab)] })
```

A `ref` entity id is derived from `ref|<app>|<name>`, so moving a branch updates
the row that is already there.

Objects are global — an object is the digest of its own bytes, so the same file
in two repositories is one row — while a branch belongs to exactly one
repository. A server that decides read access per repository therefore keeps its
refs in the graph where that decision is made and its objects in a store of
their own, loading `refDoc` in the first and `gitDoc` in the second.

## A branch, and landing a release on it

```ts
import { graph, mint } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { edgeDoc, edgeKeywords, edges } from '@yaks/edge'
import { keyDoc, keyKeywords, keys } from '@yaks/key'
import { address, encode, memoryBlobs } from '@yaks/blob'
import { commitOnto, gitDoc, refAt, refDoc } from '@yaks/git'
import { equal } from '@yaks/testing'

// The branches in one graph, the objects in another, their bytes in a store.
let refVocab = loadVocab([refDoc])
let refs = graph({ storage: ram(refVocab), vocab: refVocab })
let vocab = loadVocab([edgeDoc, keyDoc, gitDoc], [edgeKeywords, keyKeywords])
let plugins = [edges(vocab), keys(vocab)]
let objects = graph({ storage: ram(vocab), vocab, plugins })
let bytes = memoryBlobs()
bytes.put(address('<h1>Hello</h1>\n'), encode('<h1>Hello</h1>\n'))

let repo = { refs, objects, bytes }
let app = mint()
let who = { name: 'Build Service', email: 'build@example.com', at: 0 }

let head = await commitOnto(repo, {
  app,
  files: { 'index.html': address('<h1>Hello</h1>\n') },
  author: who,
  committer: who,
  message: 'deploy 7\n',
})

equal(await refAt(repo.refs, app), head.oid)
```

That writes every object and points the branch at the new commit. An optional
`was` answers the manifest a commit on the branch was made from,
`(commit) => Files | null`; given it, the new manifest is folded against the
branch's last commit, so only what changed is read or written. An optional
`beside` returns bundles about the commit —
`(oids) => [{ entity: { eid: oids.oid },
made: { release } }]` — that are
submitted with the ref update as one batch. This package declares no component
joining a commit to its application input, because that input depends on the
application; `beside` is where the caller supplies those rows. The parent commit
is read from the ref rather than passed in, so a commit written the moment a
release landed and a commit written later by a repair pass end up on the same
chain.

The same step is also available as a graph plugin, hooked on the `effect` phase:

```ts
import { graph, mint } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { edgeDoc, edgeKeywords, edges } from '@yaks/edge'
import { keyDoc, keyKeywords, keys } from '@yaks/key'
import { address, encode, memoryBlobs } from '@yaks/blob'
import { commits, gitDoc, refAt, refDoc } from '@yaks/git'
import { match } from '@yaks/testing'

let refVocab = loadVocab([refDoc])
let refs = graph({ storage: ram(refVocab), vocab: refVocab })
let vocab = loadVocab([edgeDoc, keyDoc, gitDoc], [edgeKeywords, keyKeywords])
let plugins = [edges(vocab), keys(vocab)]
let repo = {
  refs,
  objects: graph({ storage: ram(vocab), vocab, plugins }),
  bytes: memoryBlobs(),
}
repo.bytes.put(address('hello\n'), encode('hello\n'))
let who = { name: 'Build Service', email: 'build@example.com', at: 0 }

// The application: every `deploy` written becomes a commit.
let releases = loadVocab({
  $defs: { deploy: { component: true, type: 'object', properties: {} } },
})
let plugin = commits({
  comp: 'deploy',
  of: async (b) => ({
    repo,
    app: b.entity.eid,
    files: { 'index.html': address('hello\n') },
    author: who,
    committer: who,
    message: 'deploy\n',
  }),
})
let g = graph({ storage: ram(releases), vocab: releases, plugins: [plugin] })
let app = mint()
await g.apply([{ entity: { eid: app }, deploy: {} }])

match(await refAt(refs, app), /^[0-9a-f]{40}$/)
```

Everything specific to the application's release model — what a release is
called, where its manifest is, who authored it, which graphs and byte store hold
its objects and branches, and whether it has been committed already — is
answered by that one `of` function. An application with its own post-commit hook
registry can register `minting(…)` directly; the plugin adds the graph phase
registration.

## Packfiles

A clone is a packfile. `objects(g, store)` reads the objects a graph and byte
store hold: `reach([head.oid])` is every object a clone of `head` needs, and
`pack([head.oid], have)` is the same as a v2 packfile, streaming.

`reach` returns each reachable object once. It follows `parent` edges for
history and reads tree children from their immutable bodies for reachability. A
commit's own tree is read from the first line of its body.

A `have` line is handled by subtraction, not by negotiation: everything the
client reports it already holds is walked first, so those objects are simply
absent from the answer, and a `have` naming an object this graph never held is
ignored.

`pack` writes `PACK`, version 2, the object count, then each object's
type-and-size varint followed by its zlib-deflated body, then the SHA-1 of every
byte before it. Every object is stored whole rather than as a delta, which the
format permits. The entry header contains the uncompressed size, and the body
uses zlib through `CompressionStream('deflate')`, rather than raw deflate. The
pack is streamed; `./sha1.ts` updates the trailer digest as bytes pass, so only
one object's body is held in memory at a time.

This packs a commit and pushes the pack to an empty repository with
`receivePack` from `@yaks/git/push` (see [Receiving pushes](#receiving-pushes)):

```ts
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { edgeDoc, edgeKeywords, edges } from '@yaks/edge'
import { keyDoc, keyKeywords, keys } from '@yaks/key'
import { address, encode, memoryBlobs } from '@yaks/blob'
import {
  concat,
  FLUSH,
  gitDoc,
  index,
  MAIN,
  mark,
  objects,
  pkt,
} from '@yaks/git'
import { receivePack } from '@yaks/git/push'
import { equal, match } from '@yaks/testing'

let vocab = loadVocab([edgeDoc, keyDoc, gitDoc], [edgeKeywords, keyKeywords])
let plugins = [edges(vocab), keys(vocab)]
let g = graph({ storage: ram(vocab), vocab, plugins })
let bytes = memoryBlobs()
bytes.put(address('hello\n'), encode('hello\n'))
let git = index(g, bytes)
let who = { name: 'Ada', email: 'ada@example.com', at: 0 }
let tree = await git.files({ 'hello.txt': address('hello\n') })
let head = await git.commit({
  tree,
  author: who,
  committer: who,
  message: 'one\n',
})

let source = objects(g, bytes)
equal((await source.reach([head.oid])).length, 3) // commit, tree, blob
equal((await source.reach([head.oid], [head.oid])).length, 0)
let pack = new Uint8Array(
  await new Response(await source.pack([head.oid])).arrayBuffer(),
)
equal(new TextDecoder().decode(pack.subarray(0, 4)), 'PACK')

let zero = '0'.repeat(40)
let pushed: string[] = []
let response = await receivePack(
  new Request('https://example.com/app.git/git-receive-pack', {
    method: 'POST',
    headers: { 'content-type': 'application/x-git-receive-pack-request' },
    body: concat([
      pkt(`${zero} ${head.oid} ${MAIN}\0report-status\n`),
      mark(FLUSH),
      pack,
    ]),
  }),
  { list: async () => [] },
  objects(graph({ storage: ram(vocab), vocab, plugins }), memoryBlobs()),
  {
    branch: MAIN,
    accept: async (push) => void pushed.push(...push.objects.keys()),
  },
)
match(await response.text(), /ok refs\/heads\/main/)
equal(pushed.includes(head.oid), true)
```

## Trees, manifests and history

- `commitTree(g, bytes, commit)` is a commit's root tree, and
  `listFiles(g, bytes, tree)` is the file manifest below a tree.
- `storedManifests(bucket, prefix)` keeps each commit's file manifest in a
  bucket, so a reader need not walk the trees again. It is derived from the
  commit's tree, so a missing entry can be rebuilt from Git.
- `rewriteDirectory(repo, tip, folder, remove)` removes chosen entries from one
  root directory throughout a branch's history. It returns the new tip and the
  commits it rewrote, and moves no ref. A commit whose tree and parents are
  unchanged keeps its oid.

```ts
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { edgeDoc, edgeKeywords, edges } from '@yaks/edge'
import { keyDoc, keyKeywords, keys } from '@yaks/key'
import { address, encode, memoryBlobs } from '@yaks/blob'
import {
  commitTree,
  gitDoc,
  index,
  listFiles,
  rewriteDirectory,
  storedManifests,
} from '@yaks/git'
import { equal } from '@yaks/testing'

let vocab = loadVocab([edgeDoc, keyDoc, gitDoc], [edgeKeywords, keyKeywords])
let plugins = [edges(vocab), keys(vocab)]
let g = graph({ storage: ram(vocab), vocab, plugins })
let bytes = memoryBlobs()
let file = (text: string) => {
  bytes.put(address(text), encode(text))
  return address(text)
}
let files = {
  'index.html': file('<h1>Hi</h1>\n'),
  'drafts/keep.txt': file('keep\n'),
  'drafts/secret.txt': file('secret\n'),
}
let git = index(g, bytes)
let who = { name: 'Ada', email: 'ada@example.com', at: 0 }
let head = await git.commit({
  tree: await git.files(files),
  author: who,
  committer: who,
  message: 'one\n',
})
let tree = await commitTree(g, bytes, head.oid)
equal(await listFiles(g, bytes, tree), files)

// The bucket: a Map here, any `read`, `put` and `list` by key.
let kept = new Map<string, Uint8Array<ArrayBuffer>>()
let manifests = storedManifests({
  read: async (key) => kept.get(key) ?? null,
  put: async (key, value) =>
    void kept.set(key, value as Uint8Array<ArrayBuffer>),
  list: async (prefix) =>
    [...kept.keys()].filter((key) => key.startsWith(prefix)),
}, 'manifests/')
await manifests.put(head.oid, files)
equal(await manifests.read(head.oid), files)

let repo = { refs: g, objects: g, bytes }
let { tip, rewritten } = await rewriteDirectory(
  repo,
  head.oid,
  'drafts',
  () => new Set(['secret.txt']),
)
equal(rewritten.map((c) => c.before), [head.oid])
let left = await listFiles(g, bytes, await commitTree(g, bytes, tip))
equal(Object.keys(left).sort(), ['drafts/keep.txt', 'index.html'])
```

## App source and who held each path

A host that keeps apps, such as yaks.app, stores each app's source as Git
objects. A **space** is one repository, holding each app under `apps/<name>`,
and each app also has a branch of its own. A **release** is a `deploy` row
naming the files an app serves; its commit is made from that manifest.

`@yaks/git/app-source` takes a `GitLoan` from the host: the object store, the
bucket, a space's web origin, who signs commits, what an author is called, which
paths of a release are source, and how a failure is reported or work deferred
until the answer is sent. The directory, which keeps the refs and release rows,
is passed as `Held`: one `read` and one `write`. On yaks.app both are
[@yaks/directory](../directory/README.md)'s `directory-git`.

- `prepared` and `spaceCommit` make a release's commits and the rows that name
  them; `draftCommit` keeps a draft's files without moving a release ref.
- `atCommit`, `atTree` and their plural forms read a version's file manifest.
- `importReleases` and `backfilled` make commits for releases that have none.
- `eraseAppGit` and `pruneGit` remove an app's paths from a space's history, and
  `revivedGit` refuses a push that would bring them back.
- `heldInGit` says which files' bytes a space's history still reaches, so an
  erasure keeps the bytes a clone would ask for.

`@yaks/git/app-history` decides which app held each path, snapshot by snapshot,
across renames, trash and reuse of a former slug. Releases establish it, and
later snapshots inherit it from their parents.

## Object ids and bodies

The builders do not touch a graph at all, and each one is tested against the
bytes Git itself produced for the same input:

```ts
import { DIR, FILE, oid, treeBody, treeEntries } from '@yaks/git'
import { equal } from '@yaks/testing'

const fileOid = await oid('blob', new TextEncoder().encode('hello\n'))
equal(fileOid, 'ce013625030ba8dba906f756967f9e9ca394464a')

const treeOid = await oid('tree', new Uint8Array())
const body = treeBody([
  { name: 'a', mode: DIR, oid: treeOid },
  { name: 'a.txt', mode: FILE, oid: fileOid },
])
// a.txt sorts first: a directory sorts as though its name ended in `/`
equal(treeEntries(body).map((e) => e.name), ['a.txt', 'a'])
```

A directory's mode is `40000` in the body, without the leading zero printed by
`git ls-tree` as `040000`. Directories sort as `name + '/'`, compared over UTF-8
bytes.

## Serving a clone over HTTP

```ts
import type { Graph } from '@yaks/graph'
import type { Blobs } from '@yaks/blob'
import { advertise, objects, uploadPack } from '@yaks/git'
import { memoryBlobs } from '@yaks/blob'
import { equal, match } from '@yaks/testing'

// One repository's two doors: the graph and byte store holding its objects,
// and the commit its main branch points at.
let repository = (g: Graph, store: Blobs, main: string) => {
  let refs = { list: async () => [{ name: 'refs/heads/main', oid: main }] }
  return (req: Request) =>
    req.method == 'GET'
      ? advertise(req) // <repo>/info/refs?service=git-upload-pack
      : uploadPack(req, refs, objects(g, store)) // <repo>/git-upload-pack
}

// The advertisement reads no objects.
let serve = repository(undefined as never, memoryBlobs(), '0'.repeat(40))
let response = await serve(
  new Request('https://x.test/info/refs?service=git-upload-pack', {
    headers: { 'git-protocol': 'version=2' },
  }),
)
equal(response instanceof Response && response.status, 200)
match(await (await response).text(), /version 2/)
```

This is Git's smart HTTP protocol, version 2, read-only. The response to the
`GET` advertises what this server supports and lists no refs at all — that is
what version 2 changed, and `ls-refs` is the command a client sends to get them.
The `fetch` command is answered with a packfile, side-band framed as version 2
requires, holding everything the `want` lines reach minus everything the `have`
lines reach.

A host can wrap its object reader with `storedPacks` and refresh it after its
main ref moves. A fast-forward writes a pack segment for the newly reachable
objects, plus the affected shards of an immutable reachability index. A clone
streams the segments as one Git pack. A fetch from the immediately preceding tip
can use the stored segment directly. Other fetches use the index to select the
objects the client needs. A history rewrite can discard the old segments and
rebuild from the rewritten ref.

Objects are shared by content, so deleting a repository leaves its objects in
place. `collect` from `@yaks/git/collect` removes the ones nothing else needs.
The host passes `roots`, every commit and tree it still reads, and `owed`, the
commits the deleted repository named. One call marks each object that only
`owed` reaches as `unreached`. A later call, at least `wait` milliseconds on,
walks the roots again, clears the mark of anything they now reach, and deletes
the rest: rows first, then bytes. The marked entity is deleted by a call another
`wait` later.

A writer treats a marked object as absent and stores it again, which clears the
mark, so a push that arrives during a removal keeps its objects. A root that
cannot be read whole throws before anything is marked or deleted. A call that
fails partway is finished by the next one.

Only what is implemented is advertised: `ls-refs`, `fetch`, `object-format=sha1`
and `server-option`. A client that is never told about shallow clones,
partial-clone filters or SHA-256 packs never asks for them. A `want` for an
object that no ref reaches is refused with an `ERR` line — the same rule as
Git's `uploadpack.allowAnySHA1InWant=false` — because serving an object to
whoever guesses its id would publish something nobody published.

Those two handlers do no routing. `@yaks/git/door` is the door that mounts them:
it answers a repository's addresses, `<name>.git/info/refs` and
`<name>.git/git-upload-pack`, and asks its host for the repository a name is, as
the request may see it. Where the refs and objects are kept, and who may read
them, are the host's.

```ts
import { door } from '@yaks/git/door'
import { knocks } from '@yaks/git/address'
import { objects } from '@yaks/git'
import { memoryBlobs } from '@yaks/blob'
import { equal } from '@yaks/testing'
import type { Graph } from '@yaks/graph'
import type { Blobs } from '@yaks/blob'

let repositories = (g: Graph, store: Blobs, main: string) =>
  door({
    realm: 'example',
    // `password` is what a Basic credential carried, or null.
    find: async (name, _req, password) =>
      name == 'recipes'
        ? {
          reads: password == 'open sesame',
          proven: password == 'open sesame',
          refs: { list: async () => [{ name: 'refs/heads/main', oid: main }] },
          objects: objects(g, store),
        }
        : null,
  })

let answer = repositories(undefined as never, memoryBlobs(), '0'.repeat(40))
let ask = (path: string, password?: string) =>
  answer(
    new Request(`https://x.test${path}?service=git-upload-pack`, {
      headers: {
        'git-protocol': 'version=2',
        ...password && { authorization: `Basic ${btoa(`git:${password}`)}` },
      },
    }),
  )
equal((await ask('/recipes.git/info/refs'))?.status, 401)
equal((await ask('/recipes.git/info/refs', 'open sesame'))?.status, 200)
equal((await ask('/other.git/info/refs'))?.status, 404)
equal((await ask('/recipes/info/refs'))?.status, 301)
equal(await ask('/recipes/'), null) // not a clone's address
equal(knocks('/recipes.git/info/refs'), true)
```

A repository the request may not read answers `401` with a Basic challenge while
nobody has proved who they are, which is what prompts git for a password, and
`403` once somebody has, which is final. A name the host does not find is `404`
to everyone.

A clone of the address a browser shows, `<name>/`, asks for the advertisement at
`<name>/info/refs?service=git-upload-pack`, and the door redirects it to
`<name>.git` with a 301. yaks.app mounts an app's deploy history this way, so
either address can be cloned:

```sh
git clone https://ada.yaks.app/recipes/
git clone https://ada.yaks.app/recipes.git   # where the first one lands
```

The query string is what distinguishes a clone from a page request:
`?service=git-upload-pack` is something no browser sends, and Git follows that
first redirect and fetches from where it landed. A name holds no dot, so the two
addresses never overlap.

## Landing a branch

The `land` tool's answer ends with each other session that has unlanded edits to
the files it changed, and the task that session is on. `yak edit list <paths>`
answers the same before an edit. Both ask Git, in the checkout of each session
on this machine that holds an open task, when they are called, so no other tool
call records anything. Neither refuses anything. A new file not yet added to Git
is not seen. A checkout whose `.git`, or the Git directory it names, is gone is
skipped rather than reported: a claim can outlive its checkout, and a removal or
a restore can leave one without a repository for a while. Git reads no
repository there, so it names no edits in it. Git's refusal in a checkout it
still reads is reported.

Anything can wait on paths of a repository by wearing `path_watch{root, paths}`:
the repository, and globs from its root. Each landing that changes a file under
one writes `path_landed{commit, at}` on it. A
[wake](../wake/README.md#repeating-while-something-holds) with a `while` on that
row runs once for all the landings since its last run. A push made without the
`land` tool writes nothing.

`@yaks/git/land` is a plain Git operation with no graph in it, and
`@yaks/git/tools` exposes that operation as a tool, so `yak land` works in a Git
checkout. The CLI opens the configured graph and merges the checkout at the
current working directory in the same process.

```sh
yak land                            # fast-forward this branch into the base
yak land --allow-revert=a.ts,b.ts   # …and accept those files' rewind
yak land --branch=session-1         # land a branch pushed to origin
```

`yak land --branch=<name>` lands work done on another machine, such as a
sandbox, which pushes its branch to the base's upstream remote. It runs from any
checkout of the repository, the shared one included, and ignores what that
checkout has checked out. Landing fetches the branch, fast-forwards the base to
the commit it stands at and pushes. The commits land exactly as pushed: they are
not rebased or formatted, and the lockfile is not updated. If the base moved,
nothing lands. Rebase the branch in its own checkout, push it and land again.
Commits only the local base holds are published before that refusal, so the
rebase can reach them. A push that fails lands nothing. The branch stays on the
remote.

Use `yak land --expect-head=<full-sha>` to publish an exact commit from a
trusted checkout. The branch head must match, and the commit must fast-forward
the base and its configured upstream. This mode does not rebase, format or
update the lockfile: those operations would change the commit. A SHA identifies
the commit; it does not approve its contents.

Use `yak land --strict-push` to require a successful push before the local
merge. An absent or unresolvable upstream refuses the landing, as it does in
exact-commit mode. Without either option, a missing or temporarily unreachable
upstream does not prevent a local merge.

`land(ops)` from `@yaks/git/land` is the same operation as a function:

```ts
import { land } from '@yaks/git/land'
import { equal } from '@yaks/testing'

let dir = await Deno.makeTempDir({ prefix: 'land-' })
try {
  let git = async (at: string, ...args: string[]) => {
    let id = ['-c', 'user.name=t', '-c', 'user.email=t@example.com']
    let done = await new Deno.Command('git', {
      args: [...id, ...args],
      cwd: at,
    }).output()
    equal(done.code, 0, new TextDecoder().decode(done.stderr))
  }
  await Deno.mkdir(`${dir}/repo`)
  await git(`${dir}/repo`, 'init', '-q', '-b', 'main')
  await git(`${dir}/repo`, 'commit', '-qm', 'one', '--allow-empty')
  await git(`${dir}/repo`, 'worktree', 'add', '-qb', 'task', `${dir}/task`)
  await Deno.writeTextFile(`${dir}/task/a.txt`, 'a\n')
  await git(`${dir}/task`, 'add', 'a.txt')
  await git(`${dir}/task`, 'commit', '-qm', 'add a')

  let done = await land({ cwd: `${dir}/task`, write: () => {} })
  equal('landed' in done && done.commits.map((c) => c.message), ['add a'])
  equal(await Deno.readTextFile(`${dir}/repo/a.txt`), 'a\n')
} finally {
  await Deno.remove(dir, { recursive: true })
}
```

Every coordinate comes from Git alone: the primary worktree is the shared
checkout to merge into, and the branch that checkout has checked out is the
base. Landing fast-forwards the branch into the base and pushes if the base has
an upstream. If the base moved, it first rebases the branch onto it and prints
the files that pulled in. When the rebase is clean and the branch changes none
of those files, landing goes on in the same call. When both sides changed a
file, it names the file and returns without merging, so the caller can rerun
tests and land again. A `package.json`, `pnpm-workspace.yaml` or
`pnpm-lock.yaml` both sides changed doesn't stop it: landing resolves the
lockfile again and goes on. A conflict returns with the rebase left to resolve.
The `--ff-only` merge is the compare-and-swap that serializes concurrent
landers. Everything landing writes in the shared checkout happens while it holds
that checkout's `land.lock` (in its Git directory) exclusively, since Git
refuses a second writer of the index rather than waiting for it;
`hold(gitdir, exclusive)` takes the lock, and a reader that needs the checkout
whole, such as the CLI's runtime snapshot, holds it shared. No test suite is run
here, and this operation knows of none.

A Git killed while it writes the shared index leaves `index.lock` behind, and
Git then refuses every later write. Once landing holds the land lock, it removes
an `index.lock` that is empty, at least 10 seconds old and open in no process it
can see, and says so. It leaves any other lock alone.

If publishing fails and the upstream has advanced, landing brings the base up to
the fetched commit under the same lock. Unpublished base commits are rebased
onto it, then the caller's branch rebases onto the base as above. Before a
fast-forward, Git checks whether the incoming files would overwrite local edits
in the shared checkout. Landing saves the blocking staged, unstaged and
untracked edits in a named Git stash and leaves unrelated paths in place.
Replaying unpublished base commits saves all staged, unstaged and untracked
edits first. The saved edits are available through `git stash list`. A
conflicting replay is aborted before the lock is released, restoring the base
and returning Git's conflict output to the caller.

Before merging, landing runs `deno fmt` on changed regular files of a checkout
with a `deno.json` or `deno.jsonc`, using its formatting configuration and
Deno's supported file types; a checkout without one is never formatted.
Formatting passes global `exclude` and `fmt.exclude` patterns through Deno's
`--ignore`, so explicitly named files retain their exclusions in JSON and JSONC
configs. Its edits amend the branch's last commit with its message preserved.
Deleted files, symlinks and submodules are skipped. A formatter error is printed
and landing continues, keeping any files it formatted successfully. When the
branch changes a `package.json`, `pnpm-workspace.yaml` or the lockfile itself in
a checkout that tracks `pnpm-lock.yaml`, landing runs
`pnpm install --lockfile-only` and amends the updated lockfile into the same
commit, so the base never takes a manifest without its lockfile. A pnpm failure
is printed and reported, and landing continues.

Before the fast-forward, `reverts` detects a rebase that restores earlier base
content. It finds files changed by `base...HEAD` that no branch commit touched,
and added lines whose content appeared earlier at the same path in base history.
Either condition refuses the landing and reports the files, the diff, and the
override flag. Only added lines can restore old content; a hunk that only
removes lines is treated as a deletion.

`land` operates on the filesystem rather than on the graph: the checkout at the
`cwd` argument. The CLI supplies its current directory; an MCP caller supplies
its own absolute checkout path, including a sub-agent sharing a connection. A
session’s recorded directory never selects the checkout. A diverged base comes
back as a refusal, so the exit code tells you whether anything landed.

## Receiving pushes

The HTTP door advertises receive-pack when the host supplies a receiver.
Receive-pack accepts an update to the receiver’s branch, checks its old tip and
ancestry, and unpacks whole objects, offset deltas and thin reference deltas. It
advertises `no-thin`, so a client carries every delta base in its pack. Existing
objects used by a push must be reachable from the repository’s refs. Each is
proven first from the trees the push replaced, read a level at a time along the
paths it changed; only an object found nowhere near them is looked for in the
tips' whole snapshots, then their history. `kind` says what such an object is
from the tree that names it, without reading it. The trees a push carried, and
those its advertisement read where the host gives the door `hold` (each tip's
commit, its root tree and the trees directly in it, `warm`), are read from the
isolate's memory while the client packs. The host can keep the original objects
with `importPush` and update its ref with `advancing` in the same directory
transaction as its own changes.

The receive endpoint accepts requests up to 24 MiB and bounds expanded pack data
to 48 MiB. It uses `node:zlib` to decode Git’s zlib streams. Clone and the
object formats use web APIs. Upload-pack sends whole objects and supports full
clones and incremental fetches.

## Checkouts on one machine

`@yaks/git/host` adds `discover`, `checkoutAt`, `createWorktree`, `keepSpare`,
`holds`, `reclaim`, `lost`, `idleFor`, `linked`, `locate`, `reconcile`,
`restore`, `processCwds`, `processPaths` and `inUse`, which run `git` as a
subprocess and therefore need Deno. They are kept out of the main entry point,
which still type-checks with only the web platform in scope. Load `checkoutDoc`
to get just the four components below — `repository`, `worktree`, `ref` and
`checkout` — without the Git object components.

Git is authoritative here; the graph holds an observation of it that can be
refreshed at any time without changing anything.

```ts
import { graph } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { keyDoc, keyKeywords, keys } from '@yaks/key'
import { fileDoc } from '@yaks/file/vocab'
import { machineDoc } from '@yaks/machine/vocab'
import {
  checkoutDoc,
  createWorktree,
  holds,
  linked,
  locate,
  reclaim,
} from '@yaks/git/host'
import { equal } from '@yaks/testing'

let vocab = loadVocab([keyDoc, fileDoc, machineDoc, checkoutDoc], [keyKeywords])
let g = graph({ storage: ram(vocab), vocab, plugins: [keys(vocab)] })
let dir = await Deno.realPath(await Deno.makeTempDir({ prefix: 'host-' }))
try {
  let git = async (...args: string[]) => {
    let id = ['-c', 'user.name=t', '-c', 'user.email=t@example.com']
    let done = await new Deno.Command('git', {
      args: [...id, ...args],
      cwd: `${dir}/repo`,
    }).output()
    equal(done.code, 0, new TextDecoder().decode(done.stderr))
  }
  await Deno.mkdir(`${dir}/repo`)
  await git('init', '-q', '-b', 'main')
  await git('commit', '-qm', 'one', '--allow-empty')

  let path = `${dir}/task`
  await createWorktree(g, `${dir}/repo`, { path, branch: 'task' })
  let found = await locate(path)
  equal(found?.path, path)
  equal(await linked(found!.common), [path])

  await Deno.writeTextFile(`${path}/notes.txt`, 'unsaved\n')
  equal(await holds(path), 'dirty')
  equal(await reclaim(path), 'dirty') // kept
  await Deno.remove(`${path}/notes.txt`)
  equal(await reclaim(path), undefined) // removed
  equal(await locate(path), undefined)
} finally {
  await Deno.remove(dir, { recursive: true })
}
```

- `repository{workspace,common,origin}` identifies an object database by its
  stable filesystem workspace and canonical common Git directory. The workspace
  is the sandbox itself or the computer’s canonical root workspace, never a
  linked checkout or a convenience directory. Independent clones are different
  repositories.
- `worktree{repository,gitdir,head,branch,managed}` with
  `workspace{machine,root,sandbox}` is a checkout. Its entity id is derived from
  the repository plus the canonical checkout root path, so the branch and head
  can change without changing its identity, and paths that differ only by a
  symlink resolve to the same entity. Moving a checkout gives it a new identity;
  this deliberately avoids depending on Git's linked-worktree administrative
  directory names, which Git may reuse. These identities are local to one
  machine, not portable between clones.
- The existing `ref{app,name,commit}` component is reused: `app` may name the
  repository entity, and `refEid(repository, fullName)` stays stable as the
  branch moves. Observing a repository on this machine adds `oid` (the raw
  target, which for an annotated tag is the tag object), `target` (the full name
  a symbolic ref points at) and `present`. A deleted ref is marked absent rather
  than deleted, so recreating it reuses the same entity. There is no separate
  branch component competing with `ref`.
- HEAD belongs to each worktree: `head` is its resolved object id, and `branch`
  names the shared ref entity, or is absent for a detached HEAD. A branch that
  has no commits yet gets a ref row marked absent, with the same stable id it
  will keep once it exists. Discovery refreshes refs when it is called; there is
  no watcher, and it does not import commit bodies into the graph.
- `checkout` records the intent to create a worktree, stored on the entity that
  worktree will have: the requested base, the commit that base resolved to, the
  branch, how far preparation got, and the error if it failed. Creation is
  serialized per path within the process, and across processes by an advisory
  lock file in the repository, which the kernel releases if a process dies. A
  retry reconciles the case where Git succeeded but the graph was not updated.
  When Git fails, the intent row stays visible; preparation does not select a
  different checkout.

Creating a worktree defaults to a detached HEAD at the source checkout's
committed HEAD. Uncommitted files in the source are not copied, committed, reset
or stashed. Passing a short branch name creates a new branch instead. An
existing checkout has to be discovered and attached explicitly; creation refuses
to adopt a directory that is already there. Nothing is merged, pruned or deleted
automatically the moment an agent finishes. A managed directory that has gone
missing is an error, not permission to recreate it and lose whatever was
uncommitted in it.

A checkout cut whole writes every file, and the repository's post-checkout hook
then installs its dependencies: several seconds in a large repository. A request
with `spare: true` is made from the spare checkout beside its path instead, when
there is one: Git moves the spare to the path, which takes it, and checks it out
to the requested branch and commit, which rewrites only the files that differ,
in about a second. `keepSpare(source, path, base)` cuts that spare, at `.spare`
in the directory of `path`, unless one is there; it is cut under a name of its
own and moved once whole, so nothing takes it half made. Its Git registration
stays locked through both moves, until the claimed checkout is registered at its
final path, so concurrent pruning cannot remove it. Publication and claims share
an exclusive lock. @yaks/spawn keeps one beside its runs' checkouts.

Taking a worktree back is a separate, explicit step. `holds(path)` says what a
worktree still holds: `dirty` for uncommitted files, `unlanded` when its HEAD is
on no branch but its own (a path that is not a checkout counts as that too), or
nothing. `reclaim(path)` removes a worktree and the branch it was created on
only when it holds nothing, and never with `--force`, so Git's own refusal
stands behind that test; it returns what kept it, and throws Git's own words
when Git refuses. Ignored files other than dependency/build caches and declared
scratch move to private filesystem trash before a checkout is removed, including
`.env` files. Their records retain the original path for restoration with
`@yaks/process/trash`. Reclaiming an unused checkout clears its ignored
`.cache/`, `.scratch/` and `node_modules/` directories even when uncommitted
changes or unlanded commits keep the checkout itself. Pass a full local branch
ref as the second argument to `holds` or `reclaim` to require landing there:
`reclaim(path, "refs/heads/main")`. The branch reflog must also prove the branch
committed work still contained in HEAD; a fresh branch, a branch only
fast-forwarded from main, or missing evidence keeps the checkout. Pass the
commit it was cut from as the third argument and no such proof is needed: a
clean checkout whose HEAD is on that branch holds nothing. A worktree whose
gitdir Git has lost (`lost(path)`) is always kept, because neither its
cleanliness nor its landing can be proved. `readable(path)` says whether Git
reads the checkout at all: its `.git` is there, and so is the Git directory it
names. `restore(g, row)` creates a worktree again at the path, branch and commit
its row recorded, so run `discover` on it before taking it back.
`linked(common)` names a repository's linked worktrees, and `idleFor(path)` says
how long since Git last moved one's HEAD, read from its reflog's last entry
rather than the file's mtime, which `git gc` rewrites in every worktree whenever
it expires reflogs.

`holds` also returns `busy` for a worktree with a Git lock or an unfinished Git
operation. The collector checks it again on a later pass, even when it is old
enough to shelve.

`processPaths()` reads the working directories and open file paths of this
user's live Linux processes, so agents outside the graph also keep their
worktrees. A process that cannot be read holds nothing. It reads them through
`Procs`, `procfs` by default, so a test hands it processes as data. Non-dumpable
processes require a privileged read through a root-owned helper, launched by the
systemd user manager once per scan. The helper checks that each positive PID
belongs to the sudo caller and returns its cwd and absolute open file paths.
Install it from this package as root:

```sh
install -D -o root -g root -m 0755 packages/git/process-cwd.py /usr/local/libexec/yak-process-cwd
```

Grant the collecting user passwordless sudo for exactly that helper, with a
trailing `*` for its argument. For a user named `collector`, the sudoers entry
is `collector ALL=(root) NOPASSWD: /usr/local/libexec/yak-process-cwd *`. The
helper omits unreadable processes and other users' processes. It rejects
arguments that are not positive PIDs. Enable the user's systemd manager with
`loginctl enable-linger
collector`. Without the helper or manager, a
non-dumpable process holds nothing, as does one the helper refuses (a deleted
cwd). `processCwds()` remains available for callers needing only directories.

`@yaks/git/service` collects explicitly managed checkouts in the local
filesystem, and unmanaged ones under its `roots`: directories where agents cut
checkouts of their own, by default Claude Code's `.claude/worktrees` inside the
primary checkout. A relative root is resolved there. Other unmanaged
observations, foreign filesystem contexts and unknown placement never authorize
removal. It checks idle time, dirty files, unlanded commits, session homes,
launch workspaces and local process paths. A session's home keeps its checkout
while the session is active or waiting for capacity. A stop, failure or
`session.ended` releases it even if a capacity-wait record remains. The same
retention applies to a checkout named by one of the session's commands,
including a checkout it created by hand with `git worktree add`. A checkout kept
this way keeps its `.cache/`, `.scratch/` and `node_modules/` too. A home change
alone does not remove files. A worktree that still holds work (uncommitted files
or unlanded commits) once Git has left it alone for `stale` (three days) is
shelved by `shelve`: its uncommitted files are committed onto its branch, a
detached HEAD gets a `shelf/<name>` branch, and the checkout is removed while
the branch stays. One holding an untracked file of a megabyte or more is kept.
Managed observations remain available to `restore`, which cuts a shelved
checkout again from its branch. The CLI host calls it when a session's command
or file call next enters a collected checkout, so a session that settled and
works on finds its home where it was. The `idle`, `stale` and `every` options
set the idle threshold, the shelving threshold and the pass interval. Each pass
starts at a random checkout, so passes a restart cuts short still reach every
checkout over time.

`locate(cwd)` reads the canonical checkout root, common Git directory and
worktree Git directory without writing to the graph. It returns no observation
when the directory is missing or is not a checkout; other failures remain
errors. `primary(g)` lists current primary checkouts on this filesystem,
checking observations against Git without changing the graph.
`reconcile(g, common)` removes the `worktree` component from unmanaged checkouts
whose directory or Git metadata is gone, keeping their entities and other
components. Managed rows retain the history `restore` needs. The service
reconciles each repository before collecting its idle worktrees, including
repositories whose common directory disappeared, and reports unexpected failures
through the host with the repository path and Git's reason. A checkout somebody
else removed during the pass is not a failure.

Host-local locking assumes one filesystem and one shared graph, used by
cooperating processes on that machine. A checkout moved on disk, or changed by
Git outside this package, is noticed the next time discovery runs; the service
reconciles missing unmanaged checkouts on each pass.

## Starting a new workspace

`@yaks/git/prepare` puts code in a workspace that was just made, such as a
sandbox. `tip(origin)` asks the origin repository which commit its branch
(`main` by default) points at.
`prepare(origin, {from, branch}, workspace, root)` fetches that commit in the
workspace, with whatever credential Git has there, and checks it out on
`branch`. A checkout already in `root` is fetched onto, so only newer objects
travel; an empty directory gets that one commit. The local base branch moves to
the same commit. An interrupted start is finished by running it again, and a
finished one is left alone with the work done since.

This example reaches a network, so it does not run as a doctest:

```ts ignore
import { prepare, tip } from '@yaks/git/prepare'

let origin = { url: 'https://github.com/yak-sh/yak.git' }
let from = await tip(origin)
await prepare(origin, { from, branch: 'session-one' }, workspace, '/workspace')
```

## Reading a commit's source paths

`@yaks/git/source` exports `trees(cwd)`, a reader whose `(commit, paths)` maps
regular-file paths to their Git blob ids. It accepts a full object id, verifies
it as a commit, uses literal repository-relative paths and leaves unknown
revisions, symlinks and submodules unresolved. It never reads the checkout's
files. A commit never changes, so each path is asked of Git once per commit, for
the 16 commits read most recently (`keep`), and callers asking at once share one
read; a read Git refused is asked again. `rootsOf(common)` lists the
repository's primary and linked checkout roots without pruning or changing Git
state.

```ts
import { trees } from '@yaks/git/source'
import { equal } from '@yaks/testing'

let asked = 0
let read = trees('/repo', {
  ask: async () => {
    asked++
    return { ok: true, code: 0, out: '100644 blob b1\ta.ts\0', err: '' }
  },
})
let commit = 'a'.repeat(40)
equal(await read(commit, ['a.ts']), new Map([['a.ts', 'b1']]))
equal(await read(commit, ['a.ts']), new Map([['a.ts', 'b1']]))
equal(asked, 1)
```

## Asking a remote about its history

`@yaks/git/ancestry` asks a repository served over smart HTTP, with no clone:
`headOf(repo, branch)` is the commit a branch points at, and
`contains(repo, head, commit)` whether `head`'s history holds `commit`. It wants
the commit, says it has the head, and reads how many objects the pack between
them would hold. A commit the repository was never sent is contained by nothing.
Both take `{fetch, signal}`.

### Explicit workspace Git

`@yaks/git/workspace` provides `workspaceGit(g, workspace, transport)`. A
**filesystem context** is the sandbox interpreting the paths, or the canonical
root workspace of a computer. Two directory defaults in that context share
repository identity; identical paths on two computers or sandboxes do not. The
caller connects the selected filesystem with its configured connector or sandbox
adapter. Missing placement and connector failures never select the host
filesystem. `discover` and `create` run Git, realpath and advisory locks through
that transport and write checkout observations with `workspace.root`.

This example needs a connected transport, so it does not run as a doctest:

```ts ignore
import { workspaceGit } from '@yaks/git/workspace'

let git = await workspaceGit(graph, selectedWorkspace, transport)
let checkout = await git.discover()
let own = await git.create({ path: '/repo-task', branch: 'task' })
// Explicit disposal refuses unmanaged checkouts and keeps live references.
let kept = await git.reclaim(own.entity.eid)
```

`reclaim` keeps dirty and unlanded checkouts, homes of unsettled sessions
referring to the checkout or its descendants, and processes whose launch
workspace remains there. It never treats a sandbox disposal or a home switch as
a Git cleanup request. Callers must also establish that the target has no
untracked external users; connectors do not make graph references a complete
process inventory.
