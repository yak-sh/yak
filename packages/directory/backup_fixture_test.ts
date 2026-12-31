// A directory's storage with a space, an app, its sample and a visit, one
// adopted visit and one erased app, for the tests that copy it.
import { driver } from '@yaks/durable-object/sql'
import { insert } from '@yaks/sql'
import { durable } from '../durable-object/testing.ts'
import { inventoryWords } from './backup-inventory.ts'

export let fixture = (physical = false) => {
  let s = durable(), d = driver(s)
  let table = (
    name: string,
    cols: string[],
    rows: (number | string | null)[][],
  ) => {
    if (physical) {
      cols = cols.map((col) =>
        col == 'entity' ? col : inventoryWords.stored(name, col)
      )
      name = inventoryWords.stored(name)
    }
    d.query({
      t: 'create table',
      name,
      cols: cols.map((name, i) => ({
        name,
        type: i == 0 ? 'integer' : undefined,
        pk: i == 0,
      })),
    })
    for (let row of rows) {
      d.query(insert(name, Object.fromEntries(cols.map((c, i) => [c, row[i]]))))
    }
  }
  table('entity', ['id', 'eid'], [
    [1, 'space-id'],
    [2, 'app-id'],
    [3, 'visit-id'],
    [4, 'adopted-id'],
    [5, 'gone-id'],
  ])
  table('space', ['entity', 'slug'], [[1, 'renamed-space']])
  table('app', ['entity', 'space', 'slug', 'store'], [[
    2,
    1,
    null,
    'moved-store',
  ], [5, 1, 'deleted', 'erased-store']])
  table('former', ['entity', 'slug'], [[2, 'renamed-app']])
  table('demo', ['entity', 'store'], [[2, 'sample-store']])
  table('visit', ['entity', 'store', 'adopted'], [[3, 'visitor-store', null], [
    4,
    'adopted-store',
    'another-app',
  ]])
  table('edge', ['entity', 'to'], [[3, 2], [4, 2]])
  table('trashed', ['entity'], [[2]])
  table('tombstone', ['entity'], [[5]])
  return s
}
