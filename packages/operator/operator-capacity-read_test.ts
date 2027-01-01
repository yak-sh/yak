import { parseHTML } from 'linkedom'
import { equal, test } from '@yaks/testing'
import { roomWait } from '@yaks/session'
import { conversationOf, operatorRead } from './operator-host.ts'
import { operatorMemory } from './testing.ts'

test('the conversation and operator_read report the same live capacity wait', async () => {
  let store = operatorMemory()
  let session = crypto.randomUUID()
  let person = crypto.randomUUID()
  let space = crypto.randomUUID()
  let input = crypto.randomUUID()
  let now = Date.now()
  await store.g.apply([
    { entity: { eid: session }, session: { id: session, operator: true } },
    {
      entity: { eid: input },
      entry: { session, seq: 1 },
      intake: { item: crypto.randomUUID() },
      content: { body: 'Make a draft.' },
    },
    {
      entity: { eid: session },
      room_wait: roomWait({
        lane: 'code',
        reason: 'No plan has room.',
        urgency: 1,
        now,
      }),
    },
  ], { trusted: true })
  let read = () =>
    operatorRead(store, { space, person, administrative: true }, {
      task: session,
      maxBytes: 2048,
    })
  let words =
    'Waiting for capacity: No plan has room. Queue position 1 of 1 in the code queue.'
  equal((await read())?.capacity?.text, words)
  let page = await conversationOf(store, '/chat', session)
  equal(
    parseHTML(page.html).document.querySelector('[data-now]')?.textContent,
    words,
  )

  await store.g.apply([{ entity: { eid: session }, room_wait: null }], {
    trusted: true,
  })
  equal((await read())?.capacity, undefined)
  let resumed = await conversationOf(store, '/chat', session)
  equal(resumed.now?.includes('Waiting for capacity'), false)
  equal(resumed.standing == page.standing, false)
})
