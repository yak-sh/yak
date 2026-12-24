// What is said in a conversation a task keeps, kept on that task: the words
// that carry it on, its answers, and that it is over.
import { type Bundle, type Comp, graph } from '@yaks/graph'
import { docDoc } from '@yaks/doc'
import { edgeDoc, edgeKeywords, link } from '@yaks/edge'
import { idDoc } from '@yaks/id'
import { ids } from '@yaks/id/graph'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { modelDoc } from '@yaks/model/vocab'
import { notifyDoc } from '@yaks/notify/vocab'
import { personaDoc } from '@yaks/persona/vocab'
import { processDoc } from '@yaks/process/vocab'
import { projectDoc } from '@yaks/project/vocab'
import { provenanceDoc } from '@yaks/provenance'
import { line } from '@yaks/query'
import { ram } from '@yaks/ram'
import { taskDoc } from '@yaks/task/vocab'
import { equal, test } from '@yaks/testing'
import { toolsDoc } from '@yaks/tools/vocab'
import { loadVocab } from '@yaks/vocab'
import { deliverChild } from './children.ts'
import { sessionDoc } from './comp.ts'
import { carriedOn } from './conversation-task.ts'
import { answered } from './finished.ts'
import { sessions } from './plugin.ts'
import { statusComputed } from './state.ts'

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
  processDoc,
  taskDoc,
  edgeDoc,
], [kernelKeywords, edgeKeywords])

let entry = (eid: string, rest: Record<string, unknown>): Bundle => ({
  entity: { eid },
  entry: { session: 'chat' },
  ...rest,
})

// A chat under the task that contains it, answered once.
let chatting = async () => {
  let g = graph({
    storage: ram(vocab, { computed: statusComputed, number: true }),
    vocab,
    plugins: [ids(vocab), sessions()],
  })
  await g.apply([
    { entity: { eid: 'ada' }, person: {} },
    { entity: { eid: 'main' }, session: { id: 'main' } },
    { entity: { eid: 'work' }, task: {}, doc: { title: 'Pick a date' } },
    {
      entity: { eid: 'chat' },
      session: { id: 'chat' },
      native: {},
      spawned: { parent: 'main', notice: true, quiet: 0 },
    },
    link('work', 'contains', 'chat'),
    entry('in', { content: { body: 'Which date?' } }),
    entry('ask', { ask: { through: 'in' } }),
    entry('out', { content: { body: 'Tuesday.' }, output: { source: 'ask' } }),
  ], { trusted: true })
  let said = async () =>
    (await g.read(line`.comment.target=work&*`))
      .map((b) => (b.doc as Comp).body)
  let status = async () => ((await g.get(['work']))[0].task as Comp).status
  return { g, said, status }
}

test("a conversation's answer is kept once on the task that contains it", async () => {
  let { g, said } = await chatting()
  await answered(g, 'chat')
  await answered(g, 'chat')
  equal(await said(), ['Tuesday.'])
})

test('a chat that closes settles its task, and words carrying it on open it and are kept', async () => {
  let { g, said, status } = await chatting()
  await deliverChild(g, 'chat', Date.now() + 1000)
  equal(await status(), 'done')
  await g.apply(
    await carriedOn(g, { session: 'chat', body: 'Friday?', by: 'ada' }),
    { trusted: true },
  )
  equal(await status(), 'open')
  equal(await said(), ['Friday?'])
})

test('a chat that is stopped cancels its task and says why', async () => {
  let { g, status } = await chatting()
  await g.apply([entry('stop', { stop: {} })], { trusted: true })
  await deliverChild(g, 'chat')
  equal(await status(), 'cancelled')
  let [task] = await g.get(['work'])
  equal((task.cancelled as Comp).reason, 'The chat was stopped.')
})

test('a conversation no task contains keeps nothing', async () => {
  let { g } = await chatting()
  equal(await carriedOn(g, { session: 'main', body: 'Hi', by: 'ada' }), [])
})
