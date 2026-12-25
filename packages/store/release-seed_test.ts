import { test, throws } from '@yaks/testing'
import type { Door } from '@yaks/durable-object/door'
import { applying } from './release-seed.ts'

test('a batch the store kept to apply later is pending, not written', async () => {
  let store = {
    consume: (_path: string, read: (r: Response) => unknown) =>
      Promise.resolve(read(new Response('kept', { status: 202 }))),
  } as unknown as Door
  await throws(() => applying(store, {})([], false), 'kept')
})
