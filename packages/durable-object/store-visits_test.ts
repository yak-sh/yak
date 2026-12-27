import { equal, test } from '@yaks/testing'
import { storeVisits } from './store-visits.ts'

test('a pending draft drains current visits and blocks new ones', async () => {
  let store = storeVisits(() => false)
  let leaveFirst = await store.enter(false)
  let leaveSecond = await store.enter(false)
  let seen: string[] = []
  let draft = store.enter(true).then((leave) => {
    seen.push('draft')
    return leave
  })
  let third = store.enter(false).then((leave) => {
    seen.push('third')
    leave()
  })
  leaveFirst()
  await Promise.resolve()
  equal(seen, [])
  leaveSecond()
  let leaveDraft = await draft
  equal(seen, ['draft'])
  leaveDraft()
  await third
  equal(seen, ['draft', 'third'])
})

test('a visit queued across a restore requests a runtime reset', async () => {
  let rewound = false
  let store = storeVisits(() => rewound)
  let leave = await store.enter(true)
  let queued = store.enter(false).catch((error) => error)
  rewound = true
  leave()
  let answer = await queued
  equal([answer.retryable, answer.durableObjectReset], [true, true])
})
