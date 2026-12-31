// A space's pages read its live apps in proportion to them, however much its
// trash holds.
import { type Row } from '@yaks/platform/directory-row'
import { equal, ok, test } from '@yaks/testing'
import { type Bundle, graph } from '@yaks/graph'
import { storage } from '@yaks/sqlite'
import { stepping } from '../../packages/sqlite/testing.ts'
import { platformVocab } from './vocab.ts'
import { directoryRows, walkTo } from './directory.ts'

let vocab = platformVocab()
let id = (kind: number, i: number) =>
  `${kind}0000000-0000-4000-8000-${String(i).padStart(12, '0')}`
let SPACE = id(0, 0)
let at = (n: number) => new Date(Date.UTC(2026, 11, 1) + n * 1000).toISOString()

// Space s0 with three live apps and `trashed` more in its trash, each app
// with two releases its Operator put out (written as the space).
let space = async (trashed: number) => {
  let { driver, steps } = stepping()
  let store = storage(driver, vocab)
  store.install()
  let g = graph({ storage: store, vocab })
  let dir = directoryRows({
    query: async (q) =>
      (await g.read(q) as Row[]).map((row) => ({
        ...row,
        policy: { revision: 0 },
      })),
    count: async (q) => Number((await g.rows(q))[0].n),
    apply: () => Promise.resolve([]),
  })
  let stamp = (n: number) => ({ at: at(n), by: SPACE })
  await g.apply(
    [
      { entity: { eid: SPACE }, space: { slug: 's0', store: 's0' } },
      ...Array.from({ length: 3 + trashed }, (_, i): Bundle[] => [
        {
          entity: { eid: id(4, i) },
          app: { space: SPACE, slug: `a${i}`, access: 'private', version: 2 },
          created: stamp(i),
          last_deploy: stamp(i),
          ...i >= 3 ? { trashed: { at: at(i) } } : {},
        },
        ...[1, 2].map((version) => ({
          entity: { eid: id(5, i * 2 + version) },
          deploy: { app: id(4, i), version },
          created: stamp(i * 2 + version),
        })),
      ]).flat(),
    ],
    { trusted: true },
  )
  driver.query({ t: 'analyze' })
  let cost = async <T>(read: () => Promise<T>) => {
    let before = steps()
    let got = await read()
    return { got, steps: steps() - before }
  }
  let walk = walkTo('s0', SPACE)
  return {
    provenance: () => cost(() => dir.provenance(walk)),
    work: () => cost(() => dir.agentWork(walk, 'Op')),
    // What the Connections page asks of the space's apps
    // (@yaks/operator/manage-desk).
    desk: () => cost(() => Promise.all([dir.live(walk), dir.appCount(walk)])),
  }
}

let LIVE = [id(4, 0), id(4, 1), id(4, 2)]

test("a space's provenance and agents' work read its live apps", async () => {
  let some = await space(100), kept = await space(400)
  for (let read of ['provenance', 'work'] as const) {
    let a = await some[read](), b = await kept[read]()
    // A trashed app costs the test that finds it trashed, never its rows or
    // its releases: read whole, each cost over a hundred steps. Counted
    // between two trashes, so what a read costs whatever its trash holds (the
    // newest rows a page in order looks at first) is no trashed app's.
    let each = (b.steps - a.steps) / 300
    ok(each < 40, `${read}: ${a.steps} -> ${b.steps} steps, ${each} a trash`)
  }
  let { got: made } = await kept.provenance()
  equal([...made.of.keys()].sort(), LIVE)
  let { got: work } = await kept.work()
  equal(
    work.map((r) => `${r.app}@${r.version}`),
    LIVE.toReversed().flatMap((app) => [`${app}@2`, `${app}@1`]),
  )
})

test("a space's Connections page reads its live apps and counts the rest", async () => {
  let some = await space(100), kept = await space(400)
  let a = await some.desk(), b = await kept.desk()
  let [live, held] = b.got
  equal(live.map((app) => app.eid).sort(), LIVE)
  equal(held, 403)
  // Reading the trash whole cost about 90 steps for each app in it, its
  // components among them.
  let each = (b.steps - a.steps) / 300
  ok(each < 40, `${a.steps} -> ${b.steps} steps, ${each} a trash`)
})
