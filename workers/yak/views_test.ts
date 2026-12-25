/// <reference lib="deno.ns" />
// What a page view is written down as, and what it is never written down as
// (views.ts, T-34496). The shape is the privacy promise: six blobs, one index,
// no IP, no visitor id, no user-agent string — so it is pinned here rather
// than left to whoever edits the call site next.
// The other half is what is asked of the SQL API (T-34497): every count is
// `sum(_sample_interval)` rather than `count()`, or a busy app under-reports
// by exactly the factor that made it busy — so the queries are pinned too.
import { clock, test, until } from '@yaks/testing'
import { analytics } from '@yaks/sql/analytics'
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
  assertThrows,
} from '@std/assert'
import { hedged, sqlAt } from '@yaks/cloudflare/analytics-engine'
import {
  APPS,
  ROWS,
  TOP,
  topCountries,
  topFrom,
  topPages,
} from '@yaks/cloudflare/view-queries'
import { point } from '@yaks/cloudflare/view-point'
import { referred } from '@yaks/visits/arrival'
import type { Env } from './env.ts'
import { fetch as siteFetch } from './site.ts'
import { SINCE } from '@yaks/visits/visitor'
import { seal } from '@yaks/platform/seal'
import {
  cut,
  daily,
  KEEP,
  lastDay,
  pageRan,
  perDay,
  platformApps,
  platformDays,
  ran,
  stats,
  statsFor,
  statsOf,
  trail,
  viewed,
  visited,
} from './views.ts'
import { ago, FRESH, NOT_ON } from '@yaks/dashboard/visit-counts'

test('referred: the host, never the path — and never ourselves', () => {
  assertEquals(
    referred('https://news.example.com/a/story?q=my+search', 'ada.yaks.app'),
    'news.example.com',
  )
  assertEquals(referred('https://ada.yaks.app/recipes/', 'ada.yaks.app'), '')
  assertEquals(referred(null, 'ada.yaks.app'), '')
  assertEquals(referred('not a url', 'ada.yaks.app'), '')
})

let A_VIEW = {
  app: 'a0000000-0000-4000-8000-00000000000a',
  space: 'ada',
  slug: 'cookbook',
  path: '/cookbook/dinner',
  country: 'US',
  from: 'news.example.com',
  client: 'browser',
  status: 200,
}

test('point: the columns, in the order the queries read them', () => {
  assertEquals(point(A_VIEW), {
    indexes: [A_VIEW.app],
    blobs: [
      'ada',
      'cookbook',
      '/cookbook/dinner',
      'US',
      'news.example.com',
      'browser',
    ],
    doubles: [200],
  })
})

// developers.cloudflare.com/analytics/analytics-engine/limits/: 20 blobs,
// 20 doubles, one index of at most 96 bytes, 16 KB of blobs all together. A
// point over any of those is not recorded, and nothing would say so.
test('point: inside every Analytics Engine limit, even given junk', () => {
  let long = (n: number) => 'x'.repeat(n)
  let p = point({
    ...A_VIEW,
    path: `/${long(20_000)}`,
    from: long(5_000),
    country: long(5_000),
  })
  assertEquals(p.indexes.length, 1)
  assert(
    new TextEncoder().encode(p.indexes[0]).length <= 96,
    'the index is an eid and must fit in 96 bytes',
  )
  assert(p.blobs.length <= 20, 'at most 20 blobs')
  assert(p.doubles.length <= 20, 'at most 20 doubles')
  let bytes = p.blobs.reduce(
    (n, b) => n + new TextEncoder().encode(b).length,
    0,
  )
  assert(bytes <= 16 * 1024, `blobs are ${bytes} bytes, over the 16 KB budget`)
})

// ---- reading it back -------------------------------------------------------

let APP = A_VIEW.app
let CHROME =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ' +
  '(KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'
// What a visit is, by its word and when it was written
// (@yaks/visits/visitor `kindOf`).
let EARLY = `timestamp < toDateTime('${SINCE}')`
let KIND = `if(blob6 = 'browser' AND ${EARLY}, 'early', ` +
  `if(blob6 = 'person' AND ${EARLY}, 'ran', blob6))`
let BOX = 'b0000000-0000-4000-8000-00000000000b'
let ONE = [APP]

test('every query counts sampled rows, never rows', () => {
  for (
    let sql of [
      perDay(ONE),
      topPages(ONE),
      topFrom(ONE),
      topCountries(ONE),
    ].map(analytics)
  ) {
    assert(
      sql.includes('sum(_sample_interval)'),
      `a count that is not sampled: ${sql}`,
    )
    assert(!/\bcount\(\)/.test(sql), `a raw count(): ${sql}`)
    assert(
      sql.includes(`index1 IN ('${APP}')`),
      `not scoped to the app: ${sql}`,
    )
    assert(sql.includes('FROM yak_views'), sql)
  }
})

test('the four queries, in full', () => {
  assertEquals(
    analytics(perDay([APP, BOX], 7)),
    'SELECT index1 AS app, ' +
      "toStartOfInterval(timestamp, INTERVAL '1' DAY) AS day, " +
      `${KIND} AS kind, sum(_sample_interval) AS views ` +
      `FROM yak_views WHERE index1 IN ('${APP}', '${BOX}') ` +
      "AND timestamp >= NOW() - INTERVAL '7' DAY " +
      'GROUP BY app, day, kind ORDER BY day',
  )
  // A list counts people's visits, or every request where bots are shown.
  let pages = (bots: boolean) =>
    'SELECT index1 AS app, blob3 AS path, sum(_sample_interval) AS views ' +
    `FROM yak_views WHERE index1 IN ('${APP}') ` +
    "AND timestamp >= NOW() - INTERVAL '30' DAY " +
    (bots ? "AND blob6 != 'person' " : "AND blob6 = 'person' ") +
    'GROUP BY app, path ORDER BY views DESC LIMIT 3'
  assertEquals(analytics(topPages(ONE, 30, 3)), pages(false))
  assertEquals(analytics(topPages(ONE, 30, 3, 'yak_views', true)), pages(true))
  // A direct visit refers nothing and an unknown country is not a country, so
  // both lists drop the empty column rather than leading with it.
  let text = (q: typeof topFrom) => analytics(q(ONE))
  assert(text(topFrom).includes("AND blob5 != ''"), text(topFrom))
  assert(text(topCountries).includes("AND blob4 != ''"), text(topCountries))
  assert(!text(topPages).includes("blob3 != ''"), 'every view has a path')
})

test("the platform's two queries name no app and leave out its funnel's steps", () => {
  assertEquals(
    analytics(platformDays(7)),
    "SELECT toStartOfInterval(timestamp, INTERVAL '1' DAY) AS day, " +
      `blob1 AS space, ${KIND} AS kind, sum(_sample_interval) AS views ` +
      "FROM yak_views WHERE index1 != 'yaks.app' " +
      "AND timestamp >= NOW() - INTERVAL '7' DAY " +
      'GROUP BY day, space, kind ORDER BY day LIMIT 10000',
  )
  assertEquals(
    analytics(platformApps(30)),
    `SELECT index1 AS app, ${KIND} AS kind, sum(_sample_interval) AS views ` +
      "FROM yak_views WHERE index1 != 'yaks.app' " +
      "AND timestamp >= NOW() - INTERVAL '30' DAY " +
      'GROUP BY app, kind ORDER BY views DESC LIMIT 10000',
  )
})

test('nothing reaches the SQL text unshaped', () => {
  // There are no bound parameters, so a value that could end its literal is
  // refused rather than written.
  assertThrows(() => analytics(perDay(["' OR 1=1 --"])))
  // A window is clamped to what Cloudflare still holds, and a junk one is a
  // day rather than a syntax error.
  let days = (n: number) => analytics(perDay(ONE, n))
  assert(days(9999).includes("INTERVAL '90' DAY"))
  assert(days(-3).includes("INTERVAL '1' DAY"))
  assert(days(NaN).includes("INTERVAL '1' DAY"))
  assert(analytics(topPages(ONE, 30, 1e9)).includes(`LIMIT ${ROWS}`))
})

test("the endpoint is the account's own", () => {
  assertEquals(
    sqlAt({ CF_ACCOUNT: 'acc0unt' } as Env),
    'https://api.cloudflare.com/client/v4/accounts/acc0unt/analytics_engine/sql',
  )
  // A probe aims it somewhere else, the way MAIL_API is aimed.
  assertEquals(
    sqlAt(
      { CF_ACCOUNT: 'acc0unt', ANALYTICS_API: 'http://127.0.0.1:9' } as Env,
    ),
    'http://127.0.0.1:9/accounts/acc0unt/analytics_engine/sql',
  )
})

test("daily: a dense series of people's visits, or every visit", () => {
  let now = Date.parse('2026-09-06T11:00:00Z')
  // Cloudflare answers a DateTime, and a wide number as a string; a day a
  // row a kind of visit.
  let rows = [
    { day: '2026-09-06 00:00:00', kind: 'person', views: '12' },
    { day: '2026-09-06 00:00:00', kind: 'browser', views: 15 },
    { day: '2026-09-06 00:00:00', kind: 'bot', views: 40 },
    { day: '2026-09-04 00:00:00', kind: 'early', views: 3 },
    { day: '2026-09-04 00:00:00', kind: 'ran', views: 1 },
    { day: '2026-09-04 00:00:00', kind: 'verified', views: 1 },
  ]
  let views = (bots: boolean) =>
    daily(rows, 4, now, bots).map((d) => [d.day, d.views])
  // Before pages said they ran, only one that did is a person's; the other
  // two a browser asked for are unknown.
  assertEquals(views(false), [
    ['2026-09-03', 0],
    ['2026-09-04', 1],
    ['2026-09-05', 0],
    ['2026-09-06', 12],
  ])
  assertEquals(views(true), [
    ['2026-09-03', 0],
    ['2026-09-04', 4],
    ['2026-09-05', 0],
    ['2026-09-06', 55],
  ])
})

// The fake SQL API: what it was asked, and what it answers.
let sql = (
  answer: (
    q: string,
    headers: Headers,
  ) =>
    | { status?: number; body: string }
    | Promise<{ status?: number; body: string }>,
) => {
  let asked: string[] = []
  let real = globalThis.fetch
  globalThis.fetch = ((_to: string | Request, init?: RequestInit) => {
    asked.push(String(init?.body ?? ''))
    return Promise.resolve(
      answer(asked[asked.length - 1], new Headers(init?.headers)),
    ).then((said) => new Response(said.body, { status: said.status ?? 200 }))
  }) as typeof fetch
  return { asked, done: () => void (globalThis.fetch = real) }
}

let env = (vars: Partial<Env> = {}) =>
  ({ CF_ACCOUNT: 'acc0unt', CF_ANALYTICS_TOKEN: 'a token', ...vars }) as Env

test('staging analytics reads and cached counts stay in their dataset', async () => {
  // Its own app, so a module that ran this file before holds no answer.
  let app = crypto.randomUUID()
  let api = sql((q) => ({
    body: JSON.stringify({
      data: [{
        app,
        day: '2026-09-06',
        kind: 'person',
        views: q.includes('FROM yak_views_staging ') ? 2 : 9,
      }],
    }),
  }))
  try {
    let now = Date.parse('2026-09-06T12:00:00Z')
    assertEquals((await statsOf(env(), app, 7, now))?.total, 9)
    assertEquals(
      (await statsOf(env({ VIEWS_DATASET: 'yak_views_staging' }), app, 7, now))
        ?.total,
      2,
    )
    assertEquals(api.asked.length, 10)
    assert(
      api.asked.slice(5).every((q) => q.includes('FROM yak_views_staging ')),
    )
    assertThrows(() =>
      analytics(perDay(ONE, 7, 'yak_views; DROP TABLE yak_views'))
    )
  } finally {
    api.done()
  }
})

test('visits authenticate with the platform analytics reader', async () => {
  let api = sql((_q, headers) => {
    assertEquals(headers.get('authorization'), 'Bearer a token')
    return { body: JSON.stringify({ data: [{ views: 7 }] }) }
  })
  try {
    assertEquals(await ran(env(), perDay(ONE)), [{ views: 7 }])
  } finally {
    api.done()
  }
})

test('a dataset nobody has written to is no views, not a failure', async () => {
  let api = sql(() => ({ status: 404, body: 'unknown table yak_views' }))
  try {
    assertEquals(await ran(env(), perDay(ONE)), [])
  } finally {
    api.done()
  }
})

test('a refusal from the SQL API is said, not swallowed', async () => {
  let api = sql(() => ({ status: 400, body: 'syntax error at line 1' }))
  try {
    await assertRejects(() => ran(env(), perDay(ONE)), Error, 'analytics 400')
  } finally {
    api.done()
  }
})

test('with no token there is nothing to ask, and one sentence to say', () => {
  assertEquals(statsOf(env({ CF_ANALYTICS_TOKEN: undefined }), APP), null)
  assertEquals(statsOf(env({ CF_ACCOUNT: undefined }), APP), null)
  assert(NOT_ON.includes('not switched on'))
})

// The apps a query names, and the list it asks for.
let named = (q: string) =>
  q.match(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g)!
let asks = (q: string) => q.match(/ AS (day|path|site|source|country),/)![1]

test('every app of a page is asked about in the same five queries', async () => {
  // Their own apps, so a module that ran this file before holds no answer.
  let [app, box] = [crypto.randomUUID(), crypto.randomUUID()]
  let api = sql((q) => ({
    body: JSON.stringify({
      data: asks(q) == 'day'
        ? [
          { app: app, day: '2026-09-06 00:00:00', kind: 'person', views: 3 },
          { app: box, day: '2026-09-06 00:00:00', kind: 'early', views: 5 },
          { app: box, day: '2026-09-06 00:00:00', kind: 'bot', views: 8 },
        ]
        : asks(q) == 'path'
        ? [
          { app: box, path: '/box/', views: 5 },
          { app: app, path: '/cookbook/', views: 3 },
        ]
        : [],
    }),
  }))
  try {
    let all = await statsFor(
      env(),
      [app, box],
      3,
      Date.parse('2026-09-06T12:00:00Z'),
    )
    assertEquals(api.asked.length, 5)
    assert(
      api.asked.every((q) => named(q).length == 2),
      'one query per question',
    )
    assertEquals(all?.get(app)?.total, 3)
    assertEquals(all?.get(app)?.pages, [{ name: '/cookbook/', views: 3 }])
    // A browser's requests from before pages said they ran are unknown.
    assertEquals(all?.get(box)?.total, 0)
    assertEquals(all?.get(box)?.split, {
      people: 0,
      bots: 8,
      verified: 0,
      unknown: 5,
    })
    assertEquals(all?.get(box)?.pages, [{ name: '/box/', views: 5 }])
    // Held for a few minutes: asked again, nothing is asked.
    await statsOf(env(), box, 3, Date.parse('2026-09-06T12:01:00Z'))
    assertEquals(api.asked.length, 5)
  } finally {
    api.done()
  }
})

test("with bots shown, an app's lists count every visit, held apart", async () => {
  let app = crypto.randomUUID()
  let api = sql((q) => ({
    body: JSON.stringify({
      data: asks(q) == 'day'
        ? [
          { app, day: '2026-09-06 00:00:00', kind: 'person', views: 2 },
          { app, day: '2026-09-06 00:00:00', kind: 'browser', views: 9 },
        ]
        : [],
    }),
  }))
  try {
    let now = Date.parse('2026-09-06T12:00:00Z')
    let people = (await statsFor(env(), [app], 3, now))!.get(app)!
    let all = (await statsFor(env(), [app], 3, now, true))!.get(app)!
    assertEquals([people.bots, people.total], [false, 2])
    assertEquals([all.bots, all.total], [true, 9])
    assertEquals(all.split, { people: 2, bots: 7, verified: 0, unknown: 0 })
    assertEquals(api.asked.length, 10)
    // Where browsers first came from is a person's first page, bots or not.
    let lists = api.asked.slice(5).filter((q) =>
      !['day', 'source'].includes(asks(q))
    )
    assert(lists.every((q) => q.includes("blob6 != 'person'")), lists[0])
  } finally {
    api.done()
  }
})

test('a platform of apps is asked about in queries the SQL API takes', async () => {
  let apps = Array.from({ length: APPS * 2 + 1 }, () => crypto.randomUUID())
  let api = sql((q) => {
    assert(q.length <= 10000, `${q.length} characters`)
    return {
      body: JSON.stringify({
        data: named(q).map((app) => ({
          app,
          day: '2026-09-06',
          kind: 'person',
          views: 1,
        })),
      }),
    }
  })
  try {
    let views = await visited(env(), apps)
    assertEquals(api.asked.length, 3)
    assertEquals(apps.filter((app) => views.get(app) == 1).length, apps.length)
    let all = await statsFor(
      env(),
      apps,
      3,
      Date.parse('2026-09-06T12:00:00Z'),
    )
    assertEquals(api.asked.length, 3 + 3 * 5)
    assertEquals(
      apps.filter((app) => all?.get(app)?.total == 1).length,
      apps.length,
    )
  } finally {
    api.done()
  }
})

test('cut: the apps a full answer may have lost lines of', () => {
  let ten = (views: number) =>
    Array.from({ length: TOP }, (_, i) => ({ name: `/${i}`, views }))
  let each = new Map([
    ['busy', ten(3)],
    ['tied', ten(2)],
    ['quiet', [{ name: '/', views: 2 }]],
  ])
  let rows = (...views: number[]) => views.map((views) => ({ views }))
  // Shorter than its limit, the answer holds every row there is.
  assertEquals(cut(rows(3, 2), 3, each), [])
  // Full, and a row past it may be as busy as 2: the quiet app's next line
  // may be one, and the tied app's tenth is as busy as any it could lose.
  assertEquals(cut(rows(3, 3, 2), 3, each), ['quiet'])
  assertEquals(cut(rows(3, 3, 3), 3, each), ['tied', 'quiet'])
})

test('hedged: a slow asking is asked again, and a quick failure is not', async () => {
  let time = clock()
  let n = 0
  let stalled = Promise.withResolvers<string>()
  let ask = () => ++n == 1 ? stalled.promise : Promise.resolve('again')
  let answer = hedged(ask, 1500, time.after)
  await time.advance(1499)
  assertEquals(n, 1)
  await time.advance(1)
  assertEquals(await answer, 'again')
  assertEquals(n, 2)
  stalled.resolve('late')

  let failed = 0
  let failing = () => (failed++, Promise.reject(new Error('no')))
  await assertRejects(() => hedged(failing, 1500, time.after), Error, 'no')
  assertEquals(
    await hedged(() => Promise.resolve('first'), 1500, time.after),
    'first',
  )
  await time.advance(1500)
  assertEquals(failed, 1)
})

// ---- the door and counter -------------------------------------------------

// The door, asked the way apps.ts asks it. A member on a platform with no
// analytics token set gets the sentence and a 200; somebody with no role in
// the space is refused; a path outside this door passes through as
// null, which is what lets the kernel go on to its own doors.
test('the /stats door only shares counts with app members', async () => {
  let at = (path: string, role: string | null) =>
    ({
      env: {} as Env,
      req: new Request('https://one.yaks.app/app/api' + path),
      path,
      space: { slug: 'one', store: 'one' },
      app: { eid: 'e', slug: 'app' },
      who: { person: role ? 'p' : null, role },
      refuse: () => Promise.resolve(new Response(null, { status: 403 })),
      json: (status: number) => new Response(null, { status }),
    }) as never

  assertEquals(await stats(at('/elsewhere', 'owner')), null)
  assertEquals((await stats(at('/stats', null)))?.status, 403)
  let said = await stats(at('/stats', 'viewer'))
  assertEquals(said?.status, 200)
  assertEquals(await said?.json(), { on: false, say: NOT_ON })
})

// The counter, told the way apps.ts tells it, on the way out of a request that
// is already answered.
test('the counter records HTML pages and skips files and redirects', () => {
  let wrote: unknown[] = []
  let env = {
    VIEWS: { writeDataPoint: (p: unknown) => void wrote.push(p) },
  } as unknown as Env
  let page = (type: string, status = 200) =>
    new Response('<!doctype html>', {
      status,
      headers: { 'content-type': type },
    })
  let at = { app: 'e', space: 'one', slug: 'app' }

  viewed(
    env,
    new Request('https://one.yaks.app/app/cakes'),
    page('text/html; charset=utf-8'),
    at,
  )
  assertEquals(wrote.length, 1)
  assertEquals((wrote[0] as { indexes: string[] }).indexes, ['e'])

  // Not a page: a stylesheet, and a redirect. Neither is a visit.
  viewed(
    env,
    new Request('https://one.yaks.app/app/app.css'),
    page('text/css'),
    at,
  )
  viewed(
    env,
    new Request('https://one.yaks.app/app'),
    page('text/html', 302),
    at,
  )
  assertEquals(wrote.length, 1)
})

test("a page that ran is a person's visit, where a browser said so", async () => {
  let wrote: { blobs: string[] }[] = []
  let SECRET = 'a-secret'
  let env = {
    VIEWS: { writeDataPoint: (p: { blobs: string[] }) => void wrote.push(p) },
    SESSION_SECRET: SECRET,
  } as unknown as Env
  let at = { app: 'e', space: 'one', slug: 'app' }
  let via = crypto.randomUUID()
  let browser = `yak_session=${await seal('browser', {
    via,
    exp: Date.now() / 1000 + 600,
  }, SECRET)}`
  let ran = (ua: string, body: string, cookie = browser) =>
    pageRan(
      env,
      Object.assign(
        new Request('https://one.yaks.app/app/_web/seen', {
          method: 'POST',
          headers: { 'user-agent': ua, cookie },
          body,
        }),
        { cf: { country: 'NZ' } },
      ),
      at,
      new Date('2026-12-09T14:42:14.000Z'),
    )
  let said = (path: string) =>
    JSON.stringify({
      path,
      search: '?utm_source=news&utm_campaign=winter&q=cake',
      from: 'https://news.example.com/story?q=cake',
    })
  // A browser's first page: counted with the browser and where it first came
  // from, which its app's own cookie keeps from now on.
  let first = await ran(CHROME, said('/app/cakes'))
  assertEquals(first.status, 204)
  let kept = first.headers.get('set-cookie')!
  assert(kept.startsWith('yak_arrived_e='), kept)
  assertEquals(
    kept.split('; ').slice(1),
    ['Path=/app', 'Max-Age=34560000', 'Secure', 'HttpOnly', 'SameSite=Lax'],
  )
  // Its next page says only the browser.
  let again = await ran(CHROME, said('/app/pies'), `${browser}; ${kept}`)
  assertEquals(again.headers.get('set-cookie'), null)
  let row = ['one', 'app', '', 'NZ', 'news.example.com', 'person']
  assertEquals(wrote.map((p) => p.blobs), [
    [...row.with(2, '/app/cakes'), 'news//winter', '', '', via, 'news'],
    [...row.with(2, '/app/pies'), '', '', '', via, ''],
  ])
  // A script posting the same counts nothing and keeps nothing, nor does a
  // post that says nothing, and each is answered alike.
  for (let [ua, body] of [['curl/8.7.1', said('/x')], [CHROME, 'not json']]) {
    let res = await ran(ua, body)
    assertEquals([res.status, res.headers.get('set-cookie')], [204, null])
  }
  assertEquals(wrote.length, 2)
})

test("one browser's trail is its pages that ran, oldest first", async () => {
  let [app, visitor] = [crypto.randomUUID(), crypto.randomUUID()]
  let api = sql(() => ({
    body: JSON.stringify({
      data: [
        {
          at: '2026-12-09 14:42:14',
          path: '/book',
          site: 'www.google.com',
          source: 'google.com',
          country: 'US',
        },
        {
          at: '2026-12-09 14:44:58',
          path: '/contact',
          site: '',
          source: '',
          country: 'US',
        },
      ],
    }),
  }))
  try {
    let steps = await trail(env(), app, visitor)
    assertEquals(steps?.map((s) => [s.path, s.source]), [
      ['/book', 'google.com'],
      ['/contact', ''],
    ])
    let [q] = api.asked
    assert(q.includes(`blob10 = '${visitor}'`), q)
    assert(q.includes("blob6 = 'person'"), q)
    assertEquals(
      await trail(env({ CF_ANALYTICS_TOKEN: undefined }), app, visitor),
      null,
    )
  } finally {
    api.done()
  }
})

test('the last day’s visits are one query over a day, held for a few minutes', async () => {
  let [app, other] = [crypto.randomUUID(), crypto.randomUUID()]
  let api = sql(() => ({
    body: JSON.stringify({ data: [{ app, views: 86 }] }),
  }))
  try {
    let now = Date.parse('2026-11-05T12:00:00Z')
    let views = await lastDay(env(), [app, other], now)
    assertEquals([views?.get(app), views?.get(other)], [86, undefined])
    await lastDay(env(), [other, app], now + 60_000)
    assertEquals(api.asked.length, 1)
    assertStringIncludes(api.asked[0], "INTERVAL '1' DAY")
    assertEquals(lastDay(env({ CF_ANALYTICS_TOKEN: undefined }), [app]), null)
  } finally {
    api.done()
  }
})

test('a last-day read can finish and fill the cache while an earlier read is still pending', async () => {
  let app = crypto.randomUUID()
  let earlier = Promise.withResolvers<{ body: string }>()
  let body = (views: number) => JSON.stringify({ data: [{ app, views }] })
  let calls = 0
  let api = sql(() => ++calls == 1 ? earlier.promise : { body: body(12) })
  try {
    let now = Date.parse('2026-11-05T12:00:00Z')
    let first = lastDay(env(), [app], now)
    let next = lastDay(env(), [app], now + 1)
    assertEquals(api.asked.length, 2)
    assertEquals((await next)?.get(app), 12)
    earlier.resolve({ body: body(9) })
    assertEquals((await first)?.get(app), 9)
    assertEquals((await lastDay(env(), [app], now + 2))?.get(app), 12)
    assertEquals(api.asked.length, 2)
  } finally {
    earlier.resolve({ body: body(9) })
    api.done()
  }
})

// Site's cache as Cloudflare keeps it for the entrypoint: by URL, while the
// answer says public. Answering stale while it counts again is Cloudflare's.
let edge = (site: (req: Request) => Promise<Response>) => {
  let held = new Map<string, Response>()
  return {
    held,
    fetch: async (req: Request) => {
      let hit = held.get(req.url)
      if (hit) return hit.clone()
      let got = await site(req)
      if (got.headers.get('cache-control')?.startsWith('public')) {
        held.set(req.url, got.clone())
      }
      return got
    },
  }
}

test("one app's counts are kept at Site, so an isolate's first ask waits on none", async () => {
  let app = crypto.randomUUID()
  let answer = (q: string) => ({
    body: JSON.stringify({
      data: asks(q) == 'day'
        ? [{
          app,
          day: new Date().toISOString().slice(0, 10),
          kind: 'person',
          views: 4,
        }]
        : [],
    }),
  })
  let api = sql(answer)
  try {
    let site = edge((req) => siteFetch(req, on))
    let on = env({ SITE: site as unknown as Env['SITE'] })
    assertEquals((await statsOf(on, app, 7))?.total, 4)
    assertEquals(api.asked.length, 5)
    // Asked again past the few minutes an isolate holds it, Site answers.
    let later = Date.now() + 2 * FRESH
    assertEquals((await statsOf(on, app, 7, later))?.total, 4)
    assertEquals(api.asked.length, 5)
    let held = [...site.held.values()][0]
    assertEquals(held.headers.get('cache-control'), KEEP)
    assertEquals(held.headers.get('cache-tag'), `app:${app}`)
    // A refusal is said, and never kept.
    api.done()
    api = sql(() => ({ status: 400, body: 'syntax error' }))
    await assertRejects(
      () => statsOf(on, crypto.randomUUID(), 7)!,
      Error,
      'analytics 400',
    )
    assertEquals(site.held.size, 1)
  } finally {
    api.done()
  }
})

test('an answer Site has not kept yet is counted here as well, and kept behind it', async () => {
  let app = crypto.randomUUID()
  let api = sql((q) => ({
    body: JSON.stringify({
      data: asks(q) == 'day'
        ? [{
          app,
          day: new Date().toISOString().slice(0, 10),
          kind: 'person',
          views: 2,
        }]
        : [],
    }),
  }))
  try {
    let missed = Promise.withResolvers<void>()
    let site = edge(async (req) => {
      await missed.promise
      return siteFetch(req, on)
    })
    let on = env({ SITE: site as unknown as Env['SITE'] })
    assertEquals((await statsOf(on, app, 7))?.total, 2)
    assertEquals(site.held.size, 0)
    missed.resolve()
    await until(() => site.held.size == 1)
  } finally {
    api.done()
  }
})

test('an answer older than a few minutes says when it was counted', () => {
  let now = Date.parse('2026-11-06T12:00:00Z')
  let at = (minutes: number) => ({
    at: new Date(now - minutes * 60_000).toISOString(),
  })
  assertEquals(ago(at(1), now), '')
  assertEquals(ago(at(42), now), ' (counted 42 minutes ago)')
  assertEquals(ago(at(300), now), ' (counted 5 hours ago)')
})
