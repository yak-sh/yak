// Requests kept by an older release, as `operator_request`, are taken in by the
// arrival they are given: one still queued, and one that failed and is retried.
import { equal, test } from '@yaks/testing'
import type { Comp } from '@yaks/graph'
import { effectInvocation } from '@yaks/effects'
import { inputOf } from '@yaks/session/intake'
import { askedOf, lastAsked } from '@yaks/platform/operator-arrival'
import { retried } from '@yaks/platform/operator-retried'
import { queuedRequests } from '@yaks/platform/operator-request-move'
import { platform } from './directory-rows-probe.ts'
import { owned } from './directory-fixture.ts'
import { directoryOf } from './directory.ts'
import { operatorMemory, operatorModel } from './operator-testing.ts'
import { drain } from './operator-store.ts'
import { operating } from './operator.ts'
import { handleChannels } from './operator-channels.ts'
import { breakTask } from '@yaks/platform/task-rows'
import { answering } from './operator-host.ts'
import type { Ctx } from './tools.ts'

let store = operatorMemory()
let { env } = platform('operator-request-move')
let person = crypto.randomUUID()
let ctx: Ctx = { env, dir: directoryOf(env.STORE), person }
let space = await owned(ctx, 'request-move')
handleChannels(
  operating(
    store,
    env,
    operatorModel((req) =>
      Promise.resolve({
        id: crypto.randomUUID(),
        model: req.model,
        items: [{ kind: 'assistant', text: 'Done.' }],
        cost: 0,
      })
    ),
  ),
  env,
)
let answerOf = async (id: string) =>
  ((await answering(store, await store.g.get([id])))[0]
    .operator_answer as Comp | undefined)?.text

test('a break queued by older code is fixed in its app’s task, with what it said of itself kept', async () => {
  let id = crypto.randomUUID()
  let app = crypto.randomUUID(), about = crypto.randomUUID()
  await store.g.apply([{
    entity: { eid: id },
    operator_request: { space, person, channel: 'error', app, about },
    doc: { body: 'Fix this error' },
  }, effectInvocation('operator_receive', id)], { trusted: true })
  await drain(store)
  let [row, task, input] = await store.g.get([id, breakTask(app), inputOf(id)])
  let asked = askedOf(row)!
  equal([asked.app, asked.about, asked.person], [app, about, person])
  equal(!!task?.task, true)
  equal(asked.session, (input.entry as Comp).session)
  equal(await answerOf(id), 'Done.')
  equal(await store.g.read('.effect.handler=operator_receive'), [])
})

test('an older request that failed is taken in again when it is retried', async () => {
  let id = crypto.randomUUID()
  await store.g.apply([{
    entity: { eid: id },
    operator_request: { space, person, channel: 'chat' },
    doc: { body: 'Add the soup' },
    failed: { reason: 'It broke.' },
  }], { trusted: true })
  await retried(store, { person, space }, { request: id, chat: true })
  await drain(store)
  let [row] = await store.g.get([id])
  equal(!!row.failed, false)
  equal(await answerOf(id), 'Done.')
})

test('a text queued by older code keeps its person and number for what reads its conversation', async () => {
  let id = crypto.randomUUID()
  let came = { address: '+12695550142', reply_to: '+12695550100' }
  await store.g.apply([{
    entity: { eid: id },
    operator_request: { space, person, channel: 'text', ...came },
    doc: { body: 'Is it Friday?' },
  }], { trusted: true })
  await store.g.apply([effectInvocation('operator_receive', id)], {
    trusted: true,
  })
  await queuedRequests(store.g)
  let session = crypto.randomUUID()
  await store.g.apply([{ entity: { eid: session }, session: {} }], {
    trusted: true,
  })
  await store.g.apply([{
    entity: { eid: id },
    operator_arrival: { session },
  }], { trusted: true })
  let { asked } = (await lastAsked(store.g, session))!
  equal([asked.person, asked.address, asked.reply_to], [
    person,
    came.address,
    came.reply_to,
  ])
})
