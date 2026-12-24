import { edgeDoc, edgeKeywords } from '@yaks/edge'
import { docDoc } from '@yaks/doc'
import { storage as held } from '@yaks/durable-object'
import { type Bundle, graph, identityEid, type Storage } from '@yaks/graph'
import { human, idDoc } from '@yaks/id'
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
import { durable } from '../durable-object/testing.ts'
import { deliverChild } from './children.ts'
import { sessionDoc } from './comp.ts'
import { sessions } from './plugin.ts'
import { settle } from './run.ts'
import { keepActivity } from './connected-work.ts'
import { sessionDerived, statusComputed } from './status.ts'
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
], [kernelKeywords, edgeKeywords])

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
let setup = async (
  marks: Partial<Bundle>,
  legacy = false,
  storage: Storage = ram(vocab, { number: true, computed: statusComputed }),
) => {
  let g = graph({
    vocab,
    storage,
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

// A Durable Object's transaction commits when its body returns, so a guard that
// always answers a promise puts the write it guards outside the transaction.
test('a task session closes inside a Durable Object transaction', async () => {
  using db = durable()
  let told: string[] = []
  let s = held(db, vocab, {
    number: true,
    derived: sessionDerived(vocab),
    report: (e) => void told.push(e.name),
  })
  s.install()
  let hosted = await setup({ completed: {} }, false, s)
  await hosted.run()
  ok(await hosted.ended())
  await keepActivity(hosted.g, 'operator', {
    id: 'step',
    conversation: 'chat',
    agent: 'agent',
    app: 'app',
    target: 'target',
    summary: 'Read a page',
    started: '2026-01-01T00:00:00.000Z',
  })
  equal(told, [])
})

let onward = await setup({ completed: {} })
await onward.g.apply([
  { entity: { eid: 'bug' }, task: {}, claim: { session: 'run' } },
  { entity: { eid: 'fixed' }, task: {}, completed: {} },
], { trusted: true })

test('a session whose assigned task is done is told of the open task it still holds', async () => {
  await onward.run()
  let [bug, fixed] = await onward.g.get(['bug', 'fixed'])
  let told = (onward.asked[0].turnContext ?? [])
    .flatMap((i) => 'text' in i ? [i.text] : [])
    .find((text) => /assigned task .* is done/.test(text)) ?? ''
  let names = (b: Bundle) => told.includes(human(vocab)(b))
  equal([names(bug), names(fixed)], [true, false])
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

// A run that failed and let its claim go, then the input that resumes it.
let resume = async (marks: Partial<Bundle> = {}) => {
  let one = await setup({})
  await one.g.apply([
    { entity: { eid: 'next' }, native: {}, session: { task: 'task' } },
    { entity: { eid: 'halt' }, entry: { session: 'run' }, stop: {} },
    { entity: { eid: 'task' }, ...marks },
  ], { trusted: true })
  let holder = async () =>
    ((await one.g.get(['task'], ['claim']))[0]?.claim as
      | { session: string }
      | undefined)?.session
  let again = () => one.g.apply([input('go on')], { trusted: true })
  return { ...one, holder, again }
}

let back = await resume()
test('a resumed session takes back the task it was started for', async () => {
  equal(await back.holder(), undefined)
  await back.again()
  equal(await back.holder(), 'run')
})

let passed = await resume({ claim: { session: 'next' } })
test('a resumed session leaves its task to the session that holds it, and is told', async () => {
  await passed.again()
  equal(await passed.holder(), 'next')
  await passed.run()
  let [req] = passed.asked
  let [next] = await passed.g.get(['next'])
  let told = `now held by session ${human(vocab)(next)},`
  let says = (items: typeof req.items = []) =>
    items.some((i) => 'text' in i && i.text.includes(told))
  // After the transcript, whose cached prefix it leaves as it was.
  equal([says(req.items), says(req.turnContext)], [false, true])
})

let finished = await resume({ completed: {} })
let stuck = await resume({ blocked: { on: 'a key' } })
test('a resume claims no finished or blocked task', async () => {
  await finished.again()
  await stuck.again()
  equal([await finished.holder(), await stuck.holder()], [undefined, undefined])
})
