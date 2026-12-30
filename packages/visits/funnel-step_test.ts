// yaks.app's own funnel: what a step writes (./funnel-step.ts), and what the
// counts read back as (./funnel-read.ts).
import { test } from '@yaks/testing'
import { assertEquals, assertStringIncludes } from '@std/assert'
import { admitted } from '@yaks/platform/routes'
import { analytics, dataset } from '../cloudflare/testing.ts'
import { CTAS, funnelLines, SORTED, stopped, UNTOLD } from './funnel.ts'
import { funnel, shaped } from './funnel-read.ts'
import * as steps from './funnel-step.ts'
import { LOADED, step, type Steps, TYPED, type Who } from './funnel-step.ts'
import { FUNNEL, isHome, type Visited } from './view-point.ts'

// The doors as a stranger's page posts to them.
let stranger = (env: Steps) => ({
  env,
  taker: () => Promise.resolve(undefined),
})
let clicked = (req: Request, env: Steps) => steps.clicked(req, stranger(env))
let loaded = (req: Request, env: Steps) => steps.loaded(req, stranger(env))

let BROWSER =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15'
let visit = (ua = BROWSER, path = '/', cf?: Visited['cf']) =>
  Object.assign(
    new Request(`https://yaks.app${path}`, {
      headers: {
        'user-agent': ua,
        referer: 'https://news.example.com/item?q=1',
      },
    }),
    { cf },
  )

test("a step kept for every client is written for a crawler's or an assistant's too, saying which", () => {
  let views = dataset()
  for (let ua of [BROWSER, 'facebookexternalhit/1.1', 'ClaudeBot/1.0']) {
    step({ VIEWS: views }, 'invite', visit(ua, '/i/k7q2m'), { kept: true })
  }
  assertEquals(views.points.map((p) => p.blobs?.[5]), [
    'browser',
    'bot',
    'agent',
  ])
})

test("a step is written under the platform, saying what a view says, its campaign and the home page it is on, and a crawler's or a script's is not", () => {
  let views = dataset()
  step({ VIEWS: views }, 'code_sent', visit())
  step({ VIEWS: views }, 'signup', visit('yaks-e2e-bot'))
  step({ VIEWS: views }, 'started', visit('ClaudeBot/1.0'))
  step({ VIEWS: views }, 'returned')
  step({ VIEWS: views }, 'first_app', undefined, { who: 'e2e@bot.yak.sh' })
  step({ VIEWS: views }, 'first_deploy', undefined, { campaign: 'meta//pilot' })
  step(
    { VIEWS: views },
    'home',
    visit(BROWSER, '/?utm_source=meta&utm_campaign=pilot'),
  )
  assertEquals(views.points, [
    {
      indexes: [FUNNEL],
      blobs: [
        '',
        'code_sent',
        '/',
        '',
        'news.example.com',
        'browser',
        '',
        '',
        'ask',
      ],
      doubles: [0],
    },
    {
      indexes: [FUNNEL],
      blobs: ['', 'returned', '', '', '', '', '', '', ''],
      doubles: [0],
    },
    // A test account's step is written to be counted apart.
    {
      indexes: [FUNNEL],
      blobs: ['', 'first_app', '', '', '', 'test', '', '', ''],
      doubles: [0],
    },
    // One taken away from a request counts under its taker's campaign.
    {
      indexes: [FUNNEL],
      blobs: ['', 'first_deploy', '', '', '', '', 'meta//pilot', '', ''],
      doubles: [0],
    },
    {
      indexes: [FUNNEL],
      blobs: [
        '',
        'home',
        '/',
        '',
        'news.example.com',
        'browser',
        'meta//pilot',
        '',
        'ask',
      ],
      doubles: [0],
    },
  ])
})

test("a step for a test account, or for a space only test accounts own, is a test's", () => {
  let views = dataset()
  let client = (who: Who) => {
    step({ VIEWS: views }, 'paid', undefined, { who })
    return views.points.at(-1)!.blobs![5]
  }
  let cases: [Who, string][] = [
    ['snappy-survey@bot.yak.sh', 'test'],
    ['nobody@example.invalid', 'test'],
    [['a@bot.yak.sh', 'b@bot.yak.sh'], 'test'],
    // The platform's own admin and the demo's holder are no person either.
    ['admin@bot.yak.sh', 'test'],
    ['yourname@bot.yak.sh', 'test'],
    ['ada@example.com', ''],
    [['a@bot.yak.sh', 'ada@example.com'], ''],
    [['a@bot.yak.sh', null], ''],
    [null, ''],
    [[], ''],
  ]
  assertEquals(cases.map(([who]) => client(who)), cases.map(([, c]) => c))
})

test('a home page is visited by a GET of it answered', () => {
  let ok = new Response('<html>', { status: 200 })
  assertEquals(isHome(visit(), '/', ok), true)
  assertEquals(isHome(visit(), '/', new Response(null, { status: 304 })), true)
  assertEquals(isHome(visit(), '/', new Response(null, { status: 404 })), false)
  assertEquals(isHome(visit(BROWSER, '/gallery'), '/gallery', ok), false)
  // A home page's own address is a visit to it too (variant.ts).
  assertEquals(isHome(visit(BROWSER, '/churches'), '/churches', ok), true)
  // A page warming its link to one looks ahead at it, and visits nothing.
  let ahead = new Request(visit(BROWSER, '/churches'), {
    headers: { purpose: 'prefetch' },
  })
  assertEquals(isHome(ahead, '/churches', ok), false)
})

// Cloudflare's browser, as `yak admin browse` drives it.
let HEADLESS =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/152.0.0.0 Safari/537.36'

test("a visit marked as an agent's check counts as a test's, whatever browser took it; a crawler's or a headless browser's unmarked counts as nothing", async () => {
  let views = dataset()
  let env = { VIEWS: views }
  let home = (ua: string, path = '/', cf?: Visited['cf']) => {
    step(env, 'home', visit(ua, path, cf))
    return views.points.splice(0).map((p) => p.blobs![5])
  }
  let script = async (ua: string, cookie = '') => {
    await loaded(
      new Request(
        `https://yaks.app${LOADED}`,
        beacon('/', {
          'user-agent': ua,
          cookie,
        }),
      ),
      env,
    )
    return views.points.splice(0).map((p) => [p.blobs![5], p.blobs![6]])
  }
  let check = '/?utm_source=agent-check'
  assertEquals(home(HEADLESS, check), ['test'])
  assertEquals(home('curl/8.5.0', check), ['test'])
  assertEquals(home(BROWSER, check), ['test'])
  assertEquals(home(HEADLESS), [])
  assertEquals(home('Googlebot/2.1'), [])
  assertEquals(home(BROWSER, '/', { asn: 32934 }), [])
  assertEquals(home(BROWSER, '/', { asn: 396982 }), [])
  assertEquals(home(BROWSER), ['browser'])
  let came = 'yak_came=utm_source=agent-check&at=5'
  assertEquals(await script(HEADLESS, came), [['test', 'agent-check//']])
  assertEquals(await script(HEADLESS), [])
})

test('the funnel reads each step, a share of the one it follows, and where visitors came from', async () => {
  let sql = analytics((q) =>
    q.includes("'badge'")
      ? [
        { app: 'a', step: 'badge', n: 3 },
        { app: 'c', step: 'badge', n: 4 },
        { app: 'b', step: 'badge', n: '2' },
        { app: 'b', step: 'badge_loaded', n: 1 },
      ]
      : q.includes('AS site')
      ? [{ site: 'news.example.com', n: 3 }]
      : q.includes('blob7 AS key')
      ? [
        { key: 'meta//pilot', step: 'home', n: 9 },
        { key: 'meta//pilot', step: 'click', n: 4 },
        { key: 'meta//pilot', step: 'signup', n: '2' },
        { key: 'meta//pilot', step: 'checkout', n: 1 },
        { key: 'meta//pilot', step: 'first_app', n: 2, test: 0 },
        { key: 'agent-check//superpowers', step: 'home_loaded', n: 1, test: 1 },
        {
          key: 'agent-check//superpowers',
          step: 'first_deploy',
          n: 3,
          test: 1,
        },
      ]
      : q.includes('blob9')
      ? [
        { key: 'ask', step: 'home', n: 20 },
        { key: 'ask', step: 'home_loaded', n: 7 },
        { key: 'operator', step: 'home', n: 18 },
        { key: 'operator', step: 'click', n: 5 },
        { key: 'operator', step: 'signup', n: 3 },
        { key: 'operator', step: 'started', n: 2 },
      ]
      : q.includes('blob8')
      ? [{ button: 'start', n: 6 }, { button: 'gone', n: 1 }]
      : q.includes('NOT if(')
      ? [{ client: 'test', step: 'signup', n: '2' }, {
        client: 'bot',
        step: 'home',
        n: 5,
      }]
      : [
        { step: 'home', n: 40 },
        { step: 'home_loaded', n: 20 },
        { step: 'click', n: 10 },
        { step: 'connector_start', n: 6 },
        { step: 'started', n: 4 },
        { step: 'code_sent', n: '10' },
        { step: 'signup', n: 8 },
        { step: 'checkout', n: 4 },
        { step: 'paid', n: 1 },
      ]
  )
  try {
    let env = { CF_ANALYTICS_TOKEN: 't', CF_ACCOUNT: 'a' }
    let since = new Date(Math.floor(Date.now() / 1000 - 2 * 86_400) * 1000)
    let spaces: Record<string, string> = { a: 'church', b: 'church' }
    let f = (await funnel(env, since, (app) =>
      Promise.resolve(spaces[app] ?? null)))!
    // A badge's follows are added up by the space its app is in, by their
    // requests and by their landings' scripts, with the apps they were on.
    assertEquals(f.badges, [
      { space: 'church', n: 5, loaded: 1, apps: ['a', 'b'] },
      { space: 'app c', n: 4, loaded: 0, apps: ['c'] },
    ])
    assertEquals(f.since, since.toISOString())
    // A stage counts its step, and is a share of the stage it follows: a
    // connector's sign-in and a build begun are two doors, each its own count.
    assertEquals(
      f.stages!.map((s) => [s.name, s.n, s.share]),
      [
        ['visit', 20, undefined],
        ['built', 4, 0.2],
        ['connected', 6, undefined],
        ['signup', 8, undefined],
        ['first_app', 0, 0],
        ['back', 0, undefined],
      ],
    )
    assertEquals(stopped(f.stages)?.after.name, 'signup')
    let of = Object.fromEntries(f.steps.map((s) => [s.name, s]))
    assertEquals(of.home.n, 40)
    // A visit is one whose page ran; its requests are counted beside it.
    assertEquals(of.home_loaded.share, 0.5)
    assertEquals(of.click.share, 0.5)
    assertEquals(of.code_sent.share, 0.5)
    assertEquals(of.signed_in.share, 0)
    // A share of a step nobody took is no share at all.
    assertEquals(of.signup, { name: 'signup', say: 'Sign-ups', n: 8 })
    // A checkout is a share of the sign-ups; payments, renewals among them,
    // are a share of nothing.
    assertEquals(of.checkout.share, 0.5)
    assertEquals([of.paid.n, of.paid.share], [1, undefined])
    assertEquals(f.from, [{ site: 'news.example.com', n: 3 }])
    // A button the page no longer has is no call to action.
    assertEquals(f.buttons, [
      { button: 'start', say: CTAS[0].say, n: 6 },
    ])
    assertEquals(f.campaigns, [
      {
        name: 'meta//pilot',
        home: 9,
        home_loaded: 0,
        click: 4,
        started: 0,
        signup: 2,
        checkout: 1,
        first_app: 2,
        first_deploy: 0,
      },
    ])
    assertEquals(f.testCampaigns, [{
      name: 'agent-check//superpowers',
      home: 0,
      home_loaded: 1,
      click: 0,
      started: 0,
      signup: 0,
      checkout: 0,
      first_app: 0,
      first_deploy: 3,
    }])
    assertEquals(f.variants, [
      {
        name: 'ask',
        home: 20,
        home_loaded: 7,
        click: 0,
        started: 0,
        signup: 0,
        checkout: 0,
      },
      {
        name: 'operator',
        home: 18,
        home_loaded: 0,
        click: 5,
        started: 2,
        signup: 3,
        checkout: 0,
      },
    ])
    // Crawlers, agents and test accounts are counted apart, in no count
    // above: every other query reads a person's steps alone.
    assertEquals(f.apart, [
      { client: 'test', step: 'signup', n: 2 },
      { client: 'bot', step: 'home', n: 5 },
    ])
    // An agent's check, tagged so in its link, is a test account's step,
    // whatever client it was written with, and so is each build begun by
    // the check of /churches on 2026-11-10 whose link did not say so, and
    // the press of 2026-11-23 by the check of the install path.
    let check = [
      ...[1794343657, 1794344110, 1794344303, 1794344376].map((t) =>
        ['started', t] as const
      ),
      ['install_sign_in', 1795440910] as const,
    ].map(([step, t]) =>
      ` OR blob2 = '${step}' AND timestamp = toDateTime(${t})`
    ).join('')
    let who = `if(blob7 LIKE 'agent-check/%'${check}, 'test', blob6)`
    assertEquals(
      sql.asked.filter((q) => q.includes(`NOT ${who} IN ('browser', '')`))
        .length,
      1,
    )
    assertEquals(
      sql.asked.every((q) => q.includes(`${who} IN ('browser', '')`)),
      true,
    )
    // A visit counted apart was never in doubt, whenever it was.
    assertEquals(
      sql.asked.filter((q) => q.includes(`NOT ${who} IN`))
        .some((q) => q.includes(UNTOLD)),
      false,
    )
    // Each build begun on 2026-11-20 by somebody signed in, written before
    // the step said so, is read as theirs.
    let signed = [1795150492, 1795151880].map((t) =>
      `blob2 = 'started' AND timestamp = toDateTime(${t})`
    ).join(' OR ')
    assertStringIncludes(
      sql.asked.find((q) => q.includes('GROUP BY step'))!,
      `if(${signed}, 'started_signed_in', if(blob2 = 'home_loaded' AND ` +
        `timestamp < toDateTime(${
          Date.parse(SORTED) / 1000
        }), 'home_loaded_untold', blob2)) AS step`,
    )
    // The window's eight reads start at `since`, the period before ends at
    // it, and the days drawn reach back past it.
    assertEquals(
      sql.asked.every((q) => q.includes(`index1 = '${FUNNEL}'`)),
      true,
    )
    assertEquals(
      sql.asked.filter((q) =>
        q.includes(`timestamp >= toDateTime(${since.getTime() / 1000})`)
      ).length,
      8,
    )
    assertEquals(
      sql.asked.filter((q) => q.includes('AS day')).length,
      2,
    )
  } finally {
    sql.done()
  }
  assertEquals(await funnel({}), null)
})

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

test('a click on a call to action is counted by its button, campaign and the home page its visitor opened', async () => {
  let views = dataset()
  let env = { VIEWS: views }
  let said = await clicked(beacon('start'), env)
  assertEquals(said.status, 204)
  assertEquals(views.points.map((p) => p.blobs), [
    [
      '',
      'click',
      '/api/click',
      '',
      '',
      'browser',
      'meta//pilot',
      'start',
      'church',
    ],
  ])
  // No such button, another site's page, a crawler: answered alike, counted
  // as nothing.
  for (
    let req of [
      beacon('nope'),
      beacon('start', { 'sec-fetch-site': 'cross-site' }),
      beacon('start', { 'user-agent': 'Googlebot/2.1' }),
    ]
  ) assertEquals((await clicked(req, env)).status, 204)
  assertEquals(views.points.length, 1)
  assertEquals((await clicked(new Request(beacon('x').url), env)).status, 405)
})

test("a home page's visit is counted by its own script, by the page it names and its visitor's campaign, and nothing else is", async () => {
  let views = dataset()
  let env = { VIEWS: views }
  let post = (body: string, headers: Record<string, string> = {}) =>
    loaded(
      new Request(`https://yaks.app${LOADED}`, beacon(body, headers)),
      env,
    )
  assertEquals((await post('/organizations')).status, 204)
  assertEquals(views.points.map((p) => p.blobs), [
    [
      '',
      'home_loaded',
      LOADED,
      '',
      '',
      'browser',
      'meta//pilot',
      '',
      'organization',
    ],
  ])
  // A page that is no home page, another site's page, a crawler: answered
  // alike, counted as nothing.
  for (
    let res of [
      await post('/pricing'),
      await post('/', { 'sec-fetch-site': 'cross-site' }),
      await post('/', { 'user-agent': 'Googlebot/2.1' }),
    ]
  ) assertEquals(res.status, 204)
  assertEquals(views.points.length, 1)
  assertEquals(
    (await loaded(new Request(`https://yaks.app${LOADED}`), env)).status,
    405,
  )
})

test("typing in a home page's box is counted under the page and its visitor's campaign, and apart when it is no stranger's", async () => {
  let views = dataset()
  let env = { VIEWS: views }
  let post = (
    body: string,
    headers: Record<string, string> = {},
    taker?: 'signed_in',
  ) =>
    steps.typed(
      new Request(`https://yaks.app${TYPED}`, beacon(body, headers)),
      { env, taker: () => Promise.resolve(taker) },
    )
  await post('/organizations')
  await post('/', {}, 'signed_in')
  assertEquals(
    views.points.splice(0).map((p) => [1, 5, 6, 8].map((i) => p.blobs![i])),
    [
      ['typed', 'browser', 'meta//pilot', 'organization'],
      ['typed', 'signed_in', 'meta//pilot', 'ask'],
    ],
  )
  await post('/pricing')
  await post('/', { 'sec-fetch-site': 'cross-site' })
  await post('/', { 'user-agent': 'Googlebot/2.1' })
  assertEquals(views.points.length, 0)
})

test("a badge's or a line's follow is counted by its landing's script, on a home page or an app's own page, naming the app its address does", async () => {
  let views = dataset()
  let env = { VIEWS: views }
  let app = crypto.randomUUID()
  let post = (path: string, referer: string, ua = BROWSER, cookie?: string) =>
    loaded(
      new Request(
        `https://yaks.app${LOADED}`,
        beacon(path, { referer, 'user-agent': ua, ...cookie && { cookie } }),
      ),
      env,
    )
  let steps = () =>
    views.points.splice(0).map((p) => [p.blobs![1], p.blobs![7]])
  await post('/organizations', `https://yaks.app/organizations?app=${app}`)
  assertEquals(steps(), [['home_loaded', ''], ['badge_loaded', app]])
  await post('/apps/recipes', `https://yaks.app/apps/recipes?app=${app}`)
  assertEquals(steps(), [['badge_loaded', app]])
  // An app's page no badge led to, a referer that is another page or names
  // no app, a path that is no page of ours, a crawler: no follow.
  for (
    let [path, referer, ua] of [
      ['/apps/recipes', 'https://yaks.app/apps/recipes'],
      ['/apps/recipes', `https://yaks.app/apps/other?app=${app}`],
      ['/apps/recipes', 'https://yaks.app/apps/recipes?app=recipes'],
      ['/pricing', `https://yaks.app/pricing?app=${app}`],
      ['/apps/a/b', `https://yaks.app/apps/a/b?app=${app}`],
      [
        '/apps/recipes',
        `https://yaks.app/apps/recipes?app=${app}`,
        'Googlebot/2.1',
      ],
    ]
  ) await post(path, referer, ua)
  assertEquals(steps(), [])
  // Marked as an agent's check, as its landing kept it, it counts as a
  // test's, whatever browser took it.
  await post(
    '/apps/recipes',
    `https://yaks.app/apps/recipes?app=${app}&utm_source=agent-check`,
    HEADLESS,
    `yak_came=utm_source=agent-check&app=${app}&at=5`,
  )
  assertEquals(views.points.map((p) => [p.blobs![1], p.blobs![5]]), [
    ['badge_loaded', 'test'],
  ])
})

test("visits from before the owner's network was told apart are never strangers', nor a share of anything", () => {
  let rows = [
    { step: 'home', n: 100 },
    { step: 'home_loaded', n: 3 },
    { step: UNTOLD, n: 40 },
    { step: 'started', n: 2 },
  ]
  let f = shaped(new Date(0), rows)
  let at = (name: string) => f.steps.find((s) => s.name == name)
  assertEquals([at('home_loaded')?.n, at(UNTOLD)?.n], [3, 40])
  assertEquals(f.stages!.slice(0, 2).map((s) => [s.n, s.share]), [
    [3, undefined],
    [2, undefined],
  ])
  assertEquals(
    funnelLines(f).filter((l) => l.includes('Most stop')).length,
    0,
  )
  let since = shaped(new Date(0), rows.filter((r) => r.step != UNTOLD))
  assertEquals(since.steps.some((s) => s.name == UNTOLD), false)
  assertEquals(since.stages![1].share, 2 / 3)
})

test('no step says more than all of the one it follows, and coming back none', () => {
  let f = shaped(new Date(0), [
    { step: 'signup', n: 2 },
    { step: 'first_app', n: 4 },
    { step: 'first_deploy', n: 4 },
    { step: 'returned', n: 1 },
  ])
  let share = (all: typeof f.steps, name: string) =>
    all.find((s) => s.name == name)?.share
  assertEquals(share(f.stages!, 'first_app'), undefined)
  assertEquals(share(f.stages!, 'back'), undefined)
  assertEquals(share(f.steps, 'first_app'), undefined)
  assertEquals(share(f.steps, 'first_deploy'), 1)
  assertEquals(funnelLines(f).filter((l) => /\d{3,}% of/.test(l)), [
    "  Apps' first deploys: 4 (100% of first_app)",
  ])
})

test('Play taps and results from the game are counted separately', async () => {
  let views = dataset()
  let env = { VIEWS: views }
  let looked = 0
  // Each post passes the platform's origin check first, as a live one does.
  let post = async (body: string, headers: Record<string, string> = {}) => {
    let got = admitted(
      new Request(`https://yaks.app${steps.PLAYED}`, beacon(body, headers)),
      'yaks.app',
    )
    if ('answer' in got) return got.answer
    return await steps.played(got.req, {
      env,
      taker: () => Promise.resolve(void looked++),
    })
  }
  let from = (space: string) => ({
    'sec-fetch-site': 'same-site',
    origin: `https://${space}.yaks.app`,
  })
  let vale = from('yourname')
  await post('/games 0')
  assertEquals(
    views.points.splice(0).map((p) => [1, 5, 8].map((i) => p.blobs![i])),
    [['played', 'browser', 'games']],
  )
  await post('/games tapped 0')
  await post('/games ready 12.3', vale)
  await post('/games died 99999', vale)
  assertEquals(
    views.points.splice(0),
    ([['tapped', 0], ['ready', 12.3], ['died', 3600]] as const)
      .map(([how, seconds]) => ({
        indexes: [FUNNEL],
        blobs: ['', `play_${how}`, '', '', '', 'browser', '', 'other', 'games'],
        doubles: [0, seconds],
      })),
  )
  await post('/games ready 9', {
    ...vale,
    'user-agent':
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1',
  })
  // An agent's check says so itself, whatever browser it drives.
  await post('/games ready 9 test', {
    ...vale,
    'user-agent': 'HeadlessChrome/159',
  })
  await post('/games ready 9', { ...vale, 'user-agent': 'HeadlessChrome/159' })
  assertEquals(
    views.points.splice(0).map((p) => [p.blobs![5], p.blobs![7]]),
    [['browser', 'phone'], ['test', 'other']],
  )
  assertEquals(looked, 1)
  for (
    let said of [
      'ready',
      'ready -1',
      'ready 1.23',
      'ready ada',
      'ada 1',
      'stopped 4',
      'left 8',
    ]
  ) await post(`/games ${said}`, vale)
  for (
    let said of [
      'ready 9',
      'died 18',
      'stopped 4',
      'left 8',
      '60',
      '180',
      'tapped 1',
    ]
  ) {
    await post(`/games ${said}`)
  }
  await post('/games tapped 0', vale)
  await post('/games 0', vale)
  await post('/churches died 18', vale)
  await post('/games died 18', from('ada'))
  await post('/pricing 0')
  await post('/games 0', { 'sec-fetch-site': 'cross-site' })
  assertEquals(views.points.length, 0)
})
