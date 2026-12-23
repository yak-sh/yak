// The production store requires the directory revision on every app request.
import { cleanup, equal, test } from '@yaks/testing'
import { appStore, directory, fetch as directoryFetch } from './directory.ts'
import { copyOf, type ServingCopyDoor } from '@yaks/platform/directory-copy'
import { handler } from './kernel.ts'
import {
  ServingCopy,
  type ServingCopyState,
} from '@yaks/durable-object/serving-copy'
import { ADA, ADA_OWNS, SECRET, seeded } from './serving-data-probe.ts'
import { platform } from './directory-rows-probe.ts'
import { lifecycleStores } from './app-lifecycle-probe.ts'
import { operators } from './operator-service-probe.ts'
import { durable } from '../../packages/durable-object/testing.ts'
import { snapshot } from '../../packages/sqlite/testing.ts'
import { driver } from '@yaks/durable-object'
import { storage } from '@yaks/sqlite'
import { type Ctx, TOOLS } from './tools.ts'

let saved: ServingCopyState | undefined
let copy = new ServingCopy({
  persistence: {
    read: () => saved,
    write: (next) => void (saved = next),
  },
})
let rpc: ServingCopyDoor = {
  begin: (floor, standing) => Promise.resolve(copy.begin(floor, standing)),
  finish: (revision) => Promise.resolve(copy.finish(revision)),
  revision: () => Promise.resolve(copy.revision),
  settle: (revision, committed) =>
    Promise.resolve(copy.settle(revision, committed)),
  put: (...args) => Promise.resolve(copy.put(...args)),
  get: (key) => Promise.resolve().then(() => copy.get(key)),
  valid: (revision) => Promise.resolve(copy.valid(revision)),
  publish: (...args) => Promise.resolve(copy.publish(...args)),
}
let bindings = {
  BUILDER: operators,
  SERVING_COPY: { idFromName: (name: string) => name, get: () => rpc },
}
let p = platform(SECRET, bindings, {
  copy: copyOf(bindings),
  storage: (vocab) => {
    let db = durable(snapshot(vocab))
    cleanup(() => db[Symbol.dispose]())
    return storage(driver(db), vocab, { schemaReady: () => true })
  },
})
lifecycleStores(p.env, (_name, from) => durable(from))
let { space } = await seeded(p.env)
let ctx: Ctx = {
  env: p.env,
  dir: directory({ fetch: (req) => directoryFetch(req, p.env) }, {
    copy: copyOf(p.env),
  }),
  person: ADA,
}
let tool = (name: string, args: Record<string, unknown>) =>
  TOOLS.find((t) => t.name == name)!.run(ctx, args)
await tool('app_new', { slug: 'authority', title: 'Authority' })
await tool('app_files', {
  app: 'authority',
  path: 'index.html',
  content: '<html><body>A private draft</body></html>',
})
await tool('app_files', {
  app: 'authority',
  path: 'vocab.json',
  content: JSON.stringify({
    $defs: {
      pledge: { properties: { amount: { type: 'number', enum: [5, 25] } } },
    },
  }),
})
let preview = await tool('app_preview', { app: 'authority', screenshot: false })
let url = String(preview.value!.url)
let request = (path: string, init?: RequestInit) =>
  handler.fetch(new Request(new URL(path, url), init), p.env)
let read = await request('api/query?q=.doc')
let written = await request('api/apply', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify([{
    entity: { eid: '$note' },
    doc: { title: 'Private' },
  }]),
})
let result = await request('api/query?q=.doc.title=Private')
let rows = await result.json()

test('a draft preview carries serving authority to its store reads and writes', () => {
  equal(read.status, 200)
  equal(written.status, 200)
  equal(result.status, 200)
  equal(rows.length, 1)
  equal(rows[0].doc.title, 'Private')
})

test('a draft keeps numeric enum members as numbers and rejects other amounts', async () => {
  let write = (amount: number) =>
    request('api/apply', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify([{
        entity: { eid: '$pledge' },
        pledge: { amount },
      }]),
    })
  equal((await write(25)).status, 200)
  equal((await write(11)).status, 400)
  let response = await request('api/query?q=.pledge.amount>10')
  equal(response.status, 200)
  let result = await response.json()
  equal(result.map((row: { pledge: unknown }) => row.pledge), [{ amount: 25 }])
})

let { shim } = await import('@yaks/platform/app-worker-shim')
let data = (source: string) =>
  'data:text/javascript,' + encodeURIComponent(source)
let worker = data(`export default {
  async fetch(req, env) {
    if (req.method == 'POST') {
      let binding = new URL(req.url).pathname.endsWith('/as-app') ? env.APP : env.STORE
      let uploaded = await binding.fetch('/blob', {
        method: 'POST',
        headers: { 'content-type': 'image/gif' },
        body: req.body,
      })
      return Response.json({ status: uploaded.status, body: await uploaded.text() })
    }
    return env.STORE.fetch('/query?q=.doc.title=Private')
  }
}`)
let entry = shim().replaceAll('"./worker.js"', JSON.stringify(worker))
let { default: dispatch } = await import(data(entry))
p.env.DISPATCH = {
  get: () => ({
    fetch: (req: Request) =>
      dispatch.fetch(req, {}, {}, async (inner: Request) => {
        await ctx.dir.apply({
          entities: [{
            entity: { eid: crypto.randomUUID() },
            doc: { title: 'Concurrent edit' },
          }],
        })
        return handler.fetch(inner, p.env)
      }),
  }),
}
// The draft's worker.js makes the link's next state upload one, here to a
// Cloudflare that only says yes.
Object.assign(p.env, { CF_ACCOUNT: 'acct', CF_WORKERS_TOKEN: 'a-token' })
let cloudflare = globalThis.fetch
globalThis.fetch = (() =>
  Promise.resolve(Response.json({
    success: true,
    errors: [],
    result: { id: 'preview', deployment_id: 'dep-1' },
  }))) as typeof fetch
await tool('app_files', {
  app: 'authority',
  path: 'worker.js',
  content: 'export default { fetch: () => new Response("unused") }',
})
let workerRead = await handler.fetch(new Request(url), p.env)
globalThis.fetch = cloudflare
let workerText = await workerRead.text()
let draftEnv = { ...p.env }
test('a concurrent directory edit leaves a preview worker able to read its isolated store', () => {
  equal(workerRead.status, 200)
  equal(JSON.parse(workerText).length, 1)
})

test('draft worker bindings upload bytes whose rows the live Store cannot read', async () => {
  let bytes = Uint8Array.from(
    atob('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7'),
    (c) => c.charCodeAt(0),
  )
  for (let path of ['as-app', 'as-visitor']) {
    let uploaded = await handler.fetch(
      new Request(new URL(path, url), { method: 'POST', body: bytes }),
      draftEnv,
    )
    let { status, body } = await uploaded.json()
    equal(status, 200, body)
    let file = JSON.parse(body)
    let read = await handler.fetch(
      new Request(new URL(file.url, url)),
      draftEnv,
    )
    equal(read.status, 200)
    equal(new Uint8Array(await read.arrayBuffer()), bytes)
    let app = await ctx.dir.app(space, 'authority')
    let live = appStore(draftEnv.STORE, space, app!, draftEnv)
    equal(
      await live.consume(
        `/query?q=.entity.eid=${file.eid}`,
        (r) => r.json(),
        {},
        ADA_OWNS,
      ),
      [],
    )
  }
})

// A worker that answers only its routes passes on the rest with a 404, and
// the draft's files answer behind it, as they do on the released app.
let passing = data(`export default {
  fetch: (req) => new URL(req.url).pathname.endsWith('/ping')
    ? new Response('pong')
    : new Response('not found', { status: 404 })
}`)
let { default: router } = await import(
  data(shim().replaceAll('"./worker.js"', JSON.stringify(passing)))
)
p.env.DISPATCH = {
  get: () => ({ fetch: (req: Request) => router.fetch(req, {}, {}) }),
}
let answered = async (path: string) => {
  let res = await request(path)
  return [res.status, await res.text()]
}
let [front, ping, missing] = [
  await answered(''),
  await answered('ping'),
  await answered('nowhere.png'),
]
test("a preview worker's 404 passes to the draft's files", () => {
  equal(front[0], 200)
  equal(String(front[1]).includes('A private draft'), true)
  equal(ping, [200, 'pong'])
  equal(missing, [404, 'not found'])
})
