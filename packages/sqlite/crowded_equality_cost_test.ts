// An equality is no seek's few either: `.created.via=X` names every row one
// instrument ever wrote. The platform store's releaser move asked
// `.created.via=X .created.by.acts_for.person=Y .limit=1` and read the
// credential's 122,988 rows to find the one its person's agents made
// (bug 9506f67c). Where the instrument wrote few, the equality still drives.
import { equal, ok, test } from '@yaks/testing'
import { provenanceDoc } from '@yaks/provenance/vocab'
import { loadVocab } from '@yaks/vocab'
import { storage } from './mod.ts'
import { stepping } from './testing.ts'

let vocab = loadVocab([provenanceDoc, {
  $defs: {
    person: { component: true, type: 'object' },
    acts_for: {
      component: true,
      type: 'object',
      properties: { person: { type: 'string', ref: 'entity' } },
    },
  },
}])

// One row an agent wrote through the CLI, then `n` its person wrote through
// it and `m` the agent wrote elsewhere; and what finding the first costs.
let graph = ([n, m]: readonly [number, number], q: string) => {
  let { driver, steps } = stepping()
  let s = storage(driver, vocab)
  s.install()
  let made = (kind: string, n: number, by: string, via: string) =>
    Array.from({ length: n }, (_, i) => ({
      entity: { eid: `${kind}-${i}` },
      created: { by, via },
    }))
  s.tx((tx) =>
    tx.patch([
      { entity: { eid: 'ada' }, person: {} },
      { entity: { eid: 'agent' }, acts_for: { person: 'ada' } },
      { entity: { eid: 'cli' } },
      { entity: { eid: 'web' } },
      ...made('agents', 1, 'agent', 'cli'),
      ...made('own', n, 'ada', 'cli'),
      ...made('elsewhere', m, 'agent', 'web'),
    ])
  )
  let caps = { tallied: 40, compared: 320 }
  s.rows(q, { caps })
  let before = steps()
  let count = s.rows(q, { caps }).length
  return { count, steps: steps() - before }
}

let q = '.created.via=cli .created.by.acts_for.person=ada .limit=1'

// What grows, and the counts on either side of it: [person's, agent's].
for (
  let [grows, small, large] of [
    ['everything the CLI wrote', [20, 2], [800, 2]],
    ['everything the agent wrote', [2, 20], [2, 800]],
    ['the CLI past its tally, beside many by the agent', [50, 1], [
      500,
      1,
    ]],
  ] as const
) {
  test(`${q} costs neither road's many: ${grows}`, () => {
    let a = graph(small, q), b = graph(large, q)
    equal([a.count, b.count], [1, 1])
    ok(b.steps < a.steps * 2, `${a.steps} -> ${b.steps} steps`)
  })
}

let repairs = loadVocab({
  $defs: {
    space: { component: true },
    branch: {
      component: true,
      properties: {
        name: { type: 'string', index: true },
        owner: { type: 'string', ref: 'entity' },
      },
    },
    repair: {
      component: true,
      index: [['job', 'state']],
      properties: {
        job: { type: 'string' },
        state: { type: 'string' },
        target: { type: 'string', ref: 'entity' },
      },
    },
    repaired: { component: true },
  },
})

let pending = (n: number) => {
  let { driver, steps } = stepping()
  let s = storage(driver, repairs)
  s.install()
  let repair = (eid: string, job: string, state: string, target: string) => ({
    entity: { eid },
    repair: { job, state, target },
  })
  s.tx((tx) =>
    tx.patch([
      ...Array.from({ length: n }, (_, i) => [
        { entity: { eid: `space-${i}` }, space: {} },
        {
          entity: { eid: `branch-${i}` },
          branch: { name: 'main', owner: `space-${i}` },
          ...i == 1 ? { repaired: {} } : {},
        },
      ]).flat(),
      repair('queued', 'prune', 'pending', 'branch-0'),
      repair('unrelated', 'pack', 'failed', 'branch-0'),
    ])
  )
  let q =
    '.repair.job=prune .repair.state=failed .repair.target.branch.name=main ' +
    '.repair.target.branch.owner.space !repair.target.repaired .fields=repair.state'
  return {
    read: () => {
      s.rows(q)
      let before = steps()
      let ids = s.rows(q).map((row) => row.eid)
      return { ids, steps: steps() - before }
    },
    fail: () =>
      s.tx((tx) =>
        tx.patch([
          repair('eligible', 'prune', 'failed', 'branch-0'),
          repair('settled', 'prune', 'failed', 'branch-1'),
        ])
      ),
  }
}

let smallRepair = pending(20), largeRepair = pending(700)

test('an empty indexed repair range costs the same as the targets grow', () => {
  let small = smallRepair.read(), large = largeRepair.read()
  equal([small.ids, large.ids], [[], []])
  ok(large.steps < small.steps * 2, `${small.steps} -> ${large.steps} steps`)
})

let failedRepair = pending(20)
failedRepair.fail()

test('a failed repair is read only when its target still needs it', () => {
  equal(failedRepair.read().ids, ['eligible'])
})
