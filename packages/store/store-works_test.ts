import { Closed } from '@yaks/durable-object/rewind'
import { equal, test, throws } from '@yaks/testing'
import { storeWorks } from './store-works.ts'

type Host = Parameters<typeof storeWorks>[0]

// Only what an admitted work asks before it runs.
let works = (start: () => Promise<void>) => {
  let ran = 0
  let host = {
    now: () => 1_000,
    retry: 60_000,
    awake: () => true,
    moving: () => false,
    dormant: () => false,
    refused: () => false,
    start,
    enter: () => Promise.resolve(() => {}),
    work: { wakes: () => Promise.resolve((ran++, null)) },
  } as unknown as Host
  return { wakes: storeWorks(host).wakes, ran: () => ran }
}

test('a store not yet reconciled keeps its alarm work for later', async () => {
  let shut = works(() => Promise.reject(new Closed('put back')))
  equal(await shut.wakes(0), 61_000)
  equal(shut.ran(), 0)
})

test('any other failed start is still a failure', async () => {
  let broken = works(() => Promise.reject(new Error('boot failed')))
  await throws(() => broken.wakes(0), 'boot failed')
})
