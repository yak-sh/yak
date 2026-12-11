// The app gateway decides who may read before asking Files whether a blob is
// still served or for its cached bytes. The versioned representation,
// conditions and seeks all use that one door.
import { clock, test } from '@yaks/testing'
import { assertEquals, assertRejects } from '@std/assert'
import { resolvers } from '@yaks/fp'
import * as apps from './apps.ts'
import { blobDoor, filed, servedTo } from './uploads.ts'
import * as files from './files.ts'
import { storage } from '@yaks/durable-object'
import { Store } from './graph.ts'
import { state } from './testing.ts'
import { doorOf } from '@yaks/platform/door'
import { KERNEL, metaOf } from '@yaks/platform/meta'
import { appVocab } from './vocab.ts'
import { appStore } from './directory.ts'
import type { App, Space } from '@yaks/platform/directory-types'
import { address, representation } from '@yaks/blob'
import type { Bundle, Comp } from '@yaks/graph'
import { within } from '@yaks/workerd/defects'
import { faults } from '@yaks/api'
import { ADA, ADA_OWNS, as, platform, seeded, visit } from './serving-probe.ts'
import { blobPrefix } from './blob-key.ts'
import { memoryBucket } from '../../packages/blob/testing.ts'

test('private app blobs keep the cache behind authorization', async () => {
  await using scenario = platform()
  let { env } = scenario
  await seeded(env, 'private')
  let cookie = await as(ADA)
  let body = new Uint8Array([0, 1, 2, 3, 4, 5])
  let upload = await apps.fetch(
    visit('/cookbook/api/blob', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/octet-stream' },
      body,
    }),
    env,
  )
  assertEquals(upload.status, 200)
  let file: { url: string } = await upload.json()
  // Files answers as Cloudflare's cache in front of it does on a hit.
  let asked: Request[] = [], calls: Request[] = []
  env.FILES = {
    fetch: async (req) => {
      asked.push(req)
      if (new URL(req.url).pathname.startsWith('/blob/')) calls.push(req)
      let res = await files.fetch(req, env)
      let hit = new Response(res.body, res)
      hit.headers.set('cf-cache-status', 'HIT')
      hit.headers.set('age', '42')
      hit.headers.set('cache-tag', 'files')
      return hit
    },
  }
  let get = (headers: Record<string, string> = {}, method = 'GET') =>
    apps.fetch(
      visit(file.url, { method, headers: { cookie, ...headers } }),
      env,
    )

  let stranger = await apps.fetch(visit(file.url), env)
  assertEquals(stranger.status, 401)
  assertEquals(asked.length, 0)

  let whole = await get()
  assertEquals(whole.status, 200)
  assertEquals(
    whole.headers.get('cache-control'),
    'private, max-age=31536000, immutable',
  )
  // Nothing of Files' cache reaches the private answer (T-134925).
  for (let name of ['cf-cache-status', 'age', 'cache-tag']) {
    assertEquals(whole.headers.get(name), null)
  }
  let etag = whole.headers.get('etag')!
  assertEquals(new Uint8Array(await whole.arrayBuffer()), body)
  assertEquals(calls.length, 1)

  let part = await get({ range: 'bytes=2-4', 'if-range': etag })
  assertEquals(part.status, 206)
  assertEquals(part.headers.get('content-range'), 'bytes 2-4/6')
  assertEquals(new Uint8Array(await part.arrayBuffer()), body.slice(2, 5))
  assertEquals(calls[1].url, calls[0].url)
  assertEquals(calls[1].headers.get('range'), 'bytes=2-4')

  let fresh = await get({ 'if-none-match': etag })
  assertEquals(fresh.status, 304)
  assertEquals(calls.length, 2)

  let stale = await get({ range: 'bytes=2-', 'if-range': '"old"' })
  assertEquals(stale.status, 200)
  assertEquals(calls[2].headers.get('range'), null)
  assertEquals(new Uint8Array(await stale.arrayBuffer()), body)

  let head = await get({}, 'HEAD')
  assertEquals(head.status, 200)
  assertEquals(head.headers.get('content-length'), '6')
  assertEquals(await head.text(), '')
})

test('an anonymous blob read revives a removed immutable representation', async () => {
  await using scenario = platform()
  let { env } = scenario
  let { space, app } = await seeded(env, 'open')
  let ctx = state()
  let object = new Store(ctx, env)
  let store = doorOf((req) => object.fetch(req), 'ada/cookbook.aaa111', {
    eid: app.eid,
    access: app.access,
    policy: app.policy,
  })
  let words = {
    $defs: {
      counter: {
        component: true,
        properties: { value: { type: 'number' } },
        constraints: [{
          name: 'cap',
          value: { sum: [{ product: [{ field: 'value' }] }] },
          maximum: 10,
          message: 'too much',
        }],
      },
    },
  }
  assertEquals(
    (await store('/vocab', {
      method: 'POST',
      body: JSON.stringify(words),
    }, ADA_OWNS)).status,
    200,
  )
  let ns = env.STORE
  let get = ns.get.bind(ns)
  ns.get = (id) =>
    String(id) == 'ada/cookbook.aaa111'
      ? { fetch: (req) => object.fetch(req) }
      : get(id)
  let graph = metaOf(store)
  let body = new Uint8Array([73, 68, 51, 4, 0, 0, 0, 0, 0, 0, 1, 2, 3])
  let file = await filed(
    env,
    space,
    app,
    graph,
    body,
    'audio/mpeg',
    'song.mp3',
  )
  await graph.apply(file.bundles, KERNEL)
  let rep = file.url.split('/').pop()!
  // Older storage operations could remove rows without the current blob
  // immutability guard. The read must heal those graves, not rename them.
  let rows = storage(ctx.storage, appVocab(words))
  await rows.tx((tx) => tx.remove([{ eid: rep }]))
  let inspected = await store(`/inspect?eid=${rep}`, {}, KERNEL)
  let buried = await inspected.json()
  assertEquals(buried.identity.tombstoned, true)
  assertEquals(buried.identity.tables.includes('representation'), false)
  let bare = await apps.fetch(visit(`/cookbook/api/blob/${file.sha}`), env)
  assertEquals(bare.status, 302)
  assertEquals(new URL(bare.headers.get('location')!).pathname, file.url)
  // A repeat load follows the kept redirect without asking.
  assertEquals(bare.headers.get('cache-control'), 'private, max-age=604800')
  let served = await apps.fetch(visit(file.url), env)
  assertEquals(served.status, 200)
  assertEquals(new Uint8Array(await served.arrayBuffer()), body)
  assertEquals((await rows.tx((tx) => tx.get([rep])))[0].tombstone, undefined)
  let live = await (await store(`/inspect?eid=${rep}`, {}, KERNEL)).json()
  assertEquals(live.identity.tombstoned, false)
  assertEquals(live.identity.tables.includes('representation'), true)
})

test('a dropped representation write still serves the file it redirects to', async () => {
  let told: unknown[] = [], kept: Promise<void>[] = []
  let time = clock()
  using _ = { [Symbol.dispose]: faults((e) => void told.push(e)) }
  await using scenario = platform()
  let { env } = scenario
  let { space, app } = await seeded(env, 'open')
  let graph = metaOf(appStore(env.STORE, space, app, env))
  let bytes = new Uint8Array([73, 68, 51, 4, 0, 0, 0, 0, 0, 0, 1, 2, 3])
  let file = await filed(
    env,
    space,
    app,
    graph,
    bytes,
    'audio/mpeg',
    'song.mp3',
  )
  await graph.apply(file.bundles.filter((b) => !b.representation), KERNEL)
  let ns = env.STORE
  let get = ns.get.bind(ns)
  ns.get = (id) => {
    let stub = get(id)
    return {
      fetch: async (req) => {
        if (
          new URL(req.url).pathname == '/apply' &&
          (await req.clone().text()).includes('representation')
        ) {
          return Response.json([])
        }
        return stub.fetch(req)
      },
    }
  }
  let visited = (path: string) =>
    within(
      env,
      {},
      () => apps.fetch(visit(path), env),
      time,
      { retain: (work) => void kept.push(work) },
    )
  let alias = await visited(`/cookbook/api/blob/${file.sha}`)
  assertEquals(alias.status, 302)
  let got = await visited(new URL(alias.headers.get('location')!).pathname)
  assertEquals(new Uint8Array(await got.arrayBuffer()), bytes)
  await Promise.all(kept)
  assertEquals(await graph.query('.representation'), [])
  assertEquals(
    told.some((e) => String(e).includes('was not written')),
    true,
  )
})

// What the store says about one upload, each way it can.
let sha = 'a'.repeat(64)
let { eid, row } = representation('app', sha, 'image/png')
let overloaded = 'Durable Object is overloaded. Requests queued for too long.'
let answers = {
  yes: () => Promise.resolve(row),
  no: () => Promise.resolve(null),
  failed: () => Promise.reject(new Error(overloaded)),
}

// Files keeps a yes to whether an app's bytes are served, and never a no or a
// failure (files.ts `servedAs`).
test('a yes to whether a blob is served is kept, a no or a failure is not', async () => {
  let kept = (r: Response) =>
    r.headers.get('cache-control')!.startsWith('public')
  let yes = await files.servedAs(answers.yes)
  assertEquals([yes.status, kept(yes), (await yes.json()).address], [
    200,
    true,
    sha,
  ])
  let no = await files.servedAs(answers.no)
  assertEquals([no.status, kept(no)], [404, false])
  let failed = await files.servedAs(answers.failed)
  assertEquals([failed.status, kept(failed)], [503, false])
})

// The gateway asks Files first for an app anyone may read, and the store
// itself for a private app or when Files has no yes; a Files that could not
// say is a throw, which the gateway answers with a 503 (uploads.ts `servedTo`).
test('the gateway asks Files about an app anyone may read, and the store when Files says no', async () => {
  let asked = 0
  let graph = {
    query: () => {
      asked++
      return Promise.resolve([
        { entity: { eid }, representation: row },
        { entity: { eid: sha }, blob: {} },
      ])
    },
  }
  let gateway = (
    said: keyof typeof answers,
    access = 'public',
    withdrawn?: string,
  ) =>
    servedTo(
      { FILES: { fetch: () => files.servedAs(answers[said]) } } as never,
      { eid: 'space', slug: 'ada' } as Space,
      {
        eid: 'app',
        slug: 'cookbook',
        space: 'space',
        access,
        withdrawn,
      } as App,
      graph,
      sha,
      eid,
    )
  assertEquals([(await gateway('yes'))?.address, asked], [sha, 0])
  // A subsequent read uses the same positive proof without asking Files.
  assertEquals([(await gateway('failed'))?.address, asked], [sha, 0])
  assertEquals([(await gateway('no', 'public', 'next'))?.address, asked], [
    sha,
    1,
  ])
  assertEquals([(await gateway('failed', 'private'))?.address, asked], [
    sha,
    2,
  ])
})

// A private app's permissions are still read as its caller, within a
// bounded retry window (90344f8c).
test("a private app's store that stays silent leaves a bounded retry", async () => {
  let time = clock()
  let read = servedTo(
    { CLOCK: time } as never,
    { eid: 'space', slug: 'ada' } as Space,
    { eid: 'app', slug: 'cookbook', space: 'space', access: 'private' } as App,
    { query: () => new Promise<never>(() => {}) },
    sha,
    eid,
  )
  let failed = assertRejects(() => read, Error, 'within 21 s')
  await time.advance(20_999)
  await time.advance(1)
  await failed
})

// A bare address is redirected to its representation, read off the store
// (@yaks/blob/routes `current`): a store that holds that read back fails the
// request within the retry budget too (90344f8c).
test('a bare download whose store stays silent answers with a retry', async () => {
  let time = clock()
  await using scenario = platform({ CLOCK: time })
  let asked = resolvers<void>()
  let held = resolvers<Response>()
  let store = doorOf(() => {
    asked.resolve()
    return held.promise
  }, 'ada/cookbook')
  let status: number | undefined
  let answer = blobDoor(
    new Request(`https://ada.yaks.app/cookbook/api/blob/${sha}`),
    scenario.env,
    { eid: 'space', slug: 'ada', store: 'ada' } as Space,
    { eid: 'app', slug: 'cookbook', space: 'space' } as App,
    store,
    `/blob/${sha}`,
    { reader: {}, writer: () => Promise.resolve({}) },
  ).then((r) => {
    status = r.status
    return r
  })
  try {
    // The bare address computes its attachment id before asking the store.
    await Promise.race([asked.promise, answer])
    await time.advance(20_999)
    await time.advance(0)
    assertEquals(status, undefined)
    await time.advance(1)
  } finally {
    // Release the read so a missing deadline returns 404 instead of hanging.
    held.resolve(Response.json([]))
  }
  let response = await answer
  assertEquals(response.status, 503)
  assertEquals(response.headers.get('retry-after'), '1')
  await response.body?.cancel()
})

test('a still busy Store gives an image a placeholder that cannot be cached', async () => {
  let time = clock()
  await using scenario = platform({ CLOCK: time })
  let asked = resolvers<void>()
  let reads = 0
  let store = doorOf((request) => {
    reads++
    asked.resolve()
    return new Promise((_resolve, reject) =>
      request.signal.addEventListener(
        'abort',
        () => reject(request.signal.reason),
      )
    )
  }, 'ada/cookbook')
  let path = `/blob/${sha}/${eid}`
  let answer = blobDoor(
    new Request(`https://ada.yaks.app/cookbook/api${path}`, {
      headers: { 'sec-fetch-dest': 'image' },
    }),
    scenario.env,
    { eid: 'space', slug: 'ada', store: 'ada' } as Space,
    { eid: 'app', slug: 'cookbook', space: 'space', access: 'private' } as App,
    store,
    path,
    { reader: {}, writer: () => Promise.resolve({}) },
  )
  await Promise.race([asked.promise, answer])
  await time.advance(21_000)
  let response = await answer
  assertEquals([reads, response.status], [2, 200])
  assertEquals(response.headers.get('cache-control'), 'private, no-store')
  assertEquals(response.headers.get('content-type'), 'image/svg+xml')
  await response.body?.cancel()
})

test('a missing authorized image shows a placeholder and reports its blob', async () => {
  let reports: Bundle[] = []
  let time = clock()
  await using scenario = platform({
    ERRORS: { send: (rows) => (reports.push(...rows), Promise.resolve()) },
  })
  let { env } = scenario
  let { space, app } = await seeded(env, 'private')
  let cookie = await as(ADA)
  let sha = address('the unavailable image')
  let rep = representation(app.eid, sha, 'image/jpeg')
  let graph = metaOf(appStore(env.STORE, space, app, env))
  await graph.apply([
    {
      entity: { eid: sha },
      artifact: { address: sha, size: 4, media_type: 'image/jpeg' },
    },
    { entity: { eid: rep.eid }, representation: rep.row },
  ], KERNEL)
  let get = (path: string, headers: Record<string, string> = {}) =>
    within(
      env,
      {},
      () => apps.fetch(visit('/cookbook/api/blob/' + path, { headers }), env),
      time,
    )
  let image = await get(rep.path, { cookie, 'sec-fetch-dest': 'image' })
  assertEquals(image.status, 200)
  assertEquals(image.headers.get('content-type'), 'image/svg+xml')
  assertEquals(image.headers.get('cache-control'), 'private, no-store')
  assertEquals((await image.text()).includes('Image unavailable'), true)
  let errors = reports.filter((row) => row.exception)
  assertEquals(errors.map((row) => (row.error as Comp).fault), [
    `blob:missing:${app.eid}:${sha}`,
  ])
  let api = await get(rep.path, { cookie })
  assertEquals(api.status, 404)
  assertEquals(api.headers.get('x-yak-filed'), '1')
  assertEquals(api.headers.get('cache-control'), 'private, no-store')
  await api.body?.cancel()
  let stranger = await get(rep.path, { 'sec-fetch-dest': 'image' })
  assertEquals(stranger.status, 401)
  await stranger.body?.cancel()
  await time.advance(10_000)
  assertEquals(
    reports.filter((row) => row.exception).map((row) =>
      (row.error as Comp).fault
    ),
    Array(2).fill(`blob:missing:${app.eid}:${sha}`),
  )
})

test('an upload lost from the bucket comes back from its copy, reported', async () => {
  let reports: Bundle[] = []
  let copy = memoryBucket()
  await using scenario = platform({
    ERRORS: { send: (rows) => (reports.push(...rows), Promise.resolve()) },
    BLOB_COPY: copy.bucket,
  })
  let { env } = scenario
  let { space, app } = await seeded(env, 'private')
  let cookie = await as(ADA)
  let body = new TextEncoder().encode('the first dance')
  let upload = await apps.fetch(
    visit('/cookbook/api/blob', {
      method: 'POST',
      headers: { cookie, 'content-type': 'text/plain' },
      body,
    }),
    env,
  )
  let file: { url: string } = await upload.json()
  let sha = address('the first dance')
  let key = blobPrefix(space, app) + sha
  // What the queue's copier made of it, before the bucket lost it.
  await copy.bucket.put(key, body)
  await env.BLOBS.delete(key)
  let get = () =>
    within(
      env,
      {},
      () => apps.fetch(visit(file.url, { headers: { cookie } }), env),
      clock(),
    )
  let back = await get()
  assertEquals([back.status, await back.text()], [200, 'the first dance'])
  assertEquals(await env.BLOBS.head(key) != null, true)
  let faulted = () =>
    reports.filter((row) => row.exception).map((row) =>
      (row.error as Comp).fault
    )
  assertEquals(faulted(), [`blob:restored:${app.eid}:${sha}`])
  await copy.bucket.delete(key)
  await env.BLOBS.delete(key)
  let gone = await get()
  assertEquals(gone.status, 404)
  await gone.body?.cancel()
})
