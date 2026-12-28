// An app's store runs none of its effects, whichever workers' bells its deploy
// binds.
import { equal, test, until } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { effectsIn } from '@yaks/vocab'
import { within } from '@yaks/workerd/defects'
import { bells } from './config.ts'
import { appStore, storeName } from './directory.ts'
import type { Env } from './env.ts'
import { Store } from './graph.ts'
import { seeded, signedPlatform as platform } from './testing.ts'
import { ADA_OWNS } from '../../packages/identity/testing.ts'
import { appVocab } from './vocab.ts'

// The declared effects an app's store over `bound` has the code of. What arms
// its own alarm observes its commits and is no effect.
let declared = new Set(effectsIn(appVocab({}).docs).map((e) => e.name))
let handled = async (bound: Partial<Env>) => {
  await using p = platform(bound)
  let { space, app } = await seeded(p.env, 'private')
  let answer = await appStore(p.env.STORE, space, app, p.env)(
    '/query?q=.doc%26.limit=1',
    {},
    ADA_OWNS,
  )
  equal(answer.status, 200, await answer.text())
  let store = new Store(p.states.get(storeName(space, app))!, p.env)
  await store.door
  return store.anatomy().effects.filter((e) => e.bound && e.handler)
    .map((e) => e.name).filter((name) => declared.has(name)).sort()
}
let bell = { fetch: () => Promise.resolve(new Response(null, { status: 202 })) }

test("an app's store registers no handler of its own", async () => {
  equal(
    await handled(
      Object.fromEntries(Object.values(bells).map((name) => [name, undefined])),
    ),
    [],
  )
  equal(
    await handled(
      Object.fromEntries(Object.values(bells).map((name) => [name, bell])),
    ),
    [],
  )
})

test('a run whose bell is missing stays owed, and the ring for it is reported', async () => {
  let rows: Bundle[] = []
  let ERRORS = {
    send: (batch: Bundle[]) => Promise.resolve(void rows.push(...batch)),
  } as unknown as Env['ERRORS']
  await using p = platform({ STEPS: undefined, ERRORS })
  let owed = await within(p.env, { request: 'test' }, async () => {
    let { space, app } = await seeded(p.env, 'private')
    let store = metaOf(appStore(p.env.STORE, space, app, p.env), KERNEL)
    return await store.query('.effect.handler=builder_install' as never, {
      trusted: true,
      live: true,
    })
  })
  equal(owed.map((b) => (b.effect as { state: string }).state), ['pending'])
  await until(
    () =>
      rows.some((row) =>
        String((row.exception as { value?: string } | undefined)?.value)
          .includes('no Worker is bound for the worker steps')
      ),
    { label: 'the failed ring reported' },
  )
})
