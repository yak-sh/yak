// What a worker reads of an Operator's store for one person of a space, over
// the store's door: never another person's.
import { remote } from '@yaks/effects/work'
import type { Bundle } from '@yaks/graph'
import { sight } from '@yaks/operator/operator-access'
import { workerDoor } from '@yaks/operator/operator-worker-door'
import { equal, test } from '@yaks/testing'
import { operatorMemory } from './operator-testing.ts'

let store = operatorMemory()
let [ada, ben] = [crypto.randomUUID(), crypto.randomUUID()]
let memoryOf = (person: string) => ({
  entity: { eid: crypto.randomUUID() },
  memory: {},
  doc: { title: 'Kept' },
  operator_memory: { person },
})
let [hers, his] = [memoryOf(ada), memoryOf(ben)]
await store.g.apply([
  { entity: { eid: ada }, person: {} },
  { entity: { eid: ben }, person: {} },
  hers,
  his,
], { trusted: true })
let door = remote(async (path, init) =>
  await workerDoor(store, new Request(`http://store${path}`, init)) ??
    new Response(null, { status: 404 })
)
let eids = (rows: Bundle[]) => rows.map((b) => b.entity.eid)

test("a member's read over the door leaves out another member's memory", async () => {
  let both = [hers.entity.eid, his.entity.eid]
  for (let [person, own] of [[ada, hers], [ben, his]] as const) {
    let seen = sight(store, { person, member: true })
    let mine = [own.entity.eid]
    equal(eids(await door.tx.read('.memory', seen)), mine)
    equal(eids(await door.tx.get(both, undefined, seen)), mine)
    equal(eids(await door.read('.memory', seen)), mine)
    equal((await door.rows('.memory', seen)).length, 1)
  }
  equal(eids(await door.tx.read('.memory')).sort(), both.sort())
})
