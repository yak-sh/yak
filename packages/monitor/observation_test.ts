import { docDoc } from '@yaks/doc'
import { type Comp, graph, identityEid } from '@yaks/graph'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { notifyDoc } from '@yaks/notify/vocab'
import { projectDoc } from '@yaks/project'
import { ram } from '@yaks/ram'
import { taskDoc } from '@yaks/task'
import { equal, ok, test, throws } from '@yaks/testing'
import { loadVocab, type VocabDoc } from '@yaks/vocab'
import { checkpoint, monitorEid, observe, type Sample } from './observation.ts'
import { docs } from './vocab.ts'

let pick = (doc: VocabDoc, ...names: string[]): VocabDoc => ({
  $defs: Object.fromEntries(names.map((name) => [name, doc.$defs![name]])),
})

let vocab = loadVocab([
  pick(kernelDoc, 'entity', 'completed', 'cancelled'),
  pick(docDoc, 'doc'),
  pick(projectDoc, 'project', 'filed'),
  pick(taskDoc, 'task', 'started'),
  pick(notifyDoc, 'knock'),
  ...docs,
], [kernelKeywords])

let project = identityEid('project', ['infrastructure'])
let operator = identityEid('project', ['operations'])
let monitor = { name: 'test install', project, runbook: '/lab/README.md' }
let eid = monitorEid(monitor.name)
let finding = { key: 'disk', title: 'disk full', detail: 'Usage passed 90%.' }
let event = {
  key: 'event/123',
  title: 'earlyoom killed a process',
  detail: 'Working set exhausted available memory.',
  at: '2026-12-03T00:00:00.000Z',
}
let observation = (second: number, sample: Partial<Sample> = {}): Sample => ({
  cursor: String(second),
  facts: { memory: { available: second }, running: true },
  checks: [finding],
  events: [],
  ...sample,
})

let fixture = async () => {
  let g = graph({ storage: ram(vocab), vocab })
  await g.apply([project, operator].map((eid) => ({
    entity: { eid },
    project: {},
  })))
  let previous = async () => (await g.get([eid], ['monitor']))[0]
  let take = async (sample: Sample) =>
    await observe(
      g,
      monitor,
      sample,
      `2026-12-03T00:00:0${sample.cursor}.000Z`,
      await previous(),
      () => operator,
    )
  return { g, take, previous }
}

test('continuing findings and replayed events file once and share a knock', async () => {
  let { g, take, previous } = await fixture()
  await take(observation(1, { events: [event] }))
  await take(observation(2, { events: [event] }))

  equal(checkpoint(await previous()), '2')
  equal(((await previous()).monitor as Comp).facts, observation(2).facts)
  let tasks = await g.read('.monitor_finding')
  equal(tasks.length, 2)
  let history = tasks.find((row) =>
    (row.monitor_finding as Comp).key == event.key
  )
  equal((history?.monitor_finding as Comp | undefined)?.firstSeen, event.at)
  let notifications = await g.read('.knock&?doc')
  equal(notifications.length, 1)
  equal((notifications[0].knock as Comp).target, operator)
  let body = (notifications[0].doc as Comp).body as string
  for (let task of tasks) {
    ok(body.includes(`#${task.entity.eid}`))
    let [work] = await g.get([task.entity.eid], ['doc'])
    ok(String((work.doc as Comp).body).includes(`#${eid}`))
  }
})

test('a healthy sample preserves open work and a later regression reopens verified work', async () => {
  let { g, take } = await fixture()
  await take(observation(1))
  await take(observation(2, { checks: [] }))
  let [task] = await g.read('.monitor_finding&?completed')
  equal(task.completed, undefined)

  await g.apply([{ entity: task.entity, completed: {} }], { trusted: true })
  ok((await g.get([task.entity.eid]))[0].completed)
  await take(observation(3))

  equal((await g.get([task.entity.eid]))[0].completed, undefined)
  equal((await g.read('.knock')).length, 2)
})

test('a stale sample cannot overwrite the committed checkpoint or create a duplicate knock', async () => {
  let { g, take, previous } = await fixture()
  await take(observation(1))

  await throws(() =>
    observe(
      g,
      monitor,
      observation(2, { events: [event] }),
      '2026-12-03T00:00:02.000Z',
      undefined,
      () => operator,
    )
  )
  equal(checkpoint(await previous()), '1')
  equal((await g.read('.monitor_finding')).length, 1)
  equal((await g.read('.knock')).length, 1)
})
