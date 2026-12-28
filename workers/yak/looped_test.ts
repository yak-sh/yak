// A command the runtime refuses as too deep is run again from a later alarm.
// The store's calls take the depth of the newest request it serves, so a step
// running beside a request its own earlier call sent back in goes deeper,
// and the runtime refuses it before it reaches the app (resets.ts `looped`).
import { LOOPED_WAIT } from '@yaks/durable-object/resets'
import { clock, equal, test } from '@yaks/testing'
import { toolEid } from '@yaks/tools'
import { parseTools } from '@yaks/tools/declared'
import type { App } from '@yaks/platform/directory-types'
import { appStore, storeName } from './directory.ts'
import { seeded, signedPlatform as platform } from './testing.ts'
import { ADA_OWNS } from '../../packages/identity/testing.ts'

let time = clock(Date.now())
let p = platform({ CLOCK: time })
let { space, app } = await seeded(p.env)
await p.settled()
let candidate: App = {
  ...app,
  store: `preview/${crypto.randomUUID()}`,
  script: 'draft-worker',
  worker: 'draft-worker',
  mount: '/cookbook/_preview/looped/',
  files: 'temporary/looped-files',
  scope: 'store',
}
let store = appStore(p.env.STORE, space, candidate)
let post = (path: string, body: unknown) =>
  store(path, {
    method: 'POST',
    body: JSON.stringify(body),
  }, { ...ADA_OWNS, 'x-yak-kernel': '1' })
let sent = 0
p.env.DISPATCH = {
  get: () => ({
    fetch: () =>
      sent++ == 0
        ? Promise.reject(
          new Error(
            'Subrequest depth limit exceeded. This request looped back into ' +
              'the Workers runtime too many times.',
          ),
        )
        : Promise.resolve(new Response('pong')),
  }),
}
await post(
  '/tools',
  parseTools({
    $defs: { ping: { tool: true, description: 'Ping', worker: '/ping' } },
  }, ['doc']),
)
// The incarnation's one recovery of owed calls rings first, so the call is
// the effect pool's to run.
await p.object(storeName(space, candidate)).alarm()
await p.settled()
let call = crypto.randomUUID()
await post('/apply', [{
  entity: { eid: call },
  call: { to: toolEid('ping'), args: {} },
}])
await p.settled()
let answer = async () =>
  (await (await store(
    `/query?q=${encodeURIComponent(`.result.call=${call} ?content`)}`,
    {},
    ADA_OWNS,
  )).json() as { content?: { body: string } }[])
    .map((row) => row.content?.body)
let refused = { sent, answer: await answer() }
await time.advance(LOOPED_WAIT)
await p.settled()

test('a command refused as too deep is answered by a later alarm', async () => {
  equal(refused, { sent: 1, answer: [] })
  equal({ sent, answer: await answer() }, {
    sent: 2,
    answer: ['ping: pong in ada/cookbook'],
  })
})
