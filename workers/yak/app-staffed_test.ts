// An app's store runs none of its effects, whichever workers' bells its deploy
// binds.
import { equal, test } from '@yaks/testing'
import { effectsIn } from '@yaks/vocab'
import { bells } from './config.ts'
import { appStore, storeName } from './directory.ts'
import type { Env } from './env.ts'
import type { Store } from './graph.ts'
import { ADA_OWNS, platform, seeded } from './serving-probe.ts'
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
  let store = p.object(storeName(space, app)) as unknown as Store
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
