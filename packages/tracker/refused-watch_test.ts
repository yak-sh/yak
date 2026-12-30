import { equal, test } from '@yaks/testing'
import { Refused } from '@yaks/graph/errors'
import { type RefusedWatch, refusedWatch } from './refused-watch.ts'

test('a watch refused in a preview and in the live app is filed once for each', async () => {
  let filed: [RefusedWatch['version'], unknown][] = []
  let work: Promise<unknown>[] = []
  let mistook = refusedWatch<{ app: { version: number; shows?: unknown } }>({
    app: () => 'app',
    original: (line) => line,
    at: () => Promise.resolve({ app: { version: 2 } }),
    shown: () => ({ draft: 'd' }),
    noted: (failure, at) => {
      filed.push([failure.version, at.app.shows])
      return Promise.resolve()
    },
    keep: (done) => work.push(done),
    failed: (error) => {
      throw error
    },
  })
  let no = new Refused('no component called nope')
  mistook(no, '.nope', 7)
  mistook(no, '.nope', 7)
  mistook(no, '.nope')
  await Promise.all(work)
  equal(filed, [[null, { draft: 'd' }], [2, undefined]])
})
