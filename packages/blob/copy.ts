// A second bucket's copy of chosen keys of a first: a key the first bucket
// takes is copied over as its bucket's notice of it arrives through a queue,
// and copied back when the first one loses it. Only bytes that cannot be made
// again belong in it (a person's photos), and only keys that name their bytes
// (a content address), so a copy once made never goes stale.
//
// Nothing here deletes: what the copy holds goes only where its host deletes
// it on purpose.
import { type Bucket, bucketObjects, type Objects } from './object.ts'

/**
 * Whether `to` holds the bytes at `key` once this answers: already there,
 * or copied from `from` as they stream, without holding them whole. False
 * where neither holds them. A copy is made one way and a restore the other.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { bucketObjects, encode } from '@yaks/blob'
 * import { copied } from '@yaks/blob/copy'
 * import { memoryBucket } from './testing.ts'
 *
 * let [a, b] = [memoryBucket(), memoryBucket()]
 * let [from, to] = [bucketObjects(a.bucket), bucketObjects(b.bucket)]
 * await from.put('photo', encode('a wedding'))
 * equal(await copied(from, to, 'photo'), true)
 * equal(await to.read('photo'), encode('a wedding'))
 * equal(await copied(from, to, 'lost'), false)
 * ```
 */
export let copied = async (
  from: Objects,
  to: Objects,
  key: string,
): Promise<boolean> => {
  if (await to.has(key)) return true
  let held = await from.open(key)
  if (!held) return false
  await to.put(key, { stream: await held.read(), size: held.size })
  return true
}

/** One message a queue delivers, as Cloudflare Queues hands it. */
export type Message = {
  body: unknown
  attempts: number
  ack(): void
  retry(options?: { delaySeconds?: number }): void
}

/** What a queue delivers at once. */
export type Batch = { queue: string; messages: readonly Message[] }

/** Where more messages are sent: the same queue, as a producer binding. */
export type Sender = {
  send(body: unknown): Promise<unknown>
  sendBatch(messages: { body: unknown }[]): Promise<unknown>
}

/** What a sweep asks: every key under `prefix` (all of them by default), a
 * page at a time from `cursor`. */
export type Sweep = { prefix?: string; cursor?: string }

/** The bucket copied, the bucket copied into, which keys are copied, and the
 * queue that sends the notices on. */
export type Copies = {
  from: Bucket
  to: Bucket
  keys: RegExp
  send: Sender
  /** keys listed a page (default 1000, R2's most) */
  page?: number
}

// A queue takes at most a hundred messages in one send.
let SEND = 100

// A failed copy waits longer each time: half a minute doubling to an hour.
let wait = (attempts: number) => Math.min(30 * 2 ** (attempts - 1), 3600)

/**
 * A queue's batch handled: each notice that the first bucket took an object
 * (R2's event notification, `{object: {key}}`) copies its key when `keys`
 * takes it, and a sweep (`{sweep: {prefix?, cursor?}}`) lists a page of the
 * first bucket, sends a notice for each key it takes, and sends itself on for
 * the next page. A sweep is how keys the bucket held before its notices began
 * are copied, and how any notice the queue gave up on is made good: started
 * once, it walks the whole bucket. A copy already made is not made again.
 *
 * Each message is acknowledged once its work is done, and one that failed is
 * delivered again later. The first failure is thrown once the batch is done,
 * so the Worker's boundary reports it.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { encode } from '@yaks/blob'
 * import { copies, type Message } from '@yaks/blob/copy'
 * import { memoryBucket } from './testing.ts'
 *
 * let [a, b] = [memoryBucket(), memoryBucket()]
 * let sent: unknown[] = []
 * let send = {
 *   send: async (body: unknown) => void sent.push(body),
 *   sendBatch: async (all: { body: unknown }[]) =>
 *     void sent.push(...all.map((m) => m.body)),
 * }
 * let copy = copies({ from: a.bucket, to: b.bucket, keys: /photos\//, send })
 * await a.bucket.put('photos/1', encode('the vows'))
 * await a.bucket.put('drafts/2', encode('a sketch'))
 * let message = (body: unknown): Message =>
 *   ({ body, attempts: 1, ack: () => {}, retry: () => {} })
 * await copy({ queue: 'copies', messages: [message({ sweep: {} })] })
 * equal(sent, [{ object: { key: 'photos/1' } }])
 * await copy({ queue: 'copies', messages: sent.map(message) })
 * equal([...b.held.keys()], ['photos/1'])
 * ```
 */
export let copies = (o: Copies): (batch: Batch) => Promise<void> => {
  let from = bucketObjects(o.from), to = bucketObjects(o.to)
  let swept = async ({ prefix = '', cursor }: Sweep) => {
    let page = await o.from.list({ prefix, cursor, limit: o.page ?? 1000 })
    let keys = page.objects.map((object) => object.key)
      .filter((key) => o.keys.test(key))
    for (let n = 0; n < keys.length; n += SEND) {
      await o.send.sendBatch(
        keys.slice(n, n + SEND).map((key) => ({ body: { object: { key } } })),
      )
    }
    if (page.truncated) {
      await o.send.send({ sweep: { prefix, cursor: page.cursor } })
    }
  }
  let handled = (body: unknown) => {
    let { object, sweep } = (body ?? {}) as {
      object?: { key?: string }
      sweep?: Sweep
    }
    if (sweep) return swept(sweep)
    let key = object?.key
    return key && o.keys.test(key) ? copied(from, to, key) : undefined
  }
  return async (batch: Batch) => {
    let failed: unknown[] = []
    await Promise.all(batch.messages.map(async (message) => {
      try {
        await handled(message.body)
        message.ack()
      } catch (error) {
        failed.push(error)
        message.retry({ delaySeconds: wait(message.attempts) })
      }
    }))
    if (failed.length) throw failed[0]
  }
}
