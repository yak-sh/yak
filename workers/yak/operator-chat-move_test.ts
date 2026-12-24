// Chats that closed before closing settled their tasks have them settled once.
import { mint } from '@yaks/graph'
import { equal, test } from '@yaks/testing'
import type { Bundle, Comp } from '@yaks/graph'
import { noticeEid } from '@yaks/session'
import { CLOSED, closedBackfill } from '@yaks/operator/operator-chat-move'
import { conversationTask } from '@yaks/operator/task-rows'
import { operatorMemory } from './operator-testing.ts'

let store = operatorMemory()
let { g } = store
let main = mint(), person = mint(), space = mint()
let AT = '2026-12-01T10:00:00.000Z'
let chats = {
  settled: mint(),
  failed: mint(),
  stopped: mint(),
  running: mint(),
  calledOff: mint(),
}
let own = mint()
await g.apply([
  { entity: { eid: person }, person: {} },
  { entity: { eid: main }, session: {}, operator_session: { person, space } },
  { entity: { eid: own }, task: {}, doc: { title: 'Order the hymnals' } },
  ...Object.entries(chats).flatMap(([name, eid]): Bundle[] => [
    {
      entity: { eid },
      session: {},
      operator_session: { person, space },
      spawned: { parent: main, notice: true },
    },
    {
      entity: { eid: conversationTask(eid) },
      task: {},
      doc: { title: name },
      ...name == 'calledOff' ? { cancelled: { reason: 'Not needed.' } } : {},
    },
  ]),
], { trusted: true })
// As older code closed them: past the graph's hooks.
await g.storage.tx((tx) =>
  tx.patch(
    Object.entries(chats).filter(([name]) => name != 'running').flatMap((
      [name, eid],
    ): Bundle[] => [
      { entity: { eid }, completed: { at: AT } },
      {
        entity: { eid: noticeEid(eid) },
        entry: { session: main },
        notice: { child: eid },
        delivery: {
          child: eid,
          outcome: name == 'calledOff' ? 'settled' : name,
        },
      },
    ]),
  )
)
let kept = new Map<string, string>()
let marks = {
  get: (key: string) => kept.get(key),
  set: (key: string, value: string) => void kept.set(key, value),
}
while (await closedBackfill({ g, marks }));
let task = async (eid: string) => (await g.get([eid]))[0]
let status = (b: Bundle) => (b.task as Comp).status
let after = {
  settled: await task(conversationTask(chats.settled)),
  failed: await task(conversationTask(chats.failed)),
  stopped: await task(conversationTask(chats.stopped)),
  running: await task(conversationTask(chats.running)),
  calledOff: await task(conversationTask(chats.calledOff)),
}
let ordinary = await task(own)

test('a closed chat settles its task as the chat ended, when it ended', () => {
  equal(status(after.settled), 'done')
  equal((after.settled.completed as Comp).at, AT)
  equal(status(after.failed), 'cancelled')
  equal((after.failed.cancelled as Comp).reason, 'The chat failed.')
  equal(status(after.stopped), 'cancelled')
})

test('a chat still open, a task already called off and ordinary work stay as they are', () => {
  equal(status(after.running), 'open')
  equal((after.calledOff.cancelled as Comp).reason, 'Not needed.')
  equal(status(ordinary), 'open')
  equal(kept.get(CLOSED), 'done')
})
