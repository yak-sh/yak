import { equal, test } from '@yaks/testing'
import { census, counted } from './census.ts'

let rows = (m: Map<string, number>) => ({ rows: m.size })

test('a census sums what each owner holds now, under its name', () => {
  let a = counted('shelf', new Map([['x', 1]]), 2, (n) => ({ books: n }))
  let b = new Map<string, number>()
  counted('till', b, b, rows)
  equal(census().till, { of: 1, rows: 0 })
  b.set('y', 1)
  equal([census().till, census().shelf], [{ of: 1, rows: 1 }, {
    of: 1,
    books: 2,
  }])
  equal(a.size, 1)
})

test('a runtime without WeakRef counts nothing and still loads', () => {
  let had = globalThis.WeakRef
  Reflect.deleteProperty(globalThis, 'WeakRef')
  try {
    let owner = {}
    equal(counted('bare', owner, 1, (n) => ({ n })) === owner, true)
  } finally {
    globalThis.WeakRef = had
  }
  equal(census().bare, undefined)
})
