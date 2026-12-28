import { meta } from './speaks.ts'
import { line } from '@yaks/query'
import { childrenOf } from '@yaks/platform/hosted-children'
import { clock, test } from '@yaks/testing'
import { assertEquals, assertStringIncludes } from '@std/assert'
import { resolvers } from '@yaks/fp'
import { address, representation } from '@yaks/blob'
import { UPLOAD_PERMISSIONS } from '@yaks/blob/uploads'
import { stored } from '@yaks/workerd/cache'
import { pageAt, UNKEPT, visitor } from '@yaks/serving/kept'
import { appStore, fetch as directoryFetch, storeAt } from './directory.ts'
import type { Env } from './env.ts'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { filed } from './uploads.ts'
import * as apps from './apps.ts'
import * as files from './files.ts'
import * as site from './site.ts'
import { type FrontEnv, serve } from '@yaks/serving/front'
import { seeded, signedPlatform as platform } from './testing.ts'
import { visit } from '../../packages/serving/testing.ts'
import { ADA, as } from '../../packages/identity/testing.ts'

// The runtime's cache boundary, with expiry controlled by the caller. No
// stale answer is offered unless the origin explicitly permits one.
let cache = (draw: (req: Request) => Promise<Response>, now: () => number) => {
  let held = new Map<
    string,
    { bytes: ArrayBuffer; init: ResponseInit; until: number }
  >()
  let misses = 0
  let shelf = {
    match: (req: Request) => {
      let hit = held.get(req.url)
      return Promise.resolve(
        hit && hit.until > now()
          ? new Response(hit.bytes.slice(0), hit.init)
          : undefined,
      )
    },
    put: async (req: Request, answer: Response) => {
      let age = /max-age=(\d+)/.exec(answer.headers.get('cache-control') ?? '')
      if (age) {
        held.set(req.url, {
          bytes: await answer.arrayBuffer(),
          init: { status: answer.status, headers: new Headers(answer.headers) },
          until: now() + Number(age[1]) * 1000,
        })
      }
      return Promise.resolve()
    },
  }
  return {
    misses: () => misses,
    evict: (tags: string[]) => {
      for (let [key, value] of held) {
        let tagged = new Headers(value.init.headers).get('cache-tag')?.split(
          ',',
        )
        if (tags.some((tag) => tagged?.includes(tag))) held.delete(key)
      }
      return Promise.resolve()
    },
    fetch: async (req: Request) => {
      // An incoming service request retains HTTP data, not Request.cache.
      req = new Request(req.url, { method: req.method, headers: req.headers })
      let pending: Promise<void>[] = []
      let answer = await stored(shelf, req, (req) => (misses++, draw(req)), {
        hold: (work) => pending.push(work),
        failed: (error) => {
          throw error
        },
      })
      await Promise.all(pending)
      return answer
    },
  }
}

// The purges the directory's writes owe, run in its alarms (@yaks/directory
// pages-effects), until none is left.
let purges = async (
  env: Env,
  time: { advance: (ms: number) => Promise<unknown> },
  ring: () => Promise<unknown>,
) => {
  let owed = () => meta(env).query(line`.effect.handler=purge_pages`)
  for (let n = 0; (await owed()).length; n++) {
    if (n == 100) throw new Error('a purge is still owed')
    await time.advance(100)
    await ring()
  }
}

let reads = await (async () => {
  let time = clock(Date.now())
  let evict: (tags: string[]) => Promise<void>
  let { env, ring } = platform({
    CLOCK: time,
    PURGER: {
      idFromName: (name) => name,
      get: () => ({ purge: (tags) => evict(tags) }),
    },
  })
  let edge = cache((req) => site.fetch(req, env), time.now)
  evict = edge.evict
  let { dir, space, app } = await seeded(env)
  await metaOf(appStore(env.STORE, space, app, env)).apply([{
    entity: { eid: crypto.randomUUID() },
    doc: { title: 'A public answer' },
  }], KERNEL)
  let forwarded = 0
  env.SITE = edge
  let front = {
    APEX: 'yaks.app',
    CLI: { fetch: () => Promise.resolve(new Response(null, { status: 404 })) },
    SITE: edge,
    KERNEL: { fetch: (req: Request) => (forwarded++, apps.fetch(req, env)) },
    QUERY: { fetch: (req: Request) => (forwarded++, apps.query(req, env)) },
    USES: { used: () => {} },
    STORE: childrenOf(env.STORE!),
  } as FrontEnv
  return {
    edge,
    app: app.eid,
    forwarded: () => forwarded,
    get: (path: string, headers?: HeadersInit) =>
      serve(visit(`/cookbook/api/${path}`, { headers }), front, {
        waitUntil: () => {},
      }),
    private: async () => {
      await dir.apply({
        entities: [{ entity: { eid: app.eid }, app: { access: 'private' } }],
      }, KERNEL)
      await purges(env, time, ring)
    },
    time,
  }
})()

test('public reads reuse Site with their own keys and anonymous standing', async () => {
  let first = await reads.get('who')
  let cookie = first.headers.get('set-cookie')!.split(';')[0]
  let stranger = await first.json()
  let fills = reads.edge.misses()
  assertEquals(fills, 1)
  let referer = 'https://ada.yaks.app/cookbook/page?from=reader'
  let noCache = { cookie, 'cache-control': 'no-cache' }
  let who = await reads.get('who', { ...noCache, referer })
  assertEquals(who.headers.get('set-cookie'), null)
  assertStringIncludes(who.headers.get('server-timing')!, 'edge;desc="HIT"')
  assertEquals(await who.json(), {
    ...stranger,
    signIn: `https://ada.yaks.app/cookbook/_yaks/signin?return=${
      encodeURIComponent(referer)
    }`,
  })
  assertEquals(reads.edge.misses(), fills)
  let before = reads.forwarded()
  let query = 'query?q=.doc%26limit%3D1'
  let cold = await reads.get(query, { cookie })
  let data = await cold.json()
  assertEquals(data[0].doc.title, 'A public answer')
  let page = (version: string) => ({ cookie, 'x-yak-version': version })
  let words = await (await reads.get('vocab.json', page('1'))).json()
  let kept = reads.edge.misses()
  let reused = await reads.get('vocab.json', page('1'))
  assertStringIncludes(reused.headers.get('server-timing')!, 'edge;desc="HIT"')
  assertEquals(await reused.json(), words)
  assertEquals(reads.edge.misses(), kept)
  assertEquals(await (await reads.get('vocab.json', page('2'))).json(), words)
  assertEquals(reads.edge.misses(), kept + 1)
  await reads.time.advance(9_000)
  let warm = await reads.get(query, noCache)
  assertEquals(await warm.json(), data)
  assertStringIncludes(warm.headers.get('server-timing')!, 'edge;desc="HIT"')
  let other = await reads.get('query?.doc.title=Different', { cookie })
  assertEquals(await other.json(), [])
  assertEquals(reads.forwarded(), before)

  let ownerCookie = await as(ADA)
  let owner = await reads.get('who', { cookie: ownerCookie })
  assertEquals((await owner.json()).person, ADA)
  let ownerQuery = await reads.get(query, { cookie: ownerCookie })
  assertEquals(await ownerQuery.json(), data)
  let ownerVocab = await reads.get('vocab.json', { cookie: ownerCookie })
  assertEquals(await ownerVocab.json(), words)
  let fresh = await reads.get(`${query}&live=1`, { cookie })
  assertEquals(await fresh.json(), data)
  let unstored = await reads.get(query, { cookie, 'cache-control': 'no-store' })
  assertEquals(await unstored.json(), data)
  assertEquals(reads.forwarded(), before + 5)

  await reads.private()
  let privateApp = await reads.get(query, noCache)
  assertEquals(privateApp.status, 401)
  await privateApp.body?.cancel()
  let privateVocab = await reads.get('vocab.json', page('1'))
  assertEquals(privateVocab.status, 401)
  await privateVocab.body?.cancel()
})

test('Site restores the requested vocabulary projection on a cache miss', () => {
  let key = pageAt(
    'ada.yaks.app',
    '/cookbook/api/vocab.json',
    null,
    undefined,
    '',
    '7',
  )
  assertEquals(visitor(key)?.headers.get('x-yak-version'), '7')
})

let fixture = async (
  access = 'public',
  published = false,
  purged = false,
  vars: Partial<Env> = {},
) => {
  let time = clock(Date.now())
  let invalidated = 0
  let remove: (tags: string[]) => Promise<void>
  let { env, ring } = platform({
    CLOCK: time,
    ...purged
      ? {
        PURGER: {
          idFromName: (name) => name,
          get: () => ({
            purge: (tags) => {
              if (tags.some((tag) => tag.startsWith('uploads:'))) invalidated++
              return remove(tags)
            },
          }),
        },
      }
      : {},
    ...vars,
  })
  let edge = cache((req) => site.fetch(req, env), time.now)
  remove = edge.evict
  let { dir, space, app } = await seeded(env, access)
  let mark = async () => (await dir.app(space, app.slug))?.withdrawn
  await dir.apply({
    entities: [{ entity: { eid: app.eid }, app: { worker: '' } }],
  }, KERNEL)
  if (published) {
    await dir.apply({
      entities: [{
        entity: { eid: app.eid },
        published: { name: 'cookbook', version: 1, at: '', about: '' },
      }],
    }, KERNEL)
  }
  let graph = metaOf(appStore(env.STORE, space, app, env))
  let bytes = new TextEncoder().encode('a visitor upload')
  let file = await filed(
    env,
    space,
    app,
    graph,
    bytes,
    'text/plain',
    'notes.txt',
  )
  await graph.apply(file.bundles, KERNEL)
  // Each time the app's store is asked whether an upload is served.
  let asked = 0
  let stores = env.STORE
  env.STORE = {
    ...stores,
    get: (id: never) => {
      let store = stores.get(id)
      return {
        ...store,
        fetch: (req: Request) => {
          if (new URL(req.url).pathname == '/uploads/servable') asked++
          return store.fetch(req)
        },
      }
    },
  } as Env['STORE']
  let inner = cache((req) => files.fetch(req, env), time.now)
  env.FILES = inner
  let forwarded = 0
  let front = {
    APEX: 'yaks.app',
    CLI: { fetch: () => Promise.resolve(new Response(null, { status: 404 })) },
    SITE: edge,
    KERNEL: { fetch: (req: Request) => (forwarded++, apps.fetch(req, env)) },
    USES: { used: () => {} },
    STORE: childrenOf(env.STORE!),
  } as FrontEnv
  return {
    env,
    space,
    app,
    file,
    time,
    inner,
    edge,
    forwarded: () => forwarded,
    asked: () => asked,
    ask: (init?: RequestInit) =>
      serve(visit(file.url, init), front, { waitUntil: () => {} }),
    origin: () =>
      site.fetch(new Request(pageAt('ada.yaks.app', file.url, null)), env),
    private: async () => {
      await dir.apply({
        entities: [{ entity: { eid: app.eid }, app: { access: 'private' } }],
      }, KERNEL)
      await purges(env, time, ring)
    },
    // Deleted, and the store's work after the write done, which runs in its
    // next alarm: until its app's mark moved (withdrawn.ts).
    drop: async () => {
      let was = await mark()
      let purges = invalidated
      await graph.apply(
        file.bundles.filter((b) => !b.representation).map((b) => ({
          entity: b.entity,
          $delete: true,
        })),
        KERNEL,
      )
      for (
        let n = 0;
        n < 100 &&
        (await mark() == was || purged && invalidated == purges);
        n++
      ) {
        await time.advance(100)
        await ring()
      }
    },
    restore: () => graph.apply(structuredClone(file.bundles), KERNEL),
  }
}

// Its uploads each owe extraction, which nothing here reads and closing would
// wait out: its upkeep worker hears each ring and leaves the runs owed.
let gallery = await fixture('public', false, false, {
  UPKEEP: {
    fetch: () => Promise.resolve(new Response(null, { status: 202 })),
  },
})
let galleryUploads = Array.from({ length: 320 }, (_, i) => {
  let sha = address(`gallery image ${i}`)
  return { sha, rep: representation(gallery.app.eid, sha, 'image/png') }
})
let galleryStore = appStore(
  gallery.env.STORE,
  gallery.space,
  gallery.app,
  gallery.env,
)
for (let i = 0; i < galleryUploads.length; i += 64) {
  await metaOf(galleryStore).apply(
    galleryUploads.slice(i, i + 64).flatMap(({ sha, rep }) => [
      { entity: { eid: sha }, blob: { bytes: 10 } },
      { entity: { eid: rep.eid }, representation: rep.row },
      {
        entity: { eid: crypto.randomUUID() },
        attachment: { blob: sha, mime: 'image/png' },
      },
    ]),
    KERNEL,
  )
}

test('cold gallery permissions converge before they reach the app Store', async () => {
  let { env, app, space, time } = gallery
  let relay = files.permissions(env)
  let arrived = resolvers<void>()
  let calls = 0, batches: number[] = []
  env.UPLOAD_PERMISSIONS = {
    idFromName: (name) => name,
    get: () => ({
      fetch: (request) => {
        let answer = relay.fetch(request)
        if (++calls == galleryUploads.length) arrived.resolve()
        return answer
      },
    }),
  }
  let { get } = env.STORE
  env.STORE = {
    ...env.STORE,
    get: (id, options) => ({
      fetch: async (request) => {
        if (new URL(request.url).pathname == UPLOAD_PERMISSIONS) {
          batches.push((await request.clone().json()).length)
        }
        return get(id, options).fetch(request)
      },
    }),
  }
  let look = () =>
    Promise.all(
      galleryUploads.map(({ sha, rep }) =>
        files.servableOf(env, app, storeAt(space, app, env), sha, rep.eid)
          .then((said) => said?.address)
      ),
    )
  let cold = look()
  await Promise.race([arrived.promise, cold])
  await time.advance(20)
  let expected = galleryUploads.map(({ sha }) => sha)
  assertEquals(await cold, expected)
  assertEquals(batches, [64, 64, 64, 64, 64])
  assertEquals(await look(), expected)
  assertEquals(calls, galleryUploads.length)
})

let publicBlob = await fixture()
let first = await publicBlob.ask()
let firstText = await first.text()
let policy = await publicBlob.origin()
let control = policy.headers.get('cache-control')
await policy.body?.cancel()

test('repeated upload reads, HEADs and validators are answered at the edge without a kernel or Files call', async () => {
  assertEquals(control, 'public, max-age=30, must-revalidate')
  let inner = publicBlob.inner.misses()
  for (let n = 0; n < 40; n++) {
    let answer = await publicBlob.ask()
    assertEquals(await answer.text(), firstText)
    assertEquals(answer.headers.get('set-cookie'), null)
    assertEquals(
      answer.headers.get('content-type'),
      first.headers.get('content-type'),
    )
    assertEquals(
      answer.headers.get('content-disposition'),
      first.headers.get('content-disposition'),
    )
    assertEquals(answer.headers.get('x-content-type-options'), 'nosniff')
    assertStringIncludes(
      answer.headers.get('content-security-policy')!,
      "script-src 'none'",
    )
    assertEquals(
      answer.headers.get('cache-control'),
      'private, max-age=31536000, immutable',
    )
  }
  let head = await publicBlob.ask({ method: 'HEAD' })
  assertEquals([head.status, await head.text()], [200, ''])
  let conditional = await publicBlob.ask({
    headers: { 'if-none-match': first.headers.get('etag')! },
  })
  assertEquals([conditional.status, await conditional.text()], [304, ''])
  assertEquals([
    publicBlob.forwarded(),
    publicBlob.edge.misses(),
    publicBlob.inner.misses(),
  ], [0, 1, inner])
})

let expiring = await fixture('open')
let primed = await expiring.ask()
await primed.body?.cancel()
await expiring.drop()

test('an upload removed after an edge fill stops serving at expiry and a missing upload is never kept', async () => {
  let control = (await expiring.origin()).headers.get('cache-control')!
  assertEquals(control, UNKEPT)
  await expiring.time.advance(30_000)
  let gone = await expiring.ask()
  assertEquals(gone.status, 404)
  await gone.body?.cancel()
  await expiring.restore()
  let back = await expiring.ask()
  assertEquals(back.status, 200)
  assertEquals(await back.text(), firstText)
})

let addressed = await fixture()
test('a cold addressed upload read leaves the release view to page requests', async () => {
  let { env } = addressed
  let releaseViews = 0
  env.DIRECTORY = {
    fetch: (req) => {
      let reads = new URL(req.url).searchParams.getAll('q')
      if (reads.some((q) => q.includes('?release_view'))) releaseViews++
      return directoryFetch(req, env)
    },
  }
  let answer = await addressed.origin()
  assertEquals([answer.status, await answer.text(), releaseViews], [
    200,
    firstText,
    0,
  ])
})

let stacked = await fixture()
await files.servableOf(
  stacked.env,
  stacked.app,
  storeAt(stacked.space, stacked.app, stacked.env),
  stacked.file.sha,
  stacked.file.path.split('/')[1],
)
await stacked.time.advance(29_000)
await stacked.drop()

test('a Site fill after an upload is deleted asks its store again, however recently Files heard yes', async () => {
  let answer = await stacked.origin()
  assertEquals(answer.status, 204)
  assertEquals(answer.headers.get('cache-control'), UNKEPT)
})

let lasting = await fixture()
let read = async () => {
  let answer = await lasting.ask()
  await answer.body?.cancel()
  return answer.status
}

test('a kept yes outlives every refill until the app withdraws an upload', async () => {
  let reads = [await read()]
  for (let n = 0; n < 3; n++) {
    await lasting.time.advance(31_000)
    reads.push(await read())
  }
  let asked = lasting.asked()
  await lasting.drop()
  await lasting.time.advance(31_000)
  reads.push(await read())
  assertEquals([reads, asked], [[200, 200, 200, 200, 404], 1])
})

let privateBlob = await fixture('private', true)
test('a published private app never exposes its uploads through Site', async () => {
  let answer = await privateBlob.ask()
  assertEquals(answer.status, 401)
  assertEquals(privateBlob.forwarded(), 1)
  assertEquals(privateBlob.inner.misses(), 0)
  await answer.body?.cancel()
})

let purged = await fixture('public', false, true)
test('withdrawing an upload evicts a still-fresh edge response', async () => {
  let first = await purged.ask()
  assertEquals(await first.text(), firstText)
  await purged.time.advance(29_000)
  let warm = await purged.ask()
  assertEquals(await warm.text(), firstText)
  assertEquals(purged.edge.misses(), 1)
  await purged.drop()
  let gone = await purged.ask()
  assertEquals(gone.status, 404)
  await gone.body?.cancel()
})

test('making an app private evicts the public upload and skips its cached permission', async () => {
  let blob = await fixture('public', true, true)
  assertEquals(await (await blob.ask()).text(), firstText)
  let asked = blob.asked()
  await blob.private()
  let stranger = await blob.ask()
  assertEquals(stranger.status, 401)
  assertEquals(blob.asked(), asked)
  await stranger.body?.cancel()
  let reader = await blob.ask({ headers: { cookie: await as(ADA) } })
  assertEquals(await reader.text(), firstText)
  assertEquals(blob.asked(), asked)
})
