// Whom the store shows each row to, from only the person and level a read
// names, as @yaks/api names them.
import { equal, test } from '@yaks/testing'
import type { ReadOpts } from '@yaks/graph'
import { operatorMemory } from './testing.ts'

let id = () => crypto.randomUUID()
let ada = id(), bea = id(), space = id()
let { g } = operatorMemory()
let [adas, beas, shared] = [id(), id(), id()]
await g.apply([
  {
    entity: { eid: adas },
    session: {},
    operator_session: { person: ada, space },
  },
  {
    entity: { eid: beas },
    session: {},
    operator_session: { person: bea, space },
  },
  { entity: { eid: shared }, memory: {}, doc: { title: 'Ours' } },
], { trusted: true })
let shown = async (opts?: ReadOpts) =>
  (await g.get([adas, beas, shared], [], opts)).map((b) => b.entity.eid).sort()

test('a read naming a person who writes in the space shows theirs and the shared work', async () => {
  equal(await shown({ person: ada, level: 'editor' }), [adas, shared].sort())
  equal(await shown({ person: bea, level: 'owner' }), [beas, shared].sort())
})

test('a read naming a person with no level that writes shows only theirs', async () => {
  equal(await shown({ person: ada }), [adas])
  equal(await shown({ person: ada, level: 'viewer' }), [adas])
})

test('a read for nobody signed in shows nothing, and the store’s own and the admin’s show all', async () => {
  let all = [adas, beas, shared].sort()
  equal(await shown({ person: null }), [])
  equal(await shown(), all)
  equal(await shown({ person: ada, administrative: true }), all)
})
