import { memoryBucket } from '@yaks/blob/memory'
import { clock, equal, test } from '@yaks/testing'
import { within } from '@yaks/workerd/defects'
import { browseStream, keptKey } from './browser-render.ts'
import { streamBrowse } from './browser-stream.ts'

test('a browse reply is kept when the bucket fails at first', async () => {
  let time = clock()
  let { bucket, held } = memoryBucket()
  let puts = 0
  let BLOBS = {
    put: (...args: Parameters<typeof bucket.put>) =>
      ++puts < 3
        ? Promise.reject(
          new Error(
            'put: We encountered an internal error. Please try again. (10001)',
          ),
        )
        : bucket.put(...args),
  }
  let BROWSER = {
    fetch: () =>
      Promise.resolve(streamBrowse(false, time, () =>
        Promise.resolve({
          text: 'page',
          console: [],
          dialogs: [],
          errors: [],
          status: 200,
          duration: 10,
        }))),
  }
  let behind: Promise<void>[] = []
  let sent = await within(
    {},
    {},
    async () => {
      let reply = await browseStream(
        { BROWSER, BLOBS, CLOCK: time },
        {
          head: {
            url: 'https://x.invalid/',
            view: { width: 800, height: 600 },
          },
        } as Parameters<typeof browseStream>[1],
        { browse_id: 'visit', browse_caller: 'ada' },
        false,
      )
      return new Uint8Array(await reply.arrayBuffer())
    },
    undefined,
    { retain: (work) => void behind.push(work) },
  )
  // Each retry waits on the clock: its longest wait here is under a second.
  for (let i = 0; i < 10; i++) {
    await time.advance(1000)
    await new Promise((r) => setTimeout(r, 0))
  }
  await Promise.all(behind)
  equal(puts, 3)
  equal(held.get(keptKey('ada', 'visit')), sent)
})
