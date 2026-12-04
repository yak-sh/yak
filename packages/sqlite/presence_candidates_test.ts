// Reference filters survive whichever source the planner chooses for a shape,
// and whether its owners are few or, as the populations count them, many.
import { equal, test } from '@yaks/testing'
import { graph } from '@yaks/graph'
import { archetypeDoc, archetypes } from '@yaks/archetype'
import { kernelDoc } from '@yaks/kernel'
import { idDoc } from '@yaks/id/vocab'
import { loadVocab } from '@yaks/vocab'
import { among, col, lit, select, table } from '@yaks/sql'
import { storage } from './mod.ts'
import { POPULATION } from './population.ts'
import { mem } from './testing.ts'

let vocab = loadVocab([kernelDoc, idDoc, archetypeDoc, {
  $defs: {
    item: {
      component: true,
      properties: { target: { type: 'string', ref: 'entity', index: true } },
    },
    origin: {
      component: true,
      properties: { via: { type: 'string', ref: 'entity' } },
    },
    filed: {
      component: true,
      properties: { project: { type: 'string', ref: 'entity', index: true } },
    },
    session: { component: true, properties: {} },
    notified: { component: true, properties: {} },
  },
}])
let fixture = (many: boolean) => {
  let d = mem()
  let store = storage(
    d,
    vocab,
    many ? { number: true, counts: 'eager' } : { number: true },
  )
  store.install()
  let g = graph({ storage: store, vocab, plugins: [archetypes()] })
  g.apply(rows)
  // The items' archetypes counted as a million owners, the sessions' as few.
  if (many) {
    d.query({
      t: 'update',
      table: POPULATION,
      set: { n: lit(1 << 20) },
      where: among(
        col('archetype'),
        select({
          cols: [col('archetype')],
          from: table('entity'),
          where: among(col('eid'), [lit('agent-item'), lit('unknown-item')]),
        }),
      ),
    })
  }
  store.rows('.item .fields=entity.eid')
  return (q: string) => store.rows(q).map((r) => r.eid).sort()
}
let rows = [
  { entity: { eid: 'project' }, filed: {} },
  { entity: { eid: 'human' }, filed: {} },
  { entity: { eid: 'agent' }, session: {} },
  {
    entity: { eid: 'work' },
    origin: { via: 'agent' },
    filed: { project: 'project' },
  },
  {
    entity: { eid: 'agent-item' },
    item: { target: 'work' },
    origin: { via: 'agent' },
  },
  {
    entity: { eid: 'human-item' },
    item: { target: 'work' },
    origin: { via: 'human' },
  },
  { entity: { eid: 'unknown-item' }, item: { target: 'work' } },
]
let stores = { few: fixture(false), many: fixture(true) }

for (
  let [name, suffix] of [
    ['indexed reference', '.item.target.filed.project=project'],
    ['numbered page', '.order=entity.num .limit=10'],
    ['shape candidates', ''],
  ]
) {
  for (
    let [direction, predicate, expected] of [
      ['human', '!origin.via.session', ['human-item', 'unknown-item']],
      ['agent', '.origin.via.session', ['agent-item']],
    ] as const
  ) {
    for (let [owners, ids] of Object.entries(stores)) {
      test(`${direction} reference presence survives ${name} selection of ${owners} owners`, () => {
        equal(
          ids(
            `.item !notified .item.target.origin.via.session ${predicate} ${suffix}`,
          ),
          [...expected],
        )
      })
    }
  }
}
