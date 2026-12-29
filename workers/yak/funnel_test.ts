// yaks.app's own funnel through the kernel's doors: the steps its pages and
// sign-ins count, and what the admin reads back.
import { test } from '@yaks/testing'
import { assertEquals, assertStringIncludes } from '@std/assert'
import { parseHTML } from 'linkedom'
import { line } from '@yaks/query'
import * as steps from '@yaks/visits/funnel-step'
import { LOADED } from '@yaks/visits/funnel-step'
import { shaped } from '@yaks/visits/funnel-read'
import { sessionPerson } from '@yaks/identity/session'
import { STAGES } from '@yaks/visits/funnel'
import { funnelLines, stopped } from '@yaks/visits/funnel'
import { funnelDoor } from './admin.ts'
import { FUNNEL, type Visited } from '@yaks/visits/view-point'
import { VARIANTS } from '@yaks/visits/variant'
import { analytics, dataset } from '../../packages/cloudflare/testing.ts'
import { page } from './site/mod.ts'
import type { Env } from './env.ts'
import { connector, kernel, signIn, unique } from './probe.ts'
import { mailed } from '../../packages/cloudflare-mail/testing.ts'
import { ADMIN, DEMO } from '@yaks/platform/bots'
import { HOST_COOKIE } from '@yaks/platform/cookie'
import { sign } from '@yaks/identity/token'

let BROWSER =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15'

// Cloudflare's browser, as `yak admin browse` drives it.
let HEADLESS =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/152.0.0.0 Safari/537.36'

// What public/cta.js reads of the page it runs on.
let SCRIPT = ['addEventListener', 'navigator', 'fetch', 'location', 'document']

// The doors a page's script posts to, as the apex lends them a session.
let door = (env: Env) => ({
  env,
  taker: async (req: Request) =>
    await sessionPerson(req, env) ? 'signed_in' as const : undefined,
})
let clicked = (req: Request, env: Env) => steps.clicked(req, door(env))
let loaded = (req: Request, env: Env) => steps.loaded(req, door(env))

// A beacon from the home page, as public/cta.js sends it.
let beacon = (body: string, headers: Record<string, string> = {}) =>
  new Request('https://yaks.app/api/click', {
    method: 'POST',
    body,
    headers: {
      'user-agent': BROWSER,
      'sec-fetch-site': 'same-origin',
      cookie: 'yak_came=utm_source=meta&utm_campaign=pilot&at=5&page=church',
      ...headers,
    },
  })

test("a click or a home page's visit by somebody signed in is counted apart from a stranger's", async () => {
  let views = dataset()
  let env = { VIEWS: views, SESSION_SECRET: 'secret' } as never
  let token = await sign({ person: 'p', space: null, exp: 4e9 }, 'secret')
  let as = (cookie: string) => ({ cookie: `${HOST_COOKIE}=${cookie}` })
  await clicked(beacon('start', as(token)), env)
  await loaded(
    new Request(`https://yaks.app${LOADED}`, beacon('/', as(token))),
    env,
  )
  // A cookie that does not verify is nobody's.
  await clicked(beacon('start', as('forged')), env)
  assertEquals(views.points.map((p) => [p.blobs![1], p.blobs![5]]), [
    ['click', 'signed_in'],
    ['home_loaded', 'signed_in'],
    ['click', 'browser'],
  ])
})

test('every home page, opened and run in a browser, counts its visit twice, by its request and by its script; a fetch that never runs it, once', async () => {
  let k = await kernel()
  let code = await Deno.readTextFile(
    new URL('./public/cta.js', import.meta.url),
  )
  let funnelled = (before: number) =>
    k.views.points.slice(before)
      .filter((p) => p.indexes?.[0] == FUNNEL)
      .map((p) => [p.blobs![1], p.blobs![8]])
  for (let { name, path } of VARIANTS) {
    let before = k.views.points.length
    let opened = await k.at(k.host, path, {
      headers: { 'user-agent': BROWSER },
    })
    let { document } = parseHTML(await opened.text())
    assertEquals(
      [path, !!document.querySelector('script[src="cta.js"]')],
      [path, true],
    )
    let cookie = opened.headers.get('set-cookie')!.split(';')[0]
    // What the page's script sends as it runs, sent as a browser sends it.
    let sent: [string, string][] = []
    new Function(...SCRIPT, code)(
      () => {},
      {
        sendBeacon: (to: string, body: string) => (sent.push([to, body]), true),
      },
      () => Promise.resolve(),
      { pathname: path, href: `https://${k.host}${path}` },
      document,
    )
    for (let [to, body] of sent) {
      let r = await k.at(k.host, new URL(to).pathname, {
        method: 'POST',
        body,
        headers: {
          'user-agent': BROWSER,
          'sec-fetch-site': 'same-origin',
          cookie,
        },
      })
      assertEquals(r.status, 204)
    }
    assertEquals(funnelled(before), [['home', name], ['home_loaded', name]])
  }
  let before = k.views.points.length
  let scanned = await k.at(k.host, '/', { headers: { 'user-agent': BROWSER } })
  await scanned.body?.cancel()
  assertEquals(funnelled(before), [['home', 'ask']])
})

test("a badge's link, opened and run in a browser on a home page or an app's own page, counts its follow by its request and by its landing's script; a fetch that never runs it, by its request alone", async () => {
  let k = await kernel()
  let code = await Deno.readTextFile(
    new URL('./public/cta.js', import.meta.url),
  )
  let jeff = await signIn(k)
  let space = jeff.email.split('@')[0], name = unique('badged')
  let agent = connector(k, jeff.cookie)
  await agent.tool('app_new', { space, slug: name, title: name })
  await agent.tool('app_files', {
    space,
    app: name,
    op: 'write',
    path: 'index.html',
    content: `<h1>${name}</h1>`,
  })
  await agent.tool('app_deploy', { space, app: name })
  await agent.tool('app_publish', { space, app: name })
  let app = crypto.randomUUID()
  let follows = (before: number) =>
    k.views.points.slice(before)
      .filter((p) => p.indexes?.[0] == FUNNEL && p.blobs![7] == app)
      .map((p) => p.blobs![1])
  for (let path of ['/', `/apps/${name}`]) {
    let landing = `${path}?app=${app}`
    let before = k.views.points.length
    let opened = await k.at(k.host, landing, {
      headers: { 'user-agent': BROWSER },
    })
    assertEquals([path, opened.status], [path, 200])
    let { document } = parseHTML(await opened.text())
    let src = document.querySelector('script[src$="cta.js"]')
      ?.getAttribute('src')
    assertEquals([path, !!src], [path, true])
    let cookie = opened.headers.get('set-cookie')!.split(';')[0]
    let sent: [string, string][] = []
    new Function(...SCRIPT, code)(
      () => {},
      {
        sendBeacon: (to: string, body: string) => (sent.push([to, body]), true),
      },
      () => Promise.resolve(),
      { pathname: path, href: `https://${k.host}${path}` },
      document,
    )
    // Sent as a browser sends it, with the landing's address as its referer.
    for (let [to, body] of sent) {
      let r = await k.at(k.host, new URL(to).pathname, {
        method: 'POST',
        body,
        headers: {
          'user-agent': BROWSER,
          'sec-fetch-site': 'same-origin',
          referer: `https://${k.host}${landing}`,
          cookie,
        },
      })
      assertEquals(r.status, 204)
    }
    assertEquals([path, follows(before)], [path, ['badge', 'badge_loaded']])
    before = k.views.points.length
    let fetched = await k.at(k.host, landing, {
      headers: { 'user-agent': BROWSER },
    })
    await fetched.body?.cancel()
    assertEquals([path, follows(before)], [path, ['badge']])
  }
})

test("each of the home page's calls to action sends its name when clicked", async () => {
  let { document } = parseHTML(page('index.html'))
  let named = [...document.querySelectorAll('[data-cta]')]
  let names = named.map((b) => b.getAttribute('data-cta')!)
  assertEquals(
    !!document.querySelector('script[src="cta.js"]'),
    true,
  )
  let code = await Deno.readTextFile(
    new URL('./public/cta.js', import.meta.url),
  )
  // What each click sends, by a browser whose beacon `queues` (true), refuses
  // to queue (false) or is missing, as an in-app browser's may be.
  let clicks = (queues?: boolean) => {
    let on: (e: unknown) => void = () => {}
    let sent: string[][] = []
    new Function(...SCRIPT, code)(
      (_: string, fn: (e: unknown) => void) => on = fn,
      queues == undefined ? {} : {
        sendBeacon: (to: string, name: string) => (
          sent.push(['beacon', to, name]), queues
        ),
      },
      (to: string, { body, keepalive }: RequestInit) => {
        sent.push([keepalive ? 'keepalive' : 'fetch', to, String(body)])
        return Promise.resolve()
      },
      { pathname: '/', href: 'https://yaks.app/' },
      document,
    )
    for (let b of named) on({ target: b.querySelector('*') ?? b })
    on({ target: document.querySelector('h1') })
    return sent
  }
  // The page's visit is sent once, as it runs, before any click.
  let each = (...how: string[]) => [
    ...how.map((h) => [h, `https://yaks.app${LOADED}`, '/']),
    ...names.flatMap((name) =>
      how.map((h) => [h, 'https://yaks.app/api/click', name])
    ),
  ]
  assertEquals(clicks(true), each('beacon'))
  assertEquals(clicks(false), each('beacon', 'keepalive'))
  assertEquals(clicks(), each('keepalive'))
  let views = dataset()
  for (let [, to, name] of clicks(true)) {
    if (to == 'https://yaks.app/api/click') {
      await clicked(beacon(name), { VIEWS: views } as never)
    }
  }
  assertEquals(views.points.map((p) => p.blobs![7]), names)
})

test("signing in through the doors in a browser counts a person's steps, and a test account's apart", async () => {
  let k = await kernel()
  let signs = async (address: string) => {
    let browser = ''
    let form = (path: string, fields: Record<string, string>) =>
      k.at(k.host, path, {
        method: 'POST',
        redirect: 'manual',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          'user-agent': BROWSER,
          ...browser ? { cookie: browser } : {},
        },
        body: new URLSearchParams(fields).toString(),
      })
    let before = k.views.points.length
    let asked = await form('/login', { address })
    browser =
      asked.headers.getSetCookie().find((c) => c.startsWith('yak_session='))!
        .split(';')[0]
    await asked.body?.cancel()
    let inn = await form('/login/code', {
      address,
      code: await mailed(k, address),
    })
    assertEquals(inn.status, 303)
    await inn.body?.cancel()
    // The sign-up is counted by the directory's pool, behind the answer.
    await k.settled()
    return k.views.points.slice(before)
      .filter((p) => p.indexes?.[0] == FUNNEL)
      .map((p) => `${p.blobs?.[1]} ${p.blobs?.[5]}`)
  }
  assertEquals(await signs(`${unique('snappy-survey')}@bot.yak.sh`), [
    'code_sent test',
    'signed_in test',
    'signup test',
  ])
  assertEquals(await signs(`${unique('ada')}@example.com`), [
    'code_sent browser',
    'signed_in browser',
    // Taken away from a request: no client word, which counts as a person's.
    'signup ',
  ])
})

test('a connector publish keeps the campaign from a tagged landing and sign-up', async () => {
  let k = await kernel()
  let before = k.views.points.length
  let address = `${unique('superpowers')}@bot.yak.sh`
  let browser = { 'user-agent': BROWSER }
  let opened = await k.at(
    k.host,
    '/superpowers?utm_source=agent-check&utm_campaign=superpowers',
    { headers: browser },
  )
  let cookie = opened.headers.getSetCookie().map((c) => c.split(';')[0]).join(
    '; ',
  )
  await opened.body?.cancel()
  let form = (path: string, fields: Record<string, string>) =>
    k.at(k.host, path, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        ...browser,
        cookie,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(fields).toString(),
    })
  let asked = await form('/login', { address })
  cookie += '; ' +
    asked.headers.getSetCookie().find((c) => c.startsWith('yak_session='))!
      .split(';')[0]
  await asked.body?.cancel()
  let signed = await form('/login/code', {
    address,
    code: await mailed(k, address),
  })
  assertEquals(signed.status, 303)
  let session =
    signed.headers.getSetCookie().find((c) => c.startsWith('yak_session='))!
      .split(';')[0]
  await signed.body?.cancel()
  let mcp = connector(k, session)
  let app = unique('trail')
  await mcp.tool('app_new', { slug: app, title: 'Trail', blank: true })
  await mcp.tool('app_files', {
    app,
    path: 'index.html',
    content: '<h1>Trail</h1>',
  })
  await mcp.tool('app_deploy', { app })
  let published = k.views.points.slice(before).map((p) => p.blobs!).filter((
    p,
  ) => ['first_app', 'first_deploy'].includes(p[1]))
  assertEquals(published.map((p) => [p[1], p[5], p[6]]), [
    ['first_app', 'test', 'agent-check//superpowers'],
    ['first_deploy', 'test', 'agent-check//superpowers'],
  ])
})

test('the admin funnel counts verified yak.sh first sign-ins and apps beside its existing totals', async () => {
  let k = await kernel()
  let now = new Date().toISOString()
  let old = new Date(Date.now() - 7 * 86_400_000).toISOString()
  let source = { signup_source: { source: 'yak.sh' } }
  let verified = await signIn(k, `${unique('yak-signup')}@example.com`)
  let earlier = await signIn(k, `${unique('yak-earlier')}@example.com`)
  let bot = await signIn(k, `${unique('yak-probe')}@bot.yak.sh`)
  let referral = await signIn(k, `${unique('yak-referrer')}@example.com`)
  await k.dir.stamp({
    entities: [
      { entity: { eid: verified.person }, ...source },
      { entity: { eid: earlier.person }, ...source, signed_in: { first: old } },
      { entity: { eid: bot.person }, ...source },
      { entity: { eid: k.owner.person }, ...source, signed_in: { first: now } },
      {
        entity: { eid: referral.person },
        arrived: {
          at: now,
          door: 'login',
          campaign: 'yak.sh//setup',
        },
      },
    ],
  })
  for (let maker of [verified, earlier, referral, bot]) {
    await connector(k, maker.cookie).tool('app_new', {
      slug: unique('first'),
      title: 'First',
    })
  }
  await connector(k, verified.cookie).tool('app_new', {
    slug: unique('second'),
    title: 'Second',
  })
  let sql = analytics((q) =>
    q.includes('GROUP BY step')
      ? [{ step: 'signup', n: 8 }, { step: 'first_app', n: 4 }]
      : []
  )
  try {
    let req = new Request(`https://${k.host}/api/funnel?days=1`, {
      headers: { cookie: k.owner.cookie },
    })
    let ans = await funnelDoor(req, {
      ...k.env,
      CF_ANALYTICS_TOKEN: 't',
      CF_ACCOUNT: 'a',
    })
    assertEquals(ans.status, 200)
    let f = await ans.json()
    assertEquals(f.signupSources, [{ source: 'yak.sh', signins: 1, apps: 2 }])
    assertEquals(
      f.steps.filter((s: { name: string }) =>
        ['signup', 'first_app'].includes(s.name)
      ).map((s: { n: number }) => s.n),
      [8, 4],
    )
    assertStringIncludes(
      funnelLines(f).join('\n'),
      'Verified sign-up source yak.sh:\n  First sign-ins: 1\n  First apps: 2',
    )
  } finally {
    sql.done()
  }
})

// What the funnel's counts would answer for the steps the kernel wrote: a
// person's alone, by step, as `counts` asks the SQL API.
let read = (points: { indexes?: string[]; blobs?: string[] }[]) => {
  let people = points.filter((p) =>
    p.indexes?.[0] == FUNNEL && ['browser', ''].includes(p.blobs![5])
  )
  let by = Map.groupBy(people, (p) => p.blobs![1])
  return shaped(
    new Date(),
    [...by].map(([step, all]) => ({ step, n: all.length })),
  )
}

test('a landing page visited at its own address is a home page visit counted under it, and so are the steps after it', async () => {
  let k = await kernel()
  for (
    let [path, kicker, name] of [
      ['/churches', 'For church offices', 'church'],
      ['/organizations', 'For churches, clubs, town offices', 'organization'],
      ['/townships', 'For Michigan townships', 'township'],
    ]
  ) {
    let before = k.views.points.length
    let seen = await k.at(k.host, path, {
      headers: { 'user-agent': BROWSER },
    })
    assertStringIncludes(await seen.text(), kicker)
    let cookie = seen.headers.get('set-cookie')!.split(';')[0]
    // A sign-in code asked for afterwards counts under the page too.
    let address = `${unique('in')}@example.com`
    let asked = await k.at(k.host, '/login', {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'user-agent': BROWSER,
        cookie,
      },
      body: new URLSearchParams({ address }).toString(),
    })
    await asked.body?.cancel()
    await mailed(k, address)
    assertEquals(
      k.views.points.slice(before)
        .filter((p) => p.indexes?.[0] == FUNNEL)
        .map((p) => [p.blobs![1], p.blobs![8]]),
      [['home', name], ['code_sent', name]],
    )
  }
})

test("a badge's or a paid space's line's link, followed by a browser, is a step naming its app, a test's when marked as an agent's check whatever browser took it; a crawler's or an unmarked headless browser's is none", async () => {
  let k = await kernel()
  let app = crypto.randomUUID()
  let before = k.views.points.length
  for (
    let [path, ua] of [
      [`/organizations?app=${app}`, BROWSER],
      [`/?app=${app}`, BROWSER],
      [`/organizations?app=${app}`, 'Googlebot/2.1'],
      ['/organizations?app=recipes', BROWSER],
      ['/organizations', BROWSER],
      [`/apps/none?app=${app}`, BROWSER],
      [`/?app=${app}`, HEADLESS],
      [`/?app=${app}&utm_source=agent-check`, HEADLESS],
    ]
  ) {
    let r = await k.at(k.host, path, { headers: { 'user-agent': ua } })
    await r.body?.cancel()
  }
  assertEquals(
    k.views.points.slice(before)
      .filter((p) => p.indexes?.[0] == FUNNEL && p.blobs![1] == 'badge')
      .map((p) => [p.blobs![5], p.blobs![7]]),
    [['browser', app], ['browser', app], ['test', app]],
  )
})

test("a stranger's way is read stage by stage, a crawler's and Meta's reviewer's left out, and where they stop is the stage most go no further than", async () => {
  let k = await kernel()
  let before = k.views.points.length
  let opens = async (ua: string, cf?: Visited['cf']) => {
    let r = await k.at(k.host, '/', {
      headers: { 'user-agent': ua },
      ...cf ? { cf } : {},
    } as RequestInit)
    await r.body?.cancel()
    // the page's script then says it ran (public/cta.js)
    let ran = await k.at(k.host, LOADED, {
      method: 'POST',
      headers: { 'user-agent': ua, 'sec-fetch-site': 'same-origin' },
      body: '/',
      ...cf ? { cf } : {},
    } as RequestInit)
    await ran.body?.cancel()
  }
  await opens(BROWSER)
  await opens(BROWSER)
  await opens('Googlebot/2.1')
  await opens('facebookexternalhit/1.1')
  let address = `${unique('ada')}@example.com`
  let browser = ''
  let form = (path: string, fields: Record<string, string>) =>
    k.at(k.host, path, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'user-agent': BROWSER,
        ...browser ? { cookie: browser } : {},
      },
      body: new URLSearchParams(fields).toString(),
    })
  let asked = await form('/login', { address })
  browser =
    asked.headers.getSetCookie().find((c) => c.startsWith('yak_session='))!
      .split(';')[0]
  await asked.body?.cancel()
  let inn = await form('/login/code', {
    address,
    code: await mailed(k, address),
  })
  await inn.body?.cancel()
  let cookie = inn.headers.get('set-cookie')!.split(';')[0]
  await connector(k, cookie).tool('app_new', {
    slug: unique('first'),
    title: 'First',
  })
  let f = read(k.views.points.slice(before))
  assertEquals(
    f.stages!.map((s) => [s.name, s.n]),
    STAGES.map((s) => [
      s.name,
      { visit: 2, built: 0, connected: 0, signup: 1, first_app: 1, back: 0 }[
        s.name
      ],
    ]),
  )
  assertEquals(stopped(f.stages), { after: f.stages![0], went: 0 })
})

test("a build begun in the home page's box is a stranger's only when a newcomer began it, and a person's only when a person did", async () => {
  let k = await kernel()
  let builds = async (cookie = '') => {
    let before = k.views.points.length
    let r = await k.at(k.host, '/start', {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'user-agent': BROWSER,
        origin: 'https://yaks.app',
        ...cookie ? { cookie } : {},
      },
      body: new URLSearchParams({ say: 'A prayer list' }).toString(),
    })
    await r.body?.cancel()
    let [at] = k.views.points.slice(before)
      .filter((p) => p.indexes?.[0] == FUNNEL)
    let session = r.headers.getSetCookie()
      .find((c) => c.startsWith('yak_session='))?.split(';')[0]
    return {
      step: at?.blobs?.[1],
      client: at?.blobs?.[5],
      session: session ?? cookie,
    }
  }
  let stranger = await builds()
  assertEquals([stranger.step, stranger.client], ['started', 'browser'])
  // A newcomer building again is still a stranger; somebody signed in, whose
  // box builds in their own space, is not.
  assertEquals((await builds(stranger.session)).step, 'started')
  let known = await builds(
    (await signIn(k, `${unique('ada')}@example.com`)).cookie,
  )
  assertEquals([known.step, known.client], ['started_signed_in', 'browser'])
  // An agent's check's newcomer, building again once its link no longer
  // says so, is still nobody's (@yaks/platform/bots `testIs`).
  let check = await builds(
    'yak_came=utm_source=agent-check&utm_campaign=box&at=5',
  )
  assertEquals((await builds(check.session)).client, 'test')
  for (let address of [ADMIN, DEMO]) {
    assertEquals(
      (await builds((await signIn(k, address)).cookie)).client,
      'test',
    )
  }
})

test("a signed-out browser on the network the platform's owner is signed in on counts apart; a stranger's network is never kept", async () => {
  let k = await kernel()
  let last = 0
  let ip = () => `203.0.113.${++last}`
  let visits = async (from: string, cookie = '') => {
    let before = k.views.points.length
    let r = await k.at(k.host, LOADED, {
      method: 'POST',
      body: '/',
      headers: {
        'user-agent': BROWSER,
        'sec-fetch-site': 'same-origin',
        'cf-connecting-ip': from,
        cookie,
      },
    })
    assertEquals(r.status, 204)
    return k.views.points.slice(before).filter((p) => p.indexes?.[0] == FUNNEL)
      .map((p) => p.blobs?.[5])
  }
  let builds = async (from: string) => {
    let before = k.views.points.length
    let r = await k.at(k.host, '/start', {
      method: 'POST',
      headers: {
        'user-agent': BROWSER,
        'content-type': 'application/x-www-form-urlencoded',
        'cf-connecting-ip': from,
      },
      body: new URLSearchParams({ say: 'A prayer list' }).toString(),
    })
    await r.body?.cancel()
    return k.views.points.slice(before)
      .filter((p) => p.blobs?.[1] == 'started').map((p) => p.blobs?.[5])
  }
  let ours = ip(), theirs = ip(), customers = ip()
  assertEquals(await visits(ours), ['browser'])
  assertEquals(await visits(ours, k.owner.cookie), ['signed_in'])
  assertEquals(await visits(ours), ['owner_network'])
  assertEquals(await builds(ours), ['owner_network'])
  assertEquals(await visits(theirs), ['browser'])
  // A customer's sign-in says nothing of who else is on their network.
  let ada = await signIn(k, `${unique('ada')}@example.com`)
  assertEquals(await visits(customers, ada.cookie), ['signed_in'])
  assertEquals(await visits(customers), ['browser'])
  assertEquals((await k.dir.read(line`.owner_network`)).length, 1)
})

test('a new home visitor keeps the same browser through the build door', async () => {
  let k = await kernel()
  let before = k.views.points.length
  let r = await k.at(k.host, LOADED, {
    method: 'POST',
    body: '/',
    headers: { 'user-agent': BROWSER, 'sec-fetch-site': 'same-origin' },
  })
  let cookie = r.headers.getSetCookie().map((s) => s.split(';')[0]).join('; ')
  let started = await k.at(k.host, '/start', {
    method: 'POST',
    redirect: 'manual',
    headers: {
      'user-agent': BROWSER,
      'content-type': 'application/x-www-form-urlencoded',
      cookie,
    },
    body: new URLSearchParams({ say: 'A reading list' }).toString(),
  })
  await started.body?.cancel()
  let [visit, build] = k.views.points.slice(before)
    .filter((p) => p.indexes?.[0] == 'yaks.app/cohort')
    .map((p) => p.blobs!)
  assertEquals(visit[0], 'home_loaded')
  assertEquals(build[0], 'started')
  assertEquals(!!visit[1] && visit[1] == build[1] && !!build[2], true)
})
