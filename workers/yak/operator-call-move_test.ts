// The lines an older Operator kept of a voice call move to @yaks/session's
// word, starting nothing, and are drawn as they were.
import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { callBackfill, CALLS } from '@yaks/operator/call-move'
import { rows } from '@yaks/operator/operator-view'
import { namer } from '@yaks/session/conversation-data'
import { durable } from '../../packages/durable-object/testing.ts'
import { operatorStore } from './operator-store.ts'

let session = crypto.randomUUID()
let parts = [{ text: 'Is it done?', start: 0, end: 900 }]
let lines = [
  { operator_call: { call: 'c', began: true, via: 'telnyx' }, notice: {} },
  {
    operator_call: { call: 'c', parts },
    notice: {},
    channel: { name: 'voice' },
  },
  { operator_call: { call: 'c', asked: true } },
  { operator_call: { call: 'c', said: true }, notice: { own: true } },
  { operator_call: { call: 'c', notes: true }, notice: {} },
].map((line, i) => ({
  entity: { eid: crypto.randomUUID() },
  entry: { session, seq: i + 1 },
  content: { body: `Line ${i}` },
  ...line,
}))
let ids = lines.map((b) => b.entity.eid)
let store = await operatorStore(durable())
await store.g.apply([{ entity: { eid: session }, session: {} }, ...lines], {
  trusted: true,
})
let marks = store.marks!
marks.del(CALLS)
let kept = () => store.g.get(ids)
let runs = async () => (await store.g.read('.effect&.fields=entity.eid')).length
let drawn = (entries: Bundle[]) => rows(entries, namer({})).map((r) => r.html)

test('an older store’s call lines are in voice_call, drawn as they were, with nothing started', async () => {
  let before = [drawn(await kept()), await runs()]
  equal(await callBackfill(store), false)
  let moved = await kept()
  equal([drawn(moved), await runs()], before)
  equal(moved.map((b) => [b.voice_call, b.notice, b.operator_call]), [
    [{ call: 'c', began: true, via: 'telnyx' }, {}, undefined],
    [{ call: 'c', parts }, {}, undefined],
    [{ call: 'c' }, undefined, undefined],
    [{ call: 'c' }, { own: true }, undefined],
    [{ call: 'c', notes: true }, {}, undefined],
  ])
  equal((await store.g.read('.operator_call')).length, 0)
  equal([marks.get(CALLS), await callBackfill(store)], ['done', false])
})
