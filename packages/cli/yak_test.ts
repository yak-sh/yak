// A command from a checkout loads its modules only between landings.
import { equal, test } from '@yaks/testing'
import * as disk from '@yaks/file/io'
import { memory } from '@yaks/file/memory'
import { hold } from '@yaks/git/hold'
import { common, steady } from './yak.ts'

// What `first` and `second` did, in order, once `second` waits on `first`
// holding the checkout for a moment.
let order = async (
  first: (gitdir: string) => Promise<() => void>,
  second: (gitdir: string) => Promise<() => void>,
) => {
  let root = memory({ '.git/HEAD': '' })
  let did: string[] = []
  let held = await first(`${root}/.git`)
  let waited = second(`${root}/.git`).then((release) => {
    did.push('second')
    release()
  })
  await new Promise((r) => setTimeout(r, 10))
  did.push('first')
  held()
  await waited
  return did
}

let landing = (gitdir: string) => hold(gitdir, true)
let loading = async (gitdir: string) => (await steady(`${gitdir}/..`))!

test('a command waits out a landing before it loads, and a landing waits for it', async () => {
  equal(await order(landing, loading), ['first', 'second'])
  equal(await order(loading, landing), ['first', 'second'])
  equal(await steady(memory()), undefined)
})

test("a worktree shares its checkout's Git directory", async () => {
  // As `git worktree add` lays one out.
  let root = memory({ '.git/worktrees/w/commondir': '../..\n' })
  disk.mkdirSync(`${root}/w`)
  disk.writeTextFileSync(`${root}/w/.git`, `gitdir: ${root}/.git/worktrees/w\n`)
  equal(await common(root), `${root}/.git`)
  equal(await common(`${root}/w`), `${root}/.git`)
})
