// An app's own worker, held against a stub namespace. A dispatch namespace
// is remote-only — there is no workerd implementation, so `wrangler dev`
// leaves the binding undefined
// (https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/reference/local-development/)
// — and the probe kernel therefore proves only the other half: an app with no
// worker serves its files, which is what every other workerd test here
// already exercises. So the forwarding is proved on the seam instead, which
// is where it lives: `ran` over a `{get(name)}` stub, and the SHIM itself
// imported as the module it is.
//
// What must hold, and what a mistake in any of it would cost:
//   - the grant is the app's only claim to an identity, so a forged, expired
//     or borrowed one grants nothing
//   - the app's code never sees the grant, and never sees the person's
//     platform-wide session cookie
//   - a 404 from the worker, and no worker at all, both mean the files
//   - a 5xx is written where the person's agent reads it
//   - the script carries every module the app's worker imports, each typed by
//     what the runtime must do with it — a wasm compiled, a `.js` linked
import { test } from '@yaks/testing'
import { assert, assertEquals, assertRejects } from '@std/assert'
import { clock } from '@yaks/testing'
import { type Bundle, mint } from '@yaks/graph'
import { bugEid, faultOf } from '@yaks/tracker/report'
import { COOKIE } from '@yaks/platform/cookie'
import { seal } from '@yaks/platform/seal'
import { sign } from '@yaks/identity/token'
import { tokenOf as grantToken } from '@yaks/identity/grants'
import { paging } from '@yaks/serving/page-token'
import type { App, Space } from '@yaks/platform/directory-types'
import { space as spaceOf } from '../../packages/directory/testing.ts'
import { ahead, commandWorker, ran, workerBreak } from './dispatch.ts'
import { carried } from '@yaks/release/app-worker-modules'
import {
  dropSecret,
  moduleType,
  scriptName,
  secrets,
  setSecret,
} from '@yaks/cloudflare/app-scripts'
import { upload } from '@yaks/release/app-worker-upload'
import {
  granted,
  granting,
  itsApp,
  owning,
} from '@yaks/release/app-worker-grant'
import { SHIM, shim, WARMING } from '@yaks/release/app-worker-shim'
import { WORKER } from '@yaks/platform/file-rules'
import { AppWorkerTimeout, stalledBy } from '@yaks/store/app-worker'
import { CallError } from '@yaks/tools/errors'
import { commandAt } from './app-command.ts'
import { letter, occurrence } from '@yaks/tracker/refusals'
import { caught, within } from '@yaks/workerd/defects'
import type { Env } from './env.ts'
import type { Who } from '@yaks/platform/caller'
import { nobody } from '@yaks/platform/caller'
import { ADDRESS, MOUNT } from '@yaks/platform/routes'

let SECRET = 'a-probe-secret'

let space: Space = spaceOf({
  eid: 's1',
  slug: 'jeff',
  store: 'jeff',
  title: 'jeff',
  tier: null,
})
let app: App = {
  policy: 0,
  eid: '00000000-0000-4000-8000-000000000002',
  slug: 'recipes',
  space: 's1',
  version: 7,
  title: 'recipes',
  access: 'public',
  store: 'jeff/recipes',
  slugs: ['jeff/recipes'],
  home: false,
  first: [],
  meter: null,
  published: null,
  installed: null,
  gallery: null,
  screenshot: null,
  seeded: null,
  trashed: null,
  theme: null,
}

// App worker failures enter the tenant tracker through its queue interface;
// a person's also enter the platform's, with no space in `during`.
let wrote: Bundle[] = []
let during = (row: Bundle) => row.during as { space?: string } | undefined
let kept = () => wrote.filter((row) => row.error && during(row)?.space)
let shared = () => wrote.filter((row) => row.error && !during(row)?.space)
let envOf = (get: (name: string) => { fetch(r: Request): Promise<Response> }) =>
  ({
    SESSION_SECRET: SECRET,
    DISPATCH: { get },
    ERRORS: {
      send: (rows: Bundle[]) => {
        wrote.push(...rows)
        return Promise.resolve()
      },
    },
    STORE: {
      idFromName: (n: string) => n,
      get: () => ({
        fetch: () =>
          Promise.resolve(Response.json([], {
            headers: { 'x-yak-directory-revision': '0' },
          })),
      }),
    },
  }) as unknown as Env

// One app request, as a browser would send it — carrying the person's
// platform session and trying to say who it is.
let visit = (path = '/hello', headers: Record<string, string> = {}) =>
  new Request(`https://jeff.yaks.app/recipes${path}`, {
    headers: {
      cookie: `${COOKIE}=whatever; theme=dark`,
      'x-yak-person': 'a-liar',
      'x-yak-role': 'owner',
      ...headers,
    },
  })

let who = {
  person: 'p1',
  role: 'editor' as const,
  via: '00000000-0000-4000-8000-000000000001',
}
let standing = (who: Who | null) =>
  who && { person: who.person, role: who.role }

// A worker that answers by reporting what it was handed.
let mirror = (status = 200) => {
  let seen: Request | null = null
  return {
    seen: () => seen!,
    get: () => ({
      fetch: (r: Request) => {
        seen = r
        return Promise.resolve(new Response('from the worker', { status }))
      },
    }),
  }
}

let tracked = async (run: (seen: Bundle[]) => Promise<void>) => {
  let seen: Bundle[] = []
  let env = {
    ERRORS: {
      send: (rows: Bundle[]) => {
        seen.push(rows[0])
        return Promise.resolve()
      },
    },
  }
  await within(env, {}, () => run(seen), clock())
}

test('a stalled page returns 504 before tracker intake and cancels the worker once', async () => {
  let time = clock()
  let entered = Promise.withResolvers<Request>()
  let tracker = Promise.withResolvers<void>()
  let retained: Promise<void>[] = []
  let notes: Bundle[] = []
  let env = envOf(() => ({
    fetch: (req) => {
      entered.resolve(req)
      return new Promise<Response>(() => {})
    },
  }))
  env.CLOCK = time
  env.ERRORS = {
    send: async (rows) => {
      notes.push(...rows)
      await tracker.promise
    },
  }
  let answer = within(
    env,
    {},
    () =>
      ran(
        env,
        space,
        app,
        visit('/never', { 'x-yak-dispatch-trace': 'client-spoof:12' }),
        who,
      ),
    time,
    { retain: (work) => retained.push(work) },
  )
  let req = await entered.promise
  await time.advance(9_999)
  assert(!req.signal.aborted)
  await time.advance(1)
  let res = await answer
  assertEquals(res?.status, 504)
  assertEquals(
    await res?.text(),
    'The app worker did not answer in 10 seconds.',
  )
  assert(req.signal.aborted)
  tracker.resolve()
  await Promise.all(retained)
  let reports = notes.filter((row) => row.error)
  assertEquals(reports.length, 1)
  let { tags } = reports[0].error as { tags: Record<string, string> }
  assertEquals([tags.space, tags.app, tags.request], [
    'jeff',
    'recipes',
    'worker GET /recipes/never',
  ])
  assert(tags.dispatch_id)
  assertEquals(req.headers.get('x-yak-dispatch-trace'), tags.dispatch_id + ':1')
  assertEquals(tags.dispatch_caller, 'gateway')
  assertEquals(JSON.parse(tags.dispatch_timing), {
    stage: 'dispatch',
    started: 0,
    elapsed: 10_000,
    attempts: [{ sent: 0 }],
  })
})

test('a shared page timeout correlates both sends within its one deadline', async () => {
  let time = clock()
  let sent: Request[] = []
  let arrived = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  let notes: Bundle[] = []
  let retained: Promise<void>[] = []
  let env = envOf(() => ({
    fetch: (req) => {
      sent.push(req)
      arrived[sent.length - 1]?.resolve()
      return new Promise<Response>(() => {})
    },
  }))
  env.CLOCK = time
  env.ERRORS = {
    send: (rows) => {
      notes.push(...rows)
      return Promise.resolve()
    },
  }
  let answer = within(
    env,
    {},
    () => ran(env, space, app, visit('/stalled'), who, { shared: true }),
    time,
    { retain: (work) => retained.push(work) },
  )
  // Each send is awaited before time moves: the way to it is not only
  // microtasks, so a blind advance can pass the deadline before the first.
  await arrived[0].promise
  await time.advance(5_000)
  await arrived[1].promise
  await time.advance(5_000)
  assertEquals((await answer)?.status, 504)
  await Promise.all(retained)
  let { tags } = notes.find((row) => row.error)!.error as {
    tags: Record<string, string>
  }
  assertEquals(tags.dispatch_caller, 'site')
  assertEquals(sent.map((req) => req.headers.get('x-yak-dispatch-trace')), [
    tags.dispatch_id + ':1',
    tags.dispatch_id + ':2',
  ])
  assertEquals(sent.map((req) => req.signal.aborted), [true, true])
  assertEquals(JSON.parse(tags.dispatch_timing), {
    stage: 'dispatch',
    started: 0,
    elapsed: 10_000,
    attempts: [{ sent: 0 }, { sent: 5000 }],
  })
})

test("a page whose caller must answer sooner ends its worker's wait by the caller's deadline", async () => {
  let time = clock()
  let entered = Promise.withResolvers<Request>()
  let env = envOf(() => ({
    fetch: (req) => {
      entered.resolve(req)
      return new Promise<Response>(() => {})
    },
  }))
  env.CLOCK = time
  let answer = ran(env, space, app, visit('/stalled'), who, {
    preview: true,
    deadline: time.now() + 4_000,
  })
  let req = await entered.promise
  await time.advance(3_999)
  assert(!req.signal.aborted)
  await time.advance(1)
  let res = await answer
  assertEquals(res?.status, 504)
  assertEquals(await res?.text(), 'The app worker did not answer in 4 seconds.')
  assert(req.signal.aborted)
})

test('a page can keep streaming after its worker deadline', async () => {
  let time = clock()
  let req: Request | undefined
  let body = Promise.withResolvers<void>()
  let env = envOf(() => ({
    fetch: (sent) => {
      req = sent
      return Promise.resolve(
        new Response(
          new ReadableStream({
            async start(out) {
              await body.promise
              out.enqueue(new TextEncoder().encode('finished'))
              out.close()
            },
          }),
        ),
      )
    },
  }))
  env.CLOCK = time
  let answer = await ran(env, space, app, visit('/stream'), who)
  let text = answer!.text()
  await time.advance(60_000)
  assert(!req?.signal.aborted)
  body.resolve()
  assertEquals(await text, 'finished')
})

test('a command and an inter-app service must finish their response bodies by their own deadlines', async () => {
  let service = {
    person: 'p1',
    app: 'client',
    space: 's2',
    service: app.eid,
    connection: 'connection',
    operation: 'inspect',
  }
  for (
    let [caller, ms] of [[who, 20_000], [{ ...who, service }, 5_000]] as const
  ) {
    let time = clock()
    let entered = Promise.withResolvers<Request>()
    let env = envOf(() => ({
      fetch: (req) => {
        entered.resolve(req)
        return Promise.resolve(new Response(new ReadableStream({})))
      },
    }))
    env.CLOCK = time
    let answer = commandWorker(env, space, app, caller, '/inspect', {})
    let failure = assertRejects(() => answer, AppWorkerTimeout)
    let req = await entered.promise
    await time.advance(ms - 1)
    assert(!req.signal.aborted)
    await time.advance(1)
    await failure
    assert(req.signal.aborted)
  }
})

test('a script is named for the store, which a rename never moves', () => {
  assertEquals(scriptName('jeff/recipes'), 'jeff_recipes')
})

// One of each credential yaks.app issues, minted the way it is minted: a
// `yak login` grant, a session cookie's token, a sandboxed page's bearer. An
// OAuth provider's token is checked where one is minted (identity_test.ts).
let credentials = (() => {
  let exp = Math.floor(Date.now() / 1000) + 3600
  let grant = { id: 'g1', person: 'p1', space: null, exp }
  return [
    grantToken(grant, 'secret'),
    sign({ person: 'p1', space: null, exp }, 'secret'),
    paging('secret', 'jeff_recipes', 'recipes', { person: 'p1', exp }),
  ]
})()

test('the worker is handed who is looking, and never a credential', async () => {
  let m = mirror()
  let req = visit('/hello', { authorization: `Bearer ${await credentials[0]}` })
  let out = await ran(envOf(m.get), space, app, req, who)
  assertEquals(await out!.text(), 'from the worker')
  let sent = m.seen()
  assertEquals(sent.headers.get('x-yak-person'), 'p1')
  assertEquals(sent.headers.get('x-yak-role'), 'editor')
  assertEquals(sent.headers.get('x-yak-app'), 'recipes')
  // The session cookie is a credential for every space this person belongs
  // to; the app is owed this visit and no more. Its own cookies survive.
  assertEquals(sent.headers.get('cookie'), 'theme=dark')
  assertEquals(sent.headers.get('authorization'), null)
})

let handedAuth = async (authorization: string) => {
  let m = mirror()
  await ran(envOf(m.get), space, app, visit('/hook', { authorization }), who)
  return m.seen().headers.get('authorization')
}

test('a host can lend a runner without a dispatch namespace', async () => {
  let env = envOf(() => {
    throw new Error(
      'the dispatch namespace was used instead of the lent runner',
    )
  })
  env.APP_RUNNER = {
    script: (name, { caller, cpuMs }) => ({
      fetch: (request) => {
        assertEquals(name, scriptName(app.store!))
        assertEquals(caller.app, app.eid)
        assertEquals(caller.person, who.person)
        assertEquals(cpuMs, 50)
        assertEquals(request.headers.get('x-yak-person'), who.person)
        assertEquals(request.headers.get('cookie'), 'theme=dark')
        return Promise.resolve(new Response('lent worker'))
      },
    }),
  }
  delete env.DISPATCH
  let response = await ran(env, space, app, visit(), who)
  assertEquals(await response?.text(), 'lent worker')
})

test("a sender's own Authorization reaches the worker as sent", async () => {
  for (
    let said of [
      'Basic ' + btoa('hook:s3cret'),
      'Bearer whsec_5f2a9c',
      'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl',
      'Token abc123',
    ]
  ) assertEquals(await handedAuth(said), said)
})

test('a yaks.app credential never reaches the worker, however it is said', async () => {
  for (let token of await Promise.all(credentials)) {
    for (
      let said of [
        `Bearer ${token}`,
        `bearer  ${token}`,
        'Basic ' + btoa(`git:${token}`),
        `Token ${token}`,
      ]
    ) assertEquals(await handedAuth(said), null, said)
  }
  assertEquals(await handedAuth('Basic not-base64!'), null)
})

test('a custom-domain worker receives its public URL and mount', async () => {
  for (
    let [publicUrl, path, mount, expected = publicUrl] of [
      ['https://wedding.example/?invite=key', '/?invite=key', '/'],
      ['https://wedding.example/recipes/rsvp', '/rsvp', null],
      [
        'https://wedding.example/api/assets/v7/photo.png',
        '/photo.png',
        '/',
        'https://wedding.example/photo.png',
      ],
    ] as const
  ) {
    let m = mirror()
    let req = visit(path, {
      [ADDRESS]: publicUrl,
      ...(mount ? { [MOUNT]: mount } : {}),
    })
    await ran(envOf(m.get), space, app, req, who)
    let sent = m.seen()
    assertEquals(sent.url, expected)
    assertEquals(sent.headers.get(MOUNT), mount)
    assertEquals(sent.headers.get(ADDRESS), null)
  }
})

test('a visitor cannot ask a worker for a warm start, which only the kernel sends', async () => {
  let m = mirror()
  await ran(envOf(m.get), space, app, visit('/', { [WARMING]: '1' }), who)
  assertEquals(m.seen().headers.get(WARMING), null)
})

test('the worker acts as its vouched browser without receiving the browser cookie', async () => {
  let m = mirror()
  let guest = { ...nobody, via: who.via }
  await ran(
    envOf(m.get),
    space,
    app,
    visit('/hello', {
      'x-yak-via': 'forged',
      'x-via': 'forged',
    }),
    guest,
  )
  let sent = m.seen()
  assertEquals(sent.headers.get('x-yak-person'), null)
  assertEquals(sent.headers.get('x-yak-via'), guest.via)
  assertEquals(sent.headers.get('x-via'), null)
  assertEquals(sent.headers.get('cookie'), 'theme=dark')
  assertEquals(await granted(sent, SECRET, 'jeff/recipes'), guest)
})

test('what the worker sends out is said to be the app’s, for this visitor', async () => {
  let caller = async (asking: Who) => {
    let asked: unknown[] = []
    let m = mirror()
    await ran(
      envOf((...args: unknown[]) => (asked = args, m.get())),
      space,
      app,
      visit(),
      asking,
    )
    // When the page's wait ends rides along, so the app's calls back into
    // the platform end first (outbound.ts `fromApp`); the rest is who.
    let options = asked[2] as { outbound: { CALLER: { until?: number } } }
    let { until, ...said } = options?.outbound.CALLER ?? {}
    if (options) options.outbound.CALLER = said
    deadlines.push(until)
    return asked
  }
  let deadlines: (number | undefined)[] = []
  assertEquals(await caller(who), ['jeff_recipes', {}, {
    outbound: { CALLER: { app: app.eid, level: 'editor', person: 'p1' } },
    limits: { cpuMs: 50, subRequests: 50 },
  }])
  assertEquals(typeof deadlines[0], 'number')
  // A stranger's visit is an editor of its own store, and nothing at the app.
  let [, , { outbound }] = await caller({
    ...who,
    visit: { kept: false },
  }) as [string, object, { outbound: { CALLER: unknown } }]
  assertEquals(outbound.CALLER, { app: app.eid, level: null, person: 'p1' })
  // Serving another app's customer, the app calls out as itself: its own
  // connections answer, and the customer still rides along.
  let [, , served] = await caller({
    person: 'p1',
    role: null,
    service: {
      person: 'p1',
      app: 'crayons',
      space: 's2',
      service: app.eid,
      connection: 'c1',
      operation: 'quote',
    },
  }) as [string, object, { outbound: { CALLER: unknown } }]
  assertEquals(served.outbound.CALLER, {
    app: app.eid,
    level: 'editor',
    person: 'p1',
  })
})

test('a command runs at the address its caller asked, the app’s own domain or ours', async () => {
  let m = mirror()
  let env = envOf(() => m.get())
  let at = async (root?: string) => {
    await commandWorker(env, space, app, who, '/inspect', {}, { root })
    return [m.seen().url, m.seen().headers.get(MOUNT)]
  }
  assertEquals(await at('https://her.com/'), ['https://her.com/inspect', '/'])
  assertEquals(await at('https://her.com/recipes/'), [
    'https://her.com/recipes/inspect',
    null,
  ])
  assertEquals(await at(), ['https://jeff.yaks.app/recipes/inspect', null])
  let home = { ...app, home: true }
  await commandWorker(env, space, home, who, '/inspect', {})
  assertEquals(m.seen().url, 'https://jeff.yaks.app/inspect')
})

test('declared commands have bounded CPU and only scheduled calls have context', async () => {
  let m = mirror()
  let asked: unknown[] = []
  let env = envOf((...args: unknown[]) => (asked = args, m.get()))
  await commandWorker(
    env,
    space,
    app,
    { person: app.eid, role: 'editor' },
    '/tick',
    {},
    {
      call: 'call-1',
      at: '2026-09-28T00:00:00Z',
      source: 'world-1',
    },
  )
  assertEquals((asked[2] as { limits: unknown }).limits, {
    cpuMs: 5_000,
    subRequests: 50,
  })
  assertEquals(m.seen().headers.get('x-yak-command-call'), 'call-1')
  assertEquals(m.seen().headers.get('x-yak-command-source'), 'world-1')
  assertEquals(
    m.seen().headers.get('x-yak-command-at'),
    '2026-09-28T00:00:00Z',
  )
  await commandWorker(env, space, app, who, '/inspect', {})
  assertEquals((asked[2] as { limits: unknown }).limits, {
    cpuMs: 5_000,
    subRequests: 50,
  })
  assertEquals(m.seen().headers.get('x-yak-command-call'), null)
  await ran(
    env,
    space,
    app,
    visit('/tick', {
      'x-yak-command-call': 'forged',
      'x-yak-command-source': 'world-1',
    }),
    who,
  )
  assertEquals((asked[2] as { limits: unknown }).limits, {
    cpuMs: 50,
    subRequests: 50,
  })
  assertEquals(m.seen().headers.get('x-yak-command-call'), null)
  assertEquals(m.seen().headers.get('x-yak-command-source'), null)
})

test('a command worker failure calls its reporter once', async () => {
  let notes: string[] = []
  let report = (req: Request, error: Error) => {
    notes.push(`${req.method} ${new URL(req.url).pathname}: ${error.message}`)
    return Promise.resolve()
  }
  await assertRejects(
    () =>
      commandWorker(envOf(mirror(503).get), space, app, who, '/inspect', {}, {
        report,
      }),
    Error,
    '503',
  )
  assertEquals(notes, [
    'POST /recipes/inspect: app worker answered 503: from the worker',
  ])
  notes = []
  await assertRejects(
    () =>
      commandWorker(envOf(mirror(403).get), space, app, who, '/inspect', {}, {
        report,
      }),
    Error,
    '403',
  )
  assertEquals(notes, [])
  await assertRejects(
    () =>
      commandWorker(
        envOf(() => {
          throw new Error("Worker not found: 'jeff_recipes'")
        }),
        space,
        app,
        who,
        '/inspect',
        {},
        { report },
      ),
    Error,
    'app worker is unavailable',
  )
  assertEquals(notes, [
    'POST /recipes/inspect: app worker is unavailable',
  ])
})

test("a command worker's refusal reaches its caller in the worker's own words", async () => {
  let said = (body: string, type = 'application/json', status = 403) =>
    commandWorker(
      envOf(() => ({
        fetch: () =>
          Promise.resolve(
            new Response(body, {
              status,
              headers: { 'content-type': type },
            }),
          ),
      })),
      space,
      app,
      who,
      '/inspect',
      {},
    ).catch((e: Error) => e.message)
  assertEquals(
    await said('{"error":{"message":"Lulu is for members"}}'),
    'Lulu is for members',
  )
  let whole = 'Lulu is for members. ' +
    'Ask the app owner for an invitation. '.repeat(16) +
    'Then try again.'
  assertEquals(await said(JSON.stringify({ error: whole })), whole)
  assertEquals(await said(JSON.stringify({ error: { message: whole } })), whole)
  assertEquals(
    await said(
      '{"error":"That recipe has been archived"}',
      'application/json',
      404,
    ),
    'That recipe has been archived',
  )
  assertEquals(
    await said('no', 'text/plain'),
    'app worker answered 403: no',
  )
  assertEquals(
    await said('{"error":"Not found"}', 'application/json', 404),
    "jeff/recipes's worker has no route at POST /inspect: it answered 404 " +
      '{"error":"Not found"}. Answer POST /inspect in the worker, or point ' +
      "the command's worker at a path it serves, and deploy again.",
  )
})

test("command refusals group by the worker's reason, not its JSON envelope", async () => {
  let row = async (error: string) => {
    let env = envOf(() => ({
      fetch: () => Promise.resolve(Response.json({ error }, { status: 403 })),
    }))
    let refusal = await assertRejects(
      () => commandWorker(env, space, app, who, '/inspect', {}),
      CallError,
    )
    assert(refusal instanceof CallError)
    return occurrence(
      { code: refusal.code, said: refusal.message, summary: refusal.summary },
      { entity: { eid: mint() } },
      'command',
      {},
      '2026-12-21T12:00:00.000Z',
      'test version',
    )
  }
  let report = letter(
    mint(),
    await Promise.all([
      row('Recipe 21 can only be read by a member of this space'),
      row('Recipe 42 can only be read by a member of this space'),
      row('This recipe is embargoed until the next release'),
    ]),
  )
  assert(
    report.body.includes(
      '2 × command · access\nRecipe <n> can only be read by a member of this space',
    ),
  )
  assert(
    report.body.includes(
      '1 × command · access\nThis recipe is embargoed until the next release',
    ),
  )
})

test('a command of an app that built no worker says so, and is no break', async () => {
  let notes: Error[] = []
  let error = await commandWorker(
    envOf(mirror(200).get),
    space,
    { ...app, worker: '' },
    who,
    '/inspect',
    {},
    { report: (_, e) => (notes.push(e), Promise.resolve()) },
  ).catch((e: Error) => e)
  assert(error instanceof CallError)
  assertEquals(error.code, 'missing')
  assertEquals(
    error.message,
    'jeff/recipes has no worker, so its command at POST /inspect has nothing ' +
      'to run in. Add worker.js beside index.html, answering POST /inspect, ' +
      'and deploy again.',
  )
  assertEquals(notes, [])
})

test('a command failure is captured once across worker and caller, naming its command', () =>
  tracked(async (seen) => {
    let env = envOf(mirror(503).get)
    wrote = []
    let failure: unknown
    let tool = { description: 'inspect', input: {}, worker: '/inspect' }
    let door = {
      apply: () => Promise.resolve({ entities: [], aliases: {} }),
      query: () => Promise.resolve([]),
    }
    try {
      await commandAt(env, space, app, who, 'inspect', tool, {}, door)
    } catch (e) {
      failure = e
      caught(e, { request: 'outer command reporter' })
    }
    assert(failure instanceof Error)
    assertEquals(kept().length, 1)
    assertEquals(seen.length, 0)
    assertEquals((wrote[0].error as { tags: unknown }).tags, {
      script: scriptName(app.script ?? `${space.slug}/${app.slug}`),
      version: '7',
      entrypoint: 'fetch',
      space: space.slug,
      app: app.slug,
      request: 'worker POST /recipes/inspect',
      request_id: undefined,
      command: 'inspect',
      account: 'person',
      mirror: bugEid('', faultOf(shared().at(-1)!)),
    })
    assertEquals(wrote[0].during, {
      space: space.eid,
      app: app.eid,
      kind: 'exception',
      request: wrote[1].entity.eid,
    })
  }))

// A signed-in visitor's session, made once.
let token = await sign({
  person: 'p1',
  space: space.eid,
  exp: Math.floor(Date.now() / 1000) + 600,
  via: crypto.randomUUID(),
}, SECRET)

let failureEnv = envOf(mirror(503).get)
failureEnv.DIRECTORY = {
  fetch: () =>
    Promise.resolve(Response.json([
      { entity: { eid: 'p1' }, person: {} },
    ], { headers: { 'x-yak-directory-revision': '0' } })),
}
let failureError = new Error('worker fell over')
let signedFailureVisit = visit('/hello', { cookie: `${COOKIE}=${token}` })
let anonymousFailureVisit = visit()

test('an app failure names the signed-in person who saw it, and nobody else', () =>
  tracked(async () => {
    let seenBy = async (req: Request) => {
      wrote = []
      await workerBreak(failureEnv, space, app, req, failureError)
      return (wrote[0].error as { tags: Record<string, unknown> }).tags.user_id
    }
    assertEquals(
      await seenBy(signedFailureVisit),
      'p1',
    )
    assertEquals(await seenBy(anonymousFailureVisit), undefined)
  }))

// Prepare the worker's cookie response and browser request, not the dispatch.
let cookieHeaders = new Headers()
for (
  let set of [
    'theme=dark; Path=/; Secure',
    'yak_session=attackers.token; Domain=yaks.app; Path=/',
    'yak_session=attackers.token; Path=/recipes/api',
    'fix=1; domain=.jeff.yaks.app; Path=/',
    'bare=1; Domain; Path=/',
  ]
) cookieHeaders.append('set-cookie', set)
let cookieResponses = [
  new Response('hi', { headers: cookieHeaders }),
  new Response('hi', { headers: cookieHeaders }),
  new Response('hi', { headers: cookieHeaders }),
  new Response('hi', { headers: cookieHeaders }),
]
let cookieEnv = envOf(() => ({
  fetch: () => Promise.resolve(cookieResponses.shift()!),
}))
let cookieVisit = visit()

test('an app sets cookies for its own host, and none for the zone', async () => {
  // Login fixation (T-37876): an app that sets the platform's session, or any
  // cookie scoped past its own hostname, signs visitors elsewhere in as
  // whoever it likes. Its own host-only cookies are its business.
  let out = await ran(cookieEnv, space, app, cookieVisit, who)
  assertEquals(out!.headers.getSetCookie(), ['theme=dark; Path=/; Secure'])
  assertEquals(await out!.text(), 'hi')
})

test('a worker acts as the visitor, and only on its own store', async () => {
  let m = mirror()
  await ran(envOf(m.get), space, app, visit(), who)
  let held = m.seen().headers.get('x-yak-grant')!
  assert(held, 'the worker was handed no grant')
  let back = (grant: string, store = 'jeff/recipes') =>
    granted(
      new Request('https://jeff.yaks.app/recipes/api/query', {
        headers: { 'x-yak-grant': grant },
      }),
      SECRET,
      store,
    )
  assertEquals(await back(held), who)
  // Another app's store is not what this grant names.
  assertEquals(await back(held, 'jeff/photos'), null)
  // Nor is a grant anyone else signed, or one that has run out.
  assertEquals(
    await back(await granting('another-secret', 'jeff/recipes', who)),
    null,
  )
  assertEquals(
    await back(
      await seal(
        'visit',
        { store: 'jeff/recipes', person: 'p1', role: 'owner', exp: 1 },
        SECRET,
      ),
    ),
    null,
  )
  // And a session token is not a grant, however well signed.
  assertEquals(
    await back(
      await sign({ person: 'p1', space: null, exp: 2 ** 31 }, SECRET),
    ),
    null,
  )
})

test('a client cannot send its own grant, or say who it is', async () => {
  let m = mirror()
  await ran(
    envOf(m.get),
    space,
    app,
    visit('/hello', {
      'x-yak-grant': 'mine',
      'x-yak-app-grant': 'mine too',
      'x-yak-app': 'photos',
      'x-yak-via': 'forged',
      'x-via': 'forged',
    }),
    nobody,
  )
  let sent = m.seen()
  assertEquals(sent.headers.get('x-yak-app'), 'recipes')
  assertEquals(sent.headers.get('x-yak-person'), null)
  assertEquals(sent.headers.get('x-yak-via'), null)
  assertEquals(sent.headers.get('x-via'), null)
  assertEquals(standing(await granted(sent, SECRET, 'jeff/recipes')), nobody)
  // The app's own grant is the kernel's word too, and what a client sent
  // under that name is gone before the kernel wrote it.
  assertEquals(
    standing(
      await granted(
        new Request('https://jeff.yaks.app/recipes/api/apply', {
          headers: { 'x-yak-grant': sent.headers.get('x-yak-app-grant')! },
        }),
        SECRET,
        'jeff/recipes',
      ),
    ),
    { person: app.eid, role: 'editor' },
  )
})

test('a worker is told how its visitor first came, as the app cookie says, and nothing a client claims', async () => {
  let m = mirror()
  let came = 'at=2026-12-09T14%3A42%3A14.000Z&landing=%2Fbook&utm_source=news'
  await ran(
    envOf(m.get),
    space,
    app,
    visit('/hello', { 'x-yak-arrived': 'at=2020-01-01&landing=%2Fforged' }),
    nobody,
  )
  assertEquals(m.seen().headers.get('x-yak-arrived'), null)
  await ran(
    envOf(m.get),
    space,
    app,
    visit('/hello', {
      cookie: `yak_arrived_${app.eid}=${encodeURIComponent(came)}`,
    }),
    nobody,
  )
  assertEquals(m.seen().headers.get('x-yak-arrived'), came)
})

// ── env.APP (T-34303): the second grant, naming the APP as the actor, so a
// worker can be the gatekeeper on a store its visitors may not touch.

test('a worker is handed the app itself, and only on its own store', async () => {
  let m = mirror()
  await ran(envOf(m.get), space, app, visit(), who)
  let mine = m.seen().headers.get('x-yak-app-grant')!
  assert(mine, 'the worker was handed no grant of its own')
  assert(
    mine != m.seen().headers.get('x-yak-grant'),
    'the visitor grant again',
  )
  let back = (grant: string, store = 'jeff/recipes') =>
    granted(
      new Request('https://jeff.yaks.app/recipes/api/apply', {
        headers: { 'x-yak-grant': grant },
      }),
      SECRET,
      store,
    )
  // The app entity, at editor — the level that carries it past its own access
  // mode and no further: an editor writes the data and not the roster.
  assertEquals(await back(mine), {
    person: app.eid,
    role: 'editor',
    via: who.via,
  })
  // And it opens nowhere else, exactly like the visitor's.
  assertEquals(await back(mine, 'jeff/photos'), null)
  assertEquals(
    await back(await owning('another-secret', 'jeff/recipes', app)),
    null,
  )
})

test('the app keeps its instrument when its self grant is renewed', async () => {
  let first = await granting(SECRET, 'jeff/recipes', {
    person: app.eid,
    role: 'editor',
    via: app.eid,
  })
  for (
    let sealed of [first, await owning(SECRET, 'jeff/recipes', app)]
  ) {
    let who = await granted(
      new Request('https://jeff.yaks.app/recipes/api/apply', {
        headers: { 'x-yak-grant': sealed },
      }),
      SECRET,
      'jeff/recipes',
    )
    assertEquals(who, { person: app.eid, role: 'editor', via: app.eid })
  }
})

test('the app acting as itself is told apart from any visitor', () => {
  assert(
    itsApp(
      { person: app.eid, role: 'editor' },
      app,
    ),
  )
  assert(!itsApp(who, app))
  assert(!itsApp(nobody, app))
  assert(!itsApp(null, app))
})

test('a 404 from the worker, and no worker, both mean the files', async () => {
  // The worker's 404 comes back whole: it is the app's answer where the
  // files hold nothing either.
  assertEquals(
    (await ran(envOf(mirror(404).get), space, app, visit(), who))?.status,
    404,
  )
  let gone = () => {
    throw new Error("Worker not found: 'jeff_recipes'")
  }
  assertEquals(await ran(envOf(gone), space, app, visit(), who), null)
  // No namespace at all is local development, which serves the files too.
  assertEquals(await ran({} as Env, space, app, visit(), who), null)
  // And so is a namespace bound where it cannot be reached: `wrangler dev`
  // binds a stub that throws, since a dispatch namespace is remote-only, and
  // a runtime with no app workers is not an app that broke (T-34179).
  let elsewhere = () => {
    throw new Error('Binding DISPATCH needs to be run remotely')
  }
  assertEquals(await ran(envOf(elsewhere), space, app, visit(), who), null)
})

// Site asks with a request of its own making, which follows redirects unless it
// says otherwise, and keeps whatever answers. The runner here follows as the
// runtime does.
test("a worker's redirect comes back to the visitor, never followed here", async () => {
  let runner = () => ({
    fetch: (r: Request) =>
      Promise.resolve(
        r.redirect == 'follow'
          ? new Response('where it leads', { status: 404 })
          : new Response(null, { status: 301, headers: { location: '/new' } }),
      ),
  })
  let res = await ran(envOf(runner), space, app, visit('/old.pdf'), who)
  assertEquals([res?.status, res?.headers.get('location')], [301, '/new'])
})

// A 4xx the worker answered is its own deliberate no — the outside service
// that refused its key, a city it does not know — and the platform files
// nothing about it (T-32874, C-32869 item 5). A 5xx is nobody's choice.
test("a worker's own no is not a break; its 5xx is", async () => {
  wrote = []
  let no = await ran(envOf(mirror(401).get), space, app, visit(), who)
  assertEquals(no!.status, 401)
  assertEquals(await no!.text(), 'from the worker')
  assertEquals(no!.headers.get('x-yak-refused'), '1')
  assertEquals(wrote.length, 0, 'a refusal filed something')
  let out = await ran(envOf(mirror(503).get), space, app, visit(), who)
  assertEquals(out!.status, 503)
  assertEquals(wrote[0].during, {
    space: space.eid,
    app: app.eid,
    kind: 'exception',
    request: wrote[1].entity.eid,
  })
  let broke = wrote[0].exception as { value: string; stack: string }
  assertEquals((wrote[0].error as { version: number }).version, 7)
  assertEquals(
    (wrote[0].error as { tags: { request: string } }).tags.request,
    'worker GET /recipes/hello',
  )
  assertEquals(broke.value, "the app's worker answered 503")
  assertEquals(await out!.text(), 'from the worker')
  let req = visit('/hello', { 'sec-fetch-dest': 'document' })
  let page = await ran(envOf(mirror(503).get), space, app, req, who)
  assertEquals(page!.status, 503)
  assertEquals(page!.headers.has('x-yak-repair'), true)
  let body = await page!.text()
  assertEquals(body.includes('from the worker'), false)
  assertEquals(body.includes('Please try again'), true)
})

test('an answered worker 5xx reaches the tracker with its app', () =>
  tracked(async (seen) => {
    await ran(envOf(mirror(503).get), space, app, visit(), who)
    assertEquals(seen.length, 0)
    assertEquals(
      (kept().at(-1)!.error as { tags: unknown }).tags,
      {
        script: scriptName(app.script ?? `${space.slug}/${app.slug}`),
        version: '7',
        entrypoint: 'fetch',
        space: space.slug,
        app: app.slug,
        request: 'worker GET /recipes/hello',
        request_id: undefined,
        worker_status: '503',
        account: 'person',
        mirror: bugEid('', faultOf(shared().at(-1)!)),
      },
    )
  }))

test('answered 5xx reports group by app and status on the platform', async () => {
  let other = { ...app, eid: mint() }
  let report = async (
    serving: App,
    status: number,
    message?: string,
    call = ran,
  ) => {
    wrote = []
    let env = envOf(() => ({
      fetch: () =>
        Promise.resolve(
          message
            ? Response.json({ error: { message } }, { status })
            : new Response('from the worker', { status }),
        ),
    }))
    let response = (await call(env, space, serving, visit(), who))!
    assertEquals(response.status, status)
    assertEquals(
      await response.text(),
      message ? JSON.stringify({ error: { message } }) : 'from the worker',
    )
    assertEquals(kept().length, 1)
    assertEquals(shared().length, 1)
    let [copy] = shared()
    assertEquals(
      (copy.error as { tags: Record<string, string> }).tags.occurrence,
      kept()[0].entity.eid,
    )
    assertEquals((kept()[0].error as { fault?: string }).fault, undefined)
    return faultOf(copy)
  }
  let first = await report(app, 502)
  assertEquals(
    first,
    await report({ ...app, slug: 'renamed', version: 8 }, 502),
  )
  assertEquals(first, await report(app, 502, undefined, ahead))
  assert(first !== await report(other, 502))
  assert(first !== await report(app, 500))
  let said = await report(app, 502, 'upstream timed out after 50 ms')
  assertEquals(said, await report(app, 502, 'upstream timed out after 100 ms'))
  assert(said !== await report(app, 502, 'upstream rate limited us'))
})

// The seam (T-33234). `worker.fetch` is the one line in the kernel where the
// code running belongs to the app, so it is the one place a throw may be filed
// as the APP's break — and it is filed here, rather than left to index.ts's
// catch-all, which files by route and so wore the same entity for anything the
// platform broke on a URL that happened to name an app.
//
// A throw and an answered 5xx are one event, so they are one entity: the app's
// own store, its serving version, and the soft page the visitor already got.
test("a worker that throws is the app's break, and is filed here", async () => {
  wrote = []
  let boom = () => ({
    fetch: () => Promise.reject(new Error('undefined is not an object')),
  })
  let out = await ran(envOf(boom), space, app, visit(), who)
  assertEquals(out!.status, 500, 'the visitor gets the soft page')
  assertEquals(kept().length, 1, 'one break, and only one')
  assertEquals(wrote[0].during, {
    space: space.eid,
    app: app.eid,
    kind: 'exception',
    request: wrote[1].entity.eid,
  }, "the app's own store")
  let broke = wrote[0].exception as { value: string; stack: string }
  assertEquals((wrote[0].error as { version: number }).version, 7)
  assertEquals(
    (wrote[0].error as { tags: { request: string } }).tags.request,
    'worker GET /recipes/hello',
  )
  assertEquals(broke.value, 'undefined is not an object')
  assert(String(broke.stack).includes('undefined is not an object'))
})

// A person's app breaking may be the platform's doing, so the platform's
// tracker records it too, as its own occurrence; a probe's space is left out.
test("a person's app break is the platform's to look at too", async () => {
  let fell = new Error('worker fell over')
  wrote = []
  await workerBreak(envOf(mirror().get), space, app, visit(), fell)
  let [platform] = shared()
  assertEquals(shared().length, 1)
  assert(platform.entity.eid != kept()[0].entity.eid)
  assertEquals(platform.during, {
    kind: 'exception',
    request: wrote.at(-1)!.entity.eid,
  })
  let tags = (platform.error as { tags: Record<string, unknown> }).tags
  assertEquals([tags.source, tags.space, tags.app], ['app', 'jeff', 'recipes'])
  let probe = { ...space, eid: 's-probe', slug: 'probe' }
  let env = {
    ...envOf(mirror().get),
    STORE: {
      idFromName: (n: string) => n,
      get: () => ({
        fetch: () =>
          Promise.resolve(Response.json([{
            entity: { eid: 'p-probe' },
            member: { person: 'p-probe', space: probe.eid },
            email: { address: 'probe@bot.yak.sh' },
          }], { headers: { 'x-yak-directory-revision': '0' } })),
      }),
    },
  } as unknown as Env
  wrote = []
  await workerBreak(env, probe, app, visit(), fell)
  let account = (kept()[0].error as { tags: { account?: string } }).tags.account
  assertEquals([kept().length, shared().length, account], [1, 0, 'test'])
  // A space whose owners the directory cannot name is no probe's: its break
  // still reaches the platform beside the directory's own failure, naming the
  // owner's copy for settling.
  let lost = { ...space, eid: 's-lost', slug: 'lost' }
  let blind = {
    ...envOf(mirror().get),
    DIRECTORY: { fetch: () => Promise.reject(Error('directory is down')) },
  } as unknown as Env
  wrote = []
  await workerBreak(blind, lost, app, visit(), fell)
  let tagged = shared().map((row) =>
    (row.error as { tags: Record<string, unknown> }).tags
  )
  let copies = tagged.filter((tags) => tags.source == 'app')
  let [named] = copies
  assertEquals(
    [copies.length, named.scope, named.occurrence, named.account],
    [1, lost.eid, kept()[0].entity.eid, undefined],
  )
})

// A missing file's address normalizes away, so its fault names the app: one
// app's broken image is never another space's bug.
test("a person's missing file is that app's own bug on the platform", async () => {
  let fault = async (message: string) => {
    wrote = []
    await workerBreak(envOf(mirror().get), space, app, visit(), Error(message))
    return (shared()[0].error as { fault?: string }).fault
  }
  assertEquals(
    await fault('failed to load img https://jeff.yaks.app/recipes/a.png'),
    'exception:failed to load img@jeff/recipes',
  )
  assertEquals(await fault('worker fell over'), undefined)
})

// And the same rule the answered status reads: a no the app's worker relayed
// by throwing what one of our doors told it is an answer carried out, not
// something that fell over.
test('a no the worker threw is not the app breaking', async () => {
  wrote = []
  let relayed = () => ({
    fetch: () =>
      Promise.reject(
        new Error(JSON.stringify({ error: { code: 'not_a_writer' } })),
      ),
  })
  let out = await ran(envOf(relayed), space, app, visit(), who)
  assertEquals(out!.status, 500)
  assertEquals(wrote.length, 0, 'a relayed no filed something')
})

// The runtime failing a dispatch inside itself names only a reference: no
// code of the app's ran into it. A read is sent again on the platform's retry
// pauses until one answers. One still refused when the caller's deadline has
// no room for another send is answered as the refusal, never as a timeout of
// the app. A write keeps its one send.
let internal = () => new Error('internal error; reference = jotmorsa6pc6fm1')
// `paused` records each pause a retry asks for, and the clock moves on by it.
let flaky = (fails: number, paused: number[] = []) => {
  let sent: string[] = []
  let time = clock()
  let get = () => ({
    fetch: (r: Request) => {
      sent.push(r.method)
      return sent.length <= fails
        ? Promise.reject(internal())
        : Promise.resolve(new Response('icon'))
    },
  })
  let CLOCK = {
    ...time,
    pause: (ms: number) => {
      paused.push(ms)
      return time.advance(ms)
    },
  }
  return { sent, time, env: { ...envOf(get), CLOCK } as Env }
}

test('a read the runtime failed is sent again, and its answer stands', async () => {
  wrote = []
  let paused: number[] = []
  let { sent, time, env } = flaky(1, paused)
  let out = await within(
    env,
    {},
    () => ran(env, space, app, visit('/icon.png'), who),
    time,
  )
  assertEquals([out!.status, await out!.text()], [200, 'icon'])
  // The refusal a resend absorbed is still an unexpected failure: an error
  // the tracker counts, not a warning (M-37965).
  assertEquals([sent, paused.length, kept().length], [['GET', 'GET'], 1, 0])
  assert(shared().length >= 1)
  assert(
    shared().every((r) => (r.error as { level: string }).level == 'error'),
  )
})

test('a read the runtime keeps refusing is sent until one answers', async () => {
  wrote = []
  let paused: number[] = []
  let { sent, time, env } = flaky(4, paused)
  let out = await within(
    env,
    {},
    () => ran(env, space, app, visit('/icon.png'), who),
    time,
  )
  assertEquals([out!.status, await out!.text()], [200, 'icon'])
  assertEquals([sent.length, paused.length], [5, 4])
  // Each refusal the retry absorbed is the platform's failure, reported at
  // error level (M-37965). The reports of one burst may coalesce, so their
  // count is not pinned; none of them is the app's break.
  assertEquals(kept().length, 0)
  assert(shared().length >= 1)
  assert(
    shared().every((r) => (r.error as { level: string }).level == 'error'),
  )
})

test('a read the runtime refuses for nine seconds is answered by a resend', async () => {
  wrote = []
  let time = clock()
  let sent: string[] = []
  let get = () => ({
    fetch: (r: Request) => {
      sent.push(r.method)
      return time.now() < 9_000
        ? Promise.reject(internal())
        : Promise.resolve(new Response('icon'))
    },
  })
  let CLOCK = {
    ...time,
    pause: (ms: number) => time.advance(ms),
  }
  let env = { ...envOf(get), CLOCK } as Env
  let out = await within(
    env,
    {},
    () => ran(env, space, app, visit('/icon.png'), who),
    time,
  )
  assertEquals([out!.status, await out!.text()], [200, 'icon'])
  assert(sent.length > 1)
})

test("a runtime failure is the platform's, never the app's break", async () => {
  wrote = []
  let paused: number[] = []
  let { sent, time, env } = flaky(Infinity, paused)
  let out = await within(
    env,
    {},
    () => ran(env, space, app, visit('/icon.png'), who),
    time,
  )
  // Five pauses fit in the page's wait and its fifteen seconds of reach, and
  // the pause ladder has no sixth, so the last refusal answers. A timeout would
  // be the app's.
  assertEquals([out!.status, sent.length, paused.length], [500, 6, 5])
  assertEquals(kept().length, 0)
  // The refusals a resend absorbed, and the last one, are errors the
  // tracker counts.
  let failed = shared().map((r) =>
    r.error as { level: string; tags: Record<string, unknown> }
  ).filter((e) => e.level == 'error')
  assert(failed.length >= 1)
  let { tags } = failed[0]
  assertEquals([tags.space, tags.app, tags.source], [
    'jeff',
    'recipes',
    undefined,
  ])
})

test('a write the runtime failed keeps its one send', async () => {
  wrote = []
  let { sent, env } = flaky(1)
  let post = new Request('https://jeff.yaks.app/recipes/save', {
    method: 'POST',
    body: '{}',
  })
  let out = await ran(env, space, app, post, who)
  assertEquals([out!.status, sent], [500, ['POST']])
  assertEquals(kept().length, 0)
})

// The shim is the only thing standing between the app's code and the grant,
// so it is run, not read: written out beside a worker.js that reports what
// it was given, and imported as the module the namespace would run.
test('the shim gives the app its doors and keeps the grant', async () => {
  let dir = Deno.makeTempDirSync({ prefix: 'yak-shim-' })
  try {
    Deno.writeTextFileSync(`${dir}/entry.js`, SHIM)
    Deno.writeTextFileSync(
      `${dir}/worker.js`,
      `export default {
        async fetch(req, env) {
          let rows = await env.STORE.fetch('/query?.doc')
          let page = await env.FILES.fetch('style.css')
          let mine = await env.APP.fetch('/apply', { method: 'POST' })
          return Response.json({
            grant: req.headers.get('x-yak-grant'),
            self: req.headers.get('x-yak-app-grant'),
            person: req.headers.get('x-yak-person'),
            secret: env.SPOON,
            kernel: typeof env.KERNEL,
            asked: [await rows.text(), await page.text(), await mine.text()],
          })
        },
      }`,
    )
    let { default: shim } = await import(`file://${dir}/entry.js`)
    let asked: Request[] = []
    let env = {
      SPOON: 'the app is told its own secrets',
      KERNEL: {
        fetch: (r: Request) => {
          asked.push(r)
          return Promise.resolve(new Response(new URL(r.url).pathname))
        },
      },
    }
    let out = await shim.fetch(
      new Request('https://jeff.yaks.app/recipes/hello', {
        headers: {
          'x-yak-grant': 'the-grant',
          'x-yak-app-grant': 'the-app-grant',
          'x-yak-app': 'recipes',
          'x-yak-person': 'p1',
        },
      }),
      env,
      {},
      env.KERNEL.fetch,
    )
    let said = await out.json()
    // The app's code never sees either grant — it sees who is looking, and
    // its own secrets.
    assertEquals(said.grant, null)
    assertEquals(said.self, null)
    assertEquals(said.person, 'p1')
    assertEquals(said.secret, 'the app is told its own secrets')
    assertEquals(said.kernel, 'undefined')
    // A leading slash is the APP's root, not the hostname's, every door.
    assertEquals(said.asked, [
      '/recipes/api/query',
      '/recipes/style.css',
      '/recipes/api/apply',
    ])
    // `APP` is the same doors as `STORE`; the grant it spends is the whole
    // difference between them.
    assertEquals(
      asked.map((r) => r.headers.get('x-yak-grant')),
      ['the-grant', 'the-grant', 'the-app-grant'],
    )
    assertEquals(
      asked[0].url,
      'https://jeff.yaks.app/recipes/api/query?.doc',
    )
  } finally {
    Deno.removeSync(dir, { recursive: true })
  }
})

// The shim loaded as the module it is, over a worker module given as text: both
// are data: modules, so nothing is written to disk.
let loaded = (worker: string) => {
  let data = (code: string) =>
    'data:text/javascript;base64,' + btoa(unescape(encodeURIComponent(code)))
  return import(
    data(SHIM.replaceAll(`"./${WORKER}"`, JSON.stringify(data(worker))))
  )
}

test('a wrapper whose call into the platform is still unanswered says so before the page gives up', async () => {
  let { default: worker } = await loaded(`export default {
    async fetch(req, env) {
      let data = await env.FILES.fetch('data/index.json')
      return new Response(await data.text())
    },
  }`)
  let asked: Request[] = []
  let res = await worker.fetch(
    new Request('https://jeff.yaks.app/math/p/313', {
      headers: { 'x-yak-time-left': '400', 'x-yak-app': 'math' },
    }),
    {},
    {},
    (out: Request | string) => {
      asked.push(new Request(out))
      return new Promise<Response>(() => {})
    },
  )
  assertEquals(res.status, 504)
  let stall = stalledBy(res)!
  assertEquals(stall.call, 'GET /math/data/index.json')
  assert(stall.waited >= 200, String(stall.waited))
  // The read went once more when the first hop held it half the time left.
  assertEquals(asked.map((r) => r.url), [
    'https://jeff.yaks.app/math/data/index.json',
    'https://jeff.yaks.app/math/data/index.json',
  ])
})

test('a wrapper sends a read the platform lost once more, and its answer stands', async () => {
  let { default: worker } = await loaded(`export default {
    async fetch(req, env) {
      let data = await env.FILES.fetch('data/index.json')
      return new Response(await data.text())
    },
  }`)
  let asked: Request[] = []
  let res = await worker.fetch(
    new Request('https://jeff.yaks.app/math/p/313', {
      headers: { 'x-yak-time-left': '400', 'x-yak-app': 'math' },
    }),
    {},
    {},
    (out: Request) => {
      asked.push(out)
      return asked.length == 1
        ? new Promise<Response>(() => {})
        : Promise.resolve(new Response('the index'))
    },
  )
  assertEquals([res.status, await res.text()], [200, 'the index'])
  assertEquals(asked.map((r) => r.signal.aborted), [true, false])
})

test('a wrapper keeps a write into the platform to its one send', async () => {
  let { default: worker } = await loaded(`export default {
    async fetch(req, env) {
      let saved = await env.APP.fetch('/apply', { method: 'POST', body: '{}' })
      return new Response(await saved.text())
    },
  }`)
  let asked: Request[] = []
  let res = await worker.fetch(
    new Request('https://jeff.yaks.app/math/p/313', {
      headers: { 'x-yak-time-left': '400', 'x-yak-app': 'math' },
    }),
    {},
    {},
    (out: Request) => {
      asked.push(out)
      return new Promise<Response>(() => {})
    },
  )
  assertEquals([res.status, stalledBy(res)?.call], [
    504,
    'POST /math/api/apply',
  ])
  assertEquals(asked.length, 1)
})

test("a wrapper leaves an app that is slow on its own to the page's timeout", async () => {
  let { default: worker } = await loaded(`export default {
    async fetch() {
      await new Promise((ok) => setTimeout(ok, 450))
      return new Response('late, but the app is the one that was late')
    },
  }`)
  let res = await worker.fetch(
    new Request('https://jeff.yaks.app/math/p/313', {
      headers: { 'x-yak-time-left': '400' },
    }),
    {},
    {},
    () => Promise.resolve(new Response('')),
  )
  assertEquals(
    [res.status, await res.text()],
    [200, 'late, but the app is the one that was late'],
  )
})

test("a page whose wrapper says the platform's hop stalled is the platform's failure", async () => {
  wrote = []
  let env = envOf(() => ({
    fetch: () =>
      Promise.resolve(
        new Response(
          'A call the app made into the platform did not answer in time.',
          {
            status: 504,
            headers: {
              'x-yak-stalled': JSON.stringify({
                call: 'GET /math/data/index.json',
                waited: 9_500,
              }),
            },
          },
        ),
      ),
  }))
  let out = await within(
    env,
    {},
    () => ran(env, space, app, visit('/p/313'), who),
    clock(),
  )
  assertEquals(out!.status, 504)
  assertEquals([kept().length, shared().length], [0, 1])
  let tags = (shared()[0].error as { tags: Record<string, string> }).tags
  assertEquals([tags.call, tags.waited_ms, tags.app], [
    'GET /math/data/index.json',
    '9500',
    'recipes',
  ])
})

test('the shim correlates an invocation and keeps the diagnostic header internal', async () => {
  let { default: worker } = await loaded(`export default {
    fetch(req) {
      return Response.json(req.headers.get('x-yak-dispatch-trace'))
    },
  }`)
  let seen: unknown[] = []
  let ctx = {
    tracing: {
      getActiveSpan: () => ({
        setAttributes: (fields: unknown) => seen.push(fields),
      }),
    },
  }
  for (let attempt of [1, 2]) {
    let res = await worker.fetch(
      new Request('https://jeff.yaks.app/recipes/', {
        headers: { 'x-yak-dispatch-trace': 'dispatch-id:' + attempt },
      }),
      {},
      ctx,
    )
    assertEquals(await res.json(), null)
  }
  assertEquals(
    seen,
    [1, 2].map((attempt) => ({
      'yak.dispatch.id': 'dispatch-id',
      'yak.dispatch.attempt': attempt,
      'yak.dispatch.first_fetch': attempt == 1,
    })),
  )
})

let { default: domainWorker } = await loaded(`export default {
  async fetch(req, env) {
    let url = new URL(req.url)
    let mount = req.headers.get('x-yak-mount') || '/recipes/'
    if (url.searchParams.has('invite')) {
      return Response.redirect(new URL(mount + '#rsvp', url), 303)
    }
    if (req.headers.get('origin') != url.origin) return new Response('', { status: 403 })
    let file = await env.FILES.fetch(req)
    let saved = await env.APP.fetch('/apply', { method: 'POST', body: await req.text() })
    return Response.json([await file.text(), await saved.text()])
  },
}`)

for (
  let [host, mount] of [
    ['wedding.example', '/'],
    ['family.example', '/recipes/'],
    ['jeff.yaks.app', '/recipes/'],
  ]
) {
  let publicUrl = `https://${host}${mount}`
  let headers = host == 'jeff.yaks.app' ? {} : {
    [ADDRESS]: publicUrl,
    ...(mount == '/' ? { [MOUNT]: mount } : {}),
  }
  let kernel = {
    fetch: async (req: Request) =>
      new Response(`${req.method} ${req.url} ${await req.text()}`),
  }
  let env = envOf(() => ({
    fetch: (req) => domainWorker.fetch(req, {}, {}, kernel.fetch),
  }))
  test(`an invitation redirect stays on ${host}`, async () => {
    let req = visit('/?invite=key', {
      ...headers,
      ...(host == 'jeff.yaks.app'
        ? {}
        : { [ADDRESS]: publicUrl + '?invite=key' }),
    })
    let res = await ran(env, space, app, req, who)
    assertEquals(res!.status, 303)
    assertEquals(res!.headers.get('location'), publicUrl + '#rsvp')
  })
  test(`a same-origin form and its worker doors stay on ${host}`, async () => {
    let req = new Request('https://jeff.yaks.app/recipes/rsvp', {
      method: 'POST',
      headers: { ...headers, origin: `https://${host}` },
      body: 'saved reply',
    })
    let res = await ran(env, space, app, req, who)
    assertEquals(res!.status, 200)
    assertEquals(await res!.json(), [
      `POST ${publicUrl}rsvp saved reply`,
      `POST ${publicUrl}api/apply saved reply`,
    ])
  })
}

// The worker the door test runs the shim over, loaded once.
let { default: doors } = await loaded(`export default {
    async fetch(req, env) {
      let said = []
      for (let r of [
        await env.FILES.fetch(req),
        await env.FILES.fetch(new URL('/style.css?v=2', req.url)),
        await env.STORE.fetch(new Request(new URL('/recipes/api/query?.doc', req.url), { method: 'POST', body: 'x' })),
      ]) said.push(await r.text())
      return Response.json(said)
    },
}`)

// A door takes what a Fetcher takes: the request the worker was handed, a
// URL, or a Request of its own, whose method and body go with it. A URL
// names a place on the host, so an app at `/recipes/` and a home app at the
// bare hostname reach the same file.
test('a door takes a Request or a URL as a Fetcher does', async () => {
  let kernel = {
    fetch: async (r: Request) =>
      new Response(
        [
          r.method,
          new URL(r.url).pathname + new URL(r.url).search,
          await r.text(),
        ]
          .join(' '),
      ),
  }
  let visit = (url: string) =>
    doors.fetch(
      new Request(url, { headers: { 'x-yak-app': 'recipes' } }),
      {},
      {},
      kernel.fetch,
    ).then((r: Response) => r.json())
  assertEquals(await visit('https://jeff.yaks.app/recipes/style.css'), [
    'GET /recipes/style.css ',
    'GET /recipes/style.css?v=2 ',
    'POST /recipes/api/query?.doc x',
  ])
  assertEquals(
    (await visit('https://jeff.yaks.app/style.css'))[0],
    'GET /recipes/style.css ',
  )
})

test('a warm start is answered by the wrapper, and the app is asked nothing', async () => {
  let dir = Deno.makeTempDirSync({ prefix: 'yak-shim-' })
  try {
    Deno.writeTextFileSync(`${dir}/entry.js`, shim(WORKER))
    Deno.writeTextFileSync(
      `${dir}/worker.js`,
      `export let asked = []
      export default { fetch(req) { asked.push(req.url); return new Response('the app') } }`,
    )
    let { default: entry } = await import(`file://${dir}/entry.js`)
    let { asked } = await import(`file://${dir}/worker.js`)
    let at = 'https://jeff.yaks.app/mail/'
    let warm = await entry.fetch(
      new Request(at, { method: 'HEAD', headers: { [WARMING]: '1' } }),
      {},
      {},
    )
    assertEquals([warm.status, asked], [204, []])
    let page = await entry.fetch(new Request(at), {}, {})
    assertEquals([await page.text(), asked], ['the app', [at]])
  } finally {
    Deno.removeSync(dir, { recursive: true })
  }
})

test('a vpc_services name is a door to the kernel as the app, never a binding', async () => {
  let dir = Deno.makeTempDirSync({ prefix: 'yak-shim-' })
  try {
    Deno.writeTextFileSync(`${dir}/entry.js`, shim(WORKER, ['BOX']))
    Deno.writeTextFileSync(
      `${dir}/worker.js`,
      `export default {
        async fetch(req, env) {
          await env.BOX.fetch('http://localhost/mail/inbound?to=a', {
            method: 'POST',
            body: 'a letter',
          })
          await env.BOX.fetch(new Request('http://x/hooks/y'))
          return new Response('ok')
        },
      }`,
    )
    let { default: entry } = await import(`file://${dir}/entry.js`)
    let asked: Request[] = []
    let env = {
      KERNEL: {
        fetch: (r: Request) => {
          asked.push(r)
          return Promise.resolve(new Response('reached'))
        },
      },
    }
    await entry.fetch(
      new Request('https://jeff.yaks.app/mail/', {
        headers: {
          'x-yak-grant': 'the-grant',
          'x-yak-app-grant': 'the-app-grant',
          'x-yak-app': 'mail',
        },
      }),
      env,
      {},
      env.KERNEL.fetch,
    )
    assertEquals(asked.map((r) => r.url), [
      'https://jeff.yaks.app/mail/api/tunneled/mail/inbound?to=a',
      'https://jeff.yaks.app/mail/api/tunneled/hooks/y',
    ])
    assertEquals(asked[0].method, 'POST')
    assertEquals(await asked[0].text(), 'a letter')
    assertEquals(
      asked.map((r) => r.headers.get('x-yak-grant')),
      ['the-app-grant', 'the-app-grant'],
    )
  } finally {
    Deno.removeSync(dir, { recursive: true })
  }
})

test('an ai binding is the app asking ./api/ai/run, and a refusal throws its sentence', async () => {
  let dir = Deno.makeTempDirSync({ prefix: 'yak-shim-' })
  try {
    Deno.writeTextFileSync(`${dir}/entry.js`, shim(WORKER, [], 'AI'))
    Deno.writeTextFileSync(
      `${dir}/worker.js`,
      `export default {
        async fetch(req, env) {
          let said = await env.AI.run('typesafe/jev', { prompt: 'hi' }, {
            extraHeaders: { 'x-session-affinity': 'worker-chat' },
          })
          let no = await env.AI.run('typesafe/jev', {}).catch((e) => e)
          let spoken = await env.AI.run('@cf/deepgram/aura-2-en', { text: 'hi' })
          let bytes = new Uint8Array(await new Response(spoken).arrayBuffer())
          return Response.json([said, no.message, no.code, [...bytes]])
        },
      }`,
    )
    let { default: entry } = await import(`file://${dir}/entry.js`)
    let asked: Request[] = []
    let answers = [
      Response.json({ response: 'hello' }),
      Response.json(
        { error: { code: 'limit', message: 'the allowance is spent' } },
        { status: 429 },
      ),
      new Response(Uint8Array.of(0x49, 0x44, 0x33), {
        headers: { 'content-type': 'audio/mpeg' },
      }),
    ]
    let env = {
      KERNEL: {
        fetch: (r: Request) => {
          asked.push(r)
          return Promise.resolve(answers.shift()!)
        },
      },
    }
    let res = await entry.fetch(
      new Request('https://jeff.yaks.app/vale/', {
        headers: {
          'x-yak-grant': 'the-grant',
          'x-yak-app-grant': 'the-app-grant',
          'x-yak-app': 'vale',
        },
      }),
      env,
      {},
      env.KERNEL.fetch,
    )
    assertEquals(await res.json(), [
      { response: 'hello' },
      'the allowance is spent',
      'limit',
      [0x49, 0x44, 0x33],
    ])
    assertEquals(asked[0].url, 'https://jeff.yaks.app/vale/api/ai/run')
    assertEquals(asked[0].method, 'POST')
    assertEquals(asked[0].headers.get('x-session-affinity'), 'worker-chat')
    assertEquals(await asked[0].json(), {
      model: 'typesafe/jev',
      input: { prompt: 'hi' },
    })
    // Asked as the app, whoever is looking.
    assertEquals(asked[0].headers.get('x-yak-grant'), 'the-app-grant')
  } finally {
    Deno.removeSync(dir, { recursive: true })
  }
})

// ── The Workers API side, against the exchange the docs record ─────────────
//
// The upload and the three secret doors are HTTP against api.cloudflare.com,
// so `fetch` is the seam: each test stands in for the API and asserts the
// request the platform makes — the endpoint, the multipart shape, and, for a
// secret, that the value goes out once and comes back never. Answers are the
// documented envelope
// (https://developers.cloudflare.com/api/resources/workers_for_platforms/subresources/dispatch/subresources/namespaces/subresources/scripts/methods/update/).

let api = { CF_ACCOUNT: 'acct', CF_WORKERS_TOKEN: 'a-token' } as Env

type Call = { method: string; url: string; auth: string; body: unknown }

// Cloudflare's own reply, and the calls the platform made to get it.
let recorded = async (
  reply: (r: Request) => Response,
  run: () => Promise<unknown>,
) => {
  let calls: Call[] = []
  let was = globalThis.fetch
  globalThis.fetch = (async (input: string | Request, init?: RequestInit) => {
    let r = new Request(input as string, init)
    let type = r.headers.get('content-type') ?? ''
    calls.push({
      method: r.method,
      url: r.url,
      auth: r.headers.get('authorization') ?? '',
      // Fetch receives the FormData itself; decoding a synthetic wire copy
      // adds a second multipart implementation to this account API fixture.
      body: type.startsWith('multipart/') && init?.body instanceof FormData
        ? init.body
        : await r.text(),
    })
    return reply(r)
  }) as typeof fetch
  try {
    return { out: await run(), calls }
  } finally {
    globalThis.fetch = was
  }
}

let ok = (result: unknown) =>
  Response.json({ success: true, errors: [], messages: [], result })

let AT = 'https://api.cloudflare.com/client/v4/accounts/acct/workers/dispatch' +
  '/namespaces/yak-apps/scripts'

let source = (text: string) => new TextEncoder().encode(text)

test('an upload sends the shim and app without a kernel binding', async () => {
  let { calls } = await recorded(
    () => ok({ startup_time_ms: 3, id: 'jeff_recipes' }),
    () =>
      upload(api, 'jeff/recipes', [
        {
          name: 'worker.js',
          bytes: source('export default { fetch: () => {} }'),
        },
      ]),
  )
  assertEquals(calls.length, 2)
  assertEquals(calls[1].method, 'PUT')
  assertEquals(calls[1].url, `${AT}/jeff_recipes`)
  assertEquals(calls[1].auth, 'Bearer a-token')
  let form = calls[1].body as FormData
  let meta = JSON.parse(await (form.get('metadata') as File).text())
  // The entry is ours, and the app's own module rides beside it.
  assertEquals(meta.main_module, '__yak_entry.js')
  assertEquals(await (form.get('__yak_entry.js') as File).text(), SHIM)
  assertEquals(
    await (form.get('worker.js') as File).text(),
    'export default { fetch: () => {} }',
  )
  assertEquals(meta.bindings, [])
  // A deploy replaces the binding list whole, so this is what carries what
  // the app's connections bound across one (connections.ts `rebind`).
  assertEquals(meta.keep_bindings, ['secret_text'])
  // A call can only lower its script's limit, so the script allows a
  // command's CPU and each call names its own.
  assertEquals(meta.limits, { cpu_ms: 5_000, subrequests: 50 })
})

test('a secret goes out once and is never answered back', async () => {
  let { out, calls } = await recorded(
    () => ok({ name: 'WEATHER_KEY', type: 'secret_text' }),
    () => setSecret(api, 'jeff/recipes', 'WEATHER_KEY', 'the-key-itself'),
  )
  assertEquals(calls[0].url, `${AT}/jeff_recipes/secrets`)
  assertEquals(calls[0].method, 'PUT')
  assertEquals(JSON.parse(calls[0].body as string), {
    name: 'WEATHER_KEY',
    text: 'the-key-itself',
    type: 'secret_text',
  })
  // What the platform hands its caller carries no value, which is the shape
  // a tool answers from.
  assert(!JSON.stringify(out).includes('the-key-itself'))
})

test('a list is names, whatever the API sends', async () => {
  // Cloudflare's list is documented as name and type; its schema would allow
  // a value, so the platform reads the name off and drops the rest.
  let { out } = await recorded(
    () =>
      ok([
        { name: 'WEATHER_KEY', type: 'secret_text', text: 'leaked?' },
        { name: 'STRIPE', type: 'secret_text' },
      ]),
    () => secrets(api, 'jeff/recipes'),
  )
  assertEquals(out, ['WEATHER_KEY', 'STRIPE'])
  assert(!JSON.stringify(out).includes('leaked?'))
})

test('no script yet is nowhere to bind, and a removal names one', async () => {
  let { out } = await recorded(
    () => new Response('nope', { status: 404 }),
    () => secrets(api, 'jeff/recipes'),
  )
  assertEquals(out, null)
  let { calls } = await recorded(
    () => ok(null),
    () => dropSecret(api, 'jeff/recipes', 'WEATHER_KEY'),
  )
  assertEquals(calls[0].method, 'DELETE')
  assertEquals(calls[0].url, `${AT}/jeff_recipes/secrets/WEATHER_KEY`)
})

// Cloudflare refusing the upload with `message`: the error upload throws.
let refusedWith = (message: string) =>
  recorded(
    (req) =>
      req.method == 'GET'
        ? new Response(null, { status: 404 })
        : Response.json({
          success: false,
          errors: [{ code: 10021, message }],
          result: null,
        }, { status: 400 }),
    () =>
      upload(api, 'jeff/recipes', [
        { name: 'worker.js', bytes: source('export default {') },
        { name: 'lib/util.js', bytes: source('export let x = 1') },
      ]).then(() => null, (e) => e),
  ).then(({ out }) => out as Error)

// Each refusal, by what its first line names: the app's own file is the
// agent's to fix (a CallError), the wrapper or no module at all is ours.
let theirs = [
  'Uncaught SyntaxError: missing ) after argument list\n  at worker.js:117:27\n',
  'Uncaught SyntaxError: Unexpected end of input\n  at lib/util.js:2\n',
  'Uncaught TypeError: x is not a function\n  at f (lib/util.js:3:9)\n  at worker.js:1:8',
  'Uncaught Error: No such module "lib/gone.js".\n  imported from "worker.js"',
  "Uncaught SyntaxError: The requested module './worker.js' does not provide an export named 'default'\n  at __yak_entry.js:1:7\n",
  "Uncaught SyntaxError: The requested module './util.js' does not provide an export named 'y'\n  at lib/util.js:1:9",
]
let ours = [
  'Uncaught SyntaxError: Unexpected token\n  at __yak_entry.js:4:1',
  'Uncaught Error: No such module "worker.js".\n  imported from "__yak_entry.js"',
  "Uncaught SyntaxError: The requested module './gone.js' does not provide an export named 'default'\n  at __yak_entry.js:1:7",
  'Uncaught SyntaxError',
  'Invalid binding',
]
for (let message of theirs) {
  let line = message.split('\n')[0]
  test(`the app's own code failing to load is the agent's to fix: ${line}`, async () => {
    let e = await refusedWith(message)
    assert(e instanceof CallError, message)
    assertEquals(e.code, 'app')
    assert(e.message.startsWith("the app's own code failed to load: "))
    assert(e.message.includes(line), e.message)
  })
}
for (let message of ours) {
  let line = message.split('\n')[0]
  test(`a load failure in the wrapper, or naming no module, is ours: ${line}`, async () => {
    let e = await refusedWith(message)
    assert(!(e instanceof CallError), message)
    assert(e.message.includes(line), e.message)
  })
}

// ── A worker of more than one file, wasm included (T-34263) ────────────────
//
// An app's worker used to be exactly one string: `worker.js` read out of the
// bucket and sent as the only module beside the shim. A worker compiled from
// another language is not one file — it is a `.wasm` and the `.js` that
// instantiates it — so the wasm was never uploaded, the script did not link,
// and a deploy answered Cloudflare's `No such module`.

let fixture = (name: string) =>
  Deno.readFileSync(new URL(`./fixtures/${name}`, import.meta.url))

let WASM = fixture('add.wasm')
let APP = fixture('worker.js')

// The app's files, as `carried` reads them: what a worker imports, and what
// only its pages use.
let filesOf =
  (files: Record<string, Uint8Array<ArrayBuffer>>) => (path: string) =>
    Promise.resolve(files[path] ?? null)

test('a module is typed by what it IS, not by what a file is served as', () => {
  // The serving mime and the module type are different questions: `.js` is
  // served as text/javascript and uploaded as an ES module, and anything the
  // runtime has no module kind for arrives as bytes.
  assertEquals(moduleType('worker.js'), 'application/javascript+module')
  assertEquals(moduleType('lib/thing.mjs'), 'application/javascript+module')
  assertEquals(moduleType('add.wasm'), 'application/wasm')
  assertEquals(moduleType('rows.txt'), 'text/plain')
  assertEquals(moduleType('table.bin'), 'application/octet-stream')
})

test('the script carries worker.js and everything it imports', async () => {
  let got = await carried(filesOf({
    'worker.js': APP,
    'add.wasm': WASM,
    // The page's own script, which no worker imports: it is the app's, not
    // the script's, and uploading it would put a page's code in the worker.
    'app.js': source('export let go = () => {}'),
    'index.html': source('<h1>hi</h1>'),
  }))
  assertEquals(got.map((m) => m.name), ['worker.js', 'add.wasm'])
  assertEquals(got[1].bytes, WASM)
})

test('the walk follows a chain, survives a cycle, and stays inside the app', async () => {
  let got = await carried(filesOf({
    'worker.js': source(
      `import './lib/a.js'\nimport gone from './nowhere.js'\n` +
        `import w from '../add.wasm'\n`,
    ),
    'lib/a.js': source(`export * from './b.js'`),
    // Names its own importer: the walk must not follow it back round.
    'lib/b.js': source(`import '../worker.js'\nimport d from './data.bin'`),
    'lib/data.bin': new Uint8Array([1, 2, 3]),
    // `../` from the top pops nothing, so this is the file the specifier
    // above names — no specifier can reach outside the app.
    'add.wasm': WASM,
  }))
  assertEquals(got.map((m) => m.name), [
    'worker.js',
    'lib/a.js',
    'lib/b.js',
    'lib/data.bin',
    'add.wasm',
  ])
})

test('a wasm module goes up as a module part of its own type', async () => {
  let { calls } = await recorded(
    () => ok({ startup_time_ms: 5, id: 'jeff_adder' }),
    async () =>
      upload(
        api,
        'jeff/adder',
        await carried(filesOf({ 'worker.js': APP, 'add.wasm': WASM })),
      ),
  )
  let form = calls.at(-1)!.body as FormData
  let meta = JSON.parse(await (form.get('metadata') as File).text())
  assertEquals(meta.main_module, '__yak_entry.js')
  // Every part named by the module name that imports it, and typed by what
  // the runtime must do with it: link the two ES modules, compile the wasm.
  let part = (name: string) => form.get(name) as File
  assertEquals(part('__yak_entry.js').type, 'application/javascript+module')
  assertEquals(part('worker.js').type, 'application/javascript+module')
  assertEquals(part('add.wasm').type, 'application/wasm')
  // And the wasm's bytes are the file's, unchanged — a module the upload
  // decoded as text would arrive as mojibake and fail to compile.
  assertEquals(
    new Uint8Array(await part('add.wasm').arrayBuffer()),
    WASM,
  )
  assertEquals(await part('worker.js').text(), new TextDecoder().decode(APP))
})

let anonymousPolicyGrant = await granting(SECRET, 'jeff/recipes', {
  person: null,
  role: null,
})
let personPolicyGrant = await granting(SECRET, 'jeff/recipes', {
  person: 'ada',
  role: 'viewer',
}, 7)
test('a current mode still governs anonymous grants while person standing needs its epoch', async () => {
  let request = (token: string) =>
    new Request('https://jeff.yaks.app/recipes/api/query', {
      headers: { 'x-yak-grant': token },
    })
  assertEquals(
    (await granted(request(anonymousPolicyGrant), SECRET, 'jeff/recipes', 8))
      ?.role,
    null,
  )
  assertEquals(
    await granted(request(personPolicyGrant), SECRET, 'jeff/recipes', 8),
    null,
  )
  assertEquals(
    (await granted(request(personPolicyGrant), SECRET, 'jeff/recipes', 7))
      ?.role,
    'viewer',
  )
})

test('worker recovery instruments refresh from directory claims and replace client or stale facts', async () => {
  let m = mirror(), env = envOf(m.get), claimed = [who.via]
  env.STORE = {
    idFromName: (name) => name,
    get: () => ({
      fetch: (req: Request) => {
        assert(
          new URL(req.url).searchParams.get('q')?.includes('.browser.by=p1'),
        )
        return Promise.resolve(Response.json(claimed.map((eid) => ({
          entity: { eid },
          browser: { by: who.person },
        }))))
      },
    }),
  }
  let spoof = visit('/hello', { 'x-yak-browsers': 'forged' })
  await ran(env, space, app, spoof, { ...who, browsers: ['stale'] })
  assertEquals(m.seen().headers.get('x-yak-browsers'), who.via)
  claimed = []
  await ran(env, space, app, spoof, { ...who, browsers: [who.via] })
  assertEquals(m.seen().headers.get('x-yak-browsers'), '')
  await ran(env, space, app, spoof, {
    ...nobody,
    via: who.via,
    browsers: ['forged'],
  })
  assertEquals(m.seen().headers.get('x-yak-browsers'), null)
})

test('the worker is told how long the kernel still waits for it', async () => {
  let m = mirror()
  let env = { ...envOf(m.get), CLOCK: clock() } as Env
  await ran(env, space, app, visit('/hello', { 'x-yak-time-left': '1' }), who)
  assertEquals(m.seen().headers.get('x-yak-time-left'), '10000')
})

test("the app's calls back into the kernel carry what is left of its wait", async () => {
  let dir = Deno.makeTempDirSync({ prefix: 'yak-shim-' })
  try {
    Deno.writeTextFileSync(`${dir}/entry.js`, shim(WORKER))
    Deno.writeTextFileSync(
      `${dir}/worker.js`,
      `export default {
        async fetch(req, env) {
          await env.FILES.fetch('/a.png')
          await env.STORE.fetch('query?q=.doc')
          return new Response(req.headers.get('x-yak-time-left') ?? 'unsaid')
        },
      }`,
    )
    let { default: entry } = await import(`file://${dir}/entry.js`)
    let asked: Request[] = []
    let send = (r: Request) => {
      asked.push(r)
      return Promise.resolve(new Response('ok'))
    }
    let at = 'https://jeff.yaks.app/recipes/'
    let res = await entry.fetch(
      new Request(at, { headers: { 'x-yak-time-left': '9000' } }),
      {},
      {},
      send,
    )
    assertEquals(await res.text(), 'unsaid')
    let left = asked.map((r) => Number(r.headers.get('x-yak-time-left')))
    assertEquals(left.length, 2)
    assert(left.every((ms) => ms > 8000 && ms <= 9000), String(left))
    asked = []
    await entry.fetch(new Request(at), {}, {}, send)
    assertEquals(asked.map((r) => r.headers.has('x-yak-time-left')), [
      false,
      false,
    ])
  } finally {
    Deno.removeSync(dir, { recursive: true })
  }
})
