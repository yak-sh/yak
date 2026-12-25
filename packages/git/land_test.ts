// Landing's decisions through its Git boundary, without a process or repository.
import type { Observation } from '@yaks/outside'
import { test } from '@yaks/testing'
import { assert, assertEquals, assertRejects } from '@std/assert'
import { land, LandError, type Ran, reverts, type Run } from './land.ts'

let workPush = `push --quiet origin ${'a'.repeat(40)}:refs/heads/main`
let mainPush = `push --quiet origin ${'b'.repeat(40)}:refs/heads/main`

type Answer = Partial<Ran>
// A command answered with a list answers each run with the next, the last
// for good.
let fixture = (answers: Record<string, Answer | Answer[]> = {}) => {
  let calls: { args: string[]; cwd: string }[] = []
  let said: string[] = []
  let formats: { files: string[]; cwd: string }[] = []
  let locks: string[] = []
  let reports: { error: string; tags?: Record<string, string> }[] = []
  let observed: Observation[] = []
  let values: Record<string, Answer | Answer[]> = {
    'rev-parse --show-toplevel': { out: '/work' },
    'symbolic-ref -q --short HEAD': { out: 'work' },
    'worktree list --porcelain': {
      out:
        'worktree /repo\nbranch refs/heads/main\n\nworktree /work\nbranch refs/heads/work\n',
    },
    'rev-parse --path-format=absolute --git-common-dir': { out: '/repo/.git' },
    'rev-parse HEAD': { out: 'sha' },
    'rev-parse --verify work^{commit}': { out: 'a'.repeat(40) },
    'rev-parse --verify main^{commit}': { out: 'b'.repeat(40) },
    [`rev-parse --verify ${'a'.repeat(40)}^{commit}`]: { out: 'a'.repeat(40) },
    'rev-parse --abbrev-ref main@{u}': { out: 'origin/main' },
    ...answers,
  }
  let run: Run = (args, cwd) => {
    calls.push({ args, cwd })
    let given = values[args.join(' ')] ?? {}
    let value = Array.isArray(given)
      ? given.length > 1 ? given.shift()! : given[0]
      : given
    let code = value.code ?? 0
    return Promise.resolve({ out: '', err: '', ...value, code, ok: code == 0 })
  }
  let ran = (answer: Answer): Promise<Ran> => {
    let code = answer.code ?? 0
    return Promise.resolve({ out: '', err: '', ...answer, code, ok: code == 0 })
  }
  let invoke = (
    allow?: string[],
    formatted: Answer = {},
    locked: Answer = {},
    writer?: string,
    formatCommit?: string,
    strictPush?: boolean,
    expectHead?: string,
    branch?: string,
    observe = false,
  ) =>
    land({
      cwd: '/work',
      branch,
      run,
      format: (files, cwd) => {
        formats.push({ files, cwd })
        return ran(formatted)
      },
      lock: (cwd) => {
        locks.push(cwd)
        return ran(locked)
      },
      allow,
      writer,
      formatCommit,
      strictPush,
      expectHead,
      // The lock shows in the calls, where it falls among the git commands.
      hold: (gitdir) => {
        calls.push({ args: ['hold'], cwd: gitdir })
        return Promise.resolve(() => {
          calls.push({ args: ['release'], cwd: gitdir })
        })
      },
      write: (text) => said.push(text),
      report: (error, context) =>
        reports.push({ error: String(error), tags: context?.tags }),
      observe: observe ? (event) => void observed.push(event) : undefined,
    })
  return {
    invoke,
    calls,
    formats,
    locks,
    said,
    reports,
    observed,
    commands: () => calls.map((c) => c.args.join(' ')),
  }
}

let sharedStatus = 'status --porcelain=v1 -z --untracked-files=all --no-renames'
let stash = (target: string, paths: string[] = []) =>
  [
    '--literal-pathspecs stash push --include-untracked -m',
    `yak land: shared checkout edits before ${target}`,
    ...paths.length ? ['--', ...paths] : [],
  ].join(' ')

test('land identifies the writer and files when its worktree is dirty', async () => {
  let f = fixture({
    'status --porcelain=v1 --untracked-files=all': {
      out: ' M apps/sound/index.css\n?? apps/sound/lib/pitch.js\n',
    },
  })
  let error = await assertRejects(
    () => f.invoke(undefined, {}, {}, 'deploy catch-up for jeff/sound'),
    LandError,
  )
  for (
    let detail of [
      'apps/sound/index.css',
      'apps/sound/lib/pitch.js',
      'branch: work',
      'checkout: /work',
      'writer: deploy catch-up for jeff/sound',
    ]
  ) assert(error.message.includes(detail))
  assertEquals(f.formats, [])
})

test('land publishes the branch and fast-forwards the base while preserving its worktree', async () => {
  let f = fixture()
  assertEquals(await f.invoke(), { landed: 'sha', root: '/repo', commits: [] })
  assert(
    f.calls.some((c) =>
      c.cwd == '/repo' && c.args.join(' ') == 'merge --ff-only work'
    ),
  )
  assert(f.commands().includes('worktree unlock /work'))
  assert(f.commands().includes(workPush))
  assert(!f.calls.some((c) => c.args.includes('remove')))
})

test('land writes the shared checkout only while it holds its lock', async () => {
  let f = fixture()
  await f.invoke()
  let at = f.commands()
  let held = at.slice(at.indexOf('hold'), at.indexOf('release') + 1)
  assertEquals(held, [
    'hold',
    'merge-base --is-ancestor main work',
    'update-index -q --refresh',
    'read-tree -n -m -u HEAD work',
    'log --format=%H%x00%B%x01 HEAD..work',
    'rev-parse --verify work^{commit}',
    workPush,
    'merge --ff-only work',
    'rev-parse HEAD',
    'release',
  ])
  assertEquals(f.calls.find((c) => c.args[0] == 'hold')?.cwd, '/repo/.git')
})

test('land releases the lock when Git cannot prepare the shared checkout', async () => {
  let f = fixture({ 'read-tree -n -m -u HEAD work': { code: 1 } })
  let error = await assertRejects(
    () => f.invoke(),
    Error,
    'prepare shared checkout',
  )
  assertEquals(error.name, 'Error')
  assert(!f.commands().includes(workPush))
  assertEquals(f.commands().filter((c) => c == 'release').length, 1)
})

test('land saves blocking staged and untracked edits and leaves unrelated paths in place', async () => {
  let check = 'read-tree -n -m -u HEAD work'
  let save = stash('work', ['deno.lock', 'assets'])
  let f = fixture({
    [check]: [{ code: 128 }, {}],
    'diff --name-only -z --no-renames HEAD work': {
      out: 'deno.lock\0assets/icon.svg\0',
    },
    [sharedStatus]: { out: 'MM deno.lock\0?? assets\0 M other\0' },
    [save]: { out: 'Saved working directory and index state' },
  })
  assertEquals(await f.invoke(), { landed: 'sha', root: '/repo', commits: [] })
  let at = f.commands()
  assertEquals(at.filter((command) => command.includes('stash push')), [save])
  assert(at.indexOf(check) < at.indexOf(save))
  assert(at.indexOf(save) < at.lastIndexOf(check))
  assert(
    at.lastIndexOf(check) <
      at.indexOf(workPush),
  )
  assert(f.said.includes('Saved working directory and index state'))
})

for (
  let [name, answers, message] of [
    ['outside Git', {
      'rev-parse --show-toplevel': { code: -1, err: 'spawn failed' },
    }, 'find worktree'],
    [
      'a detached worktree',
      { 'symbolic-ref -q --short HEAD': { code: 1 } },
      'worktree is detached',
    ],
    [
      'the shared checkout',
      { 'rev-parse --show-toplevel': { out: '/repo' } },
      'not the shared checkout',
    ],
    ['a detached base', {
      'worktree list --porcelain': { out: 'worktree /repo\n' },
    }, 'shared checkout is detached'],
    ['a branch on the base', {
      'symbolic-ref -q --short HEAD': { out: 'main' },
    }, 'base branch'],
    ['uncommitted work', {
      'status --porcelain=v1 --untracked-files=all': { out: '?? scratch.txt' },
    }, 'worktree is dirty'],
  ] as [string, Record<string, Answer>, string][]
) {
  test(`land refuses ${name} before merging`, async () => {
    let f = fixture(answers)
    await assertRejects(f.invoke, LandError, message)
    assert(!f.calls.some((c) => c.args[0] == 'merge'))
  })
}

for (
  let command of [
    'symbolic-ref -q --short HEAD',
    'worktree list --porcelain',
    'merge-base --is-ancestor main work',
    'merge --ff-only work',
  ]
) {
  test(`an unexpected ${command.split(' ')[0]} failure is a fault`, async () => {
    let f = fixture({ [command]: { code: 128, err: 'fatal: broke' } })
    let error = await assertRejects(f.invoke, Error, 'failed with exit 128')
    assertEquals(error.name, 'Error')
  })
}

let apart = {
  'log --cherry-pick --right-only --format= --name-only --no-renames main...work':
    { out: 'mine.txt\n' },
  'diff --name-only --no-renames work...main': { out: 'rival.txt\n' },
  'diff --stat work...main': { out: ' rival.txt | 1 +\n' },
}
let landed = { landed: 'sha', root: '/repo', commits: [] }

test('a moved base that changed other files rebases and lands in one call', async () => {
  let f = fixture({
    ...apart,
    'merge-base --is-ancestor main work': [{ code: 1 }, {}],
  })
  assertEquals(await f.invoke(), landed)
  let at = f.commands()
  assert(at.indexOf('rebase main') < at.indexOf('merge --ff-only work'))
  assert(f.said.join('\n').includes(' rival.txt | 1 +'))
})

test('a moved base that changed a file the branch changes rebases and returns, naming it', async () => {
  let f = fixture({
    ...apart,
    'diff --name-only --no-renames work...main': {
      out: 'rival.txt\nmine.txt\n',
    },
    'merge-base --is-ancestor main work': [{ code: 1 }, {}],
  })
  assertEquals(await f.invoke(), { diverged: true, conflict: false })
  assert(f.commands().includes('rebase main'))
  assert(f.said.join('\n').includes('also changed mine.txt.'))
  assert(!f.calls.some((c) => ['merge', 'push'].includes(c.args[0])))
})

for (let shared of ['packages/a/package.json', 'pnpm-lock.yaml']) {
  test(`a moved base that also changed ${shared} resolves the lockfile and lands in one call`, async () => {
    let f = fixture({
      ...apart,
      'log --cherry-pick --right-only --format= --name-only --no-renames main...work':
        { out: `${shared}\n` },
      'diff --name-only --no-renames work...main': { out: `${shared}\n` },
      'diff --raw -z --no-renames --diff-filter=ACDMT main...HEAD': {
        out: `:100644 100644 old new M\0${shared}\0`,
      },
      'ls-files -- pnpm-lock.yaml': { out: 'pnpm-lock.yaml\n' },
      'merge-base --is-ancestor main work': [{ code: 1 }, {}],
    })
    assertEquals(await f.invoke(), landed)
    assert(f.commands().includes('rebase main'))
    assertEquals(f.locks, ['/work'])
  })
}

test('a conflicting rebase returns its conflict without merging', async () => {
  let f = fixture({
    ...apart,
    'merge-base --is-ancestor main work': { code: 1 },
    'rebase main': { code: 1, err: 'CONFLICT in rival.txt' },
  })
  assertEquals(await f.invoke(), { diverged: true, conflict: true })
  assert(f.said.join('\n').includes('CONFLICT in rival.txt'))
  assert(!f.calls.some((c) => ['merge', 'push'].includes(c.args[0])))
})

test('a base that never stops moving returns unmerged', async () => {
  let f = fixture({
    ...apart,
    'merge-base --is-ancestor main work': { code: 1 },
  })
  assertEquals(await f.invoke(), { diverged: true, conflict: false })
  assert(!f.calls.some((c) => ['merge', 'push'].includes(c.args[0])))
})

test('a rival landing after the ancestry read causes a rebase, then lands', async () => {
  let f = fixture({
    ...apart,
    // Read before the landing, under its lock, and after the refused merge.
    'merge-base --is-ancestor main work': [{}, {}, { code: 1 }, {}],
    'merge --ff-only work': [{ code: 1 }, {}],
  })
  assertEquals(await f.invoke(), landed)
  assert(f.commands().includes('rebase main'))
})

test('a touched but unchanged shared file can land after the safety read', async () => {
  let f = fixture({ 'update-index -q --refresh': { code: 1 } })
  assertEquals(await f.invoke(), { landed: 'sha', root: '/repo', commits: [] })
})

test('a base without an upstream lands without a push', async () => {
  let f = fixture({ 'rev-parse --abbrev-ref main@{u}': { code: 1 } })
  assertEquals(await f.invoke(), { landed: 'sha', root: '/repo', commits: [] })
  assert(!f.calls.some((c) => c.args[0] == 'push'))
})

let refused = 'remote: fatal error in commit_refs\nerror: failed to push'
let refusal = (answers: Record<string, Answer | Answer[]> = {}) =>
  fixture({
    [workPush]: { code: 1, err: refused },
    'rev-parse --verify FETCH_HEAD^{commit}': { out: 'up\n' },
    ...answers,
  })

for (
  let [why, answers] of [
    ['an unreachable remote', { 'fetch --quiet origin main': { code: 128 } }],
    ['a remote that refuses for its own reasons', {}],
  ] as [string, Record<string, Answer>][]
) {
  test(`a push refused by ${why} lands locally and reports it once`, async () => {
    let f = refusal(answers)
    assertEquals(await f.invoke(), {
      landed: 'sha',
      root: '/repo',
      commits: [],
    })
    assertEquals(f.calls.filter((c) => c.args[0] == 'push').length, 1)
    assert(f.said.join('\n').includes('landed locally, publish separately'))
    assertEquals(f.reports, [{
      error:
        `Error: land: publish to origin/main failed with exit 1:\n${refused}`,
      tags: { step: 'land: publish', remote: 'origin' },
    }])
  })
}

let expected = 'a'.repeat(40)
let move = 'b'.repeat(40)
let head = 'rev-parse --verify refs/heads/work'
let exact = (answers: Record<string, Answer | Answer[]> = {}) => {
  let f = fixture({
    [head]: { out: expected },
    'rev-parse HEAD': { out: expected },
    ...answers,
  })
  return {
    ...f,
    land: () =>
      f.invoke(undefined, {}, {}, undefined, undefined, undefined, expected),
  }
}

for (
  let [when, answers] of [
    ['before landing', { [head]: { out: move } }],
    ['while acquiring the lock', {
      [head]: [{ out: expected }, { out: move }],
    }],
  ] as [string, Record<string, Answer | Answer[]>][]
) {
  test(`an exact landing refuses a different branch head ${when}`, async () => {
    let f = exact(answers)
    await assertRejects(f.land, LandError, `expected ${expected}`)
    assert(
      !f.calls.some((c) => ['push', 'merge', 'rebase'].includes(c.args[0])),
    )
  })
}

test('an exact landing pushes and merges the SHA, without rewriting it', async () => {
  let f = exact({
    'diff --raw -z --no-renames --diff-filter=ACDMT main...HEAD': {
      out: ':100644 100644 before after M\0deno.json\0',
    },
  })
  assertEquals(await f.land(), { ...landed, landed: expected })
  assert(
    f.commands().includes(`push --quiet origin ${expected}:refs/heads/main`),
  )
  assert(f.commands().includes(`merge --ff-only ${expected}`))
  assertEquals(f.formats, [])
  assertEquals(f.locks, [])
})

test('an exact landing refuses when fast-forward would require rebasing', async () => {
  let f = exact({ [`merge-base --is-ancestor main ${expected}`]: { code: 1 } })
  await assertRejects(f.land, LandError, 'rebase would change exact commit')
  assert(!f.calls.some((c) => ['push', 'merge', 'rebase'].includes(c.args[0])))
})

test('an exact landing refuses when there is no upstream to push to', async () => {
  let f = exact({ 'rev-parse --abbrev-ref main@{u}': { code: 128 } })
  await assertRejects(f.land, LandError, 'no resolvable upstream')
  assert(!f.calls.some((c) => ['push', 'merge', 'rebase'].includes(c.args[0])))
})

// A branch another machine pushed, landed from the shared checkout.
let arrival = '+refs/heads/far:refs/remotes/origin/far'
let publishing = `push --quiet origin ${expected}:refs/heads/main`
let far = (answers: Record<string, Answer | Answer[]> = {}) => {
  let f = fixture({
    'rev-parse --show-toplevel': { out: '/repo' },
    'symbolic-ref -q --short HEAD': { out: 'main' },
    'status --porcelain=v1 --untracked-files=all': { out: ' M other.ts\n' },
    'rev-parse --verify refs/remotes/origin/far^{commit}': { out: expected },
    'rev-parse HEAD': { out: expected },
    ...answers,
  })
  let land = (branch = 'far', head?: string) =>
    f.invoke(undefined, {}, {}, undefined, undefined, undefined, head, branch)
  return { ...f, land }
}
let merges = (f: { commands: () => string[] }) =>
  f.commands().filter((c) => /^(merge|rebase) /.test(c))

test('a pushed branch lands from the shared checkout, as pushed', async () => {
  let f = far()
  assertEquals(await f.land(), { ...landed, landed: expected })
  let at = f.commands()
  assert(at.indexOf(`fetch --quiet origin ${arrival}`) < at.indexOf('hold'))
  assert(at.indexOf(publishing) < at.indexOf(`merge --ff-only ${expected}`))
  assertEquals(merges(f), [`merge --ff-only ${expected}`])
  assertEquals(f.formats, [])
})

test('a pushed branch is refused when the base moved, after publishing the base', async () => {
  let f = far({ [`merge-base --is-ancestor main ${expected}`]: { code: 1 } })
  await assertRejects(f.land, LandError, 'Rebase far onto origin/main')
  assert(f.commands().includes(mainPush))
  assert(!f.commands().includes(publishing))
  assertEquals(merges(f), [])
})

test('a pushed branch is refused when the upstream moved, and the base catches up', async () => {
  let f = far({
    [publishing]: { code: 1, err: ' ! [rejected] (fetch first)' },
    'rev-parse --verify FETCH_HEAD^{commit}': { out: 'up\n' },
    [`merge-base --is-ancestor up ${expected}`]: { code: 1 },
  })
  await assertRejects(f.land, LandError, 'Rebase far onto origin/main')
  assertEquals(merges(f), ['merge --ff-only up'])
})

test('a branch the remote does not have is refused', async () => {
  let err = "fatal: couldn't find remote ref refs/heads/far"
  let f = far({ [`fetch --quiet origin ${arrival}`]: { code: 128, err } })
  await assertRejects(f.land, LandError, err)
  assertEquals(merges(f), [])
})

test('a pushed branch at another commit than the one expected is refused', async () => {
  let f = far()
  await assertRejects(() => f.land('far', move), LandError, `expected ${move}`)
  assertEquals(merges(f), [])
})

test('the base branch does not land onto itself', async () => {
  await assertRejects(() => far().land('main'), LandError, 'is the base branch')
})

test('a strict push requires an upstream', async () => {
  let f = fixture({ 'rev-parse --abbrev-ref main@{u}': { code: 128 } })
  await assertRejects(
    () => f.invoke(undefined, {}, {}, undefined, undefined, true),
    LandError,
    'no resolvable upstream',
  )
  assert(!f.calls.some((c) => ['push', 'merge'].includes(c.args[0])))
})

test('an exact landing refuses when its push fails', async () => {
  let f = exact({
    [`push --quiet origin ${expected}:refs/heads/main`]: {
      code: 1,
      err: refused,
    },
    'fetch --quiet origin main': { code: 128 },
  })
  await assertRejects(f.land, LandError, refused)
  assert(!f.calls.some((c) => ['merge', 'rebase'].includes(c.args[0])))
})

test('a strict push failure leaves the base unmerged', async () => {
  let f = refusal({ 'fetch --quiet origin main': { code: 128 } })
  await assertRejects(
    () => f.invoke(undefined, {}, {}, undefined, undefined, true),
    LandError,
    refused,
  )
  assert(!f.calls.some((c) => c.args[0] == 'merge'))
  assertEquals(f.commands().filter((c) => c == 'release').length, 1)
})

test('a push the remote declines lands nothing and refuses the caller with its words', async () => {
  let declined = 'remote: - Push cannot contain secrets\n' +
    ' ! [remote rejected] work -> main (push declined due to repository rule violations)'
  let f = refusal({
    [workPush]: { code: 1, err: declined },
  })
  await assertRejects(f.invoke, LandError, 'Push cannot contain secrets')
  assertEquals(pushes(f), 1)
  assert(!f.calls.some((c) => c.args[0] == 'merge'))
  assertEquals(f.commands().filter((c) => c == 'release').length, 1)
  assertEquals(f.reports, [])
})

// The upstream moved once: the first push is refused, and the rebased branch
// contains what the fetch found.
let upstreamMoved = () => ({
  [workPush]: [{
    code: 1,
    err: ' ! [rejected] work -> main (fetch first)',
  }, {}],
  'merge-base --is-ancestor up work': [{ code: 1 }, {}],
})

test('a push refused because the upstream moved brings the base up to it, rebases and lands', async () => {
  let f = refusal(upstreamMoved())
  assertEquals(await f.invoke(), landed)
  let at = f.commands()
  assert(at.indexOf('merge --ff-only up') < at.indexOf('release'))
  assert(at.indexOf('rebase main') > at.indexOf('release'))
  assert(at.indexOf('merge --ff-only work') > at.indexOf('rebase main'))
  assertEquals(pushes(f), 2)
  assertEquals(f.reports, [])
})

let split = (answers: Record<string, Answer | Answer[]> = {}) =>
  refusal({
    ...upstreamMoved(),
    'merge-base --is-ancestor main up': { code: 1 },
    ...answers,
  })

let replay = '-c rebase.autoStash=false rebase --no-update-refs up'

test('unpublished base commits follow the moved upstream under the lock before the branch rebases and lands', async () => {
  let f = split()
  assertEquals(await f.invoke(), landed)
  let at = f.commands()
  assert(at.indexOf('hold') < at.indexOf(replay))
  assert(at.indexOf(replay) < at.indexOf('release'))
  assert(at.indexOf('release') < at.indexOf('rebase main'))
  assert(f.calls.some((c) => c.cwd == '/repo' && c.args.join(' ') == replay))
  assert(at.indexOf('rebase main') < at.indexOf('merge --ff-only work'))
  assertEquals(f.reports, [])
})

test('a conflicting base replay restores the shared checkout before releasing its lock', async () => {
  let f = split({ [replay]: { code: 1, err: 'CONFLICT in base.txt' } })
  await assertRejects(f.invoke, LandError, 'CONFLICT in base.txt')
  let at = f.commands()
  assert(at.indexOf(replay) < at.indexOf('rebase --abort'))
  assert(at.indexOf('rebase --abort') < at.indexOf('release'))
  assert(!at.includes('rebase main'))
  assert(!at.includes('merge --ff-only work'))
  assertEquals(f.commands().filter((c) => c == 'release').length, 1)
})

test('a failed restoration of the shared checkout is a fault with both Git errors', async () => {
  let f = split({
    [replay]: { code: 1, err: 'CONFLICT in base.txt' },
    'rebase --abort': { code: 128, err: 'cannot restore base.txt' },
  })
  let error = await assertRejects(f.invoke, Error, 'cannot restore base.txt')
  assertEquals(error.name, 'Error')
  assert(error.message.includes('CONFLICT in base.txt'))
  assertEquals(f.commands().filter((c) => c == 'release').length, 1)
})

test('catching up saves edits before replaying unpublished base commits', async () => {
  let f = split({
    [sharedStatus]: { out: ' M base.txt\0' },
  })
  assertEquals(await f.invoke(), landed)
  let at = f.commands()
  assert(at.indexOf('hold') < at.indexOf(stash('up')))
  assert(at.indexOf(stash('up')) < at.indexOf(replay))
  assert(at.indexOf(replay) < at.indexOf('release'))
})

let failed = 'remote: Internal Server Error\n' +
  ' ! [remote rejected] work -> main (Internal Server Error)'
let pushes = (f: ReturnType<typeof fixture>) =>
  f.calls.filter((c) => c.args[0] == 'push').length

let pushURL = 'ssh://git@push.test/repo'
let pushURLQuery = 'remote get-url --push --all origin'
let readPushed = `ls-remote --refs -- ${pushURL} refs/heads/main`

for (
  let answer of [
    { out: `${move}\trefs/heads/main\n` },
    { code: 128, err: 'fatal: the remote end hung up unexpectedly' },
  ]
) {
  test(`an ambiguous push is not resent when the push ref ${answer.code ? 'cannot be read' : 'points elsewhere'}`, async () => {
    let f = exact({
      [publishing]: { code: 1, err: failed },
      [pushURLQuery]: { out: pushURL },
      [readPushed]: answer,
    })
    await assertRejects(f.land, LandError, 'nothing landed')
    assertEquals(pushes(f), 1)
    assert(f.commands().includes(readPushed))
    assertEquals(merges(f), [])
  })
}

test('a push with a lost reply lands when the exact push ref confirms the commit', async () => {
  let f = exact({
    [publishing]: { code: 1, err: 'error: RPC failed; HTTP 502' },
    [pushURLQuery]: { out: pushURL },
    [readPushed]: { out: `${expected}\trefs/heads/main\n` },
  })
  assertEquals(await f.land(), { ...landed, landed: expected })
  assertEquals(pushes(f), 1)
  assert(f.commands().includes(readPushed))
})

test('a counted push failure lands locally without reporting the same attempt again', async () => {
  let f = refusal({
    [workPush]: { code: 1, err: failed },
  })
  assertEquals(
    await f.invoke(
      undefined,
      {},
      {},
      undefined,
      undefined,
      false,
      undefined,
      undefined,
      true,
    ),
    landed,
  )
  assertEquals(pushes(f), 1)
  assertEquals(f.observed.map((e) => [e.operation, e.kind]), [[
    'push',
    'attempt-failed',
  ]])
  assertEquals(f.reports, [])
})

test('a push that goes through reports nothing', async () => {
  let f = fixture()
  await f.invoke()
  assertEquals(f.reports, [])
})

let rewound = {
  'diff --numstat --no-renames main...HEAD': { out: '1\t1\tbase.txt\n' },
  'log --format= --name-only --no-renames main..HEAD': { out: 'base.txt\n' },
  'log -200 --format= --raw --no-abbrev --no-renames main': {
    out: ':100644 100644 before old M\tbase.txt\n',
  },
  'ls-tree -r HEAD': { out: '100644 blob old\tbase.txt\n' },
}

test('a rewound rebase is refused before merging', async () => {
  let f = fixture(rewound)
  await assertRejects(f.invoke, LandError, '--allow-revert=base.txt')
  assert(!f.calls.some((c) => c.args[0] == 'merge'))
})

test('an allowed rewind lands with its warning', async () => {
  let f = fixture(rewound)
  assertEquals(await f.invoke(['base.txt']), {
    landed: 'sha',
    root: '/repo',
    commits: [],
  })
  assert(f.said.join('\n').includes('--allow-revert'))
})

let asking = (r: {
  changed: (string | [string, number | '-'])[]
  touched: string[]
  past: [string, string][]
  head: [string, string][]
}) =>
(args: string[]) => {
  let said = args.join(' ')
  let out = (ls: string[]) => Promise.resolve(ls.map((l) => `${l}\n`).join(''))
  if (said.startsWith('diff --numstat')) {
    return out(r.changed.map((c) => {
      let [file, added] = typeof c == 'string' ? [c, 1] : c
      return `${added}\t${added == '-' ? '-' : 1}\t${file}`
    }))
  }
  if (said.startsWith('log --format= --name-only')) return out(r.touched)
  if (said.includes('--raw')) {
    let nil = '0'.repeat(40)
    return out(r.past.map(([f, b]) => `:100644 100644 ${nil} ${b} M\t${f}`))
  }
  if (said.startsWith('ls-tree')) {
    return out(r.head.map(([f, b]) => `100644 blob ${b}\t${f}`))
  }
  throw new Error(`the guard asked something unexpected: ${said}`)
}

test('a clean rebase reverts nothing', async () => {
  let found = await reverts(
    asking({
      changed: ['a.ts'],
      touched: ['a.ts'],
      past: [['a.ts', 'old']],
      head: [['a.ts', 'new']],
    }),
    'main',
  )
  assertEquals(found, [])
})

test("a file no branch commit touches is the rebase's own doing", async () => {
  let found = await reverts(
    asking({
      changed: ['a.ts', 'merged.ts'],
      touched: ['a.ts'],
      past: [['a.ts', 'old']],
      head: [['a.ts', 'new'], ['merged.ts', 'x']],
    }),
    'main',
  )
  assertEquals(found, [{ file: 'merged.ts', rewound: false }])
})

test('a blob the base already moved past is a rewind', async () => {
  let found = await reverts(
    asking({
      changed: ['a.ts'],
      touched: ['a.ts'],
      past: [['a.ts', 'one'], ['a.ts', 'two']],
      head: [['a.ts', 'one']],
    }),
    'main',
  )
  assertEquals(found, [{ file: 'a.ts', rewound: true }])
})

// A file written before the walk's depth and changed within it names its old
// content only as the blob that change replaced.
test('a blob a base commit replaced is a rewind', async () => {
  let ask = asking({
    changed: ['a.ts'],
    touched: ['a.ts'],
    past: [],
    head: [['a.ts', 'one']],
  })
  let found = await reverts(
    (args) =>
      args.includes('--raw')
        ? Promise.resolve(':100644 100644 one two M\ta.ts\n')
        : ask(args),
    'main',
  )
  assertEquals(found, [{ file: 'a.ts', rewound: true }])
})

// The same blob, reached by taking lines away: deleting what the base added
// lands the file at what it held before, and adds back nothing.
test('a diff that adds no line is a deletion, not a rewind', async () => {
  let found = await reverts(
    asking({
      changed: [['a.ts', 0]],
      touched: ['a.ts'],
      past: [['a.ts', 'one'], ['a.ts', 'two']],
      head: [['a.ts', 'one']],
    }),
    'main',
  )
  assertEquals(found, [])
})

// A binary file's added lines are unknowable (`-`), so the guard keeps reading
// it as content added: a rewind refused is recoverable, a rewind landed is not.
test(
  'a binary file that lands at an old blob is still a rewind',
  async () => {
    let found = await reverts(
      asking({
        changed: [['a.png', '-']],
        touched: ['a.png'],
        past: [['a.png', 'one'], ['a.png', 'two']],
        head: [['a.png', 'one']],
      }),
      'main',
    )
    assertEquals(found, [{ file: 'a.png', rewound: true }])
  },
)

let formatting = {
  'diff --raw -z --no-renames --diff-filter=ACDMT main...HEAD': {
    out: [
      ':100644 100644 old new M',
      'apps/icon.svg',
      ':000000 100644 zero new A',
      'page with spaces.html',
      ':000000 100755 zero new A',
      '-script.ts',
      ':000000 100644 zero new A',
      'image.png',
      ':120000 100644 old new T',
      'was-link.ts',
      ':100644 000000 old zero D',
      'gone.ts',
      ':000000 120000 zero new A',
      'link.ts',
      ':160000 160000 old new M',
      'module',
      '',
    ].join('\0'),
  },
}
let files = [
  'apps/icon.svg',
  'page with spaces.html',
  '-script.ts',
  'image.png',
  'was-link.ts',
]

test('landing formats only changed regular files and amends before merging', async () => {
  let f = fixture({
    ...formatting,
    [`--literal-pathspecs diff --quiet -- ${files.join(' ')}`]: { code: 1 },
  })
  await f.invoke()
  assertEquals(f.formats, [{ files: files.map((p) => `./${p}`), cwd: '/work' }])
  let commands = f.commands()
  let add = commands.indexOf(`--literal-pathspecs add -- ${files.join(' ')}`)
  let amend = commands.indexOf('commit --amend --no-edit --allow-empty')
  assert(add >= 0 && add < amend)
  assert(amend < commands.indexOf('merge --ff-only work'))
})

test('a landing can keep formatting separate from the source commit', async () => {
  let f = fixture({
    ...formatting,
    [`--literal-pathspecs diff --quiet -- ${files.join(' ')}`]: { code: 1 },
  })
  let message = 'Format carried files'
  await f.invoke(undefined, {}, {}, 'deploy catch-up', message)
  let commands = f.commands()
  let add = commands.indexOf(`--literal-pathspecs add -- ${files.join(' ')}`)
  let commit = commands.indexOf(`commit --no-verify -m ${message}`)
  assert(
    add >= 0 && add < commit &&
      commit < commands.indexOf('merge --ff-only work'),
  )
  assert(!commands.some((command) => command.startsWith('commit --amend')))
})

test('formatted files land without rewriting the commit', async () => {
  let f = fixture(formatting)
  await f.invoke()
  assertEquals(f.formats.length, 1)
  assert(!f.commands().some((c) => c.startsWith('commit ')))
})

test('a landing without changed regular files never starts the formatter', async () => {
  let f = fixture()
  await f.invoke()
  assertEquals(f.formats, [])
})

test('a formatter error reports its reason and still lands its partial edits', async () => {
  let f = fixture({
    ...formatting,
    [`--literal-pathspecs diff --quiet -- ${files.join(' ')}`]: { code: 1 },
  })
  assertEquals(await f.invoke(undefined, { code: 1, err: 'syntax error' }), {
    landed: 'sha',
    root: '/repo',
    commits: [],
  })
  assert(f.commands().includes('commit --amend --no-edit --allow-empty'))
  assert(f.said.join('\n').includes('syntax error'))
})

let manifests = (tracked = 'pnpm-lock.yaml\n') => ({
  'diff --raw -z --no-renames --diff-filter=ACDMT main...HEAD': {
    out: ':100644 100644 old new M\0packages/a/package.json\0',
  },
  'ls-files -- pnpm-lock.yaml': { out: tracked },
  '--literal-pathspecs diff --quiet -- packages/a/package.json pnpm-lock.yaml':
    { code: 1 },
})

test('a changed package.json lands with the lockfile pnpm resolves from it', async () => {
  let f = fixture(manifests())
  await f.invoke()
  assertEquals(f.locks, ['/work'])
  let commands = f.commands()
  let add = commands.indexOf(
    '--literal-pathspecs add -- packages/a/package.json pnpm-lock.yaml',
  )
  let amend = commands.indexOf('commit --amend --no-edit --allow-empty')
  assert(add >= 0 && add < amend)
  assert(amend < commands.indexOf('merge --ff-only work'))
})

test('a landing that changes no manifest never starts pnpm', async () => {
  let f = fixture(formatting)
  await f.invoke()
  assertEquals(f.locks, [])
})

test('a checkout without a tracked lockfile never starts pnpm', async () => {
  let f = fixture(manifests(''))
  await f.invoke()
  assertEquals(f.locks, [])
})

test('a pnpm failure is reported and the landing goes on', async () => {
  let f = fixture(manifests())
  assertEquals(
    await f.invoke(undefined, {}, { code: 1, err: 'ERR_PNPM_FETCH_404' }),
    { landed: 'sha', root: '/repo', commits: [] },
  )
  assertEquals(f.reports.map((r) => r.tags), [{ step: 'land: lock' }])
  assert(f.said.join('\n').includes('ERR_PNPM_FETCH_404'))
})

test('each landing stage says how long it took', async () => {
  let f = fixture()
  await f.invoke()
  let timed = f.said.filter((line) => /^land: time \w+ \d+ ms$/.test(line))
  assert(
    timed.some((line) => line.startsWith('land: time hold ')),
    f.said.join('\n'),
  )
  assert(
    timed.some((line) => line.startsWith('land: time publish ')),
    f.said.join('\n'),
  )
})
