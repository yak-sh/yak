// The facet a server composes: a commit rouses the sleeping wakes it made
// hold, through the host's own graph where the host lends no rousing.
import { equal, test } from '@yaks/testing'
import { type Graph, graph, type Storage } from '@yaks/graph'
import { plugins } from './graph.ts'
import { wakeOf } from './due.ts'
import { home, HOUR, store, woken } from './testing.ts'

let WORLD = {
  entity: { eid: 'world' },
  wake: { while: [{ match: '.plant', every: '1h' }] },
}
let FERN = { entity: { eid: 'fern' }, plant: { name: 'fern' } }

let composed = (
  storage: Storage,
  report?: (error: unknown, context?: { during?: { entity?: string } }) => void,
): Graph => {
  let g: Graph
  let host = {
    get graph() {
      return g
    },
    report,
  }
  return g = graph({ storage, vocab: home, plugins: plugins(host) })
}

test('a commit that makes a condition hold arms the wake', async () => {
  let g = composed(store())
  await g.apply([WORLD])
  equal(wakeOf((await g.get(['world']))[0])?.at, undefined)
  let before = Date.now()
  await g.apply([FERN])
  let at = Date.parse(wakeOf((await g.get(['world']))[0])!.at!)
  equal(at >= before + HOUR && at <= Date.now() + HOUR, true)
})

test('a wake another process deleted is not written back', async () => {
  let shared = store()
  let g = composed(shared), other = woken(shared)
  await g.apply([WORLD])
  await g.apply([{ entity: { eid: 'note' }, entry: { name: 'note' } }])
  await other.apply([{ entity: { eid: 'world' }, $delete: true }])
  await g.apply([FERN])
  equal((await g.read('.wake')).length, 0)
})

test('a wake that could not be armed is reported by its id', async () => {
  let told: unknown[] = []
  let g = composed(store(), (_, context) => told.push(context?.during?.entity))
  await g.apply([WORLD])
  g.use({
    name: 'refuses',
    hooks: {
      precondition: (bundles) => {
        if (bundles.some((b) => b.wake)) throw new Error('no wakes today')
        return bundles
      },
    },
  })
  await g.apply([FERN])
  equal(told, ['world'])
})
