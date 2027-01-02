// A task closed over work left in its session's checkout opens again.
import { type Bundle, type Comp, graph } from '@yaks/graph'
import { edgeDoc, edgeKeywords } from '@yaks/edge'
import { checkoutDoc } from '@yaks/git/vocab'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { machineDoc } from '@yaks/machine/vocab'
import { modelDoc } from '@yaks/model'
import { notifyDoc } from '@yaks/notify/vocab'
import { processDoc } from '@yaks/process'
import { projectDoc } from '@yaks/project/vocab'
import { ram } from '@yaks/ram'
import { sessionDoc, sessions, statusComputed } from '@yaks/session'
import { equal, test } from '@yaks/testing'
import { toolsDoc } from '@yaks/tools/vocab'
import { wakeDoc } from '@yaks/wake/vocab'
import { loadVocab } from '@yaks/vocab'
import { docDoc } from '../doc/vocab.ts'
import { provenanceDoc } from '../provenance/vocab.ts'
import { taskDoc } from '../task/comp.ts'
import { homeDoc } from './vocab.ts'
import { type Left, recoverUnlanded } from './unlanded.ts'

let vocab = loadVocab([
  kernelDoc,
  docDoc,
  taskDoc,
  edgeDoc,
  sessionDoc,
  toolsDoc,
  modelDoc,
  notifyDoc,
  processDoc,
  projectDoc,
  provenanceDoc,
  wakeDoc,
  machineDoc,
  checkoutDoc,
  homeDoc,
], [kernelKeywords, edgeKeywords])

let fixture = async (held?: Left['held'], more: Bundle[] = []) => {
  let g = graph({
    vocab,
    storage: ram(vocab, { computed: statusComputed }),
    plugins: [sessions()],
  })
  let reports: string[] = []
  await g.apply([
    {
      entity: { eid: 'tree' },
      workspace: { root: '/work' },
      worktree: { managed: true },
      checkout: { base: 'abc' },
    },
    { entity: { eid: 'work' }, task: {}, doc: { title: 'Fix it' } },
    {
      entity: { eid: 'run' },
      session: { task: 'work' },
      native: {},
      home: { workspace: 'tree' },
    },
    {
      entity: { eid: 'go' },
      entry: { session: 'run' },
      content: { body: 'Go' },
    },
    ...more,
  ], { trusted: true })
  let close = () =>
    g.apply([{
      entity: { eid: 'work' },
      completed: {},
      $actor: { via: 'run' },
    }], { trusted: true })
  await close()
  let recover = recoverUnlanded(
    g,
    () => Promise.resolve(held),
    (error) => void reports.push(String(error)),
  )
  let work = async () => (await g.get(['work']))[0]
  return { g, close, recover, work, reports }
}

let left = await fixture('dirty')
test('a task closed over unlanded work returns to its session, then to the next', async () => {
  let { g, close, recover, work, reports } = left
  equal(await recover('run'), true)
  let once = await work()
  equal(once.completed, undefined)
  equal((once.claim as Comp).session, 'run')
  equal((await g.read('.entry.session=run&.system')).length, 1)
  equal(reports.length, 0)

  await close()
  equal(await recover('run'), false)
  let twice = await work()
  equal(twice.completed, undefined)
  equal(twice.claim, undefined)
  equal((await g.read('.comment.target=work')).length, 1)
  equal(reports.length, 1)
})

let asked = await fixture('unlanded', [
  { entity: { eid: 'caller' }, session: {} },
  { entity: { eid: 'run' }, spawned: { parent: 'caller' } },
])
test('a session told once may leave unlanded work to its caller', async () => {
  let { g, close, recover, work, reports } = asked
  equal(await recover('run'), true)
  equal((await work()).completed, undefined)
  let [told] = await g.read('.entry.session=run&.system&.fields=content.body')
  let said = String((told.content as Comp).body)
  equal(said.includes('your caller decides'), true)

  await close()
  equal(await recover('run'), false)
  equal(!!(await work()).completed, true)
  equal((await g.read('.comment.target=work')).length, 0)
  equal(reports.length, 0)
})

let clean = await fixture()
test('a task closed with nothing left in its checkout stays done', async () => {
  equal(await clean.recover('run'), false)
  equal(!!(await clean.work()).completed, true)
})

let shared = await fixture('dirty', [{
  entity: { eid: 'other' },
  session: {},
  home: { workspace: 'tree' },
}])
test("work in a checkout two sessions share is not taken for either's", async () => {
  equal(await shared.recover('run'), false)
  equal(!!(await shared.work()).completed, true)
})
