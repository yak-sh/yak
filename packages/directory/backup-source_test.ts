import { type BackupAsk, objectBackup } from '@yaks/durable-object/backup'
import { driver } from '@yaks/durable-object/sql'
import { durable } from '../durable-object/testing.ts'
import { insert } from '@yaks/sql'
import { equal, test, throws } from '@yaks/testing'
import { storeBackup } from './backup-source.ts'
import { inventoryWords } from './backup-inventory.ts'
import { beforeBackup } from './object-backup.ts'

let fixture = (physical = false) => {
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
    'renamed-app',
    'moved-store',
  ], [5, 1, 'deleted', 'erased-store']])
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

test('directory bytes select moved and recoverable stores without booting them', async () => {
  using directory = fixture(true)
  using empty = durable()
  let routes = () => ({
    idFromName: (name: string) => name,
    get: (id: unknown) => ({
      fetch: () => {
        throw new Error('must use private RPC')
      },
      backupStorage: (ask: BackupAsk) =>
        objectBackup(id == 'dir' ? directory : empty, ask),
    }),
  })
  let source = storeBackup({
    STORE: routes(),
    BUILDER: routes(),
  }, { id: 'fixture', directory: 'dir' })
  let names = []
  for await (let entry of source.entries) {
    names.push(entry.metadata)
    await new Response(await entry.open()).text()
  }
  equal(names, [
    { kind: 'directory', handle: 'dir' },
    { kind: 'operator', handle: 'space-id', space: 'space-id' },
    { kind: 'app', handle: 'moved-store', space: 'space-id', app: 'app-id' },
    {
      kind: 'sample',
      handle: 'sample-store',
      space: 'space-id',
      app: 'app-id',
    },
    {
      kind: 'visit',
      handle: 'visitor-store',
      space: 'space-id',
      app: 'app-id',
      visit: 'visit-id',
    },
  ])
})

test('the copy names the store that could not be read', async () => {
  using directory = fixture()
  let ns = {
    idFromName: (name: string) => name,
    get: (id: unknown) => ({
      fetch: () => {
        throw new Error('must use private RPC')
      },
      backupStorage: (ask: BackupAsk) =>
        id == 'dir' ? objectBackup(directory, ask) : Promise.resolve(
          Response.json({ refused: 'too little room' }, { status: 409 }),
        ),
    }),
  }
  await throws(
    async () => {
      for await (
        let entry of storeBackup({ STORE: ns, BUILDER: ns }, {
          id: 'fixture',
          directory: 'dir',
        }).entries
      ) {
        await new Response(await entry.open()).text()
      }
    },
    'operator space-id: too little room',
  )
})

test('the private method remains disabled when the host has not opted in', async () => {
  using storage = durable()
  let answer = await beforeBackup([{ storage }, {}], 'backupStorage', [{
    op: 'copy',
  }], () => {
    throw new Error('cannot open the app')
  }) as Response
  equal(answer.status, 403)
})
