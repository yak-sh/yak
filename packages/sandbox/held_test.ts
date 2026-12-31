import { equal, test, throws } from '@yaks/testing'
import { heldBy } from './held.ts'

let kind = (ids: string[], held: () => Promise<unknown>) => ({
  idFromString: (id: string) => {
    if (!ids.includes(id)) throw new TypeError('not of this namespace')
    return id
  },
  get: () => ({ held }),
})
let head = { key: 'workbench/b/one.tar.gz', size: 1, at: 'now' }

test('an object is asked in the class its id is of', async () => {
  let classes = [
    kind(['a'], () => Promise.resolve({ previous: [] })),
    undefined,
    kind(['b'], () => Promise.resolve({ head, previous: ['x'] })),
  ]
  equal(await heldBy(classes, 'b'), { head, previous: ['x'] })
  equal(await heldBy(classes, 'c'), null)
})

test('an object that fails to answer is never read as naming nothing', async () => {
  await throws(
    () => heldBy([kind(['a'], () => Promise.reject(new Error('down')))], 'a'),
    'down',
  )
})
