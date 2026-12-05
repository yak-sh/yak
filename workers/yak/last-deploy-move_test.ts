// An app last released before `last_deploy` was kept is given its newest
// release's stamp, once; an app that says its own, or was never released, is
// left alone, and who deployed each app reads the same before and after.
import type { Line } from '@yaks/query'
import { equal, test } from '@yaks/testing'
import { type Bundle, graph } from '@yaks/graph'
import { storage } from '@yaks/sqlite'
import { directoryDerived } from '@yaks/platform/directory-derived'
import { mem } from '../../packages/sqlite/testing.ts'
import { platformVocab } from './vocab.ts'
import { directoryRows, type Row, walkTo } from './directory.ts'
import { lastDeployRule } from './last-deploy-move.ts'

let vocab = platformVocab()
let store = storage(mem(), vocab, { derived: directoryDerived })
store.install()
let g = graph({ storage: store, vocab })
let dir = directoryRows({
  query: async (q) =>
    (await g.read(q) as Row[]).map((row) => ({
      ...row,
      policy: { revision: 0 },
    })),
  apply: () => Promise.resolve([]),
})

let stamp = (at: string, by: string) => ({ at: `2026-0${at}`, by })
let app = (eid: string, kept?: ReturnType<typeof stamp>) => ({
  entity: { eid },
  app: { space: 'home', slug: eid, version: 1, store: eid },
  created: stamp('1-01', 'ada'),
  ...kept ? { last_deploy: kept } : {},
})
let release = (app: string, version: number, at: string, by: string) => ({
  entity: { eid: `${app}-${version}` },
  deploy: { app, version },
  created: stamp(at, by),
})
await g.apply([
  { entity: { eid: 'home' }, space: { slug: 'home', store: 'home' } },
  ...['ada', 'bo'].map((eid) => ({ entity: { eid }, person: {} })),
  app('old'),
  release('old', 1, '2-01', 'ada'),
  release('old', 2, '3-01', 'bo'),
  app('kept', stamp('5-01', 'ada')),
  release('kept', 1, '4-01', 'bo'),
  app('unreleased'),
], { trusted: true })

let move = async () => {
  let found = await g.read(lastDeployRule.find)
  let read = (line: Line) => g.read(line) as Bundle[]
  let patches = found.flatMap((row) => lastDeployRule.move(row, read))
  await g.apply(patches, { trusted: true })
  return patches.length
}
let deployed = async () =>
  Object.fromEntries(
    [...(await dir.provenance(walkTo('home', 'home'))).of].map((
      [eid, s],
    ) => [eid, s.deployed]),
  )

test("an app's newest release becomes its last deploy, once", async () => {
  let before = await deployed()
  equal([await move(), await move()], [1, 0])
  equal(await deployed(), before)
  equal(before, {
    old: stamp('3-01', 'bo'),
    kept: stamp('5-01', 'ada'),
    unreleased: null,
  })
})
