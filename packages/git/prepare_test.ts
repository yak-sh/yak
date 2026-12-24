// Where a new workspace starts, asked of origin and put in place through the
// workspace's own commands. Both are handed in, so no git runs here.
import { equal, ok, test, throws } from '@yaks/testing'
import type { Workspace } from '@yaks/machine'
import { prepare, tip } from './prepare.ts'

let sha = '57f83c2029a7d5e4a1b0c9d8e7f6a5b4c3d2e1f0'
let origin = { url: 'https://example.test/repo.git' }
let start = { from: sha, branch: 'session-one' }
let said = (out: string, err = '') => () =>
  Promise.resolve({ ok: !err, code: err ? 128 : 0, out, err })

let box = (code: number, printed: string[] = []) => {
  let ran: { command: string; cwd?: string }[] = []
  let workspace: Workspace = {
    start: (command, cwd) => {
      ran.push({ command, cwd })
      return Promise.resolve('p')
    },
    look: () => Promise.resolve({ exit: { code } }),
    tail: () => Promise.resolve(printed),
    kill: () => Promise.resolve(),
    read: () => Promise.resolve(''),
    stat: () => Promise.resolve([]),
    write: () => Promise.resolve(),
  }
  return { ran, workspace }
}

test('the tip is the commit origin names for the branch, main by default', async () => {
  let asked: string[] = []
  let git = (args: string[]) => {
    asked.push(args.at(-1)!)
    return said(`${sha}\t${args.at(-1)}\n`)()
  }
  equal(await tip(origin, git), sha)
  equal(await tip({ ...origin, branch: 'next' }, git), sha)
  equal(asked, ['refs/heads/main', 'refs/heads/next'])
})
test('a branch origin lacks, and an origin that does not answer, are errors', async () => {
  await throws(() => tip(origin, said('')), 'has no refs/heads/main')
  await throws(() => tip(origin, said('', 'could not resolve')), 'could not')
})
test('a commit is put in the root the workspace was given', async () => {
  let { ran, workspace } = box(0)
  await prepare(origin, start, workspace, '/work')
  equal(ran.map((r) => r.cwd), ['/work'])
  ok(ran[0].command.includes(sha) && ran[0].command.includes('session-one'))
})
test('a checkout that failed says what git said', async () => {
  let { workspace } = box(128, ['fatal: not our ref'])
  await throws(
    () => prepare(origin, start, workspace, '/work'),
    'fatal: not our ref',
  )
})
test('a checkout asks for its push credential by the name of a variable', async () => {
  let { ran, workspace } = box(0)
  await prepare({ ...origin, token: 'PUSH' }, start, workspace, '/work')
  ok(ran[0].command.includes('credential.https://example.test.helper'))
  ok(ran[0].command.includes('$PUSH'))
  await throws(
    () => prepare({ ...origin, token: 'a b' }, start, workspace, '/work'),
    'names a variable',
  )
})
