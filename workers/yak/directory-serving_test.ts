// The serving seam, not a second renderer: Apps and Site read the real typed
// directory client through a bound door. Only the directory transport and file
// storage are fixtures. The copy and its deadline are the production ones.
import { type Row } from '@yaks/platform/directory-row'
import { clock, equal, ok, test } from '@yaks/testing'
import { edged, fetch as appFetch } from './apps.ts'
import { within as tracked } from '@yaks/workerd/defects'
import { directory } from './directory.ts'
import * as dirPart from './directory.ts'
import {
  EPOCH,
  type ServingCopyDoor,
  STALL,
} from '@yaks/directory/directory-copy'
import type { Env } from './env.ts'
import { memoryBucket } from '@yaks/blob/memory'
import { pageAt, SEEN } from '@yaks/serving/kept'
import { sign } from '@yaks/identity/token'
import { fetch as siteFetch } from './site.ts'
import { asked } from '@yaks/serving/kept-page'
import { wrap } from './kernel.ts'
import { EDGE_REGION } from '@yaks/serving/regional-route'
import { REGIONAL_CLOCK_SKEW_MS } from '@yaks/durable-object/regional-serving-copy'
import {
  PAUSED,
  ServingCopy,
  type ServingCopyState,
} from '@yaks/durable-object/serving-copy'
import { seeded, signedPlatform as platform } from './testing.ts'
import { visit } from '../../packages/serving/testing.ts'
import { ADA_OWNS } from '../../packages/identity/testing.ts'
import { digest } from '@yaks/graph/sha256'
import { encode, META } from '@yaks/platform/release-index'
import { addressed } from '@yaks/platform/versions'

let copyFixture = (time?: ReturnType<typeof clock>) => {
  let saved: ServingCopyState | undefined
  let copy = new ServingCopy({
    persistence: { read: () => saved, write: (state) => saved = state },
    clock: time,
  })
  let puts: [number, string, string, boolean][] = []
  let door: ServingCopyDoor = {
    begin: () => Promise.resolve(copy.begin()),
    finish: (revision) => Promise.resolve(copy.finish(revision)),
    read: (key) => Promise.resolve().then(() => copy.read(key)),
    valid: (revision) => Promise.resolve(copy.valid(revision)),
    get: (key) => {
      try {
        return Promise.resolve(copy.get(key))
      } catch (error) {
        return Promise.reject(error)
      }
    },
    put: (revision, key, body) => {
      let accepted = copy.put(revision, key, body)
      puts.push([revision, key, body, accepted])
      return Promise.resolve(accepted)
    },
  }
  return { copy, door, puts }
}

// Exhaust only promise continuations, never a wall-clock sleep. A failed
// fallback is observed as a pending answer rather than hanging the test.
let continuations = async () => {
  // A turn apart: gathered reads leave on the next one (directory-copy.ts).
  for (let turns = 0; turns < 3; turns++) {
    await new Promise((turned) => setTimeout(turned, 0))
    for (let n = 0; n < 64; n++) await Promise.resolve()
  }
}
let watching = (work: Promise<Response>) => {
  let answer: Response | undefined
  let failure: unknown
  void work.then((r) => answer = r, (e) => failure = e)
  return {
    pending: () => answer === undefined && failure === undefined,
    answer: () => {
      if (failure) throw failure
      ok(answer, 'serving did not answer after the directory deadlines')
      return answer!
    },
  }
}

let fixture = (
  access: 'public' | 'open' | 'private' = 'public',
  more: Pick<Row, 'published'> & { source?: string } = {},
) => {
  let time = clock()
  let f = copyFixture(time)
  let rows: Row[] = [
    { entity: { eid: 's' }, space: { slug: 'ada', store: 'ada' } },
    {
      entity: { eid: 'a' },
      app: {
        slug: 'cookbook',
        space: 's',
        access,
        version: 1,
        source: more.source ?? 'one',
        worker: '',
      },
      ...more.published ? { published: more.published } : {},
    },
  ]
  let stalled = false
  let reads = 0
  let fileReads = 0
  let via = {
    fetch: (req: Request): Promise<Response> => {
      reads++
      // The real door only publishes a revision when the caller requests it.
      let url = new URL(req.url)
      let read = (q: string) =>
        q.startsWith('.entity.eid=')
          ? rows.filter((r) =>
            q.slice('.entity.eid='.length).split(',').includes(r.entity.eid)
          )
          : q.startsWith('(.space.slug=')
          ? rows
          : q.startsWith('.space.slug=')
          ? [rows[0]]
          : q.startsWith('.hostname.name=')
          ? rows.some((r) =>
              q.startsWith(`.hostname.name=${r.hostname?.name}&`)
            )
            ? rows
            : []
          : [rows[1]]
      let answer = url.pathname == '/reads'
        ? Response.json(
          url.searchParams.getAll('q').map((q) => ({
            status: 200,
            epoch: String(f.copy.revision),
            body: JSON.stringify(read(q)),
          })),
        )
        : Response.json(read(url.searchParams.get('q')!), {
          headers: req.headers.has(EPOCH)
            ? { [EPOCH]: String(f.copy.revision) }
            : {},
        })
      if (!stalled) return Promise.resolve(answer)
      return new Promise(() => {})
    },
  }
  let env = {
    DIRECTORY: via,
    CLOCK: time,
    SERVING_COPY: { idFromName: (name: string) => name, get: () => f.door },
    FILES: {
      fetch: (req: Request) => {
        fileReads++
        return Promise.resolve(
          new Response(`page bytes from ${req.url}`, {
            headers: { 'content-type': 'text/plain', etag: '"page"' },
          }),
        )
      },
    },
    ASSETS: { fetch: () => Promise.resolve(new Response('platform module')) },
    BLOBS: memoryBucket().bucket,
  } as unknown as Env
  return {
    ...f,
    env,
    time,
    rows,
    reads: () => reads,
    fileReads: () => fileReads,
    stall: () => {
      stalled = true
    },
    // Both sequential reads share one request deadline. Once space resumes,
    // run the routing timer at the same instant, without another wait.
    deadlines: async () => {
      await continuations()
      await time.advance(STALL)
      await continuations()
      await time.advance(0)
      await continuations()
    },
    page: () => edged(visit('/cookbook/'), env),
    site: (path = '/cookbook/') =>
      siteFetch(new Request(pageAt('ada.yaks.app', path, null)), env),
  }
}

// These are serving integration scenarios: execute the real rendering and
// SQLite writes once while loading this module, and register only their
// observations below. They deliberately do not boot a kernel per timed case.
let publicPage = await (async () => {
  let f = fixture()
  let first = await f.page()
  let body = await first.text()
  await continuations()
  let fills = f.puts.length
  f.stall()
  let read = watching(f.page())
  await continuations()
  let waited = read.pending()
  await f.deadlines()
  let answer = read.answer()
  return {
    body,
    got: await answer.text(),
    status: answer.status,
    fills,
    waited,
    reads: f.reads(),
    files: f.fileReads(),
  }
})()
test('directory serving: a known public page answers within the stall deadline when DIRECTORY never does', () => {
  equal(publicPage.fills, 1)
  ok(publicPage.waited)
  equal([publicPage.status, publicPage.got], [200, publicPage.body])
  equal(publicPage.reads, 2)
  // Rendered anew (the page, its redirects and its copy.json), not an old page
  // response.
  equal(publicPage.files, 6)
})

let sitePage = await (async () => {
  let f = fixture()
  let first = await f.site()
  await first.body?.cancel()
  await continuations()
  f.stall()
  let read = watching(f.site())
  await f.deadlines()
  let answer = read.answer()
  await answer.body?.cancel()
  return {
    first: first.status,
    status: answer.status,
    cache: answer.headers.get('cache-control'),
  }
})()
test('directory serving: Site does not cache a page rendered from the copy', () => {
  equal([sitePage.first, sitePage.status], [200, 200])
  ok(sitePage.cache?.includes('no-store'))
})

let domainPages = await (async () => {
  let f = fixture()
  let host = 'her.com'
  f.rows.push({
    entity: { eid: 'host' },
    hostname: { name: host, serves: 'a', stage: 'active' },
  })
  let request = new Request(`https://${host}/`)
  let siteHeaders: Headers
  let site = {
    fetch: async (req: Request) => {
      let answer = await siteFetch(req, f.env)
      siteHeaders = answer.headers
      return answer
    },
  }
  let first = await site.fetch(new Request(pageAt(host, '/', null)))
  let tags = first.headers.get('cache-tag')
  let body = await first.text()
  await continuations()
  f.stall()

  let forward = (req: Request) =>
    Promise.resolve(new Response(null, { headers: { 'x-routed-to': req.url } }))
  let forwarded = watching(wrap(request, f.env, forward))
  let signedIn = watching(wrap(
    new Request(request, { headers: { cookie: 'yak_session=not-a-session' } }),
    f.env,
    forward,
  ))
  let fromSite = watching(
    asked(
      request,
      site,
      host,
      null,
      { time: (_name, run) => run(), include: () => {} },
      () => {},
    ).then((page) => page ?? new Response(null, { status: 204 })),
  )
  await f.deadlines()
  let served = fromSite.answer()
  let routed = forwarded.answer().headers.get('x-routed-to')
  let edgeCache = siteHeaders!.get('cache-control')
  let edgeTags = siteHeaders!.get('cache-tag')

  await f.door.begin()
  let fenced = watching(site.fetch(new Request(pageAt(host, '/', null))))
  await f.deadlines()
  return {
    tags,
    samePage: await served.text() == body,
    status: served.status,
    cache: served.headers.get('cache-control'),
    edgeCache,
    edgeTags,
    routed,
    signedIn: signedIn.pending(),
    fenced: fenced.pending(),
  }
})()
test('directory serving: a custom domain answers through Site and the gateway during a directory stall', () => {
  equal(domainPages, {
    tags: 'app:a,space:s,host:host',
    samePage: true,
    status: 200,
    cache: 'private, no-store',
    edgeCache: 'private, no-store',
    edgeTags: null,
    routed: 'https://ada.yaks.app/cookbook/',
    signedIn: true,
    fenced: true,
  })
})

test('directory serving: a custom-domain POST dispatches once from a current routing copy', async () => {
  let f = fixture()
  f.door.current = (at) => Promise.resolve(f.copy.current(at))
  f.door.publish = f.door.put
  let host = 'her.com'
  let hostname: NonNullable<Row['hostname']> = {
    name: host,
    serves: 'a',
    stage: 'active',
  }
  f.rows.push({ entity: { eid: 'host' }, hostname })
  let address = `https://${host}/events`
  let delivered: string[][] = []
  let forward = async (req: Request) => {
    if (req.method == 'POST') {
      delivered.push([req.url, await req.text()])
    }
    return new Response(null, { status: 204 })
  }
  let submit = (body: string) =>
    wrap(new Request(address, { method: 'POST', body }), f.env, forward)

  equal((await wrap(new Request(address), f.env, forward)).status, 204)
  await continuations()
  let key = f.puts.find(([, key]) => key.startsWith('.hostname.name='))?.[1]
  ok(key, 'the warm hostname read filled the Directory copy')
  f.stall()
  let live = watching(submit('one delivery'))
  await f.deadlines()
  equal(live.answer().status, 204)
  equal(delivered, [['https://ada.yaks.app/cookbook/events', 'one delivery']])

  await f.door.begin()
  hostname.serves = 's'
  await f.time.advance(PAUSED)
  ok(await f.door.read!(key!), 'the old answer is standing during the fence')
  f.env.DIRECTORY = {
    fetch: () => Promise.reject(new Error('directory transport stopped')),
  }
  let failed = await submit('must not reach a previous route')
  equal(failed.status, 500)
  await failed.body?.cancel()
  equal(delivered, [['https://ada.yaks.app/cookbook/events', 'one delivery']])
})

let cachedPage = await (async () => {
  let f = fixture()
  let page = await f.site()
  let before = f.reads()
  f.env.SITE = { fetch: () => Promise.resolve(page.clone()) }
  let answer = await appFetch(visit('/cookbook/'), f.env)
  await answer.body?.cancel()
  await continuations()
  return { status: answer.status, reads: f.reads() - before }
})()
test('directory serving: a Site answer starts no redundant directory read', () => {
  equal(cachedPage, { status: 200, reads: 0 })
})

let absentPage = await (async () => {
  let f = fixture()
  f.env.DIRECTORY = {
    fetch: () =>
      Promise.resolve(Response.json([], { headers: { [EPOCH]: '0' } })),
  }
  let page = await f.site()
  if (page.status != 404) {
    return { status: page.status, reads: 0, tag: page.headers.get('cache-tag') }
  }
  f.env.SITE = { fetch: () => Promise.resolve(page.clone()) }
  let reads = 0
  f.env.DIRECTORY = {
    fetch: () => {
      reads++
      return Promise.resolve(Response.json([]))
    },
  }
  let answer = await appFetch(visit('/cookbook/'), f.env)
  await answer.body?.cancel()
  return { status: answer.status, reads, tag: page.headers.get('cache-tag') }
})()
test('directory serving: Site answers a missing space without repeating the lookup', () => {
  equal(absentPage, { status: 404, reads: 0, tag: 'site' })
})

let unavailable = []
for (let known of [false, true]) {
  let f = fixture()
  if (known) {
    await (await f.page()).body?.cancel()
    await continuations()
    await f.door.begin()
  }
  f.stall()
  let read = watching(f.page())
  await f.deadlines()
  unavailable.push({ pending: read.pending(), files: f.fileReads() })
}
test('directory serving: cold and fenced copies wait, never returning old pages', () => {
  equal(unavailable, [{ pending: true, files: 0 }, { pending: true, files: 3 }])
})

let privatePage = await (async () => {
  let f = fixture('private')
  let first = await f.page()
  await continuations()
  f.stall()
  let edge = watching(f.page())
  await f.deadlines()
  let pass = edge.answer()
  // The pass is not a page. With the copy fenced, Apps.fetch must wait for
  // the directory before deciding the caller's private access.
  f.env.DIRECTORY = { fetch: () => new Promise(() => {}) }
  await f.door.begin()
  let gateway = watching(appFetch(
    visit('/cookbook/', {
      headers: { cookie: 'yak_session=not-a-session' },
    }),
    f.env,
  ))
  await f.deadlines()
  return {
    first: first.status,
    pass: pass.status,
    pending: gateway.pending(),
    files: f.fileReads(),
  }
})()
test('directory serving: private and credentialed gateway access waits for authority', () => {
  equal(privatePage, { first: 204, pass: 204, pending: true, files: 0 })
})

// An app's address without its slash forwards to it, the same for everyone
// who may read the app, so Site keeps the forward as it keeps the page.
let forwards = []
for (let access of ['public', 'open', 'private'] as const) {
  let answer = await fixture(access).site('/cookbook')
  forwards.push([
    access,
    answer.status,
    answer.headers.get('location'),
    answer.headers.get('cache-tag'),
  ])
}
test("directory serving: Site keeps a readable app's forward to its slash", () => {
  equal(forwards, [
    ['public', 302, '/cookbook/', 'app:a,space:s'],
    ['open', 302, '/cookbook/', 'app:a,space:s'],
    ['private', 204, null, null],
  ])
})

// A space with no front page lists its apps at `/`. A stranger's listing is
// the same for every stranger, so Site keeps it under the space's tag, and
// it names no private app and no app before its first release.
let listings = []
for (let access of ['public', 'private'] as const) {
  for (let version of [1, 0]) {
    let f = fixture(access)
    f.rows[1].app!.version = version
    let answer = await f.site('/')
    listings.push([
      access,
      version,
      answer.status,
      answer.headers.get('cache-tag'),
      JSON.parse(answer.headers.get(SEEN) ?? 'null'),
      (await answer.text()).includes('href="/cookbook/"'),
    ])
  }
}
test("directory serving: Site keeps a space's index as a stranger sees it", () => {
  let stranger = { space: 'ada', stranger: true }
  equal(listings, [
    ['public', 1, 200, 'space:s', stranger, true],
    ['public', 0, 200, 'space:s', stranger, false],
    ['private', 1, 200, 'space:s', stranger, false],
    ['private', 0, 200, 'space:s', stranger, false],
  ])
})

// A previous release can still ask Site for a session's key during rollout.
let SECRET = 'a session secret'
let sessionOf = (person: string) =>
  sign({ person, space: null, exp: Date.now() / 1000 + 3600, via: 'v' }, SECRET)
let [outsider, owner] = await Promise.all(['p', 'o'].map(sessionOf))

test('directory serving: a regional route keeps a public page and expires back to authority', async () => {
  let f = fixture()
  let time = clock(), regional = 0
  f.env.CLOCK = time
  let held = {
    epoch: 0,
    revision: 0,
    until: REGIONAL_CLOCK_SKEW_MS + 10,
    body: JSON.stringify(f.rows),
  }
  let read = () => {
    regional++
    return Promise.resolve(held)
  }
  f.env.SERVING_COPY = {
    idFromName: (name) => name,
    get: (id) =>
      id == 'regional-route/weur'
        ? {
          ...f.door,
          regionalRead: read,
          regionalPublish: () => Promise.resolve(false),
          regionalInvalidate: () => Promise.resolve(),
        }
        : f.door,
  }
  f.env.SESSION_SECRET = SECRET
  let request = (path: string, session?: string) =>
    new Request(pageAt('ada.yaks.app', path, null, session), {
      headers: {
        [EDGE_REGION]: 'weur',
        ...session ? { cookie: `yak_session=${session}` } : {},
      },
    })
  let ask = async (path: string, session?: string) => {
    let answer = await siteFetch(request(path, session), f.env)
    await answer.body?.cancel()
    return answer
  }

  let page = await ask('/cookbook/')
  equal([page.status, page.headers.get('cache-tag')], [200, 'app:a,space:s'])
  equal([regional, f.reads()], [1, 0])
  let before = f.reads()
  equal((await ask('/cookbook/', outsider)).status, 204)
  equal(f.reads(), before)
  await ask('/cookbook/api/client.js')
  equal(regional, 1)
  ok(f.reads() > before)

  await time.advance(10)
  f.rows[1].app!.access = 'private'
  let reads = f.reads()
  let privatePage = await ask('/cookbook/')
  equal([regional, f.reads() - reads], [2, 1])
  equal([privatePage.status, privatePage.headers.get(SEEN)], [204, null])
})

test('directory serving: a slow regional route falls back promptly without reporting a failure', async () => {
  let f = fixture()
  let time = clock()
  f.env.CLOCK = time
  let reports: unknown[] = []
  let regional = 0
  f.env.ERRORS = {
    send: (report: unknown) => {
      reports.push(report)
      return Promise.resolve()
    },
  }
  f.env.SERVING_COPY = {
    idFromName: (name) => name,
    get: (id) =>
      id == 'regional-route/weur'
        ? {
          ...f.door,
          regionalRead: () => {
            regional++
            return new Promise(() => {})
          },
          regionalPublish: () => Promise.resolve(false),
          regionalInvalidate: () => Promise.resolve(),
        }
        : f.door,
  }
  let req = new Request(pageAt('ada.yaks.app', '/cookbook/', null), {
    headers: { [EDGE_REGION]: 'weur' },
  })
  let page = watching(tracked(f.env, {}, () => siteFetch(req, f.env)))
  await continuations()
  equal([regional, f.reads(), page.pending()], [1, 0, true])
  await time.advance(50)
  await continuations()
  let answer = page.answer()
  equal([answer.status, answer.headers.get('cache-tag'), f.reads()], [
    200,
    'app:a,space:s',
    1,
  ])
  await answer.body?.cancel()
  equal(reports, [])
})

let seated = []
for (let [key, cookie] of [[outsider], [owner], [outsider, owner]]) {
  let f = fixture('private')
  f.env.SESSION_SECRET = SECRET
  f.rows.push({ entity: { eid: 'p' }, person: {} }, {
    entity: { eid: 'o' },
    person: {},
  }, {
    entity: { eid: 'm' },
    member: { space: 's', person: 'o', role: 'owner' },
  })
  let answer = await siteFetch(
    new Request(pageAt('ada.yaks.app', '/', null, key), {
      headers: { cookie: `yak_session=${cookie ?? key}` },
    }),
    f.env,
  )
  seated.push([
    answer.status,
    answer.headers.get('cache-tag'),
    JSON.parse(answer.headers.get(SEEN) ?? 'null'),
    (await answer.text()).includes('href="/cookbook/"'),
  ])
}
test("directory serving: Site passes previous releases' session keys for a space index", () => {
  equal(seated, [
    [204, null, null, false],
    [204, null, null, false],
    [204, null, null, false],
  ])
})

// An app's page is also shared among strangers, with signed-in visitors
// served by the kernel (a writer's page wears the pencil, public/edit.js).
let appSeated = []
for (let key of [undefined, outsider, owner]) {
  let f = fixture('public')
  f.env.SESSION_SECRET = SECRET
  f.rows.push({ entity: { eid: 'p' }, person: {} }, {
    entity: { eid: 'o' },
    person: {},
  }, {
    entity: { eid: 'm' },
    member: { space: 's', person: 'o', role: 'owner' },
  })
  let answer = await siteFetch(
    new Request(pageAt('ada.yaks.app', '/cookbook/', null, key), {
      headers: key ? { cookie: `yak_session=${key}` } : {},
    }),
    f.env,
  )
  await answer.body?.cancel()
  appSeated.push([
    answer.status,
    JSON.parse(answer.headers.get(SEEN) ?? 'null'),
  ])
}
test("directory serving: Site keeps an app's page for strangers", () => {
  equal(
    appSeated.map(([status, seen]) => [status, seen?.stranger, seen?.outsider]),
    [
      [200, true, undefined],
      [204, undefined, undefined],
      [204, undefined, undefined],
    ],
  )
})

// The gateway's own forward, a private app's, takes the visitor's query with
// it, so a shared link's `ref` or an ad's `utm_*` reaches the page.
let carried = await appFetch(
  visit('/cookbook?utm_source=x'),
  fixture('private').env,
)
test("directory serving: an app's forward to its slash keeps the query", () => {
  equal(
    [carried.status, carried.headers.get('location')],
    [302, '/cookbook/?utm_source=x'],
  )
})

// A published app's release files are anyone's: installing it hands them out
// (directory.ts `offered`). So Site keeps them even for a private app, whose
// pages and data it never keeps, and an unpublished private app's stay behind
// its access check.
let RELEASE = 'fdcc9a38-0b6b-4f8c-bcbd-15bad97cee69'
let kept = async (published?: Row['published']) => {
  let f = fixture('private', {
    source: `ada/.releases/a/${RELEASE}`,
    published,
  })
  let answers = []
  for (
    let path of [
      `/cookbook/api/assets/${RELEASE}/style.css`,
      '/cookbook/api/client.js',
      '/cookbook/',
      '/cookbook/api/who',
    ]
  ) {
    let answer = await f.site(path)
    await answer.body?.cancel()
    answers.push([answer.status, answer.headers.get('cache-tag')])
  }
  return answers
}
let offer = { name: 'cookbook', version: 1, at: '', about: '' }
let [published, unpublished] = [await kept(offer), await kept()]
test("directory serving: Site keeps a published private app's release files, never its pages", () => {
  equal(published, [
    [200, 'app:a,space:s'],
    [200, 'app:a,space:s'],
    [204, null],
    [204, null],
  ])
})
test("directory serving: an unpublished private app's release files pass to the gateway", () => {
  equal(unpublished, [[204, null], [204, null], [204, null], [204, null]])
})

test('Site fills a fingerprinted asset from a current route copy', async () => {
  let source = `ada/.releases/a/${RELEASE}`
  let f = fixture('public', { source })
  f.door.publish = (revision, key, body) =>
    Promise.resolve(f.copy.publish(revision, key, body))
  let css = '.panel{}'
  let sha = await digest(css)
  let key = addressed(sha)
  await f.env.BLOBS.put(key, css)
  await f.env.BLOBS.put(
    source + META,
    encode({
      'style.css': {
        key,
        sha,
        asset: { path: 'style.css', sha, original: sha, type: 'text/css' },
      },
    }),
  )
  let path = `/cookbook/api/assets/${sha}/style.css`
  equal(await (await f.site(path)).text(), css)
  await continuations()
  let reads = f.reads()
  f.stall()
  let read = watching(f.site(path))
  await continuations()
  equal(await read.answer().text(), css)
  equal(f.reads(), reads)
})

test('Site fills the named platform client from a current route copy', async () => {
  let f = fixture()
  f.door.publish = (revision, key, body) =>
    Promise.resolve(f.copy.publish(revision, key, body))
  let path = '/cookbook/api/client.dba49de433.js'
  let warm = await f.site(path)
  equal(warm.status, 200)
  await warm.body?.cancel()
  await continuations()
  let reads = f.reads()
  f.stall()

  let read = watching(f.site(path))
  await continuations()
  let answer = read.answer()
  equal(answer.status, 200)
  equal(await answer.text(), 'platform module')
  equal(f.reads(), reads)

  let fence = await f.door.begin()
  let fenced = watching(f.site(path))
  await continuations()
  ok(fenced.pending())
  equal(f.reads(), reads + 1)
  await f.door.finish(fence)
})

test('Site retries the named platform client route when the cold directory is overloaded', async () => {
  let f = fixture()
  let directory = f.env.DIRECTORY!
  let attempts = 0
  f.env.DIRECTORY = {
    fetch: (req) =>
      ++attempts == 1
        ? Promise.reject(
          Object.assign(new Error('Durable Object is overloaded'), {
            overloaded: true,
          }),
        )
        : directory.fetch(req),
  }
  let read = watching(f.site('/cookbook/api/client.dba49de433.js'))
  await continuations()
  ok(read.pending())
  await f.time.advance(10)
  await continuations()
  let answer = read.answer()
  equal(answer.status, 200)
  equal(await answer.text(), 'platform module')
  equal(attempts, 2)
})

let mutationCopy = copyFixture()
let p = platform({
  SERVING_COPY: { idFromName: (name) => name, get: () => mutationCopy.door },
})
let warm = await seeded(p.env)
let mutations = directory({ fetch: (req) => dirPart.fetch(req, p.env) })
await mutations.stamp({
  entities: [{
    entity: { eid: warm.app.eid },
    app: { worker: '', source: 'one' },
  }],
}, ADA_OWNS)

for (
  let [name, patch] of [
    ['setting', { theme: { theme_color: '#123456' } }],
    ['deploy', { app: { version: 2, source: 'two' } }],
    ['privacy', { app: { access: 'private' } }],
  ] as const
) {
  let f = fixture()
  let time = clock()
  f.env.DIRECTORY = { fetch: (req) => dirPart.fetch(req, p.env) }
  f.env.SERVING_COPY = {
    idFromName: (name) => name,
    get: () => mutationCopy.door,
  }
  f.env.CLOCK = time
  let previous = await (await f.page()).text()
  await continuations()
  let old = mutationCopy.puts.slice(-1)
  let before = mutationCopy.copy.revision
  // A deploy selects server-owned release fields, so use the trusted door.
  await mutations.stamp({
    entities: [{ entity: { eid: warm.app.eid }, ...patch }],
  }, ADA_OWNS)
  let after = mutationCopy.copy.revision
  let late = await Promise.all(
    old.map(([revision, key, body]) =>
      mutationCopy.door.put(revision, key, body)
    ),
  )
  f.env.DIRECTORY = { fetch: () => new Promise(() => {}) }
  let read = watching(f.page())
  await continuations()
  await time.advance(STALL)
  await continuations()
  let pending = read.pending()
  // A fresh read after the write publishes the new declaration, not old rows.
  let current = (await mutations.app(warm.space, warm.app.slug))!
  f.env.DIRECTORY = { fetch: (req) => dirPart.fetch(req, p.env) }
  let recovered = await f.page()
  let body = await recovered.text()
  let status = recovered.status
  test(`directory serving: ${name} commits fence previously known page routing`, () => {
    equal(old.length, 1)
    ok(after > before)
    equal(late, [false])
    ok(pending, 'a committed mutation must not resurrect old routing')
    if (name == 'setting') {
      equal(current.theme?.themeColor, '#123456')
      equal(status, 200)
    }
    if (name == 'deploy') {
      equal([current.version, current.source], [2, 'two'])
      equal(status, 200)
      ok(body !== previous, 'Apps must select the new release bytes')
    }
    if (name == 'privacy') {
      equal(current.access, 'private')
      equal([status, body], [204, ''])
    }
  })
}
await p[Symbol.asyncDispose]()
