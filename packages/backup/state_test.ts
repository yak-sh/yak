import { equal, test } from '@yaks/testing'
import { bucketObjects } from '@yaks/blob'
import { memoryBucket } from '@yaks/blob/memory'
import type { Night } from './nightly.ts'
import { stateIn } from './state.ts'

let night = (entries: number) => ({ night: '2026-03-01', entries }) as Night

test('of two writers from one read, one wins', async () => {
  let { saved } = stateIn(bucketObjects(memoryBucket().bucket))
  let tag = await saved.write(night(1))
  equal(await saved.write(night(1)), undefined)
  let won = await Promise.all([
    saved.write(night(2), tag),
    saved.write(night(2), tag),
  ])
  equal(won.filter((tag) => tag).length, 1)
  equal((await saved.read())?.value, night(2))
})

test('a write that landed with its answer lost counts as written', async () => {
  let objects = bucketObjects(memoryBucket().bucket)
  let { saved } = stateIn({
    ...objects,
    swap: async (...args) => {
      await objects.swap!(...args)
      return await objects.swap!(...args)
    },
  })
  let tag = await saved.write(night(1))
  equal((await saved.read())?.tag, tag)
})

test('progress is apart by night and source', async () => {
  let { work } = stateIn(bucketObjects(memoryBucket().bucket), 'backup/')
  await work('2026-03-01', 'files').put('at', 1)
  equal(await work('2026-03-01', 'files').get('at'), 1)
  equal(await work('2026-03-02', 'files').get('at'), undefined)
  equal(await work('2026-03-01', 'stores').get('at'), undefined)
})
