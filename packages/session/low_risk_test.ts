// The trial of small models on low-risk work: which model a marked task's run
// asks, and how the runs compare afterwards.

import { equal, test } from '@yaks/testing'
import { graph } from '@yaks/graph'
import { storage } from '@yaks/sqlite'
import { mem } from '../sqlite/testing.ts'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { edgeDoc, edgeKeywords } from '@yaks/edge'
import { docDoc } from '@yaks/doc'
import { modelDoc } from '@yaks/model'
import { taskDoc } from '@yaks/task'
import { toolsDoc } from '@yaks/tools'
import { wakeDoc } from '@yaks/wake'
import { sessionDoc } from './comp.ts'
import { bakeoff, SETTLING } from './bakeoff.ts'
import { cheaply, LOW_RISK } from './low-risk.ts'
import { transcriptGraph } from './testing.ts'

let text = { type: 'string' }
let part = (properties: Record<string, unknown>) => ({
  component: true,
  type: 'object',
  properties,
})
// The components the report reads that other packages declare.
let beside = {
  $defs: {
    commit: part({ target: text, message: text }),
    lands: part({ from: text }),
    blamed: part({ session: text }),
  },
} as unknown as VocabDoc

let vocab = loadVocab([
  kernelDoc,
  provenanceDoc,
  sessionDoc,
  wakeDoc,
  toolsDoc,
  modelDoc,
  taskDoc,
  edgeDoc,
  docDoc,
  beside,
], [kernelKeywords, edgeKeywords])

let now = Date.parse('2026-12-22T12:00:00Z')

// Two arms: Haiku's asks for high effort, Luna's opens at 16:00.
let arms = () => [
  { entity: { eid: 'claude' }, provider: { name: 'claude' } },
  { entity: { eid: 'codex' }, provider: { name: 'codex' } },
  { entity: { eid: 'haiku' }, model: { name: 'haiku' } },
  { entity: { eid: 'luna' }, model: { name: 'luna' } },
  {
    entity: { eid: 'h' },
    edge: { from: 'claude', to: 'haiku' },
    serves: { name: 'haiku' },
  },
  {
    entity: { eid: 'l' },
    edge: { from: 'codex', to: 'luna' },
    serves: { name: 'luna' },
  },
  {
    entity: { eid: 'rh' },
    edge: { from: LOW_RISK, to: 'h', ord: 1 },
    routes: {},
    using: { effort: 'high' },
  },
  {
    entity: { eid: 'rl' },
    edge: { from: LOW_RISK, to: 'l', ord: 2 },
    routes: { from: '2026-12-22T16:00:00Z' },
  },
  { entity: { eid: 'one' }, task: {}, low_risk: {} },
  { entity: { eid: 'two' }, task: {}, low_risk: {} },
  { entity: { eid: 'plain' }, task: {} },
]

// SQLite omits the projected component when its requested properties are unset.
let store = storage(mem(), vocab)
store.install()
let routed = graph({ storage: store, vocab })
store.tx((tx) => tx.patch(arms()))

test('low-risk tasks take turns among the open arms, one run each', async () => {
  let g = routed
  let run = async (task: string, at: number) => {
    let trial = await cheaply(g, task, at)
    if (trial) await g.apply([trial.mark])
    return trial?.using
  }
  let haiku = { provider: 'claude', model: 'haiku', effort: 'high', only: true }
  let luna = { provider: 'codex', model: 'luna', effort: 'max', only: true }
  equal(await run('plain', now), undefined)
  equal(await run('one', now), haiku)
  // Luna is not open yet; once it is, the arm with fewer tasks goes next, and
  // a task keeps the model it was first given.
  equal((await cheaply(g, 'two', now))?.using, haiku)
  let later = Date.parse('2026-12-22T17:00:00Z')
  equal(await run('two', later), luna)
  equal(await run('one', later), haiku)
  await g.apply([{
    entity: { eid: 's' },
    session: {},
    bakeoff: { task: 'one' },
  }])
  equal(await run('one', later), undefined)
})

test('the report says what each model landed, what held and what it cost', async () => {
  let g = transcriptGraph(vocab)
  await g.apply(arms())
  let at = new Date(now - SETTLING - 1000).toISOString()
  let ask = (session: string, model: string, dollars: number) => [
    {
      entity: { eid: `${session}-in` },
      entry: { session },
      using: { model },
    },
    {
      entity: { eid: `${session}-ask` },
      entry: { session },
      usage: { total_tokens: 100 },
      cost: { dollars },
    },
  ]
  let commit = (eid: string, target: string, via: string, message = 'fix') => ({
    entity: { eid },
    commit: { target, message },
    created: { at, via },
  })
  await g.apply([
    { entity: { eid: 'one' }, completed: {} },
    { entity: { eid: 'two' }, completed: {} },
    { entity: { eid: 'fix-one' }, session: {}, bakeoff: { task: 'one' } },
    { entity: { eid: 'fix-two' }, session: {}, bakeoff: { task: 'two' } },
    { entity: { eid: 'lander' }, session: {}, lands: { from: 'fix-one' } },
    ...ask('fix-one', 'haiku', 1),
    ...ask('fix-two', 'luna', 2),
    ...ask('lander', 'luna', 4),
    commit('aaa', 'one', 'lander'),
    // Somebody else landed task two, so the trial's run of it did not.
    commit('bbb', 'two', 'someone'),
  ])
  let [haiku, luna] = (await bakeoff(g, now)).trial
  let base = { tasks: 1, pending: 0, tokens: 100 }
  equal(haiku, {
    ...base,
    model: 'haiku',
    landed: 1,
    held: 1,
    broke: 0,
    dollars: 1,
    landing: 4,
  })
  equal(luna, {
    ...base,
    model: 'luna',
    landed: 0,
    held: 0,
    broke: 0,
    dollars: 2,
    landing: 0,
  })
  await g.apply([
    commit('ccc', 'plain', 'x', 'Revert\n\nThis reverts commit aaa.'),
  ])
  equal((await bakeoff(g, now)).trial[0].broke, 1)
})
