import { resolvers } from '@yaks/fp'
import { equal, test } from '@yaks/testing'
import { startStore } from './store-start.ts'

test('opening serves before recovering the alarm, then resumes outstanding runs', async () => {
  let after = resolvers<void>()
  let held: Promise<void>[] = []
  let work: (string | number | null)[] = []
  let errors: unknown[] = []
  await startStore({
    open: () => Promise.resolve(void work.push('open')),
    ready: () => true,
    after: () => after.promise,
    maintenance: (run) => run(),
    arm: (at) => Promise.resolve(void work.push(at)),
    due: () => Promise.resolve(80),
    analyze: () => true,
    clear: () => false,
    soon: () => 20,
    resume: () => Promise.resolve(void work.push('resume')),
    keep: (run) => held.push(run),
    report: (error) => errors.push(error),
  })
  equal(work, ['open'])
  after.resolve()
  await Promise.all(held)
  equal(errors, [])
  equal(work, ['open', 20, 'resume'])
})
