// The index: a manifest in, git's own objects out, and the rows a pack walks.
// Constants: ./testing.ts.

import { line } from '@yaks/query'
import { test } from '@yaks/testing'
import { assert, assertEquals, assertRejects } from '@std/assert'
import { edges } from '@yaks/edge'
import { type Bundle, type Comp, graph } from '@yaks/graph'
import { keyEid, keys } from '@yaks/key'
import { storage } from '@yaks/sqlite'
import { mem, spy } from '../sqlite/testing.ts'
import { COMPAT } from './comp.ts'
import {
  commitTrees,
  diffTrees,
  index,
  listFiles,
  listTrees,
  treesRead,
} from './index.ts'
import { DIR, FILE, sorted, treeBody, treeEntries } from './tree.ts'
import { carriedOf } from './import.ts'
import { oid } from './oid.ts'
import type { Obj } from './pack.ts'
import {
  AUTHOR,
  COMMITTER,
  file,
  fixture,
  HELLO,
  HELLO_OID,
  HELLO_OID256,
  LIB_OID,
  LIB_OID256,
  ONE_OID,
  ROOT_OID,
  ROOT_OID256,
  store,
  TWO_OID,
  vocab,
  X,
} from './testing.ts'

let comp = (b: Bundle, name: string): Comp => (b[name] ?? {}) as Comp

let children = async (
  g: ReturnType<typeof fixture>['g'],
  bytes: ReturnType<typeof store>,
  oid: string,
) => {
  let [row] = await g.read(line`.gitobj&?blob&.entity.eid=${oid}`)
  return treeEntries((await bytes.get(String(comp(row, 'blob').sha)))!)
}

// The two files of every fixture, in a store, as a deploy manifest names them.
let deployed = (bytes: Parameters<typeof file>[0]) => ({
  'hello.txt': file(bytes, HELLO),
  'lib/a.txt': file(bytes, X),
})

test('a manifest becomes the trees git would build', async () => {
  let { git, bytes } = fixture()
  let root = await git.files(deployed(bytes))
  assertEquals(root, { oid: ROOT_OID, oid256: ROOT_OID256 })
})

test('an object row is its type, its size and its bytes', async () => {
  let { g, git, bytes } = fixture()
  let sha = deployed(bytes)['hello.txt']
  await git.files(deployed(bytes))
  let [row] = await g.read(line`.gitobj.type=blob&.blob.sha=${sha}`)
  assertEquals(row.entity.eid, HELLO_OID)
  assertEquals(comp(row, 'gitobj'), { type: 'blob', size: 6 })
})

// Index the fixed manifest once; these tests read its stored names and bytes.
let indexed = fixture()
let indexedTree = await indexed.git.files(deployed(indexed.bytes))
let indexedCommit = await indexed.git.commit({
  tree: indexedTree,
  author: AUTHOR,
  committer: COMMITTER,
  message: 'deploy 1',
})

test('the SHA-256 name is a key off the SHA-1 one', async () => {
  let { g } = indexed
  let [key] = await g.read(line`.compat&.key.of=${HELLO_OID}`)
  assertEquals(key.entity.eid, keyEid(COMPAT, HELLO_OID256))
  assertEquals(comp(key, 'key'), { of: HELLO_OID, value: HELLO_OID256 })
})

test('a tree links to each child under the name it holds it by', async () => {
  let { g, git, bytes } = fixture()
  await git.files(deployed(bytes))
  let rows = await children(g, bytes, ROOT_OID)
  assertEquals(
    rows.map((r) => [r.name, r.mode, r.oid]),
    [['hello.txt', FILE, HELLO_OID], ['lib', DIR, LIB_OID]],
  )
})

// The blob is input to the tree; ingest it once before measuring its links.
let duplicate = fixture()
let duplicateSha = file(duplicate.bytes, HELLO)
await duplicate.git.blob(duplicateSha)
let duplicateTree = await duplicate.git.files({
  'a.txt': duplicateSha,
  'b.txt': duplicateSha,
})

test('one blob under two names is two entries', async () => {
  let { g, bytes } = duplicate
  let rows = await children(g, bytes, duplicateTree.oid)
  assertEquals(rows.map((r) => r.name).sort(), ['a.txt', 'b.txt'])
  assertEquals(new Set(rows.map((r) => r.oid)), new Set([HELLO_OID]))
})

test('a manifest written twice reuses the stored Git objects', async () => {
  let { g, git, bytes } = fixture()
  let manifest = deployed(bytes)
  await git.files(manifest)
  let once = (await g.read('.gitobj')).length
  let reads = bytes.reads()
  let graph = {
    read: g.read,
    apply: () => {
      throw new Error('rewrote an immutable object')
    },
  }
  let objects = {
    ...bytes,
    put: () => {
      throw new Error('uploaded an immutable object again')
    },
  }
  for (let buffered of [false, true]) {
    let immutable = index(graph, objects, buffered)
    await immutable.files(manifest)
    await immutable.flush()
  }
  assertEquals((await g.read('.gitobj')).length, once)
  assertEquals(bytes.reads(), reads)
})

test('a repeat manifest reads existing Git names in batches', async () => {
  let { g, git, bytes } = fixture()
  let manifest = Object.fromEntries(
    Array.from({ length: 101 }, (_, i) => [
      `f${i}.txt`,
      file(bytes, String(i)),
    ]),
  )
  let want = await git.files(manifest)
  let reads = 0
  let batched = index({
    read: (query, opts) => {
      reads++
      return g.read(query, opts)
    },
    apply: g.apply,
  }, bytes)
  assertEquals(await batched.files(manifest), want)
  assert(reads < Object.keys(manifest).length)
})

test('a large manifest reuses stored Git blobs under a 100-bind limit', async () => {
  let db = spy(mem(), (_, params) => {
    if (params.length > 100) throw new Error('too many SQL variables')
  })
  let s = storage(db, vocab)
  s.install()
  let g = graph({
    storage: s,
    vocab,
    plugins: [edges(vocab), keys(vocab)],
  })
  let bytes = store()
  let objects = index(g, bytes)
  let manifest = Object.fromEntries(Array.from({ length: 101 }, (_, i) => [
    `file-${i}.txt`,
    file(bytes, String(i)),
  ]))
  let want = await objects.files(manifest)
  let reads = bytes.reads()
  assertEquals(await objects.files(manifest), want)
  assertEquals(bytes.reads(), reads)
})

test('commit roots are resolved in one graph read, without reading tree bodies', async () => {
  let { g, git, bytes } = fixture()
  let tree = await git.files(deployed(bytes))
  let make = (message: string) =>
    git.commit({ tree, author: AUTHOR, committer: COMMITTER, message })
  let one = await make('release'), two = await make('draft')
  let calls = 0
  let reads = bytes.reads()
  let roots = await commitTrees(
    {
      read: (query) => {
        calls++
        return g.read(query)
      },
    },
    bytes,
    [one.oid, two.oid, one.oid],
  )
  assertEquals(roots, new Map([[one.oid, tree.oid], [two.oid, tree.oid]]))
  assertEquals(calls, 1)
  assertEquals(bytes.reads() - reads, 2)
})

test('trees listed together read what they share once', async () => {
  let { g, git, bytes } = fixture()
  let lib = {
    'lib/a.txt': file(bytes, 'x\n'),
    'lib/deep/b.txt': file(bytes, 'b'),
  }
  let manifests = ['one', 'two', 'three'].map((v) => ({
    ...lib,
    'index.html': file(bytes, v),
  }))
  let trees = await Promise.all(
    manifests.map(async (m) => (await git.files(m)).oid),
  )
  let reads = bytes.reads()
  let listed = await listTrees(g, bytes, trees)
  assertEquals(trees.map((t) => listed.get(t)), manifests)
  // Three roots, and the two directories under lib/ they all hold.
  assertEquals(bytes.reads() - reads, 5)
  assertEquals(await listFiles(g, bytes, trees[0]), manifests[0])
})

test('trees compared read only the directories that differ', async () => {
  let { g, git, bytes } = fixture()
  let lib = Object.fromEntries(
    Array.from(
      { length: 5 },
      (_, i) => [`lib/${i}/a.txt`, file(bytes, `${i}`)],
    ),
  )
  let tree = async (m: Record<string, string>) => (await git.files(m)).oid
  let one = await tree({ ...lib, 'index.html': file(bytes, 'one') })
  let two = await tree({
    ...lib,
    'index.html': file(bytes, 'two'),
    'lib/0/b.txt': file(bytes, 'b'),
    'new/c.txt': file(bytes, 'c'),
  })
  let three = await tree({ 'new': file(bytes, 'now a file') })
  let reads = bytes.reads()
  assertEquals(await diffTrees(g, bytes, [[one, two], [two, two]]), [
    {
      added: ['lib/0/b.txt', 'new/c.txt'],
      changed: ['index.html'],
      removed: [],
    },
    { added: [], changed: [], removed: [] },
  ])
  // Both roots, both lib/ and lib/0/, and new/: never lib/1/ to lib/4/.
  assertEquals(bytes.reads() - reads, 7)
  // Trees kept as they are read are read once, compared or listed after.
  let seen = treesRead()
  let [diff, listed] = [
    await diffTrees(g, bytes, [[one, two]], seen),
    await listTrees(g, bytes, [two]),
  ]
  reads = bytes.reads()
  assertEquals(await diffTrees(g, bytes, [[one, two]], seen), diff)
  assertEquals(await listTrees(g, bytes, [two], undefined, seen), listed)
  // Only lib/1/ to lib/4/, which the comparison never needed.
  assertEquals(bytes.reads() - reads, 4)
  let every = [...Object.keys(lib), 'index.html']
  assertEquals(await diffTrees(g, bytes, [[null, one], [two, three]]), [
    { added: every.sort(), changed: [], removed: [] },
    {
      added: ['new'],
      changed: [],
      removed: [...every, 'lib/0/b.txt', 'new/c.txt'].sort(),
    },
  ])
})

test('a tree a push carries lists from the push before it is stored', async () => {
  let { g, git, bytes } = fixture()
  let lib = { 'lib/a.txt': file(bytes, 'x\n') }
  let stored = await git.files(lib)
  let page = new TextEncoder().encode('<h1>new</h1>')
  let pageOid = await oid('blob', page)
  let [libEntry] = await children(g, bytes, stored.oid)
  let root = treeBody(sorted([
    { name: 'index.html', mode: FILE, oid: pageOid },
    { name: 'lib', mode: DIR, oid: libEntry.oid },
  ]))
  let rootOid = await oid('tree', root)
  let carried = carriedOf(
    new Map<string, Obj>([
      [rootOid, { type: 'tree', bytes: root }],
      [pageOid, { type: 'blob', bytes: page }],
    ]),
  )
  let listed = (await listTrees(g, bytes, [rootOid], carried)).get(rootOid)
  assertEquals(listed, {
    ...lib,
    'index.html': [...carried.addresses.values()][0],
  })
})

test('bytes nothing stored are refused by name', async () => {
  let { git } = fixture()
  await assertRejects(
    () => git.files({ 'gone.txt': 'ff'.repeat(32) }),
    Error,
    'no bytes stored under',
  )
})

test('a commit chain is the ids git takes, and a parent walk', async () => {
  let { g, git, bytes } = fixture()
  let tree = await git.files(deployed(bytes))
  let one = await git.commit({
    tree,
    author: AUTHOR,
    committer: COMMITTER,
    message: 'deploy 1',
  })
  assertEquals(one.oid, ONE_OID)
  let immutable = index({
    read: g.read,
    apply: () => {
      throw new Error('rewrote an immutable commit')
    },
  }, bytes)
  assertEquals(
    await immutable.commit({
      tree,
      author: AUTHOR,
      committer: COMMITTER,
      message: 'deploy 1',
    }),
    one,
  )
  let at = { at: 1757000060000 }
  let two = await git.commit({
    tree,
    parents: [one],
    author: { ...AUTHOR, ...at },
    committer: { ...COMMITTER, ...at },
    message: 'deploy 2',
  })
  assertEquals(two.oid, TWO_OID)
  let [edge] = await g.read(line`.parent&.edge.from=${two.oid}`)
  assertEquals(comp(edge, 'edge').to, one.oid)
  assertEquals(comp(edge, 'edge').ord, 0)
})

test('a commit body is in the store, verbatim', async () => {
  let { g, bytes } = indexed
  let one = indexedCommit
  let [row] = await g.read(`.gitobj.type=commit&?blob`)
  let body = await bytes.get(String(comp(row, 'blob').sha))
  assertEquals(row.entity.eid, one.oid)
  assertEquals(comp(row, 'gitobj').size, body!.length)
  assertEquals(
    new TextDecoder().decode(body).split('\n')[0],
    `tree ${ROOT_OID}`,
  )
})

// Build each answer independently of folding, before timing the checks.
let folded = await Promise.all([
  {
    name: 'root and nested edits',
    files: { 'hello.txt': X, 'lib/a.txt': HELLO },
  },
  { name: 'file and directory deletion', files: { 'hello.txt': HELLO } },
  { name: 'file replacing a directory', files: { 'hello.txt': HELLO, lib: X } },
  {
    name: 'nested addition',
    files: { 'hello.txt': HELLO, 'lib/a.txt': X, 'lib/deep/b.txt': HELLO },
  },
].flatMap((edit) =>
  [false, true].map(async (legacy) => {
    let { git, bytes } = fixture()
    let files = deployed(bytes)
    let tree = await git.files(files)
    let next = Object.fromEntries(
      Object.entries(edit.files).map(([p, text]) => [p, file(bytes, text)]),
    )
    let want = await git.files(next)
    if (legacy) {
      bytes.remove(ROOT_OID256)
      bytes.remove(LIB_OID256)
    }
    return { name: edit.name, legacy, git, files, tree, next, want }
  })
))
for (let f of folded) {
  test(`folding ${f.name} preserves both Git formats${f.legacy ? ' from historical trees' : ''}`, async () => {
    assertEquals(
      await f.git.files(f.next, { tree: f.tree, files: f.files }),
      f.want,
    )
  })
}
