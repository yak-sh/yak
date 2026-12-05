// The releases, pointer moves and apps an agent put live while stamped as its
// person become the agent's, once; the person's own, from an instrument no
// agent wrote through, and the Operator's, written as its space, stay.
import { line, whole } from '@yaks/query'
import { test } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { type Bundle, type Comp, graph, mint } from '@yaks/graph'
import { ram } from '@yaks/ram'
import { platformVocab } from './vocab.ts'
import { agentEid, agentRow, UNNAMED } from '@yaks/platform/instrument'
import { releaserRule } from './releaser-move.ts'

let vocab = platformVocab()
let g = graph({ vocab, storage: ram(vocab) })
let [jeff, space, app, cli, browser, session] = Array.from({ length: 6 }, mint)
let claude = agentRow(jeff, 'claude-code')
let at = '2026-11-01T00:00:00.000Z'
let stamp = (by: string, via: string) => ({ by, via, at })
let release = (version: number, by: string, via: string) => ({
  entity: { eid: mint() },
  deploy: { app, version, files: '{}', worker: '', script: '', source: '' },
  created: stamp(by, via),
})
let rows: Bundle[] = [
  { entity: { eid: jeff }, person: {}, doc: { title: 'Jeff' } },
  { entity: { eid: space }, space: { slug: 'jeff' }, doc: { title: 'Jeff' } },
  claude,
  {
    entity: { eid: app },
    app: { slug: 'cards', space, version: 4, access: 'public' },
    last_deploy: stamp(jeff, cli),
  },
  // The CLI's credential wrote as its agent once agents wrote as themselves.
  release(4, claude.entity.eid, cli),
  release(1, jeff, cli),
  release(2, jeff, browser),
  release(3, space, session),
  {
    entity: { eid: mint() },
    switched: { app, source: '', ...stamp(jeff, cli) },
    created: stamp(jeff, cli),
  },
]
await g.apply(rows, { trusted: true, stamp: false })

let moving = async () => {
  let found = await g.read(releaserRule.find)
  let read = (q: string) => g.read(whole(q)) as Bundle[]
  let patch = found.flatMap((row) => releaserRule.move(row, read))
  await g.apply(patch, { trusted: true })
  return patch.filter((b) => b.$was).length
}
let by = async (comp: string, eid: string) =>
  (((await g.read(line`.entity.eid=${eid}&?${comp}`))[0][comp]) as Comp).by

test("an agent's releases, pointer moves and app stamps become its own, once", async () => {
  assertEquals([await moving(), await moving()], [3, 0])
  let agent = agentEid(jeff, UNNAMED)
  let [, , , , theirs, cliRelease, own, operator, move] = rows
  assertEquals(
    await Promise.all([
      by('last_deploy', app),
      by('created', cliRelease.entity.eid),
      by('switched', move.entity.eid),
      by('created', move.entity.eid),
      by('created', own.entity.eid),
      by('created', operator.entity.eid),
      by('created', theirs.entity.eid),
    ]),
    [agent, agent, agent, agent, jeff, space, claude.entity.eid],
  )
  assertEquals(
    (await g.read(line`.entity.eid=${agent}&.acts_for`)).length,
    1,
  )
})
