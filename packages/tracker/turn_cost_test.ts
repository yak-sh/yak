// A page of turn parts costs what the page holds, past a cursor too, however
// many parts and other entities the tracker keeps (bug 7511b322).
import { graph } from '@yaks/graph'
import { equal, ok, test } from '@yaks/testing'
import { storage } from '@yaks/sqlite'
import { seed, stepping } from '../sqlite/testing.ts'
import { vocab } from '../../workers/tracker/core.ts'
import { turnParts } from './tools.ts'

let id = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`
let session = id(900_001), turn = id(900_002)
let tracker = (parts: number, others: number) => {
  let { driver, steps } = stepping()
  let store = storage(driver, vocab)
  store.install()
  seed(store, [
    ...Array.from({ length: parts }, (_, i) => ({
      entity: { eid: id(i) },
      turn_part: {
        turn: i % 100 ? id(800_000 + i) : turn,
        session: i % 2 ? session : id(900_003),
        phase: i % 4 == 1 ? 'context' : 'tool',
        at: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(),
        ms: 1,
      },
    })),
    ...Array.from({ length: others }, (_, i) => ({
      entity: { eid: id(100_000 + i) },
      probe: { grouped: '2026-01-01T00:00:00.000Z' },
    })),
  ])
  let g = graph({ vocab, storage: store })
  return async (of: Parameters<typeof turnParts>[0]) => {
    let q = turnParts(of, 11)
    await g.read(q)
    let start = steps()
    let rows = await g.read(q)
    return { eids: rows.map((b) => b.entity.eid), cost: steps() - start }
  }
}
let small = tracker(1000, 0), large = tracker(4000, 4000)

for (
  let [name, of] of [
    ['every part', {}],
    ["a phase's", { phase: 'context' }],
    ["a session's", { session }],
    ["a session's phase", { session, phase: 'context' }],
  ] as const
) {
  test(`${name} pages cost the same in a larger tracker`, async () => {
    for (let cursor of [undefined, id(501)]) {
      let a = await small({ ...of, cursor }), b = await large({ ...of, cursor })
      equal([a.eids.length, b.eids.length], [11, 11])
      if (cursor) equal(a.eids, b.eids)
      ok(b.cost < a.cost * 1.5, `${cursor}: ${a.cost} small, ${b.cost} large`)
    }
  })
}
test("a turn's page reads in order past its cursor", async () => {
  equal((await small({ turn, cursor: id(500) })).eids, [
    id(600),
    id(700),
    id(800),
    id(900),
  ])
})
