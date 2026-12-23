import { equal, test, tick } from '@yaks/testing'
import { fixed, type Turn, turns } from './fixed.ts'

test('explicit cleanup finishes an active fixed-length reader', async () => {
  let started = Promise.withResolvers<void>()
  let source = new ReadableStream<Uint8Array>({
    pull: () => started.resolve(),
  }, { highWaterMark: 0 })
  let upload = fixed(source, 16, () => undefined)
  let ended: ReadableStreamReadResult<Uint8Array> | undefined
  let reading = upload.body.getReader().read().then((chunk) => ended = chunk)
  await started.promise
  await upload.cancel('upload rejected')
  await tick()
  equal(ended, { done: true, value: undefined })
  await reading
})

for (let exact of [undefined, () => new TransformStream()]) {
  let named = exact ? 'given its length' : 'as it came'
  test(`a body ${named} says whether its source or its taker is awaited`, async () => {
    let feed!: ReadableStreamDefaultController<Uint8Array>
    let source = new ReadableStream<Uint8Array>({
      start: (controller) => void (feed = controller),
    })
    let turn: Turn | undefined
    let { body } = fixed(source, 5, exact ?? (() => undefined))
    turns(body)!((to) => turn = to)
    await tick()
    equal(turn, 'source')
    for (let n = 0; n < 5; n++) feed.enqueue(new Uint8Array([n]))
    await tick()
    equal(turn, 'taker')
    let reader = body.getReader()
    for (let n = 0; n < 5; n++) await reader.read()
    await tick()
    equal(turn, 'source')
    feed.close()
    equal((await reader.read()).done, true)
    equal(turn, 'ended')
  })
}
