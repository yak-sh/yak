import { assertEquals, assertRejects } from '@std/assert'
import { test } from '@yaks/testing'
import { memoryBucket } from '../blob/testing.ts'
import { MailPending } from '@yaks/host/senders'
import { door } from './box-door.ts'
import { queue } from './box-queue.ts'
import { path, ticket, type Work } from './box-wire.ts'

test('a failed sender key lookup leaves its job queued and answers the rest', async () => {
  let secret = 'bridge', { bucket } = memoryBucket()
  let pending = queue(bucket)
  for (let name of ['mail.busy.example', 'mail.ready.example']) {
    await assertRejects(() => pending.domains.setup(name), MailPending)
  }
  let overloaded = new Error('D1_ERROR: D1 DB is overloaded.')
  let failing = true
  let caught: unknown[] = []
  let poll = async () => {
    let response = await door(
      new Request('https://mail.example' + path, {
        headers: { authorization: 'Bearer ' + await ticket(secret, 'GET') },
      }),
      {
        secret,
        queue: pending,
        keys: {
          has: (name) =>
            failing && name === 'mail.busy.example'
              ? Promise.reject(overloaded)
              : Promise.resolve(false),
          keep: () => Promise.resolve(),
          drop: () => Promise.resolve(),
        },
        publish: () => Promise.resolve(),
        received: () => Promise.resolve(),
        caught: (error) => caught.push(error),
      },
    )
    assertEquals(response.status, 200)
    let { jobs } = await response.json() as { jobs: Work[] }
    return jobs.map(({ id, sender }) => [id, sender])
  }
  assertEquals(await poll(), [['setup/mail.ready.example', true]])
  assertEquals(caught, [overloaded])
  failing = false
  assertEquals(await poll(), [
    ['setup/mail.busy.example', true],
    ['setup/mail.ready.example', true],
  ])
  assertEquals(caught.length, 1)
})
