// A stored step whose wake fires writes its row, in a store that leaves
// yak-steps its work.
import { equal, test, until } from '@yaks/testing'
import { appStore, storeName } from '../directory.ts'
import { seeded } from '../serving-probe.ts'
import { ADA_OWNS } from '../../../packages/identity/testing.ts'
import { stepped } from './testing.ts'

test('a scheduled step writes its row where yak-steps is bound', async () => {
  await using p = stepped()
  let { space, app } = await seeded(p.env, 'private')
  let store = appStore(p.env.STORE, space, app)
  let sent = await store('/apply', {
    method: 'POST',
    body: JSON.stringify([
      { entity: { eid: crypto.randomUUID() }, doc: { title: 'Order' } },
      {
        entity: { eid: crypto.randomUUID() },
        step: {
          match: '$o .doc.title=Order',
          write: [{ entity: { eid: '$n' }, doc: { title: 'Fired' } }],
        },
        wake: { at: new Date(Date.now() - 1000).toISOString() },
      },
    ]),
  }, ADA_OWNS)
  equal(sent.status, 200, await sent.text())
  await p.object(storeName(space, app)).tick(Date.now())
  await until(async () => {
    await p.settled()
    let found = await store('/query?q=.doc.title%3DFired', {}, ADA_OWNS)
    return (await found.json()).length
  }, { label: 'the row the step writes', timeout: 4_000 })
})
