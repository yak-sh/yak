// Effects keep the temporary app view after the browser request has ended,
// and run in the store's own event, never in the request that owed them.
import { AsyncLocalStorage } from 'node:async_hooks'
import { equal, test } from '@yaks/testing'
import { toolEid } from '@yaks/tools'
import { parseTools } from '@yaks/tools/declared'
import { appStore, storeName } from './directory.ts'
import type { App } from '@yaks/platform/directory-types'
import { ADA_OWNS, platform, seeded } from './serving-probe.ts'
import { effects } from '@yaks/directory/effects'
import { loansOf } from './app-loans.ts'
import type { Stored } from './graph.ts'
import { lending } from './inference.ts'
import { appVocab } from './vocab.ts'

let p = platform()
let { dir, space, app } = await seeded(p.env)
await p.settled()
let before = (await dir.appAt(app.eid))!.app.meter
let candidate: App = {
  ...app,
  store: `preview/${crypto.randomUUID()}`,
  script: 'draft-worker',
  worker: 'draft-worker',
  mount: '/cookbook/_preview/private-ticket/',
  files: 'temporary/private-files',
  scope: 'store',
}
let store = appStore(p.env.STORE, space, candidate)
let post = (path: string, body: unknown) =>
  store(path, {
    method: 'POST',
    body: JSON.stringify(body),
  }, { ...ADA_OWNS, 'x-yak-kernel': '1' })
await post('/expires', {
  at: Date.now() + 60_000,
  context: { space, app: candidate },
})
// What the runtime counts toward its subrequest depth limit. A call the worker
// makes back into the store is a level below the request it answers, and the
// store's own calls are made at the depth of the newest event it took: an
// alarm's is zero, a request's is its caller's (resets.ts `looped`).
let lineage = new AsyncLocalStorage<number>(), newest = 0
let depths: number[] = [], events: number[] = [], event = 0
let object = p.object(storeName(space, candidate))
let alarm = object.alarm.bind(object)
object.alarm = () => {
  event++
  newest = 0
  return alarm()
}
let fetched = object.fetch.bind(object)
object.fetch = (req) => {
  newest = lineage.getStore() ?? 0
  return fetched(req)
}
let dispatched: { script: string; mount: string | null }[] = []
p.env.DISPATCH = {
  get: (script: string) => ({
    fetch: async (req: Request) => {
      let depth = newest
      let step = depths.push(depth)
      events.push(event)
      dispatched.push({ script, mount: req.headers.get('x-yak-mount') })
      // A continuation is persisted before this command answers. Its effect
      // belongs to a later alarm event, not a refill of the current batch.
      if (step < 4) {
        await lineage.run(depth + 1, async () => {
          await post('/apply', [{
            entity: { eid: crypto.randomUUID() },
            call: { to: toolEid('draft_ping'), args: {} },
          }])
          // It goes on asking the store until the next step is sent, as one
          // that reads its row back does.
          for (let n = 0; n < 500 && depths.length == step; n++) {
            await store('/query?q=.call%26.limit=1', {}, ADA_OWNS)
            await new Promise((resolve) => setTimeout(resolve, 1))
          }
        })
      }
      return new Response('draft reply')
    },
  }),
}
await post(
  '/tools',
  parseTools({
    $defs: {
      draft_ping: {
        tool: true,
        description: 'Ping the draft',
        worker: '/ping',
      },
    },
  }, ['doc']),
)
await post('/apply', [{
  entity: { eid: crypto.randomUUID() },
  call: { to: toolEid('draft_ping'), args: {} },
}])
await p.settled()
let after = (await dir.appAt(app.eid))!.app.meter

test('a recorded preview command calls the draft worker at its private mount', () => {
  equal(dispatched[0], {
    script: 'draft-worker',
    mount: candidate.mount ?? null,
  })
})

test('a chain of calls each written back by the last runs at no added depth', () => {
  equal(depths, [0, 0, 0, 0])
})

test('each persisted continuation starts in a later alarm event', () => {
  equal(events.length, 4)
  equal(new Set(events).size, 4)
})

test('temporary store effects leave the live app storage meter alone', () => {
  equal(after, before)
})

let deleted: string[] = []
let sha = 'a'.repeat(64)
let at = {
  env: p.env,
  app: app.eid,
  graph: { vocab: appVocab(), read: () => Promise.resolve([]) },
  context: { space, app: candidate },
} as unknown as Stored
let remove = p.env.BLOBS.delete.bind(p.env.BLOBS)
p.env.BLOBS.delete = (keys) => {
  deleted.push(...[keys].flat())
  return Promise.resolve()
}
let waited: number[] = []
await effects({}, loansOf('@yaks/directory', at)).delete_upload!(
  { entity: { eid: sha }, at: new Date().toISOString() } as never,
  {} as never,
  {} as never,
  { defer: (ms: number) => (waited.push(ms), Promise.resolve()) } as never,
)
await effects({}, loansOf('@yaks/directory', at)).delete_upload!(
  // Old queued runs must retain bytes even after their former retention window.
  { entity: { eid: sha }, at: '2000-01-01T00:00:00Z' } as never,
  {} as never,
  {} as never,
)
p.env.BLOBS.delete = remove
let executor = await lending(at, 'openrouter')

test("a deleted upload's bytes remain recoverable without another timer", () => {
  equal(waited, [])
})

test('an old queued upload deletion keeps preview bytes in trash', () => {
  equal(deleted, [])
})

test('preview model calls use inline execution instead of callbacks to the live store', () => {
  equal(executor, undefined)
})
