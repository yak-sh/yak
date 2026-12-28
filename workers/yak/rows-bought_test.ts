// An app's store past its row windows goes on, and its space buys what it
// spends past them from its one budget (graph.ts `#rowsBought`): a person's
// import of their own rows is a cost, never a count that stops it. Only a
// space whose budget is spent stops its store, until the window ends.
import { equal, ok, test, until } from '@yaks/testing'
import { monthOf } from '@yaks/billing/meter'
import { appStore, stamp } from './directory.ts'
import { seeded, signedPlatform as platform } from './testing.ts'
import { ADA_OWNS } from '../../packages/identity/testing.ts'
import { bounded } from '@yaks/durable-object/ceiling'

let p = platform()
let { dir, space, app } = await seeded(p.env, 'private')
let graph = appStore(p.env.STORE, space, app)
let write = async (title: string) => {
  let r = await graph('/apply', {
    method: 'POST',
    body: JSON.stringify([{
      entity: { eid: crypto.randomUUID() },
      doc: { title },
    }]),
  }, ADA_OWNS)
  await r.body?.cancel()
  return r.status
}
await write('first')
// The ceiling of the store's current instance.
let ceiling = () => bounded(p.states.get(app.store!)!.storage)
// What a write past the platform's minute of 100,000 rows costs the store.
let past = () =>
  ceiling().count({
    shape: () => 'import',
    rowsRead: 0,
    rowsWritten: 200_000,
    returned: 0,
  })
let models = async () => (await dir.at(space.eid))?.meter?.models ?? 0

test("rows past a window are bought from the space's budget, and stop nothing", async () => {
  let before = await models()
  past()
  await until(async () => await models() > before)
  ok(Math.abs(await models() - before - 0.1) < 1e-9)
  equal([ceiling().stopped(true), await write('more')], [0, 200])
})

test('a store restarted past its read rows buys them at its door', async () => {
  ceiling().count({
    shape: () => 'scan',
    rowsRead: 60e6,
    rowsWritten: 0,
    returned: 0,
  })
  await Promise.resolve()
  p.evict(app.store!)
  let r = await graph('/query?q=' + encodeURIComponent('.doc'), {}, ADA_OWNS)
  await r.body?.cancel()
  equal(r.status, 200)
})

test('a space whose budget is spent stops its store, with why', async () => {
  await stamp(p.env, {
    entities: [{
      entity: { eid: space.eid },
      budget: { dollars: 0 },
      meter: { month: monthOf(new Date()), models: 1_000 },
    }],
  })
  past()
  await until(() => ceiling().stopped(true) > 0)
  let stop = ceiling().refusal(true)!
  ok(stop.message.includes('budget'), stop.message)
  equal(await write('waits'), 202)
})
