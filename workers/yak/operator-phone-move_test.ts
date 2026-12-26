// What an older Operator kept of phones moves to @yaks/phone's words, starting
// nothing, and reads as it did.
import { equal, test } from '@yaks/testing'
import { identityEid } from '@yaks/graph'
import { chosen } from '@yaks/connections/own-numbers'
import { seenBy } from '@yaks/operator/operator-access'
import { phoneBackfill, PHONES } from '@yaks/operator/phone-move'
import { durable } from '../../packages/durable-object/testing.ts'
import { operatorStore } from './operator-store.ts'
import { textOf } from '@yaks/operator/operator-hearing'

let id = () => crypto.randomUUID()
let [ada, bea, connection, sent] = Array.from({ length: 4 }, id)
let at = new Date().toISOString()
let [ours, theirs] = ['+12695550100', '+12695550142']
let used = { connection, number: ours, outbound: true, inbound: false }
let old = identityEid('operator_line', [connection, ours])
let store = await operatorStore(durable())
await store.g.apply([
  ...[ada, bea].map((eid) => ({ entity: { eid }, person: {} })),
  { entity: { eid: old }, operator_line: used },
  {
    entity: { eid: sent },
    doc: { body: 'Tuesday?' },
    text: { from: ours, to: theirs, at, via: 'voipms' },
    delivered: { at },
    operator_text: { person: ada },
  },
], { trusted: true })
let marks = store.marks!
marks.del(PHONES)
let seen = () =>
  Promise.all(
    [ada, bea].map(async (person) =>
      (await seenBy(store, { person, member: true })
        .read('.text&.fields=entity.eid')).length
    ),
  )
let runs = async () => (await store.g.read('.effect&.fields=entity.eid')).length

test('an older store’s numbers and texts are in @yaks/phone’s words, with nothing started', async () => {
  let before = [await seen(), await runs()]
  equal(await phoneBackfill(store), false)
  equal([await seen(), await runs()], before)
  equal(before[0], [1, 0])
  equal(await chosen(store.g, { entity: { eid: connection } }), [used])
  let [row] = await store.g.get([sent])
  equal([row.text, row.operator_text, row.doc], [
    { from: ours, to: theirs, at, via: 'voipms', for: ada },
    undefined,
    { body: 'Tuesday?' },
  ])
  equal(
    (await textOf(store, { from: theirs, to: ours }))?.entity.eid,
    sent,
  )
  equal((await store.g.read('.operator_line|.operator_text')).length, 0)
  equal([marks.get(PHONES), await phoneBackfill(store)], ['done', false])
})
