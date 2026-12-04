import { assertEquals, assertRejects } from '@std/assert'
import { test } from '@yaks/testing'
import { memoryBucket } from '../blob/testing.ts'
import { MailPending, queue } from './box-queue.ts'

test('box domain work survives a restart and keeps the provider records', async () => {
  let { bucket } = memoryBucket()
  let name = 'mail.example.org'
  await assertRejects(() => queue(bucket).domains.setup(name), MailPending)
  let now = 0
  let pending = queue(bucket, () => now)
  let { jobs: [work] } = await pending.work()
  let record = {
    type: 'MX',
    name,
    value: 'incoming.example.org',
    arrived: false,
  }
  let verified: boolean[] = []
  let complete = (id: string, arrived: boolean) =>
    pending.complete(
      { id, result: { domain: { name, records: [{ ...record, arrived }] } } },
      () => Promise.reject(new Error('No mail expected')),
      (_, records) => {
        verified.push(
          !!records?.length && records.every((record) => record.arrived),
        )
        return Promise.resolve()
      },
    )
  await complete(work.id, false)
  assertEquals(await pending.domains.setup(name), { name, records: [record] })
  assertEquals((await pending.work()).jobs, [])
  now += 60_000
  let { jobs: [read] } = await pending.work()
  assertEquals(read.job, { op: 'read', name })
  await complete(read.id, true)
  assertEquals(await pending.domains.read(name), {
    name,
    records: [{ ...record, arrived: true }],
  })
  assertEquals(verified, [false, true])
  assertEquals((await pending.work()).jobs, [])
})

test('a completion waits out an internal error from the bucket', async () => {
  let { bucket } = memoryBucket()
  let name = 'mail.example.org'
  let failures = 1
  let flaky = {
    ...bucket,
    put: (key: string, value: Parameters<typeof bucket.put>[1]) =>
      key.includes('/domains/') && failures-- > 0
        ? Promise.reject(
          new Error(
            'put: We encountered an internal error. Please try again. (10001)',
          ),
        )
        : bucket.put(key, value),
  }
  let waits: number[] = []
  let pending = queue(flaky, () => 0, (ms) => {
    waits.push(ms)
    return Promise.resolve()
  })
  await assertRejects(() => pending.domains.setup(name), MailPending)
  let { jobs: [work] } = await pending.work()
  let records = [{ type: 'MX', name, value: 'in.example.org', arrived: true }]
  await pending.complete(
    { id: work.id, result: { domain: { name, records } } },
    () => Promise.reject(new Error('No mail expected')),
    () => Promise.resolve(),
  )
  assertEquals(waits.length, 1)
  assertEquals(await pending.domains.setup(name), { name, records })
  assertEquals((await pending.work()).jobs, [])
})
