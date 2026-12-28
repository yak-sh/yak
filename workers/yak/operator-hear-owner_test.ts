// Words a door could not take in are kept, and stay their writer's: no other
// member of the space reads them.
import { equal, test } from '@yaks/testing'
import { seenBy } from '@yaks/operator/operator-access'
import { itemBackfill } from '@yaks/operator/operator-item-move'
import { preparedPlatform as platform } from './testing.ts'
import { owned } from '../../packages/directory/testing.ts'
import { directoryOf } from './directory.ts'
import { operatorMemory } from '@yaks/operator/testing'
import { hear } from './channels-host.ts'
import { itemOf } from '@yaks/operator/operator-hearing'
import type { Ctx } from './tools.ts'

let store = operatorMemory()
let { env } = platform('operator-hear-owner', { SESSION_SECRET: 'secret' })
let person = crypto.randomUUID(), other = crypto.randomUUID()
let ctx: Ctx = { env, dir: directoryOf(env.STORE), person }
let space = (await ctx.dir.at(await owned(ctx, 'hear-owner')))!
let failing = {
  store,
  listening: () => Promise.reject(new Error('The model list is down')),
}
let reads = async (who: string, id: string) =>
  (await seenBy(store, { person: who, member: true }).get([id])).filter((b) =>
    b?.doc
  ).length

for (let channel of ['email', 'letter']) {
  test(`a letter by ${channel} that could not be taken in is read by its writer alone`, async () => {
    let id = crypto.randomUUID()
    await hear(
      failing,
      env,
      space,
      { space: space.eid, person, channel, address: 'ada@example.com' },
      'My results came back',
      itemOf(id, 'My results came back', {
        mail: { from: 'ada@example.com', to: 'hear-owner@yaks.app' },
        title: 'Private',
      }),
    )
    let [kept] = await store.g.get([id])
    equal(!!kept.failed, true)
    equal([await reads(person, id), await reads(other, id)], [1, 0])
  })
}

test('one kept before it named its person is given them, or nobody where they are unknown', async () => {
  let known = crypto.randomUUID(), unknown = crypto.randomUUID()
  await store.g.apply(
    [[known, 'Ada@example.com'], [unknown, 'gone@example.com']].map((
      [eid, from],
    ) => ({
      entity: { eid },
      mail: { from },
      doc: { title: 'Private' },
      failed: { reason: 'interrupted' },
    })),
    { trusted: true },
  )
  equal([await reads(other, known), await reads(other, unknown)], [1, 1])
  let personAt = (email: string) =>
    Promise.resolve(email == 'ada@example.com' ? person : null)
  equal(await itemBackfill(store, personAt), false)
  equal([await reads(person, known), await reads(other, known)], [1, 0])
  equal([await reads(person, unknown), await reads(other, unknown)], [0, 0])
})
