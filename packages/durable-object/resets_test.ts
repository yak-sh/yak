import { resolvers } from '@yaks/fp'
import { clock, equal, test } from '@yaks/testing'
import { fenced, fencedBindings, STALLED } from './resets.ts'

test('a call that never answers within its wait names the stall and fails with STALLED', async () => {
  let time = clock(0)
  let lapsed: unknown[][] = []
  let bucket = fenced(
    { get: (_key: string) => new Promise<string>(() => {}) },
    { get: 10_000 },
    time,
    (call, key) => {
      lapsed.push([call, key])
    },
  )
  let answer = bucket.get('k').then(
    () => 'answered',
    (e: Error) => e.message,
  )
  await time.advance(9_000)
  equal(lapsed, [])
  await time.advance(2_000)
  equal(await answer, STALLED)
  equal(lapsed, [['get', 'k']])
})

test('a stalled call fails once its lapse is done, with the error the lapse heard', async () => {
  let time = clock(0), told = resolvers<void>()
  let heard: Error[] = [], failed: unknown[] = []
  let bucket = fenced(
    { get: (_key: string) => new Promise<string>(() => {}) },
    { get: 10_000 },
    time,
    (_call, _key, error) => {
      heard.push(error)
      return told.promise
    },
  )
  let answer = bucket.get('k').catch((e) => failed.push(e))
  await time.advance(11_000)
  equal([heard.length, failed.length], [1, 0])
  told.resolve()
  await answer
  equal(failed[0] == heard[0], true)
})

test('a hedged read whose sibling answers is not a stall', async () => {
  let time = clock(0)
  let lapsed = 0
  let calls = 0
  let bucket = fenced(
    {
      get: (_key: string) => {
        calls++
        return calls == 1
          ? new Promise<string>(() => {})
          : Promise.resolve('held')
      },
    },
    { get: { answer: 10_000, hedged: true } },
    time,
    () => {
      lapsed++
    },
  )
  void bucket.get('k')
  await time.advance(1_000)
  equal(await bucket.get('k'), 'held')
  await time.advance(20_000)
  equal(lapsed, 0)
})

test('a queue send that never answers is a stall, though a later send answered', async () => {
  let time = clock(0)
  let lapsed: unknown[][] = []
  let calls = 0
  let queue = fenced(
    {
      send: (_rows: unknown[]) => {
        calls++
        return calls == 1
          ? new Promise<string>(() => {})
          : Promise.resolve('sent')
      },
    },
    { send: 10_000 },
    time,
    (call, key) => {
      lapsed.push([call, key])
    },
  )
  let answer = queue.send([]).then(
    () => 'answered',
    (e: Error) => e.message,
  )
  await time.advance(1_000)
  equal(await queue.send([]), 'sent')
  await time.advance(10_000)
  equal(await answer, STALLED)
  equal(lapsed.length, 1)
})

test('a write that never answers is a stall, though another to its key answered', async () => {
  let time = clock(0), lapsed: unknown[][] = [], calls = 0
  let bucket = fenced(
    {
      put: (_key: string, _value: string) =>
        ++calls == 1 ? new Promise<string>(() => {}) : Promise.resolve('kept'),
    },
    { put: 10_000 },
    time,
    (call, key) => void lapsed.push([call, key]),
  )
  let answer = bucket.put('k', 'a').catch((e: Error) => e.message)
  await time.advance(1_000)
  equal(await bucket.put('k', 'b'), 'kept')
  await time.advance(9_000)
  equal([await answer, lapsed], [STALLED, [['put', 'k']]])
})

test("a call's wait can come from its arguments, and none is no limit", async () => {
  let time = clock(0), lapsed: unknown[] = []
  let bucket = fenced(
    { put: (_key: string, _size?: number) => new Promise<string>(() => {}) },
    { put: { answer: (_key, size) => size as number | undefined } },
    time,
    (_call, key) => void lapsed.push(key),
  )
  void bucket.put('large', 300).catch(() => {})
  void bucket.put('small', 100).catch(() => {})
  void bucket.put('stream')
  await time.advance(299)
  equal(lapsed, ['small'])
  await time.advance(100_000)
  equal(lapsed, ['small', 'large'])
})

test('a wait that moves is counted from its last move, and not while it is off', async () => {
  let time = clock(0), lapsed: unknown[][] = []
  let wait!: (ms?: number) => void
  let bucket = fenced(
    { put: (_key: string) => new Promise<string>(() => {}) },
    { put: { answer: () => (moved) => void (wait = moved)(100) } },
    time,
    (call, key) => void lapsed.push([call, key]),
  )
  let answer = bucket.put('k').catch((e: Error) => e.message)
  await time.advance(99)
  wait(100)
  await time.advance(99)
  wait()
  await time.advance(1_000)
  wait(100)
  await time.advance(99)
  equal(lapsed, [])
  await time.advance(1)
  equal([await answer, lapsed], [STALLED, [['put', 'k']]])
  wait(100)
  equal(time.pending(), 0)
})

test('a call that answered is never a stall, though its wait moves again', async () => {
  let time = clock(0), wait!: (ms?: number) => void
  let bucket = fenced(
    { put: (_key: string) => Promise.resolve('kept') },
    { put: { answer: () => (moved) => void (wait = moved)(100) } },
    time,
    () => {
      throw new Error('lapsed')
    },
  )
  equal(await bucket.put('k'), 'kept')
  wait(100)
  equal(time.pending(), 0)
})

test('a call on an answer given at once is bounded by its own arguments', async () => {
  let time = clock(0), lapsed: unknown[][] = []
  let bucket = fenced(
    {
      resume: (_key: string) => ({
        id: 'up',
        part: (_n: number, _size: number) => new Promise<string>(() => {}),
      }),
    },
    {
      resume: {
        body: () => ({ part: { answer: (_n, size) => size as number } }),
      },
    },
    time,
    (call, key) => void lapsed.push([call, key]),
  )
  let up = bucket.resume('k')
  equal(up.id, 'up')
  let answer = up.part(1, 300).catch((e: Error) => e.message)
  await time.advance(299)
  equal(lapsed, [])
  await time.advance(1)
  equal([await answer, lapsed], [STALLED, [['resume part', 'k']]])
})

test('an answer of null is an answer, not a stall', async () => {
  let time = clock(0)
  let lapsed = 0
  let bucket = fenced(
    { head: (_key: string) => Promise.resolve(null as string | null) },
    { head: 10_000 },
    time,
    () => {
      lapsed++
    },
  )
  equal(await bucket.head('missing'), null)
  await time.advance(10_000)
  equal(lapsed, 0)
})

test('a call with no wait, and a value that is not a call, pass through unchanged', async () => {
  let bucket = fenced(
    { put: (_key: string) => Promise.resolve('stored'), name: 'BLOBS' },
    { get: 10_000 },
    clock(0),
    () => {
      throw new Error('lapsed')
    },
  )
  equal(await bucket.put('k'), 'stored')
  equal(bucket.name, 'BLOBS')
})

test('a binding swapped in after the bindings were fenced is fenced too', async () => {
  let time = clock(0)
  let lapsed: unknown[][] = []
  let env: { BLOBS?: { get(key: string): Promise<string> } } = {}
  let live = fencedBindings(
    env,
    { BLOBS: { get: 10_000 } },
    time,
    (binding) => (call, key) => {
      lapsed.push([binding, call, key])
    },
  )
  env.BLOBS = { get: (_key: string) => new Promise<string>(() => {}) }
  let answer = live.BLOBS!.get('k').then(
    () => 'answered',
    (e: Error) => e.message,
  )
  await time.advance(10_000)
  equal(await answer, STALLED)
  equal(lapsed, [['BLOBS', 'get', 'k']])
})

let bodies = (...answers: (() => Promise<string>)[]) => {
  let time = clock(1_000), lapses: unknown[][] = []
  let bucket = fenced(
    {
      get: (_key: string) =>
        Promise.resolve({ size: 3, text: answers.shift()! }),
    },
    {
      get: {
        answer: 100,
        body: ({ size = 0 }) => ({ text: 100 * size }),
        hedged: true,
      },
    },
    time,
    (call, key) => void lapses.push([call, key]),
  )
  return { time, lapses, bucket }
}
let hangs = () => new Promise<string>(() => {})

test('a read that answers but never sends its bytes fails with STALLED', async () => {
  let { time, lapses, bucket } = bodies(hangs)
  let object = await bucket.get('a')
  equal(object.size, 3)
  let bytes = object.text().catch((e) => e.message)
  await time.advance(299)
  equal(lapses, [])
  await time.advance(1)
  equal(lapses, [['get text', 'a']])
  equal(await bytes, STALLED)
})

test('bytes a second read of the key delivered excuse the first', async () => {
  let { time, lapses, bucket } = bodies(hangs, () => Promise.resolve('abc'))
  void (await bucket.get('a')).text()
  await time.advance(50)
  equal(await (await bucket.get('a')).text(), 'abc')
  await time.advance(300)
  equal(lapses, [])
})

// A bucket whose one object is the stream `feed` writes to, 100 ms a chunk.
let streams = () => {
  let time = clock(1_000), lapses: unknown[][] = [], ended: unknown[] = []
  let feed!: ReadableStreamDefaultController<string>
  let body = new ReadableStream<string>({
    start: (controller) => void (feed = controller),
    cancel: (reason) => void ended.push(reason),
  })
  let bucket = fenced(
    { get: (_key: string) => Promise.resolve({ size: 3, body }) },
    { get: { answer: 100, body: () => ({ body: 100 }), hedged: true } },
    time,
    (call, key) => void lapses.push([call, key]),
  )
  return { time, lapses, ended, feed, bucket }
}

test('a stream that stops arriving is one stall at its bound, and is let go', async () => {
  let { time, lapses, ended, feed, bucket } = streams()
  let reader = (await bucket.get('a')).body.getReader()
  feed.enqueue('one')
  equal(await reader.read(), { done: false, value: 'one' })
  let next = reader.read().catch((e) => e.message)
  await time.advance(99)
  equal(lapses, [])
  await time.advance(1)
  equal(lapses, [['get body', 'a']])
  equal(await next, STALLED)
  equal((ended[0] as Error).message, STALLED)
  await time.advance(1_000)
  equal([lapses.length, time.pending()], [1, 0])
})

test('a stream slow to arrive but never past its bound is read whole', async () => {
  let { time, lapses, feed, bucket } = streams()
  let reader = (await bucket.get('a')).body.getReader()
  let got: unknown[] = []
  for (let n = 0; n < 20; n++) {
    let next = reader.read()
    await time.advance(99)
    feed.enqueue(String(n))
    got.push((await next).value)
  }
  feed.close()
  equal((await reader.read()).done, true)
  equal([got.length, lapses, time.pending()], [20, [], 0])
})

test('a reader slow to ask for the next chunk is no stall', async () => {
  let { time, lapses, feed, bucket } = streams()
  let object = await bucket.get('a')
  await time.advance(1_000)
  let reader = object.body.getReader()
  feed.enqueue('one')
  await reader.read()
  await time.advance(1_000)
  feed.enqueue('two')
  equal((await reader.read()).value, 'two')
  equal(lapses, [])
})

test('a stream its reader cancels is cancelled at its source and never a stall', async () => {
  let { time, lapses, ended, bucket } = streams()
  let reader = (await bucket.get('a')).body.getReader()
  let next = reader.read()
  await reader.cancel('enough')
  equal((await next).done, true)
  await time.advance(1_000)
  equal([ended, lapses], [['enough'], []])
})
