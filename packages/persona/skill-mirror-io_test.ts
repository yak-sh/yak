import { test } from '@yaks/testing'
import { assert, assertEquals, assertRejects } from '@std/assert'
import { run } from '@yaks/git/land'
import { prepareTree } from './skill-mirror-io.ts'

// A throwaway repository whose export worktree stands at its first commit,
// holding a generated file that commit ignores.
let repo = async () => {
  let dir = await Deno.realPath(await Deno.makeTempDir({ prefix: 'skills-' }))
  let root = `${dir}/repo`
  let tree = `${dir}/mirror`
  await Deno.mkdir(root)
  let git = async (at: string, args: string[]) => {
    let r = await run(args, at)
    if (!r.ok) throw new Error(r.err || r.out || args.join(' '))
    return r.out
  }
  let write = (at: string, name: string, text: string) =>
    Deno.writeTextFile(`${at}/${name}`, text)
  let commit = async (at: string, name: string, text: string) => {
    await write(at, name, text)
    await git(at, ['add', name])
    await git(at, ['commit', '-q', '-m', name])
    return (await git(at, ['rev-parse', 'HEAD'])).trim()
  }
  await git(root, ['init', '-q', '-b', 'main'])
  await git(root, ['config', 'user.name', 't'])
  await git(root, ['config', 'user.email', 't@t'])
  let head = await commit(root, '.gitignore', 'made.ts\n')
  let prepare = (to: string, at = tree) =>
    prepareTree(root, `${root}/.git`, to, at, git, run)
  await prepare(head)
  await write(tree, 'made.ts', 'made\n')
  // Where the worktree stands: its commit, whether it is clean, its branch.
  let stands = async () => ({
    at: (await git(tree, ['rev-parse', 'HEAD'])).trim(),
    status: await git(tree, ['status', '--porcelain', '-uall']),
    branch: /^refs\/heads\/skills-/.test(
      await git(tree, ['symbolic-ref', 'HEAD']),
    ),
  })
  let kept = async () =>
    (await git(root, [
      'for-each-ref',
      '--format=%(refname:short)',
      'refs/heads/skills-kept-*',
    ])).split('\n').filter(Boolean)
  return {
    root,
    tree,
    head,
    git,
    write,
    commit,
    prepare,
    stands,
    kept,
    [Symbol.asyncDispose]: () => Deno.remove(dir, { recursive: true }),
  }
}

test('a generated file the new head stops ignoring is kept aside, and the export worktree is clean', async () => {
  await using r = await repo()
  let head = await r.commit(r.root, '.gitignore', 'elsewhere.ts\n')
  await r.prepare(head)
  assertEquals(await r.stands(), { at: head, status: '', branch: true })
  let [kept] = await r.kept()
  assertEquals(await r.git(r.root, ['show', `${kept}:made.ts`]), 'made\n')
})

test('a dirty export worktree at the head starts again with its files kept', async () => {
  await using r = await repo()
  await r.write(r.tree, 'left.txt', 'left\n')
  await r.prepare(r.head)
  assertEquals(await r.stands(), { at: r.head, status: '', branch: true })
  let [kept] = await r.kept()
  assertEquals(await r.git(r.root, ['show', `${kept}:left.txt`]), 'left\n')
})

test('a commit that never landed is kept once, however often it is retried', async () => {
  await using r = await repo()
  let head = await r.commit(r.root, 'other.txt', 'other\n')
  for (let _ of [1, 2]) {
    await r.git(r.tree, ['reset', '-q', '--hard', r.head])
    await r.commit(r.tree, 'skill.md', 'proposed\n')
    await r.prepare(head)
    assertEquals(await r.stands(), { at: head, status: '', branch: true })
  }
  let kept = await r.kept()
  assertEquals(kept.length, 1)
  assertEquals(
    await r.git(r.root, ['show', `${kept[0]}:skill.md`]),
    'proposed\n',
  )
})

test('a rebase that stopped on a conflict does not hold the next export', async () => {
  await using r = await repo()
  let mine = await r.commit(r.tree, 'skill.md', 'proposed\n')
  let head = await r.commit(r.root, 'skill.md', 'landed\n')
  assert(!(await run(['rebase', 'main'], r.tree)).ok)
  await r.prepare(head)
  assertEquals(await r.stands(), { at: head, status: '', branch: true })
  assert((await r.git(r.root, ['branch', '--contains', mine])).trim())
})

test('the primary checkout is never the export worktree', async () => {
  await using r = await repo()
  await r.write(r.root, 'edit.txt', 'mine\n')
  await assertRejects(() => r.prepare(r.head, r.root), Error, 'linked worktree')
  assertEquals(await Deno.readTextFile(`${r.root}/edit.txt`), 'mine\n')
})
