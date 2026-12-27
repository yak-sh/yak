import { resolvers } from '@yaks/fp'
import { equal, test } from '@yaks/testing'
import { startStore } from './store-start.ts'

test('startup waits for the rewind before recovering the alarm and resuming outstanding runs', async () => {
  let after = resolvers<void>(), settled = resolvers<void>()
  let held: Promise<void>[] = []
  let work: (string | number | null)[] = []
  let errors: unknown[] = []
  await startStore({
    open: () => Promise.resolve(void work.push('open')),
    ready: () => true,
    after: () => after.promise,
    settled: () => settled.promise,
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
  equal(work, ['open'])
  after.resolve()
  await Promise.resolve()
  equal(work, ['open'])
  settled.resolve()
  await Promise.all(held)
  equal(errors, [])
  equal(work, ['open', 'due', 20, 'resume'])
})
