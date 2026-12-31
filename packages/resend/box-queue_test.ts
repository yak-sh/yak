import { assertEquals, assertRejects } from '@std/assert'
import { sleep } from '@yaks/fp'
import { clock, test } from '@yaks/testing'
import { memoryBucket } from '../blob/testing.ts'
import { MailPending } from '@yaks/host/senders'
import { PollUnavailable, queue } from './box-queue.ts'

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
      (_, domain) => {
        verified.push(
          !!domain?.records.length &&
            domain.records.every((record) => record.arrived),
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

let bucketUnavailable = () =>
  new Error(
    'get: Please look at https://www.cloudflarestatus.com for issues or contact customer support. (10043)',
  )

test('a stalled job read does not delay healthy jobs or the next page', async () => {
  let time = clock(), { bucket, held } = memoryBucket()
  let slow = 'platform/resend-box/jobs/setup/mail.slow.example'
  let calls = 0
  let pending = queue(
    {
      ...bucket,
      list: async (opts) => {
        let listed = await bucket.list(opts)
        return opts.cursor ? { ...listed, objects: [], truncated: false } : {
          ...listed,
          truncated: true,
          cursor: 'next',
        }
      },
      get: async (key) => {
        if (key === slow && ++calls === 1) {
          await sleep(6_299, undefined, time)
          throw bucketUnavailable()
        }
        return await bucket.get(key)
      },
    },
    time.now,
    (ms, signal) => sleep(ms, signal, time),
  )
  let waiting = { op: 'setup', name: 'mail.slow.example' } as const
  let ready = { op: 'setup', name: 'mail.ready.example' } as const
  for (let { name } of [waiting, ready]) {
    await assertRejects(() => pending.domains.setup(name), MailPending)
  }
  let reply = pending.work(undefined, () => Promise.resolve(true), time)
  await time.advance(3_000)
  assertEquals(await reply, {
    jobs: [{ id: 'setup/mail.ready.example', job: ready, sender: true }],
    cursor: 'next',
  })
  assertEquals((await pending.work('next', undefined, time)).jobs, [])
  assertEquals(held.has(slow), true)
  await time.advance(10_000)
  assertEquals(calls, 1)
  let later = await pending.work(undefined, undefined, time)
  assertEquals(later.jobs.map(({ job }) => job), [ready, waiting])
})

test('an exhausted job read does not fail the rest of the page', async () => {
  let { bucket } = memoryBucket()
  let pending = queue(
    {
      ...bucket,
      get: (key) =>
        key.endsWith('/setup/mail.slow.example')
          ? Promise.reject(bucketUnavailable())
          : bucket.get(key),
    },
    () => 0,
    () => Promise.resolve(),
  )
  for (let name of ['mail.slow.example', 'mail.ready.example']) {
    await assertRejects(() => pending.domains.setup(name), MailPending)
  }
  assertEquals((await pending.work()).jobs.map(({ id }) => id), [
    'setup/mail.ready.example',
  ])
})

test('an unavailable listing cannot masquerade as an empty page', async () => {
  let time = clock(), { bucket } = memoryBucket()
  let pending = queue({
    ...bucket,
    list: async (opts) => {
      await sleep(6_000, undefined, time)
      return await bucket.list(opts)
    },
  })
  let check = assertRejects(
    () => pending.work(undefined, undefined, time),
    PollUnavailable,
  )
  await time.advance(3_000)
  await check
  await time.advance(3_000)
})

test('a stalled listing is asked again and the poll answers in time', async () => {
  let time = clock(), { bucket } = memoryBucket()
  let lists = 0
  let pending = queue({
    ...bucket,
    list: async (opts) => {
      if (++lists === 1) await sleep(6_000, undefined, time)
      return await bucket.list(opts)
    },
  }, time.now)
  let name = 'mail.example.org'
  await assertRejects(() => pending.domains.setup(name), MailPending)
  let reply = pending.work(undefined, undefined, time)
  await time.advance(1_000)
  await time.advance(2_000)
  assertEquals((await reply).jobs.map(({ id }) => id), [`setup/${name}`])
  assertEquals(lists, 2)
  await time.advance(3_000)
})

test('a removal is done once kept, and a later setup waits for it', async () => {
  let { bucket } = memoryBucket()
  let box = queue(bucket)
  let name = 'mail.example.org'
  let records = [{ type: 'MX', name, value: 'in.example.org', arrived: true }]
  let ids = async () => (await box.work()).jobs.map(({ id }) => id)
  let finish = (id: string, domain: { records: typeof records } | null) =>
    box.complete(
      { id, result: { domain: domain && { name, ...domain } } },
      () => Promise.reject(new Error('No mail expected')),
      () => Promise.resolve(),
    )
  await assertRejects(() => box.domains.setup(name), MailPending)

  // It replaces the setup still waiting, and reading does not undo it.
  await box.domains.remove(name)
  assertEquals(await box.domains.read(name), undefined)
  assertEquals(await ids(), [`remove/${name}`])

  // Set up again before the box has removed it: the removal goes first.
  await assertRejects(() => box.domains.setup(name), MailPending)
  await assertRejects(() => box.domains.read(name), MailPending)
  // So an answer to the setup it replaced, arriving late, changes nothing.
  await finish(`setup/${name}`, { records })
  await assertRejects(() => box.domains.read(name), MailPending)
  assertEquals(await ids(), [`remove/${name}`])
  await finish(`remove/${name}`, null)
  assertEquals(await ids(), [`setup/${name}`])
  await finish(`setup/${name}`, { records })
  assertEquals(await box.domains.read(name), { name, records })
  assertEquals(await ids(), [])
})

test('a domain the provider no longer has is set up again when read', async () => {
  let { bucket } = memoryBucket()
  let now = 0
  let box = queue(bucket, () => now)
  let name = 'mail.example.org'
  let records = [{ type: 'MX', name, value: 'in.example.org', arrived: true }]
  let finish = (
    id: string,
    domain: { name: string; records: typeof records } | null,
  ) =>
    box.complete(
      { id, result: { domain } },
      () => Promise.reject(new Error('No mail expected')),
      () => Promise.resolve(),
    )
  await assertRejects(() => box.domains.setup(name), MailPending)
  await finish(`setup/${name}`, { name, records })
  now += 60_001
  await box.domains.read(name)
  await finish(`read/${name}`, null)
  await assertRejects(() => box.domains.read(name), MailPending)
  assertEquals((await box.work()).jobs.map(({ id }) => id), [`setup/${name}`])
})

test('the last uses asked for are the ones the box sets up', async () => {
  let { bucket } = memoryBucket()
  let { domains, work } = queue(bucket)
  let name = 'mail.example.org'
  let send = { sends: true, receives: false }
  await assertRejects(() => domains.setup(name), MailPending)
  await assertRejects(() => domains.setup(name, send), MailPending)
  assertEquals((await work()).jobs.map(({ job }) => job), [
    { op: 'setup', name, uses: send },
  ])
})
