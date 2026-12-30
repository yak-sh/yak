// The app_errors command reads an app's exception rows, including fields a
// stored report left empty.
import { sendAsked } from '@yaks/operator/operator-send'
import { test } from '@yaks/testing'
import { assertEquals, assertMatch, assertStringIncludes } from '@std/assert'
import { appStore } from './directory.ts'
import type { App, Space } from '@yaks/platform/directory-types'
import type { Env } from './env.ts'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { seeded } from './testing.ts'
import { visit } from '../../packages/serving/testing.ts'
import { ADA, as, SECRET } from '../../packages/identity/testing.ts'
import { preparedPlatform } from './testing.ts'
import { operators } from '../../packages/operator/testing-kernel.ts'
import { call } from './tools.ts'
import { countedIn, foresee, noted, serve, trackedIn } from './unseen.ts'
import { closing, folds, line } from '@yaks/tracker/unseen'
import type { Who } from '@yaks/platform/caller'
import { tallying } from '@yaks/workerd/hops'
import { repairStatus } from './app-errors.ts'
import type { Send } from '@yaks/tracker/space-tracker'
import { FIXED, FIXING } from '@yaks/tracker/app-recovery'
import { parked } from '@yaks/api/log'
import { repairingAsked, repairingRow } from '@yaks/operator/operator-repairs'

let platform = (secret: string, vars: Partial<Env> = {}) =>
  preparedPlatform(secret, { BUILDER: operators, ...vars })

test('app_errors lists a break whose stored stack is null', async () => {
  await using p = platform('unseen-secret')
  let { env } = p
  let { dir, space, app } = await seeded(env)
  await noted({
    request: 'page /cookbook/',
    message: 'failed before a stack was available',
    version: 1,
  }, { env, space, app })
  let listed = await call(
    { env, dir, person: ADA },
    'app_errors',
    { space: 'ada', app: 'cookbook' },
  )
  assertStringIncludes(listed.text, 'page /cookbook/ — failed before a stack')
  await noted({
    request: 'page /cookbook/new',
    message: 'new tracked break',
    version: 1,
  }, { env, space, app })
  let current = await call({ env, dir, person: ADA }, 'app_errors', {
    space: 'ada',
    app: 'cookbook',
  })
  assertStringIncludes(current.text, 'new tracked break')
  // Each report's id remains an archive argument.
  let ids = current.text.split('\n').filter((line) => line.startsWith('- #'))
    .map((line) => line.split(' ')[1])
  let archived = await call({ env, dir, person: ADA }, 'app_errors', {
    space: 'ada',
    app: 'cookbook',
    fixed: ids,
  })
  assertEquals(archived.text.split('\n')[0], 'archived 2')
  assertStringIncludes(archived.text, '\nwarning: Add an app icon')
  assertEquals(
    (await call({ env, dir, person: ADA }, 'app_errors', {
      space: 'ada',
      app: 'cookbook',
    })).text.split('\n')[0],
    'no open errors',
  )
})

test('only the person who met a failure sees its active repair', async () => {
  let ids: string[] = []
  await using p = platform(SECRET, {
    BUILDER: {
      idFromName: (name) => name,
      get: (space) => ({
        fetch: async (r: Request) => {
          if (r.method == 'GET') return operators.get(space).fetch(r)
          let body = await r.json()
          let sent = Array.isArray(body) ? sendAsked(body) : undefined
          if (sent) {
            ids.push(sent.id)
            return Response.json([{ entity: { eid: sent.id } }])
          }
          let asked = repairingAsked(body.q)!
          return Response.json([
            repairingRow(asked, asked.ids.filter((id) => ids.includes(id))),
          ])
        },
      }),
    },
  })
  let { env } = p
  let { space, app } = await seeded(env)
  let request = visit('/cookbook/api/report', {
    headers: { cookie: await as(ADA) },
  })
  let reportKey = crypto.randomUUID()
  await noted({
    request: 'page /cookbook/',
    stack: 'Error: missing\n at https://ada.yaks.app/cookbook/index.js:42:1',
    message: 'missing',
    version: 1,
    mirror: false,
  }, { env, space, app, request, reportKey, index: 0 })
  let exact = (person: string, index = 0) =>
    repairStatus(env, space, { ...ada, person }, app.eid, { reportKey, index })
  assertEquals([...await repairStatus(env, space, ada)], [[app.eid, FIXING]])
  assertEquals((await exact(ADA)).get(app.eid), FIXING)
  assertEquals((await exact(ADA, 1)).size, 0)
  assertEquals((await exact(crypto.randomUUID())).size, 0)
  ids.length = 0
  assertEquals((await exact(ADA)).size, 0)
})

test("a draft preview's break is told as that draft's, never as the live app's", async () => {
  let said: string[] = []
  await using p = platform(SECRET, {
    BUILDER: {
      idFromName: (name) => name,
      get: (space) => ({
        fetch: async (r: Request) => {
          if (r.method == 'GET') return operators.get(space).fetch(r)
          let body = await r.json()
          let sent = Array.isArray(body) ? sendAsked(body) : undefined
          if (sent) said.push(sent.say)
          return Response.json([])
        },
      }),
    },
  })
  let { env } = p
  let { dir, space, app } = await seeded(env)
  let draft = crypto.randomUUID()
  let shown = [
    { app, version: 1 },
    { app: { ...app, version: null, shows: { draft } }, version: null },
  ]
  for (let { app, version } of shown) {
    await noted({
      request: 'worker GET /cookbook/~token/voice',
      message: 'boom',
      version,
    }, {
      env,
      space,
      app,
    })
  }
  let lines = (await call({ env, dir, person: ADA }, 'app_errors', {
    space: 'ada',
    app: 'cookbook',
  })).text.split('\n').filter((l) => l.startsWith('- #'))
  assertEquals(lines.map((l) => / exception (.+?):/.exec(l)?.[1]), [
    `cookbook preview of draft ${draft}`,
    'cookbook v1',
  ])
  assertEquals(said.length, 2)
  let preview = said.find((s) => s.includes(draft))!
  assertStringIncludes(preview, 'only in a private preview of draft')
  assertEquals(preview.includes('app_rollback'), false)
  assertStringIncludes(said.find((s) => s != preview)!, 'app_rollback')
})

test('app_errors reports a fix for the named break and its repeats, even alongside seen', async () => {
  await using p = platform(SECRET)
  let { env } = p
  let { dir, space, app } = await seeded(env)
  let request = visit('/cookbook/api/report', {
    headers: { cookie: await as(ADA) },
  })
  let reportKey = crypto.randomUUID()
  for (let [index, message] of ['broken', 'stale', 'broken'].entries()) {
    await noted({
      request: 'page /cookbook/',
      message,
      version: 1,
      mirror: false,
    }, { env, space, app, request, reportKey, index })
  }
  let errors = (args = {}) =>
    call({ env, dir, person: ADA }, 'app_errors', {
      space: space.slug,
      app: app.slug,
      ...args,
    })
  let lines = (await errors()).text.split('\n')
  let id = (message: string) =>
    lines.find((line) => line.includes(message))!.split(' ')[1]
  let archived = await errors({
    fixed: [id('broken')],
    seen: [id('stale'), 'v1'],
  })
  assertEquals(archived.text.split('\n')[0], 'archived 3')
  let status = async (index: number) =>
    (await repairStatus(env, space, ada, app.eid, { reportKey, index })).get(
      app.eid,
    )
  assertEquals(await Promise.all([0, 1, 2].map(status)), [
    FIXED,
    undefined,
    FIXED,
  ])
})

test('app_errors archives with nothing open by saying there is none', async () => {
  await using p = platform('unseen-secret')
  let { env } = p
  let { dir, space, app } = await seeded(env)
  let errors = async (args: Record<string, unknown>) =>
    (await call({ env, dir, person: ADA }, 'app_errors', {
      space: 'ada',
      app: 'cookbook',
      ...args,
    })).text.split('\n')[0]
  assertEquals(await errors({ seen: true }), 'no open errors')
  assertEquals(await errors({ fixed: ['X-99999'] }), 'no open errors')
  await noted({ request: 'page /cookbook/', message: 'boom', version: 1 }, {
    env,
    space,
    app,
  })
  // `seen: true` is everything, as `all` is.
  assertEquals(await errors({ seen: true }), 'archived 1')
})

test("a break quoting the page's address keeps its page token out", async () => {
  await using p = platform('unseen-secret')
  let { env } = p
  let { dir, space, app } = await seeded(env)
  let token = 'eyJwZXJzb24iOiJhZGEifQ.f6E6_XPwKyZS9b8m'
  await noted({
    request: `page /cookbook/~${token}/`,
    message: `/cookbook/~${token}/trail: signal timed out`,
    stack: `Error: at https://ada.yaks.app/cookbook/~${token}/page.js:1:1`,
    version: 1,
  }, { env, space, app })
  let { text } = await call({ env, dir, person: ADA }, 'app_errors', {
    space: 'ada',
    app: 'cookbook',
  })
  assertStringIncludes(text, '/cookbook/~token/trail: signal timed out')
  assertEquals(text.includes(token), false)
})

// A person's app break is also the platform's, since yaks.app may have caused
// it; the page's own write its words refuse is the owner's alone.
test("an app's own mistake reaches its owner, never the platform", async () => {
  await using p = platform('unseen-secret')
  let { env } = p
  let { space, app } = await seeded(env)
  let sent: Record<string, unknown>[] = []
  let send = env.ERRORS!.send.bind(env.ERRORS)
  env.ERRORS = {
    send: (
      rows,
    ) => (sent.push(...rows as Record<string, unknown>[]), send(rows)),
  }
  let sources = async (mistake: boolean) => {
    sent.length = 0
    await noted(
      { request: 'POST /cookbook/api/apply', message: 'no', mistake },
      {
        env,
        space,
        app,
      },
    )
    return sent.flatMap((r) => {
      let tags = (r.error as { tags: { source?: string } } | undefined)?.tags
      return tags ? [tags.source ?? 'space'] : []
    })
  }
  assertEquals(await sources(false), ['space', 'app'])
  assertEquals(await sources(true), ['space'])
})

test("a page's break names the browser that sent it, to its owner and the platform", async () => {
  await using p = platform('unseen-secret')
  let { env } = p
  let { space, app } = await seeded(env)
  let sent: Record<string, unknown>[] = []
  let send = env.ERRORS!.send.bind(env.ERRORS)
  env.ERRORS = {
    send: (
      rows,
    ) => (sent.push(...rows as Record<string, unknown>[]), send(rows)),
  }
  let agent = 'Mozilla/5.0 Version/18.2 Safari/605.1.15'
  await noted(
    { request: 'page /cookbook/', message: 'failed to load', agent },
    { env, space, app },
  )
  assertEquals(
    sent.flatMap((r) => {
      let tags = (r.error as { tags: { agent?: string } } | undefined)?.tags
      return tags ? [tags.agent] : []
    }),
    [agent, agent],
  )
})

// A tracker occurrence as the space's tracker answers a query for it.
let row = (
  eid: string,
  app: App,
  message: string,
  request: string,
  at = '',
) => ({
  entity: { eid },
  error: { at, message, tags: { request }, version: 1 },
  during: { app: app.eid },
})

// The space's tracker, answering every query with `rows`, and keeping what it
// was asked.
let tracker = (rows: unknown[] = []) => {
  let asked: { path: string; init: RequestInit }[] = []
  let send: Send = (path, init) => {
    asked.push({ path, init })
    return Promise.resolve(
      init.method == 'POST'
        ? { marked: JSON.parse(String(init.body)).eids.length }
        : rows,
    )
  }
  return { env: {} as Env, asked, send }
}

let space = { eid: 'space-1', slug: 'ada' } as Space
let cook = { eid: 'app-1', slug: 'cookbook', version: 1 } as App
let ada: Who = { person: ADA, role: 'owner' }

let foldedHits = [1, 2, 3].map((n) => ({
  kind: 'error',
  tracked: true,
  entity: { eid: `e${n}` },
  error: { message: 'boom', request: 'page /cookbook/', at: `2026-01-0${n}` },
}))

test('app_errors says a break once, and its id archives every time', () => {
  let lines = folds(foldedHits.map((hit) => ({ app: cook, hit }))).map(line)
  assertEquals(lines.length, 1)
  assertStringIncludes(lines[0], 'boom (3 times since 2026-01-01')
  let id = lines[0].split(' ')[1]
  assertEquals(closing(foldedHits, [id]).length, 3)
  assertEquals(closing(foldedHits, ['nothing']).length, 0)
})

test('app_errors shows a session error from its content', async () => {
  await using p = preparedPlatform('unseen-secret')
  let { env } = p
  let { dir, space, app } = await seeded(env)
  let store = metaOf(appStore(env.STORE, space, app))
  await store.apply([
    { entity: { eid: 'session-1' }, session: { id: 'one' } },
    {
      entity: { eid: '$error' },
      entry: { session: 'session-1', seq: 1 },
      error: { code: 'http_400' },
      content: { body: 'OpenRouter speech request failed (400)' },
    },
  ], KERNEL)
  let listed = await call(
    { env, dir, person: ADA },
    'app_errors',
    { space: 'ada', app: 'cookbook' },
  )
  assertStringIncludes(
    listed.text,
    'http_400 in session #session1 — OpenRouter speech request failed (400)',
  )
  // The row has no time of its own, so its line says when it was written.
  assertMatch(listed.text, /^- #\S+ \d{4}-\d{2}-\d{2}T\S+ error cookbook/)
})

// An app past the rows it may write keeps the platform's `notified` stamp
// for later (@yaks/api/log `parked`): the listing still answers, since the
// stamp is bookkeeping the caller never asked for.
test('app_errors lists while its store keeps the stamp it was told', async () => {
  await using p = preparedPlatform('unseen-secret')
  let { env } = p
  let { dir, space, app } = await seeded(env)
  await metaOf(appStore(env.STORE, space, app)).apply([
    { entity: { eid: '$error' }, error: { code: 'http_500' } },
  ], KERNEL)
  let kept = 0
  let get = env.STORE.get.bind(env.STORE)
  env.STORE = {
    ...env.STORE,
    get: (name, options) => {
      let stub = get(name, options)
      let fetch = async (req: Request) => {
        if (!(await req.clone().text()).includes('"notified"')) {
          return stub.fetch(req)
        }
        kept++
        return parked(1, 'this app is past the rows it may write for 32 s')
      }
      return Object.assign(Object.create(stub), { fetch })
    },
  }
  let { text } = await call({ env, dir, person: ADA }, 'app_errors', {
    space: 'ada',
    app: 'cookbook',
  })
  assertEquals(kept, 1)
  assertStringIncludes(text, 'http_500')
})

// An app's store that is still waking holds app_errors no longer than
// STORE_PATIENCE: the tracker's breaks answer alone, and the answer says the
// store's own rows were left out (bug c8ff82c4).
test("app_errors answers from the tracker while the app's store wakes", async () => {
  await using p = preparedPlatform('unseen-secret')
  let { env } = p
  let { dir, space, app } = await seeded(env)
  await noted({
    request: 'page /cookbook/',
    message: 'tracked while waking',
    version: 1,
  }, { env, space, app })
  let woke = Promise.withResolvers<void>()
  let get = env.STORE.get.bind(env.STORE)
  env.STORE = {
    ...env.STORE,
    get: (name, options) => {
      let stub = get(name, options)
      let fetch = async (req: Request) => {
        let q = new URL(req.url).searchParams.get('q') ?? ''
        if (/^\.(error|exception)&!output/.test(q)) await woke.promise
        return stub.fetch(req)
      }
      return Object.assign(Object.create(stub), { fetch })
    },
  }
  try {
    let { text } = await call({ env, dir, person: ADA }, 'app_errors', {
      space: 'ada',
      app: 'cookbook',
    })
    assertStringIncludes(text, 'tracked while waking')
    assertStringIncludes(text, "warning: this app's store was still starting")
  } finally {
    woke.resolve()
  }
})

// The connector begins reading what a write's answer will tell as soon as the
// write knows its space (@yaks/connector/connector-door `ahead`), and the answer is handed that
// reading: the space's breaks are asked for once (T-124082).
test("a write's answer reads its space's breaks once", async () => {
  let { env, asked, send } = tracker()
  await tallying(new Map(), async () => {
    foresee(env, space, ada, send)
    await serve(env, space, ada, undefined, false, undefined, undefined, send)
  })
  assertEquals(asked.length, 1)
})

let arrived = tracker([row('fresh-break', cook, 'boom', 'page /cookbook/')])

test("a write's prefetched break remains in its one cached tracker read", async () => {
  let { env, asked, send } = arrived
  let open = await tallying(new Map(), async () => {
    foresee(env, space, ada, send)
    return await trackedIn(env, space, ada, false, send)
  })
  assertEquals(open.get(cook.eid)?.[0].error?.message, 'boom')
  assertEquals(asked.length, 1)
})

let announced = tracker()
let freshBreak = {
  kind: 'error',
  tracked: true,
  entity: { eid: 'fresh-break' },
  error: { message: 'boom', request: 'page /cookbook/', version: 1 },
}
let freshBreaks = new Map([[cook.eid, [freshBreak]]])

test("a write's reply carries its fresh break and marks it told", async () => {
  let { env, asked, send } = announced
  let offered = await serve(
    env,
    space,
    ada,
    undefined,
    false,
    () => Promise.resolve(freshBreaks),
    () => Promise.resolve([cook]),
    send,
  )
  assertEquals(offered.length, 1)
  assertStringIncludes(line(offered), 'page /cookbook/ — boom')
  assertEquals(asked.length, 1)
  assertEquals(asked[0].init.method, 'POST')
  assertEquals(JSON.parse(String(asked[0].init.body)), {
    app: cook.eid,
    eids: ['fresh-break'],
    mark: 'notified',
  })
})

// app_list counts each app's breaks from one ask of the space's tracker,
// however many times they happened.
test("app_list's count folds occurrences into breaks in one ask", async () => {
  let { env, asked, send } = tracker([
    ...Array.from(
      { length: 150 },
      (_, n) => row(`e${n}`, cook, 'boom', 'page /cookbook/'),
    ),
    row('e-bang', cook, 'bang', 'page /cookbook/new'),
  ])
  assertEquals([...await countedIn(env, space, ada, send)], [[cook.eid, 2]])
  assertEquals(asked.length, 1)
})

// A reply in a space whose apps just broke a hundred times reads them in one
// ask, and asks only what a line says of each (T-5305).
test("a write's reply reads a space's many fresh breaks in one ask", async () => {
  let { env, asked, send } = tracker(
    Array.from(
      { length: 150 },
      (_, n) => row(`e${n}`, cook, 'boom', 'page /cookbook/'),
    ),
  )
  let offered = await serve(
    env,
    space,
    ada,
    undefined,
    false,
    undefined,
    () => Promise.resolve([cook]),
    send,
  )
  assertEquals(offered.length, 150)
  let reads = asked.filter((a) => a.init.method != 'POST')
  assertEquals(reads.length, 1)
  assertStringIncludes(decodeURIComponent(reads[0].path), '.fields=')
})

// The fields read still carry the mark a break was told with, so a break is
// told once.
test('a break told once reads back told', async () => {
  await using p = platform('unseen-secret')
  let { env } = p
  let { dir, space, app } = await seeded(env)
  await noted({ request: 'page /cookbook/', message: 'boom', version: 1 }, {
    env,
    space,
    app,
  })
  let owner: Who = { person: ADA, role: 'owner' }
  let fresh = await trackedIn(env, space, owner, false)
  assertEquals(fresh.get(app.eid)?.length, 1)
  await call({ env, dir, person: ADA }, 'app_errors', {
    space: 'ada',
    app: 'cookbook',
  })
  assertEquals((await trackedIn(env, space, owner, false)).size, 0)
  let open = (await trackedIn(env, space, owner, true)).get(app.eid)!
  assertEquals(open.map((h) => 'notified' in h), [true])
  assertEquals((open[0].exception ?? open[0].error)?.message, 'boom')
})
