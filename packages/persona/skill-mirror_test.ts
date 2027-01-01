import { line } from '@yaks/query'
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { fileOf } from '@yaks/file'
import * as io from '@yaks/file/io'
import { localFilesystem, repositoryEid } from '@yaks/git/host'
import type { Run } from '@yaks/git/land'
import { syncSkills } from './skill-mirror.ts'
import { renderSkill } from './skill-text.ts'
import { world } from './testing.ts'

let PATH = '.claude/skills/held/SKILL.md'

// A checkout on disk whose Git answers are given, with one skill in the graph
// whose locator's id is `link`, its file agreed with what the graph renders.
let checkout = async (link: string) => {
  let g = world()
  let root = await Deno.realPath(await Deno.makeTempDir())
  let memo = `${await Deno.makeTempDir()}/memo.json`
  await Deno.mkdir(`${root}/.git`)
  await Deno.mkdir(`${root}/.claude/skills/held`, { recursive: true })
  let repository = repositoryEid(
    `${root}/.git`,
    (await localFilesystem(g)).entity.eid,
  )
  let file = fileOf(repository, PATH)
  let parts = {
    doc: { title: 'held', body: 'About held\n' },
    content: { body: 'Instructions\n' },
    skill: {},
  }
  await g.apply([
    { entity: { eid: 'skill' }, ...parts },
    { entity: { eid: file }, file: { path: PATH, root: repository } },
    {
      entity: { eid: link },
      edge: { from: 'skill', to: file },
      references: {},
    },
  ] as Bundle[])
  let git = { status: '', asked: () => {} }
  let run: Run = (args) => {
    git.asked()
    return Promise.resolve({
      ok: true,
      code: 0,
      err: '',
      out: args[0] == 'rev-parse'
        ? `false\n${root}\n${root}/.git\n${root}/.git\nrefs/heads/main\n`
        : args[0] == 'status'
        ? git.status
        : `100644 ${'0'.repeat(40)} 0\t${PATH}\0`,
    })
  }
  let write = (text: string) => Deno.writeTextFile(`${root}/${PATH}`, text)
  await write(renderSkill(parts as never))
  let sync = (signal?: AbortSignal) =>
    syncSkills(g, root, memo, { run, signal })
  assertEquals((await sync()).conflicts, [])
  return { g, sync, write, file, root, git }
}

test('an edited skill imports through the locator it holds, whatever its id', async () => {
  let former = derivedEid('a locator from before edges derived their ids')
  let { g, sync, write, file } = await checkout(former)
  await write(`---\nname: held\ndescription: About held\n---\nEdited\n`)
  let { conflicts, failed, read } = await sync()
  assertEquals({ conflicts, failed, read: read.length }, {
    conflicts: [],
    failed: [],
    read: 1,
  })
  assertEquals(
    (await g.read(line`.references&.edge.to=${file}`)).map((b) => b.entity.eid),
    [former],
  )
  let [skill] = await g.get(['skill'], ['content'])
  assertEquals((skill.content as { body: string }).body.trim(), 'Edited')
})

test('a skill file someone is changing waits, and is no failure', async () => {
  let { g, sync, root, git } = await checkout(crypto.randomUUID())
  let text = await Deno.readTextFile(`${root}/${PATH}`)
  git.status = ` M ${PATH}\0`
  await g.apply([{ entity: { eid: 'skill' }, content: { body: 'Newer\n' } }])
  let { conflicts, failed, wrote, worktree } = await sync()
  assertEquals({ conflicts, failed, wrote, worktree }, {
    conflicts: [],
    failed: [],
    wrote: [],
    worktree: undefined,
  })
  assertEquals(await Deno.readTextFile(`${root}/${PATH}`), text)
})

test('a stopped sync gives up its wait for another process, and the next one syncs', async () => {
  let { sync, write, root, git } = await checkout(crypto.randomUUID())
  await write(`---\nname: held\ndescription: About held\n---\nEdited\n`)
  let stop = new AbortController()
  // Stopped once the first sync is past its own check and bound for the lock.
  git.asked = () => stop.abort()
  {
    using lock = await io.open(`${root}/.git/skill-mirror.lock`, {
      create: true,
      write: true,
    })
    assertEquals(lock.tryLockSync(true), true)
    let waited = await Promise.all([sync(stop.signal), sync(stop.signal)])
    assertEquals(
      waited.map(({ read, conflicts, failed }) => [read, conflicts, failed]),
      [[[], [], []], [[], [], []]],
    )
  }
  assertEquals((await sync()).read.length, 1)
})
