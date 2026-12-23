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
    { get: 10_000 },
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
    { get: { answer: 100, body: ({ size = 0 }) => ({ text: 100 * size }) } },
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
