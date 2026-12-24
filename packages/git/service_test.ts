// A pass over idle checkouts while something else changes them.
import { test } from '@yaks/testing'
import { assertEquals, assertStringIncludes } from '@std/assert'
import { createWorktree, discover, localFilesystem } from './host.ts'
import { collect, service } from './service.ts'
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

test('a pass clears the checkouts of a repository that is gone, and reads nothing for one that left none', async () => {
  let dir = await Deno.realPath(Deno.makeTempDirSync({ prefix: 'collect-' }))
  try {
    let g = fixture().g
    let source = `${dir}/repo`
    let made = await new Deno.Command('git', {
      args: ['init', '-q', '-b', 'main', source],
    }).output()
    assertEquals(made.success, true)
    let { entity: { eid } } = await discover(g, source)
    Deno.removeSync(source, { recursive: true })
    let reads = 0
    let graph = new Proxy(g, {
      get: (on, key) => {
        if (key == 'read') reads++
        return Reflect.get(on, key)
      },
    })
    await service({ graph })
    assertEquals((await g.get([eid]))[0]?.worktree, undefined)
    reads = 0
    await service({ graph })
    let few = reads
    let workspace = (await localFilesystem(g)).entity.eid
    await g.apply(['a', 'b', 'c'].map((name) => ({
      entity: { eid: `$${name}` },
      repository: { common: `${dir}/${name}/.git`, workspace },
    })))
    reads = 0
    await service({ graph })
    assertEquals(reads, few)
  } finally {
    Deno.removeSync(dir, { recursive: true })
  }
})
