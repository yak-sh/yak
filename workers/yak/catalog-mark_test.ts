// What a Connections page asks to learn whether the integration catalog it
// holds still stands (@yaks/connections `catalogHeld`), over the directory's
// own words and SQLite: the cost of a look stays the same however many
// integrations the catalog holds (bug 73244693).
import { catalogHeld } from '@yaks/connections'
import { catalogMoves } from '@yaks/connections/graph'
import { integrationEid } from '@yaks/connections/identity'
import { directoryDerived } from '@yaks/directory/directory-derived'
import { directoryWork, type WorkHost } from '@yaks/directory/work'
import { graph, mint, type Taken } from '@yaks/graph'
import { storage } from '@yaks/sqlite'
import { equal, ok, test } from '@yaks/testing'
import { stepping } from '../../packages/sqlite/testing.ts'
import { platformVocab } from './vocab.ts'

let vocab = platformVocab()
let { driver, steps } = stepping()
let store = storage(driver, vocab, { derived: directoryDerived })
store.install()
let g = graph({ storage: store, vocab, plugins: [catalogMoves()] })
let service = (n: number) => ({
  entity: { eid: integrationEid(`service-${n}`) },
  integration: {
    name: `service-${n}`,
    title: `Service ${n}`,
    hosts: [`api.service${n}.example`],
    categories: ['crm'],
  },
})
await g.apply(Array.from({ length: 1_100 }, (_, n) => service(n)), {
  trusted: true,
})

let catalog = catalogHeld()
let look = async () => {
  let whole = 0, before = steps()
  let rows = await catalog(async (q) => {
    if (String(q).includes('.built=true')) whole++
    return await g.read(q as Taken)
  })
  return { whole, rows: rows.length, cost: steps() - before }
}

test('a look at an unchanged catalog costs the same however many it holds', async () => {
  equal((await look()).rows, 1_100)
  // A write elsewhere can end the answers the store holds in memory, so this
  // look is read from the tables, as a busy directory's are.
  await g.apply([{ entity: { eid: mint() }, doc: { title: 'Elsewhere' } }])
  let { whole, cost } = await look()
  equal(whole, 0)
  ok(cost < 1_000, `${cost} VM steps to learn 1,100 integrations stand`)
})

test("a release's start-up run moves the catalog's mark", async () => {
  await look()
  let work = directoryWork({ graph: g } as unknown as WorkHost)
  await (work.sweep_install as () => Promise<unknown>)()
  equal([(await look()).whole, (await look()).whole], [1, 0])
})
