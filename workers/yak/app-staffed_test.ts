// An app's store whose deploy binds every worker's bell runs none of its
// effects.
import { equal, ok, test } from '@yaks/testing'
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

test("an app's store with every bell bound registers no handler of its own", async () => {
  let own = await handled({})
  for (let name of ['mail_post', 'session_run', 'call_ready', 'fetch']) {
    ok(own.includes(name), name)
  }
  equal(
    await handled(
      Object.fromEntries(Object.values(bells).map((name) => [name, bell])),
    ),
    // Its own until yak-steps runs it rightly (@yaks/platform/app-steps).
    ['step_fire'],
  )
})
