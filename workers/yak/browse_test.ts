// The browse door (browse.ts): a page of ours opened in the browser signed in
// as its caller, for the platform's test accounts alone.
import { cleanup, clock, equal, match, test } from '@yaks/testing'
import {
  allowed,
  answer,
  BROWSE_MOST,
  type BrowseFrame,
  type BrowseVisit,
  type Browsing,
  type PageRequest,
  type Visit,
} from '@yaks/browser/visit'
import { MOCKUP_ORIGIN } from '@yaks/browser/mockup'
import {
  BROWSE_ID,
  codeKey,
  frames,
  packet,
  PROGRESS,
  readAsk,
  streamed,
  WIRE,
} from '@yaks/browser/visit-wire'
import { actions } from '@yaks/browser/testing'
import { fetch as visitDoor } from './browse.ts'
import { bearerFor, fresh, type Kernel, owned, signIn } from './probe.ts'
import { vaulted } from './testing.ts'
import { fetch as directoryDoor } from './directory.ts'
import type { Env } from './env.ts'
import { HOST_COOKIE } from '@yaks/platform/cookie'
import { COOKIE, cookieValue } from '@yaks/platform/cookie'
import { ADMIN } from '@yaks/platform/bots'
import { short } from '@yaks/id'
import { adminConnectionsPath, managePath } from '@yaks/platform/routes'
import { parseHTML } from 'linkedom'
import { type Comp, mint } from '@yaks/graph'
import { line } from '@yaks/query'

let time = clock()
let visits: Visit[] = []
let uploads: string[] = []
let posted: BrowseVisit[] = []
let openedFiles: [string, Parameters<PageRequest['respond']>[0] | 'network'][] =
  []
let did: string[] = []
let controls = actions((line) => did.push(line))
let browsing: Browsing = {
  acquire: () => Promise.resolve('session'),
  connect: () =>
    Promise.resolve({
      newPage: () => {
        let routes: ((asked: PageRequest) => void)[] = []
        let loaded: (() => void) | undefined
        return Promise.resolve({
          ...controls,
          waitForSelector: async (selector, options) => {
            if (selector == '[data-not-now]') {
              await time.advance(options.timeout)
              throw new Error(
                `Waiting for selector \`${selector}\` failed: Waiting failed: ${options.timeout}ms exceeded`,
              )
            }
            let el = await controls.waitForSelector(selector, options)
            return el && selector == '#stalled'
              ? { ...el, tap: () => time.advance(BROWSE_MOST) }
              : el
          },
          on: (event, hear) => {
            if (event == 'request') {
              routes.push(hear as (asked: PageRequest) => void)
            }
            if (event == 'domcontentloaded') {
              loaded = () => hear(undefined as never)
            }
          },
          setViewport: () => Promise.resolve(),
          emulateMediaFeatures: () => Promise.resolve(),
          setCookie: () => Promise.resolve(),
          goto: async (url) => {
            if (new URL(url).searchParams.has('slow')) await time.advance(3_000)
            if (new URL(url).origin == MOCKUP_ORIGIN) {
              for (
                let path of [
                  url,
                  '../theme.css?v=5',
                  './app.mjs',
                  '/img/hero%20%C3%A9.webp',
                  '/missing.css',
                  'https://cdn.example.com/icon.svg',
                ]
              ) {
                let address = new URL(path, url).href
                let request = {
                  url: () => address,
                  isNavigationRequest: () => path == url,
                  frame: controls.mainFrame,
                  respond: (answer: Parameters<PageRequest['respond']>[0]) => {
                    openedFiles.push([path, answer])
                    return Promise.resolve()
                  },
                  continue: () => {
                    openedFiles.push([path, 'network'])
                    return Promise.resolve()
                  },
                }
                for (let route of routes) route(request)
              }
            }
            loaded?.()
            return { status: () => 200 }
          },
          createCDPSession: () =>
            Promise.resolve({
              on: () => {},
              send: (method: string) =>
                Promise.resolve(
                  method == 'Page.getFrameTree'
                    ? { frameTree: { frame: { id: 'main' } } }
                    : method == 'Page.createIsolatedWorld'
                    ? { executionContextId: 1 }
                    : { result: { value: { violations: [], incomplete: [] } } },
                ),
            }),
          screenshot: () => Promise.resolve('png'),
        })
      },
    }),
  release: () => Promise.resolve(),
  axe: { source: '', version: 'test' },
}
let slow = answer(browsing, time)
let bindings: Env
let k: Kernel = await fresh({
  ERRORS: { send: () => Promise.resolve() },
  ...vaulted(),
}, (env) => {
  bindings = env
  env.BROWSER = {
    fetch: async (req: Request) => {
      if (req.headers.get('content-type') == WIRE) {
        let file = await readAsk<BrowseVisit>(req.clone().body)
        posted.push(file.head)
        uploads.push(await new Response(file.body).text())
        return answer(browsing, clock())(req)
      }
      let visit: Visit = await req.clone().json()
      visits.push(visit)
      if (new URL(visit.url).searchParams.has('slow')) return slow(req)
      let elapsed = clock()
      let rendered = answer(browsing, elapsed)(req)
      await elapsed.advance(visit.view?.wait ?? 0)
      return rendered
    },
  } as unknown as typeof env.BROWSER
})
cleanup(() => k.stop())

// The kernel's first sign-in owns the platform's space.
let owner = k.owner
let checks = await signIn(
  k,
  `checks${crypto.randomUUID().slice(0, 6)}@bot.yak.sh`,
)
let stranger = await signIn(k)

let browse = (
  body: unknown,
  headers: Record<string, string>,
  path = '/api/browse',
) =>
  k.at(k.host, path, {
    method: 'POST',
    headers: { origin: `https://${k.host}`, ...headers },
    body: JSON.stringify(body),
  })
let manage = { url: `https://${k.host}/manage`, steps: [{ tap: 'textarea' }] }

let reportedBrowse = async (
  steps: Visit['steps'],
  url = `${manage.url}?slow`,
) => {
  let from = k.reported.length
  let r = await browse({ url, view: { wait: 0 }, steps }, {
    cookie: checks.cookie,
  })
  await k.flushReports()
  return {
    status: r.status,
    body: await r.json(),
    reports: k.reported.slice(from),
  }
}

test('a test account opens a page of ours signed in as itself, on a phone unless it names a window', async () => {
  let r = await browse(manage, { cookie: checks.cookie })
  equal(r.status, 200)
  equal((await r.json()).image, 'png')
  let visit = visits.at(-1)!
  let token = cookieValue(checks.cookie) ?? undefined
  equal(visit.url, `https://${k.host}/manage?utm_source=agent-check`)
  equal(visit.view, { width: 390, height: 844, wait: 1000, touch: true })
  equal(
    visit.cookies!.map((c) => [c.name, c.value, c.domain ?? c.url]),
    [
      [COOKIE, token, `.${k.host}`],
      [HOST_COOKIE, token, `https://${k.host}/`],
    ],
  )
  equal(did.slice(-2), ['find textarea', 'tap textarea'])
  // A check looks at the page; axe-core's audit is app_preview's.
  equal(visit.audit, false)
})

test("every page a visit opens names the fleet's checks as its source, unless it names its own", async () => {
  let opened = async (url: string, open: string) => {
    await browse({ url, steps: [{ open }] }, { cookie: checks.cookie })
    let visit = visits.at(-1)!
    return [visit.url, (visit.steps![0] as { open: string }).open]
  }
  let at = `https://${k.host}`
  equal(await opened(`${at}/manage?utm_source=meta`, '/pricing?tab=2'), [
    `${at}/manage?utm_source=meta`,
    `${at}/pricing?tab=2&utm_source=agent-check`,
  ])
})

test('a test account opens a page as a stranger, holding no cookie', async () => {
  let r = await browse({ ...manage, signedOut: true }, {
    cookie: checks.cookie,
  })
  equal(r.status, 200)
  equal(visits.at(-1)!.cookies, [])
})

test('browse can authorize a test account from a current copy during a directory stall', async () => {
  let time = clock()
  let answers = new Map<string, { revision: number; body: string }>()
  let stalled = false
  let entered = Promise.withResolvers<void>()
  let env: Env = {
    ...bindings,
    CLOCK: time,
    DIRECTORY: {
      fetch: async (req: Request) => {
        if (stalled) {
          entered.resolve()
          return await new Promise<Response>(() => {})
        }
        return await directoryDoor(req, bindings)
      },
    },
    SERVING_COPY: {
      idFromName: (name) => name,
      get: () => ({
        read: (key) => Promise.resolve(answers.get(key) ?? null),
        valid: (revision) =>
          Promise.resolve(
            [...answers.values()].some((answer) => answer.revision == revision),
          ),
        publish: (revision, key, body) => {
          answers.set(key, { revision, body })
          return Promise.resolve(true)
        },
        begin: () => Promise.resolve(0),
        finish: () => Promise.resolve(true),
        put: () => Promise.resolve(false),
        get: () => Promise.resolve(null),
      }),
    },
  }
  let open = () =>
    visitDoor(
      new Request(`https://${k.host}/api/browse`, {
        method: 'POST',
        headers: { cookie: checks.cookie },
        body: JSON.stringify(manage),
      }),
      env,
    )
  let warm = await open()
  equal(warm.status, 200)
  await warm.body?.cancel()
  stalled = true
  let recovered = open()
  await entered.promise
  await time.advance(1_000)
  await time.advance(1_000)
  await time.advance(15_000)
  let r = await recovered
  match(await r.json(), { image: 'png' })
  equal(r.status, 200)

  answers.clear()
  entered = Promise.withResolvers<void>()
  let unavailable = open()
  await entered.promise
  await time.advance(15_001)
  let failed = await unavailable
  equal(failed.status, 504)
  match(await failed.json(), {
    error: {
      code: 'browser_timeout',
      message:
        'Checking whether the browser session is still valid timed out after 15 seconds',
    },
  })
})

test('a page brought as a checkout renders it goes to the browser as its document, within bounds', async () => {
  let shown = await browse({ ...manage, html: '<p>draft</p>' }, {
    cookie: checks.cookie,
  })
  equal(shown.status, 200)
  equal(visits.at(-1)!.html, '<p>draft</p>')
  let huge = await browse({ ...manage, html: 'x'.repeat(4_000_001) }, {
    cookie: checks.cookie,
  })
  equal(huge.status, 413)
})

test('a checkout document and the screenshots stream through the kernel', async () => {
  let html = '<b>Draft 🌐</b>'
  let bytes = new TextEncoder().encode(html)
  let r = await k.at(k.host, '/api/browse', {
    method: 'POST',
    headers: {
      origin: `https://${k.host}`,
      cookie: checks.cookie,
      accept: WIRE,
      'content-type': WIRE,
    },
    body: packet({
      head: { ...manage, view: { wait: 0 }, steps: [{ shot: 'before' }] },
      size: bytes.length,
      body: streamed((async function* () {
        yield bytes.subarray(0, 10)
        yield bytes.subarray(10)
      })()),
    }),
  })
  equal(r.status, 200)
  equal(r.headers.get('content-type'), WIRE)
  let seen: unknown[] = []
  for await (let { head, body } of frames<BrowseFrame>(r.body)) {
    if (head.kind == 'shot') {
      seen.push([
        head.name,
        new Uint8Array(await new Response(body).arrayBuffer()),
      ])
    } else if (head.kind == 'result') {
      match(head.result, { status: 200, errors: [] })
      seen.push(head.kind)
    } else seen.push(head.kind)
  }
  let png = Uint8Array.fromBase64('png')
  equal(seen, ['reset', ['before', png], ['end', png], 'result'])
  equal(uploads.at(-1), html)
  equal(did.includes('intercept true'), true)
})

test('a reply whose stream the caller lost is kept for that caller, who asks for it again by its id', async () => {
  let id = crypto.randomUUID()
  let asking = (cookie: string, browse_id = id) =>
    k.at(k.host, '/api/browse', {
      headers: {
        origin: `https://${k.host}`,
        cookie,
        accept: WIRE,
        [BROWSE_ID]: browse_id,
      },
    })
  let notYet = await asking(checks.cookie)
  equal(notYet.status, 404)
  await notYet.body?.cancel()
  let r = await browse(
    { ...manage, view: { wait: 0 }, steps: [{ shot: 'before' }] },
    { cookie: checks.cookie, accept: WIRE, [BROWSE_ID]: id },
  )
  let reader = r.body!.getReader()
  await reader.read()
  await reader.cancel()
  await k.settled()
  let kinds = async (body: ReadableStream<Uint8Array> | null) => {
    let seen: string[] = []
    for await (let { head, body: file } of frames<BrowseFrame>(body)) {
      if (file) await new Response(file).arrayBuffer()
      seen.push(head.kind == 'shot' ? head.name : head.kind)
    }
    return seen
  }
  let kept = await asking(checks.cookie)
  equal(kept.headers.get('content-type'), WIRE)
  equal(await kinds(kept.body), ['reset', 'before', 'end', 'result'])
  for (
    let [cookie, other, status] of [
      [checks.cookie, crypto.randomUUID(), 404],
      [stranger.cookie, id, 403],
    ] as const
  ) {
    let refused = await asking(cookie, other)
    equal(refused.status, status)
    await refused.body?.cancel()
  }
  let unnamed = await k.at(k.host, '/api/browse', {
    headers: { origin: `https://${k.host}`, cookie: checks.cookie },
  })
  equal(unnamed.status, 405)
  await unnamed.body?.cancel()
})

test('a directory visit serves the page and its assets without account cookies', async () => {
  let contents = [
    ['/pages/index.html', new TextEncoder().encode('<h1>Mockup</h1>')],
    ['/theme.css', new TextEncoder().encode('h1 { color: red }')],
    ['/img/hero é.webp', new Uint8Array([0, 255, 12, 99])],
    ['/pages/app.mjs', new Uint8Array()],
  ] as const
  let size = contents.reduce((n, [, bytes]) => n + bytes.length, 0)
  let url = MOCKUP_ORIGIN + '/pages/'
  let r = await k.at(k.host, '/api/browse', {
    method: 'POST',
    headers: {
      origin: `https://${k.host}`,
      cookie: checks.cookie,
      accept: WIRE,
      'content-type': WIRE,
    },
    body: packet({
      head: {
        url,
        view: { wait: 0 },
        mockup: contents.map(([path, bytes]) => ({ path, size: bytes.length })),
      },
      size,
      body: streamed((async function* () {
        for (let [, bytes] of contents) yield bytes
      })()),
    }),
  })
  equal(r.status, 200)
  for await (let { head, body } of frames<BrowseFrame>(r.body)) {
    if (body) await new Response(body).arrayBuffer()
    if (head.kind == 'result') match(head.result, { status: 200, errors: [] })
  }
  equal(posted.at(-1)!.cookies, [])
  equal(openedFiles, [
    [url, {
      status: 200,
      contentType: 'text/html; charset=utf-8',
      body: contents[0][1],
    }],
    ['../theme.css?v=5', {
      status: 200,
      contentType: 'text/css; charset=utf-8',
      body: contents[1][1],
    }],
    ['./app.mjs', {
      status: 200,
      contentType: 'text/javascript; charset=utf-8',
      body: contents[3][1],
    }],
    ['/img/hero%20%C3%A9.webp', {
      status: 200,
      contentType: 'image/webp',
      body: contents[2][1],
    }],
    ['/missing.css', {
      status: 404,
      contentType: 'text/plain',
      body: 'File not found',
    }],
    ['https://cdn.example.com/icon.svg', 'network'],
  ])
})

test('a person never lends their sign-in to the browser, not even the platform owner', async () => {
  let r = await browse(manage, { cookie: owner.cookie })
  equal(r.status, 403)
})

test('a window named is the one opened', async () => {
  let r = await browse(
    { ...manage, view: { width: 1280, height: 800, touch: false } },
    { cookie: checks.cookie },
  )
  equal(r.status, 200)
  equal(visits.at(-1)!.view, {
    width: 1280,
    height: 800,
    wait: 1000,
    touch: false,
  })
})

test('the admin bot visits the directory without giving the browser an account session', async () => {
  let bot = await signIn(k, ADMIN)
  let page = '/admin/invites'
  let asked = { url: `https://${k.host}${page}` }
  let headers = { authorization: `Bearer ${await bearerFor(k, bot.cookie)}` }
  let door = '/api/browse/admin'
  equal((await browse(asked, { cookie: checks.cookie }, door)).status, 403)
  equal((await browse(asked, { cookie: owner.cookie }, door)).status, 403)
  equal((await browse(manage, headers, door)).status, 403)
  equal((await browse(asked, headers, door)).status, 200)
  let [cookie] = visits.at(-1)!.cookies!
  equal(visits.at(-1)!.cookies!.length, 1)
  match(cookie, { path: '/admin', secure: true, httpOnly: true })
  equal(cookie.domain, undefined)
  let visit = { cookie: `${cookie.name}=${cookie.value}` }
  let from = k.reported.length
  equal((await k.at(k.host, page, { headers: visit })).status, 200)
  await k.flushReports()
  equal(k.reported.slice(from), [])
  let account = await k.at(k.host, '/manage', {
    headers: { cookie: `${HOST_COOKIE}=${cookie.value}` },
    redirect: 'manual',
  })
  equal(account.status, 303)
  equal(new URL(account.headers.get('location')!, asked.url).pathname, '/login')
})

test('the admin bot can inspect a space owner’s Connections page with read-only controls', async () => {
  let space = 'browse-connections'
  await owned(k, stranger.person, space)
  let path = adminConnectionsPath(space, stranger.person)
  let bot = await signIn(k, ADMIN)
  let headers = { authorization: `Bearer ${await bearerFor(k, bot.cookie)}` }
  equal(
    (await browse(
      { url: `https://${k.host}${path}` },
      headers,
      '/api/browse/admin',
    )).status,
    200,
  )
  let [cookie] = visits.at(-1)!.cookies!
  let visit = { cookie: `${cookie.name}=${cookie.value}` }
  let open = (to: string, headers: Record<string, string>, method = 'GET') =>
    k.at(k.host, to, { headers, method, redirect: 'manual' })
  let page = await open(path, visit)
  equal(page.status, 200)
  let shortPage = await open(
    adminConnectionsPath(space, short(stranger.person)),
    visit,
  )
  equal(shortPage.status, 200)
  equal(
    (await open(adminConnectionsPath(space, short(owner.person)), visit))
      .status,
    404,
  )
  equal(page.headers.get('cache-control'), 'private, no-store')
  equal(page.headers.get('set-cookie'), null)
  let { document: root } = parseHTML(await page.text())
  equal(!!root.querySelector('[data-connections-view]'), false)
  equal(
    root.querySelector('form[role="search"] input[name="person"]')
      ?.getAttribute('value'),
    stranger.person,
  )
  let link = root.querySelector('#find a[href*="detail="]')!.getAttribute(
    'href',
  )!
  let catalog = await open(link, headers)
  equal(catalog.status, 200)
  let { document: dialog } = parseHTML(await catalog.text())
  equal(!!dialog.querySelector('dialog[open]'), true)
  equal(dialog.querySelectorAll('form[method="post"]:not([inert])').length, 0)
  equal((await open(path, { cookie: stranger.cookie })).status, 404)
  equal(
    (await open(adminConnectionsPath(space, owner.person), visit)).status,
    404,
  )
  equal((await open(path, visit, 'POST')).status, 302)
  equal((await open(path, headers, 'POST')).status, 302)
  equal((await open(managePath('connections', space), visit)).status, 303)
  let ordinary = await open(managePath('connections', space), {
    cookie: stranger.cookie,
  })
  equal(ordinary.status, 200)
  equal((await ordinary.text()).includes('data-connections-view='), true)
})

test('the admin’s inspection shows an MCP server by its origin alone, and is recorded', async () => {
  let space = 'inspect-mcp'
  let eid = await owned(k, stranger.person, space)
  let secret = 's3cr3t-path/mcp?key=s3cr3t-query'
  await k.dir.stamp({
    entities: [{
      entity: { eid: mint() },
      mcp_server: {
        owner: stranger.person,
        name: 'Notes',
        url: `https://mcp.notes.test/${secret}`,
      },
    }],
  })
  let bot = await signIn(k, ADMIN)
  let bearer = `Bearer ${await bearerFor(k, bot.cookie)}`
  let page = await k.at(k.host, adminConnectionsPath(space, stranger.person), {
    headers: { authorization: bearer },
  })
  equal(page.status, 200)
  let text = await page.text()
  equal(text.includes('https://mcp.notes.test'), true)
  equal(text.includes('s3cr3t'), false)
  let [action] = await k.dir.read(
    line`.admin_action.space=${eid} .admin_action.target=${stranger.person}&*`,
  )
  match(action.admin_action, {
    person: bot.person,
    operation: 'connections_inspect',
    space: eid,
  })
})

test('a page opens holding the permissions asked for, as a person who allowed them', async () => {
  did.length = 0
  let r = await browse(
    { url: manage.url, allow: ['notifications', 7] },
    { cookie: checks.cookie },
  )
  equal(r.status, 200)
  equal(visits.at(-1)!.allow, ['notifications'])
  equal(did, [`allow notifications on https://${k.host}`])
})

test('a permission the browser does not know is refused before a browser opens', async () => {
  let seen = visits.length
  let r = await browse(
    { url: manage.url, allow: ['checkout.stripe.com'] },
    { cookie: checks.cookie },
  )
  equal(r.status, 400)
  equal(visits.length, seen)
})

test('a person, a bearer and a page off our zone are each refused', async () => {
  let seen = visits.length
  equal((await browse(manage, { cookie: stranger.cookie })).status, 403)
  equal((await browse(manage, { authorization: 'Bearer x' })).status, 401)
  equal(
    (await browse({ url: 'https://example.com/' }, { cookie: checks.cookie }))
      .status,
    400,
  )
  equal(visits.length, seen)
})

test('a step that opens a page off our zone is refused without opening a browser', async () => {
  let seen = visits.length
  for (
    let open of ['chrome://serviceworker-internals/', 'https://example.com/']
  ) {
    let r = await browse({ url: manage.url, steps: [{ open }] }, {
      cookie: checks.cookie,
    })
    equal(r.status, 400)
    equal((await r.json()).error.code, 'off_zone')
  }
  equal(visits.length, seen)
})

test('a visit whose requested waits exceed its deadline is refused without opening a browser', async () => {
  let seen = visits.length
  let r = await browse(
    {
      url: manage.url,
      steps: [{ wait: 240_000 }, { until: '#built', within: 60_001 }],
    },
    { cookie: checks.cookie },
  )
  equal(r.status, 400)
  equal((await r.json()).error.code, 'browser_wait_too_long')
  equal(visits.length, seen)
})

test('a visit whose steps need more than the browse limit is refused without opening a browser', async () => {
  let seen = visits.length
  let r = await browse(
    {
      url: manage.url,
      steps: Array.from({ length: 80 }, () => ({ open: '/manage' })),
    },
    { cookie: checks.cookie },
  )
  equal(r.status, 400)
  equal((await r.json()).error.code, 'browser_steps_too_long')
  equal(visits.length, seen)
})

test('the browse door refuses nonnumeric waits before opening a browser', async () => {
  let seen = visits.length
  for (
    let [invalid, message] of [
      [{ steps: [{ tap: 'a' }, { wait: '#invite-email' }] }, 'steps[1].wait'],
      [{ view: { wait: 'long' } }, 'wait'],
    ] as const
  ) {
    let r = await browse({ ...manage, ...invalid }, { cookie: checks.cookie })
    equal(r.status, 400)
    equal((await r.json()).error, {
      code: 'arguments',
      message: `${message} takes nonnegative milliseconds.`,
    })
  }
  equal(visits.length, seen)
})

test('a missing visible element is a refusal naming the step and selector', async () => {
  let { status, body, reports } = await reportedBrowse([{
    tap: '[data-not-now]',
  }])
  equal(status, 400)
  equal(body.error.code, 'browser_wait_expired')
  equal(
    /^Step 1 waited .* matching "\[data-not-now\]"\./.test(body.error.message),
    true,
  )
  equal(reports, [])
})

// How long a visit of two shots and a tap that never ends takes to time out.
let stalledAfter = allowed({
  audit: false,
  steps: [{ shot: '' }, { shot: '' }, { tap: '' }],
}) / 1000

test('a stalled action reports its page, caller and step without preview credentials', async () => {
  let url = `https://${k.host}/app/~preview-code/?slow=private-value#private`
  let { status, body, reports } = await reportedBrowse([
    { shot: 'first' },
    { shot: 'before' },
    { tap: '#stalled' },
  ], url)
  equal(status, 504)
  equal(
    body.error.message,
    `Browser visit while taking step 3 (tapping the element) timed out after ${stalledAfter} seconds`,
  )
  let error = reports.find((row) => row.error)?.error as Comp | undefined
  let tags = error?.tags
  match(tags, {
    request: 'POST /api/browse',
    browse_page: `https://${k.host}/app/<preview>`,
    browse_caller: checks.person,
    browse_input: 'touch',
  })
})

test('a slow browser visit streams the phase it is waiting on and its timeout result', async () => {
  let r = await browse({
    url: `${manage.url}?slow`,
    view: { wait: 0 },
    steps: [{ shot: 'first' }, { shot: 'before' }, { tap: '#stalled' }],
  }, {
    cookie: checks.cookie,
    accept: WIRE,
    [PROGRESS]: '1',
  })
  equal(r.headers.get(PROGRESS), '1')
  let progress: string[] = []
  let failed
  for await (let { head, body } of frames<BrowseFrame>(r.body)) {
    if (head.kind == 'progress') progress.push(head.stage)
    if (head.kind == 'result') failed = head.result
    if (body) await new Response(body).arrayBuffer()
  }
  equal(
    progress.includes('waiting for the page to reach DOMContentLoaded'),
    true,
  )
  equal(progress.includes('taking step 3 (tapping the element)'), true)
  match(failed, {
    failed:
      `Browser visit while taking step 3 (tapping the element) timed out after ${stalledAfter} seconds`,
    timeout: true,
  })
})

test('the caller of a visit sends it a sign-in code by its id, for its code step to read', async () => {
  let id = crypto.randomUUID()
  let send = (cookie: string, code: string) =>
    k.at(k.host, '/api/browse', {
      method: 'PUT',
      headers: { origin: `https://${k.host}`, cookie, [BROWSE_ID]: id },
      body: JSON.stringify({ code }),
    })
  for (
    let [cookie, code, status] of [
      [stranger.cookie, '123456', 403],
      [checks.cookie, 'abc', 400],
      [checks.cookie, '123456', 200],
    ] as const
  ) {
    let r = await send(cookie, code)
    equal(r.status, status)
    await r.body?.cancel()
  }
  let kept = await bindings.BLOBS.get(codeKey(id))
  equal(await new Response(kept?.body).text(), '123456')
})
