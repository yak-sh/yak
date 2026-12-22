// What a reader holds is refreshed for as long as it lives, one at a time.
import { clock, equal, test } from '@yaks/testing'
import { refreshing } from './refresh.ts'

test('a refresh runs again after each one ends, past a failure, until stopped', async () => {
  let time = clock(), runs = 0, errors: unknown[] = []
  let slow: PromiseWithResolvers<void> | undefined
  let stop = refreshing(() => {
    runs++
    if (runs == 1) return Promise.reject('disk')
    return slow?.promise ?? Promise.resolve()
  }, { every: 100, clock: time, failed: (error) => errors.push(error) })
  await time.advance(99)
  equal(runs, 0)
  await time.advance(1)
  equal([runs, errors], [1, ['disk']])
  slow = Promise.withResolvers()
  await time.advance(100)
  equal(runs, 2)
  // One still running is not run beside itself.
  await time.advance(500)
  equal(runs, 2)
  slow.resolve()
  await time.advance(0)
  await time.advance(100)
  equal(runs, 3)
  stop()
  await time.advance(500)
  equal(runs, 3)
})
