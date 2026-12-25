// The directory runs none of its effects, whichever workers' bells its deploy
// binds.
import { PLATFORM_STORE } from '@yaks/platform/names'
import { equal, test } from '@yaks/testing'
import { effectsIn } from '@yaks/vocab'
import { bells } from './config.ts'
import type { Env } from './env.ts'
import { Store } from './graph.ts'
import { fresh } from './probe.ts'
import { state } from './testing.ts'
import { platformVocab } from './vocab.ts'

let env!: Env
await fresh({}, (given: Env) => void (env = given))

// The declared effects a directory over `bound` has the code of. What arms its
// own alarm observes its commits and is no effect.
let declared = new Set(effectsIn(platformVocab().docs).map((e) => e.name))
let handled = async (bound: object) => {
  let store = new Store(state(PLATFORM_STORE), { ...env, ...bound } as Env)
  let answer = await store.fetch(
    new Request('http://store/query?q=.space%26.limit=1', {
      headers: { 'x-store': PLATFORM_STORE, 'x-yak-kernel': '1' },
    }),
  )
  await answer.body?.cancel()
  return store.anatomy().effects.filter((e) => e.bound && e.handler)
    .map((e) => e.name).filter((name) => declared.has(name)).sort()
}
let bell = { fetch: () => Promise.resolve(new Response(null, { status: 202 })) }

test('a directory registers no handler of its own', async () => {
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
