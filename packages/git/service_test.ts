// A pass over idle checkouts while something else changes them.
import { test } from '@yaks/testing'
import { assertEquals, assertStringIncludes } from '@std/assert'
import { createWorktree } from './host.ts'
import { collect } from './service.ts'
import { fixture } from './testing.ts'

// Collect one unused checkout, running `meanwhile` at the last thing asked
// before its removal: the scan for processes using it.
let during = async (
  meanwhile: (
    path: string,
    run: (...args: string[]) => Promise<void>,
  ) => unknown,
) => {
  let dir = await Deno.realPath(Deno.makeTempDirSync({ prefix: 'collect-' }))
  let source = `${dir}/repo`
  let run = async (...args: string[]) => {
    let done = await new Deno.Command('git', { args, cwd: source }).output()
    assertEquals(done.success, true, new TextDecoder().decode(done.stderr))
  }
  try {
    Deno.mkdirSync(source)
    await run('init', '-q', '-b', 'main')
    let me = ['-c', 'user.name=t', '-c', 'user.email=t@t']
    await run(...me, 'commit', '-q', '--allow-empty', '-m', 'one')
    let g = fixture().g
    let path = `${dir}/S1`
    await createWorktree(g, source, {
      path,
      branch: 'session-S1',
      base: 'refs/heads/main',
    })
    let kept = await collect(g, `${source}/.git`, 0, Date.now(), async () => {
      await meanwhile(path, run)
      return new Set()
    })
    return { path, kept }
  } finally {
    Deno.removeSync(dir, { recursive: true })
  }
}

test('a checkout somebody else removed during the pass is not a failure', async () => {
  let { kept } = await during((path, run) => run('worktree', 'remove', path))
  assertEquals(kept, {})
})

test("a removal Git refuses is kept with Git's reason", async () => {
  let { path, kept } = await during((path) =>
    Deno.writeTextFileSync(`${path}/late`, 'x')
  )
  assertStringIncludes(String(kept[path]), 'untracked files')
})
