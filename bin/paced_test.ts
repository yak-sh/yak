// When a paced copy waits for the pool, over syncs held in memory.
import { equal, test } from '@yaks/testing'
import { settled } from './paced.ts'

// How many looks a copy waits through, given how long each finds a sync running.
let waits = async (...found: number[]) => {
  let n = 0
  await settled(() => found.shift() ?? 0, () => {
    n++
    return Promise.resolve()
  })
  return n
}

test('a copy waits while a pool sync runs long, and goes on once it ends', async () => {
  equal(await waits(2000, 30_000, 69_900, 0), 3)
})

test('a copy goes on through a quick sync and where none runs', async () => {
  equal([await waits(1900), await waits(0)], [0, 0])
})
