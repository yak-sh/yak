import { equal, test, throws } from '@yaks/testing'
import { status } from '@yaks/graph/errors'
import { Unsent } from '@yaks/host/senders'
import { answered } from './doh.ts'
import type { Reply } from './doh.ts'

test('a failed lookup keeps the reply it failed on as its cause', async () => {
  for (let Status of [2, 5]) {
    let reply: Reply = { Status }
    let failed = await throws(() => answered(reply, 'ada.com', 'NS')) as Error
    equal(failed.cause, reply)
  }
})

test('SERVFAIL is a warning, and a status it does not expect is a bug', async () => {
  equal(
    status(await throws(() => answered({ Status: 2 }, 'ada.com', 'NS'))),
    503,
  )
  for (let Status of [1, 4]) {
    equal(
      status(await throws(() => answered({ Status }, 'ada.com', 'NS'))),
      500,
    )
  }
})

test('REFUSED is the DNS server not answering for now', async () => {
  let failed = await throws(() => answered({ Status: 5 }, 'ada.com', 'NS'))
  equal([failed instanceof Unsent, status(failed)], [true, 503])
})

test('records and no such name are answers, not failures', () => {
  equal(answered({ Status: 0, Answer: [] }, 'ada.com', 'NS').Status, 0)
  equal(answered({ Status: 3 }, 'ada.com', 'NS').Status, 3)
})
