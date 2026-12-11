import { equal, test, throws } from '@yaks/testing'
import { type Bucket, bucketObjects, encode } from './mod.ts'
import { copied, copies, type Message } from './copy.ts'
import { memoryBucket } from './testing.ts'
import { queues } from './worker.ts'

// Two buckets, a copier between them over a queue held in memory, and each
// message's fate as the copier left it.
let fixture = (o: { page?: number; to?: Partial<Bucket> } = {}) => {
  let a = memoryBucket(), b = memoryBucket()
  let queued: unknown[] = []
  let fates: string[] = []
  let send = {
    send: (body: unknown) => Promise.resolve(void queued.push(body)),
    sendBatch: (all: { body: unknown }[]) =>
      Promise.resolve(void queued.push(...all.map((m) => m.body))),
  }
  let to: Bucket = { ...b.bucket, ...o.to }
  let copy = copies({
    from: a.bucket,
    to,
    keys: /\/blobs\//,
    send,
    page: o.page,
  })
  let message = (body: unknown, attempts = 1): Message => ({
    body,
    attempts,
    ack: () => void fates.push('ack'),
    retry: (r) => void fates.push(`retry ${r?.delaySeconds}`),
  })
  // Delivers what is queued, as the queue would, until nothing is.
  let drain = async () => {
    while (queued.length) {
      let messages = queued.splice(0).map((body) => message(body))
      await copy({ queue: 'copies', messages })
    }
  }
  let put = (...keys: string[]) =>
    Promise.all(keys.map((key) => a.bucket.put(key, encode(key))))
  return { a, b, queued, fates, copy, message, drain, put }
}

test('a sweep copies every key it takes, a page at a time, and nothing else', async () => {
  let f = fixture({ page: 2 })
  await f.put('ada/notes/blobs/1', 'ada/notes/blobs/2', 'ada/notes/app.js')
  await f.put('bo/cake/blobs/3')
  f.queued.push({ sweep: {} })
  await f.drain()
  equal([...f.b.held.keys()].sort(), [
    'ada/notes/blobs/1',
    'ada/notes/blobs/2',
    'bo/cake/blobs/3',
  ])
  equal(f.b.held.get('bo/cake/blobs/3'), encode('bo/cake/blobs/3'))
})

test('a sweep under a prefix lists only that prefix', async () => {
  let f = fixture()
  await f.put('ada/notes/blobs/1', 'bo/cake/blobs/3')
  f.queued.push({ sweep: { prefix: 'bo/' } })
  await f.drain()
  equal([...f.b.held.keys()], ['bo/cake/blobs/3'])
})

test('a notice of a key gone or not taken copies nothing and is acknowledged', async () => {
  let f = fixture()
  await f.put('ada/notes/app.js')
  await f.copy({
    queue: 'copies',
    messages: [
      f.message({ object: { key: 'ada/notes/app.js' } }),
      f.message({ object: { key: 'ada/notes/blobs/gone' } }),
      f.message({ action: 'DeleteObject' }),
    ],
  })
  equal([f.b.held.size, f.fates], [0, ['ack', 'ack', 'ack']])
})

test('a copy that fails is delivered again later and thrown, the others kept', async () => {
  let f = fixture({
    to: { put: (key) => Promise.reject(new Error(`no room for ${key}`)) },
  })
  await f.put('ada/notes/blobs/1')
  await f.b.bucket.put('ada/notes/blobs/2', encode('copied before'))
  await f.put('ada/notes/blobs/2')
  await throws(
    () =>
      f.copy({
        queue: 'copies',
        messages: [
          f.message({ object: { key: 'ada/notes/blobs/1' } }, 3),
          f.message({ object: { key: 'ada/notes/blobs/2' } }),
        ],
      }),
    'no room for ada/notes/blobs/1',
  )
  equal(f.fates.sort(), ['ack', 'retry 120'])
})

test('a restore puts back what the copy holds, and only that', async () => {
  let f = fixture()
  let [lost, copy] = [bucketObjects(f.a.bucket), bucketObjects(f.b.bucket)]
  await copy.put('ada/notes/blobs/1', encode('the vows'))
  equal(await copied(copy, lost, 'ada/notes/blobs/1'), true)
  equal(await lost.read('ada/notes/blobs/1'), encode('the vows'))
  equal(await copied(copy, lost, 'ada/notes/blobs/2'), false)
})

test('the Worker facet copies on its queue, and refuses a batch with no copy bound', async () => {
  let f = fixture()
  await f.put('ada/notes/blobs/1')
  let send = {
    send: () => Promise.resolve(),
    sendBatch: () => Promise.resolve(),
  }
  let o = { queue: 'copies', from: f.a.bucket, send, keys: '/blobs/' }
  let batch = {
    queue: 'copies',
    messages: [f.message({ object: { key: 'ada/notes/blobs/1' } })],
  }
  await throws(() => queues(o).copies(batch), 'no bucket to copy copies into')
  await queues({ ...o, to: f.b.bucket }).copies(batch)
  equal([...f.b.held.keys()], ['ada/notes/blobs/1'])
})
