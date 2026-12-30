// The production store requires the directory revision on every app request.
import { clock, equal, test, until } from '@yaks/testing'
import { appStore, directory, fetch as directoryFetch } from './directory.ts'
import { copyOf, type ServingCopyDoor } from '@yaks/directory/directory-copy'
import { handler } from './kernel.ts'
import {
  ServingCopy,
  type ServingCopyState,
} from '@yaks/durable-object/serving-copy'
import { seeded } from './testing.ts'
import { ADA, ADA_OWNS, SECRET } from '../../packages/identity/testing.ts'
import { preparedPlatform as platform } from './testing.ts'
import { watching } from '@yaks/workerd/waits'
import { within } from '@yaks/workerd/defects'
import { operators } from '../../packages/operator/testing-kernel.ts'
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
let p = platform(SECRET, bindings)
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

let { shim } = await import('@yaks/release/app-worker-shim')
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
        `/query?q=${encodeURIComponent(`.entity.eid=${file.eid}&.blob`)}`,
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
  fetch: (req, env) => {
    let { pathname } = new URL(req.url)
    if (pathname.endsWith('/ping')) return new Response('pong')
    if (pathname.endsWith('/room')) return env.FILES.fetch('/index.html')
    return new Response('not found', { status: 404 })
  }
}`)
let { default: router } = await import(
  data(shim().replaceAll('"./worker.js"', JSON.stringify(passing)))
)
p.env.DISPATCH = {
  get: () => ({
    fetch: (req: Request) =>
      router.fetch(
        req,
        {},
        {},
        (inner: Request) => handler.fetch(inner, p.env),
      ),
  }),
}
let answered = async (path: string) => {
  let res = await request(path)
  return [res.status, await res.text()]
}
let [front, ping, missing, room] = [
  await answered(''),
  await answered('ping'),
  await answered('nowhere.png'),
  await answered('room'),
]
test("a preview worker's 404 passes to the draft's files", () => {
  equal(front[0], 200)
  equal(String(front[1]).includes('A private draft'), true)
  equal(ping, [200, 'pong'])
  equal(missing, [404, 'not found'])
})

// The hold on a page's first paint keeps it hidden when it runs twice.
test("a page a draft's worker serves from its files wears the platform's scripts once", () => {
  let worn = (html: unknown, mark: string) =>
    String(html).split(mark).length - 1
  equal(room[0], 200)
  equal(String(room[1]).includes('A private draft'), true)
  for (let mark of ["Symbol.for('yaks.hold')", 'id="yak-storage"']) {
    equal([mark, worn(front[1], mark)], [mark, 1])
    equal([mark, worn(room[1], mark)], [mark, 1])
  }
})

// Preparing a preview can use up nearly all the time its link has. A worker
// called with what is left would time out, and be filed as the app's break.
test('a preview with no time left for its worker says it is preparing, and never calls it', async () => {
  let calls = 0
  let env = {
    ...p.env,
    CLOCK: clock(Date.now()),
    DISPATCH: {
      get: () => ({
        fetch: () => {
          calls++
          return Promise.resolve(new Response('pong'))
        },
      }),
    },
  }
  let ask = async (left: number) => {
    let res = await watching(
      () => handler.fetch(new Request(new URL('ping', url)), env),
      left,
      () => new Response('late', { status: 504 }),
      env.CLOCK,
    )
    return [res.status, res.headers.get('retry-after'), await res.text()]
  }
  equal(await ask(1_000), [
    202,
    '2',
    'This preview is still preparing. Try again shortly.',
  ])
  equal(calls, 0)
  equal(await ask(5_000), [200, null, 'pong'])
  equal(calls, 1)
})

// The page's own queries need more than the second or two a slow preparation
// leaves, and the next ask finds the preview prepared (bug a3aabb6b).
test('a preview whose preparation took most of its wait is asked for again, and a prepared one runs in the time it has', async () => {
  let calls = 0, slow = 0
  let time = clock(Date.now())
  let blobs = p.env.BLOBS
  let env = {
    ...p.env,
    CLOCK: time,
    BLOBS: new Proxy(blobs, {
      get: (of, key) => {
        let had = Reflect.get(of, key)
        if (typeof had != 'function') return had
        return async (...args: unknown[]) => {
          let ms = slow
          slow = 0
          if (ms) await time.advance(ms)
          return had.apply(of, args)
        }
      },
    }),
    DISPATCH: {
      get: () => ({
        fetch: () => {
          calls++
          return Promise.resolve(new Response('pong'))
        },
      }),
    },
  }
  let ask = async (left: number, preparing = 0) => {
    slow = preparing
    let res = await watching(
      () => handler.fetch(new Request(new URL('ping', url)), env),
      left,
      () => new Response('late', { status: 504 }),
      time,
    )
    await res.body?.cancel()
    return [res.status, slow, calls]
  }
  // A write leaves a state no preview has prepared yet.
  let edit = (content: string) =>
    tool('app_files', { app: 'authority', path: 'note.txt', content })
  await edit('one')
  equal(await ask(11_000, 7_400), [202, 0, 0])
  equal(await ask(11_000), [200, 0, 1])
  equal(await ask(3_000), [200, 0, 2])
  await edit('two')
  equal(await ask(11_000, 1_000), [200, 0, 3])
})

// An app's worker can read its own page after its other calls used up its
// time. What used it is filed there; a read held a second or more still files.
test('a preview read files a missed deadline only when it was given time to miss', async () => {
  let ask = async (left: number) => {
    let time = clock(Date.now()), filed: unknown[] = []
    let stuck = Promise.withResolvers<null>()
    let passed = false, reading = false, answered = false
    let env = {
      ...p.env,
      CLOCK: time,
      // The worker passes, and the draft's files behind it never answer.
      DISPATCH: {
        get: () => ({
          fetch: () => {
            passed = true
            return Promise.resolve(new Response(null, { status: 404 }))
          },
        }),
      },
      BLOBS: new Proxy(p.env.BLOBS, {
        get: (blobs, name) => {
          let had = Reflect.get(blobs, name)
          if (typeof had != 'function') return had
          return (...args: unknown[]) => {
            if (!passed) return had.apply(blobs, args)
            reading = true
            return stuck.promise
          }
        },
      }),
    }
    // The clock runs its timers where it is advanced, so it is advanced where
    // reports are heard, up to the link's own deadline.
    let res = await within(
      {},
      { request: 'test' },
      async () => {
        let asked = watching(
          () => handler.fetch(new Request(new URL('index.html', url)), env),
          left,
          () => new Response('late', { status: 504 }),
          time,
        ).finally(() => answered = true)
        await until(async () => (await time.advance(0), reading || answered), {
          label: 'the preview read to stall or answer',
        })
        if (!answered) await time.advance(left - 500)
        return await asked
      },
      undefined,
      { report: (error) => filed.push(String(error)) },
    )
    stuck.resolve(null)
    return [res.status, res.headers.get('retry-after'), filed]
  }
  equal(await ask(150), [503, '2', []])
  equal(await ask(5_000), [503, '2', [
    'Error: The preview link missed its response deadline',
  ]])
})
