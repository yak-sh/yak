import { resolvers } from '@yaks/fp'
import { equal, test } from '@yaks/testing'
import { storeStart } from './store-start.ts'

test('a store recovers its alarm and outstanding runs once, behind the answer, when it is ready', async () => {
  let after = resolvers<void>(), ready = false
  let held: Promise<void>[] = []
  let work: (string | number | null)[] = []
  let errors: unknown[] = []
  let start = storeStart({
    open: () => Promise.resolve(void work.push('open')),
    ready: () => ready,
    after: () => after.promise,
    maintenance: (run) => run(),
    arm: (at) => Promise.resolve(void work.push(at)),
    due: () => {
      work.push('due')
      return Promise.resolve(80)
    },
    analyze: () => true,
    clear: () => false,
    soon: () => 20,
    resume: () => Promise.resolve(void work.push('resume')),
    keep: (run) => held.push(run),
    report: (error) => errors.push(error),
  })
  await start.open()
  start.recover()
  equal([held.length, work], [0, ['open']])
  // One that was not ready spent nothing: the next request recovers.
  ready = true
  start.recover()
  start.recover()
  equal([held.length, work], [1, ['open']])
  after.resolve()
  await Promise.all(held)
  equal(errors, [])
  equal(work, ['open', 'due', 20, 'resume'])
})
