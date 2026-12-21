import { edgeDoc, edgeKeywords } from '@yaks/edge'
import { docDoc } from '@yaks/doc'
import { type Bundle, graph, identityEid } from '@yaks/graph'
import { idDoc, idKeywords } from '@yaks/id'
import { ids } from '@yaks/id/graph'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import type { Request } from '@yaks/model'
import { modelDoc } from '@yaks/model/vocab'
import { notifyDoc } from '@yaks/notify/vocab'
import { personaDoc } from '@yaks/persona/vocab'
import { projectDoc } from '@yaks/project/vocab'
import { provenanceDoc } from '@yaks/provenance'
import { ram } from '@yaks/ram'
import { taskDoc } from '@yaks/task/vocab'
import { equal, ok, test } from '@yaks/testing'
import { toolsDoc } from '@yaks/tools/vocab'
import { loadVocab } from '@yaks/vocab'
import { deliverChild } from './children.ts'
import { sessionDoc } from './comp.ts'
import { sessions } from './plugin.ts'
import { settle } from './run.ts'
import { statusComputed } from './state.ts'
import { targets } from './watch.ts'

let vocab = loadVocab([
  kernelDoc,
  idDoc,
  provenanceDoc,
  docDoc,
  modelDoc,
  notifyDoc,
  sessionDoc,
  toolsDoc,
  personaDoc,
  projectDoc,
  taskDoc,
  edgeDoc,
], [kernelKeywords, idKeywords, edgeKeywords])

let provider = identityEid('provider', ['fake'])
let model = identityEid('model', ['fake'])
let input = (id: string, session = 'run'): Bundle => ({
  entity: { eid: id },
  entry: { session },
  content: { body: id },
  using: { provider, model },
})
let reply = (id: string, session = 'run'): Bundle => ({
  entity: { eid: id },
  entry: { session },
  output: {},
  content: { body: id },
})
let setup = async (marks: Partial<Bundle>, legacy = false) => {
  let g = graph({
    vocab,
    storage: ram(vocab, { number: true, computed: statusComputed }),
    plugins: [ids(vocab), sessions()],
  })
  await g.apply([
    { entity: { eid: provider }, provider: { name: 'fake' } },
    { entity: { eid: model }, model: { name: 'fake' } },
    { entity: { eid: 'prj' }, project: {} },
    { entity: { eid: 'role' }, persona: { home: 'prj' } },
    {
      entity: { eid: 'operator' },
      session: { persona: 'role', operator: true },
    },
    { entity: { eid: 'task' }, task: {}, filed: { project: 'prj' }, ...marks },
    { entity: { eid: 'source' }, call: { args: { task: 'task' } } },
    {
      entity: { eid: 'run' },
      native: {},
      session: legacy
        ? { source: 'source', operator: false }
        : { task: 'task' },
    },
    input('opening'),
  ], { trusted: true })
  let asked: Request[] = []
  let run = () =>
    settle(g, 'run', {
      holder: 'operator',
      tools: [],
      model: (req) => {
        asked.push(req)
        return Promise.resolve({
          id: 'reply',
          model: req.model,
          items: [
            { kind: 'assistant', text: 'Final report' },
          ],
        })
      },
    })
  let ended = async () =>
    (await g.rows('.entity.eid=run .fields=session.ended'))[0]
      ?.['session.ended'] === true
  return { g, run, asked, ended }
}

let work = await setup({ completed: {} }, true)

test('a completed spawn sends the task status to its last request and closes after replying', async () => {
  await work.run()
  equal(work.asked.length, 1)
  let req = work.asked[0]
  ok(
    [...req.items, ...req.turnContext ?? []].some((i) =>
      'text' in i && /assigned task .* is done/.test(i.text)
    ),
  )
  ok(await work.ended())
  let project = await targets(work.g, ['run'], new Set(), false)
  equal(project, ['operator'])
  let [knock] = await work.g.apply([{
    entity: { eid: 'late' },
    knock: { target: 'run' },
    doc: { body: 'Later news' },
  }])
  equal(knock.knock, { target: 'prj' })
  ok(await work.ended())
  await work.g.apply([input('please reopen')], { trusted: true })
  equal(await work.ended(), false)
})

let family = await setup({ completed: {} })
await family.g.apply([
  reply('parent first reply'),
  {
    entity: { eid: 'child' },
    session: {},
    spawned: { parent: 'run' },
    native: {},
  },
  input('child opening', 'child'),
], { trusted: true })

test('a completed task session stays live until its child report arrives', async () => {
  await family.run()
  equal(await family.ended(), false)
  await family.g.apply([reply('child report', 'child')])
  await deliverChild(family.g, 'child')
  await family.run()
  equal(family.asked.length, 1)
  ok(
    family.asked[0].items.some((i) =>
      'text' in i && i.text.includes('child report')
    ),
  )
  ok(await family.ended())
  await family.g.apply([reply('late child report', 'child')])
  await deliverChild(family.g, 'child')
  await family.run()
  equal(family.asked.length, 1)
  ok(await family.ended())
})

let open = await setup({})

test('a reply does not close a session whose assigned task is open', async () => {
  await open.run()
  equal(open.asked.length, 1)
  equal(await open.ended(), false)
})
