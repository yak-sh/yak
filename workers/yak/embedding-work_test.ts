// A store's owed texts embedded by the kernel over its door. The store is lent
// no model of its own, so whatever is embedded came through the door.
import type { Event } from '@yaks/effects'
import { hashEmbedder } from '@yaks/embedding'
import { cleanup, equal, ok, test } from '@yaks/testing'
import { modelPage } from '../../packages/workers-ai/testing.ts'
import { appStore, stamp, storeName } from './directory.ts'
import { DIM } from './embedding.ts'
import type { Env } from './env.ts'
import { relayDoor } from './relay-door.ts'
import { seeded, signedPlatform as platform } from './testing.ts'
import { ADA_OWNS } from '../../packages/identity/testing.ts'

let words = hashEmbedder(DIM)
let lent = (env: Env) => {
  let asked: string[] = []
  let AI = {
    gateway: () => ({ getUrl: () => Promise.resolve('http://unused.invalid') }),
    run: async (_model: string, input: unknown) => {
      let { text } = input as { text: string[] }
      asked.push(...text)
      return {
        data: await Promise.all(
          text.map(async (t) => [...await words.embed(t)]),
        ),
        usage: { prompt_tokens: 3, completion_tokens: 0 },
      }
    },
  }
  let MODEL_FETCH = () => Promise.resolve(modelPage(0.15, 0, 8192))
  return { asked, env: { ...env, AI, MODEL_FETCH } as unknown as Env }
}
let event = (): Event => ({
  kind: 'started',
  entity: { eid: crypto.randomUUID() },
  name: '',
  at: new Date().toISOString(),
})

test("the kernel embeds an app store's owed texts once", async () => {
  let p = platform()
  cleanup(() => p[Symbol.asyncDispose]())
  let { space, app } = await seeded(p.env, 'private')
  let wrote = await appStore(p.env.STORE, space, app, p.env)('/apply', {
    method: 'POST',
    body: JSON.stringify([
      { entity: { eid: crypto.randomUUID() }, doc: { title: 'Tomato soup' } },
    ]),
  }, ADA_OWNS)
  equal(wrote.status, 200, await wrote.text())
  let { asked, env } = lent(p.env)
  let run = () =>
    relayDoor(env).effectFor(
      {
        app: app.eid,
        store: storeName(space, app),
        space: space.eid,
      } as Parameters<ReturnType<typeof relayDoor>['effectFor']>[0],
      'embed_texts',
      event(),
      false,
    )
  equal((await run()).error, undefined)
  ok(asked.includes('Tomato soup'), asked.join())
  let before = asked.length
  equal((await run()).error, undefined)
  equal(asked.length, before)
})

test("the kernel embeds the directory's owed texts once", async () => {
  let p = platform()
  cleanup(() => p[Symbol.asyncDispose]())
  await seeded(p.env, 'private')
  await stamp(p.env, {
    entities: [{
      entity: { eid: crypto.randomUUID() },
      doc: { title: 'Quarterly plan' },
    }],
  })
  let { asked, env } = lent(p.env)
  let run = () => relayDoor(env).effect('embed_texts', event(), false)
  equal((await run()).error, undefined)
  ok(asked.includes('Quarterly plan'), asked.join())
  let before = asked.length
  equal((await run()).error, undefined)
  equal(asked.length, before)
})

test('a directory that times out before an app effect starts leaves it to be asked again', async () => {
  let p = platform()
  cleanup(() => p[Symbol.asyncDispose]())
  let { space, app } = await seeded(p.env, 'private')
  let env = {
    ...p.env,
    STORE: {
      ...p.env.STORE,
      get: () => ({
        fetch: () =>
          Promise.resolve(
            Response.json({ error: 'StoreTimeout', message: 'slow' }, {
              status: 504,
            }),
          ),
      }),
    },
  } as unknown as Env
  let { error } = await relayDoor(env).effectFor(
    {
      app: app.eid,
      store: storeName(space, app),
      space: space.eid,
    } as Parameters<ReturnType<typeof relayDoor>['effectFor']>[0],
    'call_woken',
    event(),
    false,
  )
  equal([error?.name, error?.message], ['Unsent', 'slow'])
})
