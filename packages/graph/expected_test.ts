import { graphTests } from './testing.ts'
import { equal } from '@yaks/testing'
import { loadVocab } from '@yaks/vocab'
import { type Expectation, expected } from './expected.ts'
import { graph } from './graph.ts'
import { derivedEid } from './identity.ts'

let marker = { component: true, type: 'object', properties: {} }
let vocab = loadVocab({
  $defs: {
    chapter: marker,
    translation: {
      ...marker,
      status: { published: 'ready', rejected: 'failed', default: 'pending' },
    },
    published: marker,
    rejected: marker,
  },
})
let plan: Expectation<string, string, string> = {
  keys: ['intro', 'appendix'],
  groups: ['es', 'fr'],
  source: derivedEid,
  member: (id, language) => derivedEid(JSON.stringify([id, language])),
  comps: ['chapter', 'translation'],
  value: (bundle) =>
    bundle ? (bundle.translation as { status: string }).status : 'absent',
  done: (status) => status == 'ready',
  failed: (status) => status == 'failed',
}
let intro = plan.source('intro')
let appendix = plan.source('appendix')
let retired = plan.member(appendix, 'es')
await graphTests(async ({ test, store }) => {
  let g = graph({ storage: await store(vocab, { number: false }), vocab })
  await g.apply([
    { entity: { eid: appendix }, chapter: {} },
    { entity: { eid: retired }, translation: {}, published: {} },
    {
      entity: { eid: plan.member(intro, 'fr') },
      translation: {},
      rejected: {},
    },
    { entity: { eid: intro }, chapter: {} },
    {
      entity: { eid: plan.member(intro, 'es') },
      translation: {},
      published: {},
    },
  ])
  await g.apply([{ entity: { eid: retired }, $delete: true }])

  test('expected matches keep both axes in order across absent and retired members', async () => {
    let { rows, groups } = await expected(g, plan)
    equal(
      rows.map((r) => [r.source?.entity.eid, r.matches.map((m) => m.value)]),
      [
        [intro, ['ready', 'failed']],
        [appendix, ['absent', 'absent']],
      ],
    )
    equal(groups, [
      { group: 'es', missing: ['appendix'], failed: [] },
      { group: 'fr', missing: ['intro', 'appendix'], failed: ['intro'] },
    ])
  })

  test('shared members read once still answer every position', async () => {
    let { rows } = await expected({
      get: async (ids, comps) => {
        equal(ids, [intro, plan.member(intro, 'es')])
        return await g.get(ids, comps)
      },
    }, { ...plan, keys: ['intro', 'intro'], groups: ['es'] })
    equal(rows.map((r) => r.matches[0].value), ['ready', 'ready'])
  })
})
