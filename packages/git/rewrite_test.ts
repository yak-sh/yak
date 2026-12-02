import { assert, assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import { listFiles, names } from './index.ts'
import { objects } from './objects.ts'
import type { Oids } from './oid.ts'
import { rewriteDirectory, rewrites, type Snapshot } from './rewrite.ts'
import { AUTHOR, COMMITTER, file, fixture } from './testing.ts'

let { g, git, bytes } = fixture()
let kept = file(bytes, 'surviving source\n')
let local = file(bytes, 'only on the merged branch\n')
let add = async (
  files: Record<string, string>,
  parents: Oids[],
  message: string,
) =>
  git.commit({
    tree: await git.files(files),
    parents,
    author: AUTHOR,
    committer: COMMITTER,
    message,
  })
let base = await add({ 'README.md': kept }, [], 'Base')
let side = await add({ 'apps/erased/data.txt': local }, [base], 'Side')
let tip = await add(
  { 'README.md': kept },
  [base, side],
  'Merge\n\nWith a note.',
)

let remove = ({ entries }: Snapshot) =>
  new Set(entries.filter((e) => e.name == 'erased').map((e) => e.name))

test('a rewrite keeps unaffected commits and filters every merge parent', async () => {
  let repo = { objects: g, bytes }
  let rewritten = await rewriteDirectory(repo, tip.oid, 'apps', remove)
  assertEquals(await rewriteDirectory(repo, tip.oid, 'apps', remove), rewritten)
  assertEquals(await rewriteDirectory(repo, rewritten.tip, 'apps', remove), {
    tip: rewritten.tip,
    rewritten: [],
  })
  let [branch, merge] = rewritten.rewritten
  assertEquals(branch.parents, [base.oid])
  assertEquals(merge.parents, [base.oid, branch.oid])
  assertEquals(merge.message, 'Merge\n\nWith a note.\n')
  assertEquals(await listFiles(g, bytes, branch.tree), {})
  assertEquals(await listFiles(g, bytes, merge.tree), { 'README.md': kept })
  let reachable = new Set(await objects(g, bytes).reach([rewritten.tip]))
  assert(reachable.has(base.oid))
  assert(!reachable.has(side.oid))
  assert(!reachable.has((await git.blob(local)).oid))
})

test('a rewrite given what an earlier one did reads only what landed since', async () => {
  let reads = 0
  let get = bytes.get.bind(bytes)
  let repo = {
    objects: g,
    bytes: {
      ...bytes,
      get: (...args: Parameters<typeof get>) => (reads++, get(...args)),
    },
  }
  let memo = rewrites()
  let first = await rewriteDirectory(repo, tip.oid, 'apps', remove, memo)
  // A push onto the tip the rewrite read, and one onto the tip it left.
  for (let at of [tip.oid, first.tip]) {
    let parent = { oid: at, oid256: (await names(g, [at])).get(at)! }
    let later = await add(
      { 'README.md': kept, [`apps/erased/${at}`]: local },
      [parent],
      'Later',
    )
    let read = async (given = rewrites()) => {
      reads = 0
      let done = await rewriteDirectory(repo, later.oid, 'apps', remove, given)
      return { done, reads }
    }
    let again = await read(memo)
    let whole = await read()
    assertEquals(again.done, whole.done)
    // The new commit, its root tree and its apps/ tree, where a whole
    // rewrite reads the history again.
    assertEquals(again.reads, 3)
    assert(whole.reads > again.reads)
  }
})
