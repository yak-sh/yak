// The nightly backup over the directory this Worker composes: its schema is
// one a snapshot takes and the inventory reads, and nothing runs until it is
// switched on.
import {
  inventoryLast,
  inventoryReading,
} from '@yaks/directory/backup-inventory'
import { objectBackup } from '@yaks/durable-object/backup'
import { snapshotReader } from '@yaks/durable-object/snapshot'
import { equal, test } from '@yaks/testing'
import { ownedBy } from './directory-fixture.ts'
import { directory, fetch as directoryFetch } from './directory.ts'
import { PLATFORM_OBJECT } from './machine.ts'
import { platform } from './testing.ts'
import { backups } from './upkeep.ts'

test("the directory's own schema is copied, and names every store", async () => {
  await using p = platform('backup probe')
  let dir = directory({ fetch: (r) => directoryFetch(r, p.env) })
  let space = await ownedBy(dir, 'backup-owner', 'backup')
  await dir.apply({
    entities: [{
      entity: { eid: '$app' },
      app: {
        slug: 'notes',
        version: 1,
        space: space.eid,
        store: 'backup/notes.123456',
        access: 'public',
      },
      doc: { title: 'Notes' },
    }],
  })
  let app = (await dir.app(space, 'notes'))!
  await p.settled()
  let response = await objectBackup(p.states.get(PLATFORM_OBJECT)!.storage, {
    op: 'copy',
    tablesLast: inventoryLast,
  })
  equal(response.status, 200)
  let reader = snapshotReader(), inventory = inventoryReading()
  for await (let chunk of response.body!) {
    for (let line of reader.read(chunk)) inventory.read(line)
  }
  reader.close()
  equal(inventory.addresses().filter((a) => a.space == space.eid), [
    { kind: 'operator', handle: space.eid, space: space.eid },
    {
      kind: 'app',
      app: app.eid,
      space: space.eid,
      handle: 'backup/notes.123456',
    },
  ])
})

test('the nightly backup does nothing until it is switched on', async () => {
  await using p = platform('backup off')
  equal(p.env.BACKUP, undefined)
  equal((await backups(p.env).step()).value, { more: false })
})
