// Worktree occupancy compares paths; the scan reads processes through Procs.
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import {
  clearIndexLock,
  createWorktree,
  discover,
  holds,
  inUse,
  processCwds,
  processPaths,
  type Procs,
  reclaim,
  restore,
} from './host.ts'
import { fixture } from './testing.ts'
import type { Comp } from '@yaks/graph'

test('process directories protect a worktree and its descendants', () => {
  for (
    let [cwd, held] of [
      ['/work/tree', true],
      ['/work/tree/subdir', true],
      ['/work/tree-other', false],
      ['/work', false],
    ] as const
  ) assertEquals(inUse('/work/tree', new Set([cwd])), held)
})

let me = Deno.uid()!
let denied = () => Promise.reject(new Deno.errors.PermissionDenied())
let gone = () => Promise.reject(new Deno.errors.NotFound())
let is = <T>(value: T) => Promise.resolve(value)

// Each pid names how procfs answers for it: readable (1, 6), hidden from all
// (2), exited (3), hidden but read by the helper (4), another user's (5).
let procs: Procs = {
  pids: () => is(['1', '2', '3', '4', '5', '6']),
  owner: (pid) => is(pid == '5' ? me + 1 : me),
  cwd: (pid) =>
    pid == '2' || pid == '4'
      ? denied()
      : pid == '3'
      ? gone()
      : is(`/cwd/${pid}`),
  links: () => is(['/open (deleted)', 'pipe:[9]', '']),
  privileged: (pids) => {
    assertEquals(pids.sort(), ['2', '4'])
    return is({ '4': ['/hidden', '/hidden/file'] })
  },
}

test('a process the scan cannot read holds nothing', async () => {
  assertEquals([...await processPaths(procs)].sort(), [
    '/cwd/1',
    '/cwd/6',
    '/hidden',
    '/hidden/file',
    '/open',
  ])
  assertEquals(
    [...await processCwds(procs)].slice(1).sort(),
    ['/cwd/1', '/cwd/6', '/hidden'],
  )
})

test('only an old, empty index lock no process has open is cleared', async () => {
  let dir = await Deno.realPath(await Deno.makeTempDir({ prefix: 'lock-' }))
  let path = `${dir}/index.lock`
  let later = Date.now() + 60_000
  let there = () => Deno.stat(path).then(() => true, () => false)
  let clear = (open: string[] = [], now = later) =>
    clearIndexLock(dir, () => is(new Set(open)), now)
  try {
    assertEquals(await clear(), false)
    await Deno.writeTextFile(path, 'DIRC')
    assertEquals([await clear(), await there()], [false, true])
    await Deno.writeTextFile(path, '')
    assertEquals([await clear([path]), await there()], [false, true])
    assertEquals([await clear([], Date.now()), await there()], [false, true])
    // The scan finds nobody, but a live Git took the lock meanwhile.
    let taken = await clearIndexLock(dir, async () => {
      await Deno.writeTextFile(path, 'DIRC')
      return new Set()
    }, later)
    assertEquals([taken, await there()], [false, true])
    await Deno.writeTextFile(path, '')
    assertEquals([await clear(), await there()], [true, false])
  } finally {
    await Deno.remove(dir, { recursive: true })
  }
})

test('a paused rebase keeps a linked worktree busy', async () => {
  let dir = await Deno.makeTempDir()
  try {
    await Deno.mkdir(`${dir}/work`)
    await Deno.mkdir(`${dir}/gitdir/rebase-merge`, { recursive: true })
    await Deno.writeTextFile(`${dir}/work/.git`, 'gitdir: ../gitdir\n')
    assertEquals(await holds(`${dir}/work`, 'refs/heads/main'), 'busy')
  } finally {
    await Deno.remove(dir, { recursive: true })
  }
})

// A throwaway repository with one commit on main.
let repo = async () => {
  let dir = await Deno.realPath(Deno.makeTempDirSync({ prefix: 'host-' }))
  let run = (...args: string[]) =>
    new Deno.Command('git', { args, cwd: `${dir}/repo` }).output()
  Deno.mkdirSync(`${dir}/repo`)
  await run('init', '-q', '-b', 'main')
  await run(
    '-c',
    'user.name=t',
    '-c',
    'user.email=t@t',
    'commit',
    '-q',
    '--allow-empty',
    '-m',
    'one',
  )
  return {
    dir,
    source: `${dir}/repo`,
    close: () => Deno.removeSync(dir, { recursive: true }),
  }
}

test('a checkout cut while it is taken back grows again once the removal is done', async () => {
  let { dir, source, close } = await repo()
  try {
    let g = fixture().g
    let path = `${dir}/S1`
    let request = { path, branch: 'session-S1', base: 'refs/heads/main' }
    let base = String(
      ((await createWorktree(g, source, request)).checkout as Comp).base,
    )
    // The removal holds the path's lock while it asks whether the checkout
    // is free; the cut starts then, and must wait for it.
    let free!: (yes: boolean) => void
    let held!: () => void
    let holding = new Promise<void>((r) => held = r)
    let removing = reclaim(path, 'refs/heads/main', base, () => {
      held()
      return new Promise((r) => free = r)
    })
    await holding
    let cutting = createWorktree(g, source, request)
    free(true)
    assertEquals(await removing, undefined)
    let tree = await cutting
    assertEquals((tree.workspace as { root: string }).root, path)
    // Taken up again before its removal is asked: it is kept.
    assertEquals(
      await reclaim(
        path,
        'refs/heads/main',
        base,
        () => Promise.resolve(false),
      ),
      'taken',
    )
    assertEquals((await Deno.stat(`${path}/.git`)).isFile, true)
  } finally {
    close()
  }
})

test('a clean checkout only brought forward along main holds nothing', async () => {
  let { dir, source, close } = await repo()
  try {
    let path = `${dir}/S1`
    let tree = await createWorktree(fixture().g, source, {
      path,
      branch: 'session-S1',
      base: 'refs/heads/main',
    })
    let base = String((tree.checkout as Comp).base)
    let run = async (cwd: string, ...args: string[]) => {
      let me = ['-c', 'user.name=t', '-c', 'user.email=t@t']
      let done = await new Deno.Command('git', { args: [...me, ...args], cwd })
        .output()
      assertEquals(done.success, true, new TextDecoder().decode(done.stderr))
    }
    await run(source, 'commit', '-q', '--allow-empty', '-m', 'two')
    await run(path, 'merge', '-q', '--ff-only', 'main')
    // Without the commit it was cut from, nothing says it is not fresh.
    assertEquals(await holds(path, 'refs/heads/main'), 'unlanded')
    assertEquals(await holds(path, 'refs/heads/main', base), undefined)
    // Its own commit is work until main has it.
    await run(path, 'commit', '-q', '--allow-empty', '-m', 'mine')
    assertEquals(await holds(path, 'refs/heads/main', base), 'unlanded')
  } finally {
    close()
  }
})

test('a collected checkout is restored on its branch where it stood, and one standing is left alone', async () => {
  let { dir, source, close } = await repo()
  try {
    let g = fixture().g
    let path = `${dir}/S1`
    let tree = await createWorktree(g, source, {
      path,
      branch: 'session-S1',
      base: 'refs/heads/main',
    })
    let base = String((tree.checkout as Comp).base)
    assertEquals(await reclaim(path, 'refs/heads/main', base), undefined)
    assertEquals(await restore(g, tree), path)
    assertEquals(
      Deno.readTextFileSync(`${source}/.git/worktrees/S1/HEAD`).trim(),
      'ref: refs/heads/session-S1',
    )
    Deno.writeTextFileSync(`${path}/work`, 'mine')
    await restore(g, tree)
    assertEquals(Deno.readTextFileSync(`${path}/work`), 'mine')
  } finally {
    close()
  }
})

test('a checkout whose removal was killed partway grows again', async () => {
  let { dir, source, close } = await repo()
  try {
    let g = fixture().g
    let path = `${dir}/S1`
    let request = { path, branch: 'session-S1', base: 'refs/heads/main' }
    await createWorktree(g, source, request)
    // `git worktree remove` empties the directory before it drops Git's
    // registration; killed between, a file and the registration are left.
    Deno.removeSync(`${path}/.git`)
    Deno.writeTextFileSync(`${path}/left`, 'x')
    let tree = await createWorktree(g, source, request)
    assertEquals((tree.workspace as { root: string }).root, path)
    assertEquals((await Deno.stat(`${path}/.git`)).isFile, true)
    assertEquals(Deno.readDirSync(path).some((e) => e.name == 'left'), false)
  } finally {
    close()
  }
})

test('an idle dirty worktree releases ignored dependencies and scratch', async () => {
  let { dir, source, close } = await repo()
  try {
    let path = `${dir}/S1`
    await createWorktree(fixture().g, source, {
      path,
      branch: 'session-S1',
      base: 'refs/heads/main',
    })
    Deno.writeTextFileSync(
      `${path}/.gitignore`,
      'node_modules/\n.scratch/\n.cache/\n',
    )
    for (let name of ['node_modules', '.scratch', '.cache']) {
      Deno.mkdirSync(`${path}/${name}`)
      Deno.writeTextFileSync(`${path}/${name}/cache`, 'reproducible')
    }
    Deno.writeTextFileSync(`${path}/draft`, 'keep me')
    assertEquals(
      await reclaim(path, undefined, undefined, () => Promise.resolve(false)),
      'taken',
    )
    assertEquals(
      Deno.readTextFileSync(`${path}/node_modules/cache`),
      'reproducible',
    )
    assertEquals(await reclaim(path), 'dirty')
    assertEquals(Deno.readTextFileSync(`${path}/draft`), 'keep me')
    let names = Deno.readDirSync(path).map((e) => e.name).toArray()
    assertEquals(names.sort(), ['.git', '.gitignore', 'draft'])
  } finally {
    close()
  }
})

test("a checkout discovered without refs records itself and leaves the repository's refs", async () => {
  let { source, close } = await repo()
  try {
    let g = fixture().g
    await discover(g, source)
    let refs = () => g.rows('.ref.present=true .fields=ref.name,ref.oid')
    let before = await refs()
    await new Deno.Command('git', {
      args: ['branch', 'other'],
      cwd: source,
    }).output()
    let tree = await discover(g, source, { refs: false })
    assertEquals((tree.workspace as Comp).root, source)
    assertEquals(await refs(), before)
    await discover(g, source)
    assertEquals((await refs()).length, before.length + 1)
  } finally {
    close()
  }
})
