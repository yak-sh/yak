// Requests kept by an older release, as `operator_request`, move to the item and
// arrival words are kept as now; one that failed is taken in when it is retried.
import { equal, test } from '@yaks/testing'
import type { Bundle, Comp } from '@yaks/graph'
import { askedOf } from '@yaks/operator/operator-arrival'
import { retried } from '@yaks/operator/operator-retried'
import { requestBackfill, REQUESTS } from '@yaks/operator/operator-request-move'
import { seenBy } from '@yaks/operator/operator-access'
import { durable } from '../../packages/durable-object/testing.ts'
import { preparedPlatform as platform } from './testing.ts'
import { owned } from '../../packages/directory/testing.ts'
import { directoryOf } from './directory.ts'
import { operatorMemory, operatorModel } from '@yaks/operator/testing'
import { drain } from '@yaks/operator/operator-drain'
import { operatorStore } from './operator-store.ts'
import { operating } from './operator-lent.ts'
import { handleChannels } from './channels-host.ts'
import { answering } from '@yaks/operator/operator-host'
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

let at = '2026-10-01T12:00:00.000Z'
let phones = { address: '+12695550142', reply_to: '+12695550100' }
let [bea, app, about, session, other] = Array.from(
  { length: 5 },
  () => crypto.randomUUID(),
)
// Each older request, and what else its row held.
let older: [Comp, Comp?][] = [
  [{ channel: 'chat', app: 'recipes', page: '/recipes/', threaded: true }],
  [{ channel: 'error', app, about }],
  [{ channel: 'platform', app }],
  [{ channel: 'machine', about, resume: session }],
  [{ channel: 'text', ...phones, via: 'telnyx' }],
  [{ channel: 'signup', ...phones }],
  [{ channel: 'voice', ...phones, via: 'telnyx', attested: true, call: 'c' }],
  [{
    channel: 'operator-handoff',
    address: 'home',
    from: session,
    from_space: other,
  }],
]
let rowOf = (request: Comp, person: string): Bundle => ({
  entity: { eid: crypto.randomUUID() },
  operator_request: { space, person, session, ...request },
  doc: { body: 'secret words' },
})

test('older requests become items whole, theirs alone throughout, and start nothing', async () => {
  let kept = await operatorStore(durable())
  let marks = kept.marks!
  let told = older.map(([request]) => rowOf(request, person))
  // Answered with no turn, as what an app told was: it names no session.
  let bare = rowOf({ channel: 'app', app }, person)
  delete (bare.operator_request as Comp).session
  let letter = {
    ...rowOf({ channel: 'letter', address: 'cy@example.com' }, person),
    mail: { from: 'cy@example.com' },
  }
  await kept.g.apply([
    { entity: { eid: space } },
    ...[app, about, other].map((eid) => ({ entity: { eid } })),
    { entity: { eid: session }, session: {} },
    ...[person, bea].map((eid) => ({ entity: { eid }, person: {} })),
    ...told,
    bare,
    letter,
    ...Array.from({ length: 50 }, () => rowOf({ channel: 'chat' }, person)),
  ], { trusted: true, now: at })
  marks.del(REQUESTS)
  let ids = [...told, bare].map((b) => b.entity.eid)
  let asked = async () => (await kept.g.get(ids)).map((b) => askedOf(b))
  let reads = () =>
    Promise.all(
      [[person, true], [person, false], [bea, true], [bea, false]].map(
        async ([who, member]) =>
          (await seenBy(kept, {
            person: String(who),
            member: !!member,
          }).read('(.operator_request|.operator_arrival)&.fields=entity.eid'))
            .length,
      ),
    )
  let left = async () => (await kept.g.read('.operator_request')).length
  let before = await asked()
  let runs = (await kept.g.read('.effect')).length
  equal([await left(), await reads()], [60, [60, 60, 0, 0]])
  // A closed write window leaves them as they were; the next try goes on.
  equal(await requestBackfill({ ...kept, waiting: () => 1 }), true)
  equal(await requestBackfill(kept), true)
  equal([await left(), await reads()], [10, [60, 60, 0, 0]])
  equal(await requestBackfill(kept), false)
  equal([await left(), await reads()], [0, [60, 60, 0, 0]])
  equal(
    await asked(),
    before.map((b) => {
      let { space: _, ...said } = b!
      return said
    }),
  )
  equal((await kept.g.read('.effect')).length, runs)
  let [held] = await kept.g.get([letter.entity.eid])
  equal([!!held.text, (held.created as Comp).at], [false, at])
  equal([marks.get(REQUESTS), await requestBackfill(kept)], ['done', false])
})
