// Who may store a step (@yaks/workflow) in an app: its editors. A step runs on
// everybody's writes, so an open app's visitor stores none, and says nothing of
// which act together. A visitor's ordinary row still sets an owner's step off,
// after it commits.
import { test, until } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { appStore, storeName } from './directory.ts'
import { seeded, signedPlatform as platform } from './testing.ts'
import { ADA_OWNS } from '../../packages/identity/testing.ts'

let BEN = crypto.randomUUID()
let VISITORS: [string, Record<string, string>][] = [
  ['signed out', {}],
  ['signed in with no seat', { 'x-yak-person': BEN }],
]
let eid = () => crypto.randomUUID()

for (let [who, headers] of VISITORS) {
  test(`an open app's visitor ${who} stores no step or workflow`, async () => {
    await using p = platform()
    let { env } = p
    let { space, app } = await seeded(env, 'open')
    let store = appStore(env.STORE, space, app)
    let send = async (entities: object[], as: Record<string, string>) => {
      let res = await store(
        '/apply',
        { method: 'POST', body: JSON.stringify(entities) },
        as,
      )
      await res.body?.cancel()
      return res.status
    }
    let titled = async (title: string) => {
      let res = await store(
        `/query?q=${encodeURIComponent(`.doc.title=${title}`)}`,
        {},
        ADA_OWNS,
      )
      return (await res.json()).length as number
    }
    let step = {
      match: '$o .doc.title=asked',
      write: [{ entity: { eid: '$n' }, doc: { title: 'answered' } }],
      when: 'write',
    }
    let owned = eid()
    assertEquals(
      await send([{ entity: { eid: owned }, step }], ADA_OWNS),
      200,
    )
    for (
      let comps of [
        { step },
        { step: { ...step, when: 'commit' } },
        { workflow: {} },
      ]
    ) {
      let status = await send([{ entity: { eid: eid() }, ...comps }], headers)
      assertEquals(
        [401, 403].includes(status),
        true,
        `${status} ${Object.keys(comps)}`,
      )
    }
    assertEquals(
      await send(
        [{ entity: { eid: eid() }, doc: { title: 'asked' } }],
        headers,
      ),
      200,
    )
    await until(async () => {
      await p.object(storeName(space, app)).alarm()
      await p.settled()
      return await titled('answered')
    }, { label: "the owner's step answered" })
    assertEquals(await titled('answered'), 1)
  })
}
