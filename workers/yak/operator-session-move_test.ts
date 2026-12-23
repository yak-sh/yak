// Conversations kept as `operator_session` move to the words any session is
// described by, and stay their person's alone throughout.
import type { Withholds } from '@yaks/model'
import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { seenBy } from '@yaks/platform/operator-access'
import { SPACED } from '@yaks/platform/operator-root'
import { workingAt } from '@yaks/platform/operator-working'
import { sessionBackfill, SESSIONS } from '@yaks/platform/operator-session-move'
import { durable } from '../../packages/durable-object/testing.ts'
import { operatorStore } from './operator-store.ts'

let id = () => crypto.randomUUID()
let [space, ada, bea, app, root, helper] = Array.from({ length: 6 }, id)
let withholds: Withholds = { outputs: ['image'], why: 'Ask in the app.' }
let old = {
  space,
  person: ada,
  administrative: true,
  channel: 'text',
  confirm: '+15550100',
  content_app: app,
  conversation: true,
  withholds,
  files: [{ key: 'a/b', name: 'b', mime: 'text/plain' }],
}
let kept = (eid: string, more: object, o: object): Bundle[] => [
  { entity: { eid }, session: {}, operator_session: o, ...more },
  {
    entity: { eid: id() },
    entry: { session: eid },
    content: { body: 'secret words' },
  },
]
let store = await operatorStore(durable())
await store.g.apply([
  { entity: { eid: space } },
  { entity: { eid: app } },
  ...[ada, bea].map((eid) => ({ entity: { eid }, person: {} })),
  ...kept(root, {}, old),
  ...kept(helper, { spawned: { parent: root } }, old),
  ...Array.from({ length: 58 }, () => kept(id(), {}, { space, person: ada }))
    .flat(),
], { trusted: true })
let marks = store.marks!
marks.del(SESSIONS)
marks.del(SPACED)
let reads = () =>
  Promise.all(
    [ada, bea].map(async (person) =>
      (await seenBy(store, { person, member: true }).read(
        '(.session|.entry)&.fields=entity.eid',
      )).length
    ),
  )
let left = async () => (await store.g.read('.operator_session')).length

test('a conversation is its person’s alone before, partway through and after its move', async () => {
  let { space: _, files: __, ...said } = old
  equal(await reads(), [120, 0])
  equal(await workingAt(store.g, root), said)
  // A closed write window leaves it as it was; the next try goes on.
  equal(await sessionBackfill({ ...store, waiting: () => 1 }), true)
  equal(await left(), 60)
  equal(await sessionBackfill(store), true)
  equal(await left(), 10)
  equal(await reads(), [120, 0])
  equal(await sessionBackfill(store), false)
  equal([await left(), marks.get(SESSIONS), marks.get(SPACED)], [
    0,
    'done',
    space,
  ])
  equal(await reads(), [120, 0])
  equal(await workingAt(store.g, root), said)
  let { conversation: ___, ...helps } = said
  equal(await workingAt(store.g, helper), helps)
})
