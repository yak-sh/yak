// Who visited an app (T-34496, T-34495). One data point per HTML page the
// platform answered, written to Workers Analytics Engine — an aggregate
// column store, not a log — and read back out of it by the SQL API for the
// app's own members. The app door counts served pages with `viewed` and
// answers `/stats` with `stats`; the connector offers `app_stats`.
//
// What a data point carries is the whole privacy rule, and it is short on
// purpose: the app it was a page of, the space and app it was served under,
// the path, the visitor's country, the site that linked them here, and one
// word for what kind of client asked (@yaks/visits/visitor): a request's,
// as the page is answered, and `person` once more where the page ran in a
// browser (`pageRan`). A page that ran also names the browser it ran in, the
// anonymous instrument the app's own cookie already gives every browser
// (@yaks/identity/browser-cookie), and, on that browser's first page, where it first
// came from (@yaks/visits/arrival), so one visitor's pages join up across
// visits and to what that browser later wrote, an order or a sign-up, which
// carries the same instrument (T-7201). Never the IP, never the user-agent
// string itself — a UA is a fingerprint and a class is a word — and never a
// name or an address: a browser is a number, known to the app it visited.
//
// Cloudflare keeps a data point for three months and no longer
// (developers.cloudflare.com/analytics/analytics-engine/limits/), which is the
// retention privacy.html promises. The other limits that bind us: 20 blobs and
// 20 doubles per point, 16 KB of blobs, one index of at most 96 bytes — an eid
// is 36 characters, so the index is the app and the app is what every query
// groups by.
//
// The write is fire-and-forget: `writeDataPoint` returns nothing and blocks
// nothing, so no `ctx.waitUntil` is needed, and a throw here would take a page
// down over a counter. A failure is one log line.
//
// Reading it back is the other half (T-34497): the SQL API, which is a POST of
// SQL text to the account's own endpoint carrying an Account Analytics Read
// token shared with the meter, because both APIs need Account Analytics Read.
// There is no read binding for a dataset. Unset, the
// space page says analytics are not switched on yet and nothing errors.
//
// Every count in this file is `sum(_sample_interval)` and never `count()`.
// Analytics Engine samples under load: it keeps one row and records how many
// that row stands for, so a plain `count()` under-reports a busy app by
// exactly the factor that made it busy, and nothing would say so.
import {
  type Dataset,
  type Engine,
  hedged,
  KEPT_DAYS,
  ran as ranSql,
  type Rows,
  sqlAt,
  write,
} from '@yaks/cloudflare/analytics-engine'
import { failure } from '@yaks/cloudflare/api'
import type { Select } from '@yaks/sql/core'
import * as queries from '@yaks/cloudflare/view-queries'
import {
  APPS,
  DATASET,
  DAYS,
  ROWS,
  TOP,
  topArrived,
  topCountries,
  topFrom,
  topPages,
  totals,
  trailOf,
  whole,
} from '@yaks/cloudflare/view-queries'
import { background, caught } from '@yaks/workerd/defects'
import { elapsed } from '@yaks/workerd/hops'
import { FUNNEL, isView, pointOf, ranOf, type Visited } from './view-point.ts'
import { all, isPerson, kindOf, split } from './visitor.ts'
import type { Tallied } from './admin-visits.ts'
import {
  countRows,
  type Day,
  dayRows,
  FRESH,
  type Line,
  NOT_ON,
  type Stats,
  type Step,
} from '@yaks/dashboard/visit-counts'
import type { Bundle } from '@yaks/graph'
import { arrivalOf, heard, SEEN, told } from './arrival.ts'
import { ADDRESS } from '@yaks/platform/routes'
import type { Bound } from '@yaks/workerd/fetch'

/** What counting visits takes of the host's settings and bindings. */
export type ViewsEnv = Engine & {
  /** where a view is written, and the dataset's name where it is read */
  VIEWS?: Dataset
  VIEWS_DATASET?: string
  /** the cached entrypoint that keeps an app's counts */
  SITE?: Bound
}

/**
 * Count one page view, if it is one. Called with whatever the door is about to
 * answer: only an HTML page answered 200 is a view — a file, a redirect, a
 * refusal and every `/api/` door are not, and the platform's own pages never
 * reach here because they never come back through an app.
 */
export let viewed = (
  env: ViewsEnv,
  req: Request,
  res: Response,
  at: { app: string; space: string; slug: string },
) => {
  if (!isView(res)) return
  write(
    env.VIEWS,
    () => pointOf(req as Visited, res, at),
    (e) => caught(e, { request: 'views write', space: at.space, app: at.slug }),
  )
}

/**
 * A page of an app saying it ran (public/seen.js): one person's visit, counted
 * beside the request `viewed` counted, where a browser posted it, with the
 * browser it ran in. A browser saying so for the first time is told its
 * arrival (@yaks/visits/arrival), from what the page said: the cookie keeps
 * it for the app, and its point says where it came from. Whatever else posts
 * is answered alike and counts nothing. `browser` is the anonymous browser the
 * request's cookie names, read only where a view can be written.
 */
export let pageRan = async (
  env: ViewsEnv,
  req: Request,
  at: { app: string; space: string; slug: string },
  browser: () => Promise<{ via: string } | null>,
  now: Date = new Date(),
): Promise<Response> => {
  let said = await req.text().then((t) => JSON.parse(t.slice(0, 4096)))
    .catch(() => null)
  let res = new Response(null, { status: 204 })
  if (!said || typeof said != 'object' || !isPerson(req)) return res
  // The page's own address, where a custom domain's request was carried to
  // its space's (@yaks/platform/routes `ADDRESS`).
  let page = new URL(req.headers.get(ADDRESS) ?? req.url)
  let had = heard(req.headers.get('cookie'), at.app)
  let first = had ? null : arrivalOf(
    {
      path: typeof said.path == 'string' ? said.path : '',
      from: typeof said.from == 'string' ? said.from : null,
      search: typeof said.search == 'string' ? said.search : null,
    },
    page.host,
    now.toISOString(),
  )
  if (first) {
    res.headers.append(
      'set-cookie',
      told(first, page.pathname.slice(0, -SEEN.length) || '/', at.app),
    )
  }
  if (!env.VIEWS) return res
  let visitor = (await browser())?.via
  write(
    env.VIEWS,
    () => ranOf(req as Visited, said, at, { visitor, first }),
    (e) => caught(e, { request: 'views ran', space: at.space, app: at.slug }),
  )
  return res
}

// ---- reading it back (T-34497) ---------------------------------------------

// Each batch of APPS apps asked by `ask`, at once, the answers one map.
let batched = async <T>(
  apps: string[],
  ask: (apps: string[]) => Promise<Map<string, T>>,
): Promise<Map<string, T>> => {
  let batches = []
  for (let i = 0; i < apps.length; i += APPS) {
    batches.push(apps.slice(i, i + APPS))
  }
  let all = await Promise.all(batches.map(ask))
  return new Map(all.flatMap((m) => [...m]))
}

// An app is an eid, and one in a cache key's path is checked as one, so a key
// names an app or nothing.
let eid = (app: string) => {
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(app)) {
    throw new Error(`not an app: ${app}`)
  }
  return app
}

export let perDay = (
  apps: string[],
  days: number = DAYS,
  dataset: string = DATASET,
): Select => queries.perDay(kindOf, apps, days, dataset)

export let platformDays = (
  days: number = DAYS,
  dataset: string = DATASET,
): Select => queries.platformDays(kindOf, FUNNEL, days, dataset)

export let platformApps = (
  days: number = DAYS,
  dataset: string = DATASET,
): Select => queries.platformApps(kindOf, FUNNEL, days, dataset)

/** One browser's pages of `app` over the counts' whole life ({@link
 * trailOf}), or null where the platform cannot count. */
export let trail = async (
  env: ViewsEnv,
  app: string,
  visitor: string,
): Promise<Step[] | null> => {
  if (!statsOn(env)) return null
  let rows = await ran(
    env,
    trailOf(eid(app), eid(visitor), KEPT_DAYS, env.VIEWS_DATASET ?? DATASET),
  )
  return rows.map((r) => ({
    at: word(r.at),
    path: word(r.path),
    site: word(r.site),
    source: word(r.source),
    country: word(r.country),
  }))
}

let num = (v: unknown) => Number(v) || 0
let word = (v: unknown) => (v == null ? '' : String(v))

export let ran = (env: ViewsEnv, query: Select): Promise<Rows> =>
  elapsed('analytics_wait', () => ranSql(env, query))

let YMD = (t: number) => new Date(t).toISOString().slice(0, 10)

/**
 * The day series, dense: one entry per day in the window whether or not
 * anybody came, so a chart's flat stretches are quiet days rather than gaps.
 * Cloudflare answers a DateTime (`2026-09-01 00:00:00`) and the day is its
 * date part; a day's rows, one a kind of visit, are split
 * (@yaks/visits/visitor `split`) and counted as people's, or every visit
 * where `bots`.
 */
export let daily = (
  rows: Rows,
  days: number,
  now: number = Date.now(),
  bots: boolean = false,
): Day[] => {
  let kinds = new Map<string, Record<string, number>>()
  for (let r of rows) {
    let day = word(r.day).slice(0, 10)
    let of = kinds.get(day) ?? {}
    let kind = word(r.kind)
    of[kind] = (of[kind] ?? 0) + num(r.views)
    kinds.set(day, of)
  }
  let had = new Map(
    [...kinds].map(([day, of]) => {
      let s = split(of)
      return [day, bots ? all(s) : s.people]
    }),
  )
  let out: Day[] = []
  for (let i = days - 1; i >= 0; i--) {
    let day = YMD(now - i * 86_400_000)
    out.push({ day, views: had.get(day) ?? 0 })
  }
  return out
}

// An answer's rows, an app at a time, in the order they came.
let byApp = (rows: Rows, apps: string[]) => {
  let out = new Map(apps.map((app) => [app, [] as Rows]))
  for (let r of rows) out.get(word(r.app))?.push(r)
  return out
}

let lines = (rows: Rows, col: string): Line[] =>
  rows.map((r) => ({ name: word(r[col]), views: num(r.views) }))
    .filter((l) => l.name).slice(0, TOP)

/**
 * The apps one list's answer may have cut short. An answer shorter than its
 * limit holds every row there is. A full one holds only rows at least as busy
 * as its last, so an app whose own TOP-th line is not that busy may have lost
 * lines past the limit.
 */
export let cut = (
  rows: Rows,
  limit: number,
  each: Map<string, Line[]>,
): string[] => {
  if (rows.length < limit) return []
  let least = num(rows[rows.length - 1].views)
  return [...each].filter(([, lines]) => (lines[TOP - 1]?.views ?? 0) < least)
    .map(([app]) => app)
}

// One list for every app, from one query: each app's busiest lines, and an
// app the answer may have cut short asked again alone, where the limit is its
// own.
let listed = async (
  env: ViewsEnv,
  query: typeof topPages,
  col: string,
  apps: string[],
  days: number,
  dataset: string,
  bots: boolean,
) => {
  let limit = apps.length > 1 ? ROWS : TOP
  let rows = await ran(env, query(apps, days, limit, dataset, bots))
  let each = new Map(
    [...byApp(rows, apps)].map(([app, rows]) => [app, lines(rows, col)]),
  )
  await Promise.all(
    cut(rows, limit, each).map(async (app) => {
      each.set(
        app,
        lines(await ran(env, query([app], days, TOP, dataset, bots)), col),
      )
    }),
  )
  return each
}

// Each analytics read belongs to the request that started it. Keep it alive
// to fill the cache if the page answers first. Only its data can be reused.
let remember = <T>(read: Promise<T>, keep: (answer: T) => void): Promise<T> => {
  let result = read.then((answer) => {
    keep(answer)
    return answer
  })
  background(result.then(() => {}, () => {}))
  return result
}

let held = new Map<string, { at: number; stats: Stats }>()

/**
 * Who visited these apps, one answer an app — or `null` where nobody has set
 * CF_ANALYTICS_TOKEN, which is the platform saying analytics are not switched
 * on rather than an error every caller has to handle. People's visits alone,
 * or every visit where `bots`. Only the apps with no answer held are asked
 * about, all of them in the same four queries.
 */
export let statsFor = (
  env: ViewsEnv,
  apps: string[],
  days: number = DAYS,
  now: number = Date.now(),
  bots: boolean = false,
): Promise<Map<string, Stats>> | null => {
  if (!statsOn(env)) return null
  let window = whole(days, KEPT_DAYS)
  let key = (app: string) =>
    `${sqlAt(env)}:${env.VIEWS_DATASET ?? DATASET}:${app}:${window}:${bots}`
  let fresh = (app: string) => {
    let kept = held.get(key(app))
    return kept && now - kept.at < FRESH ? kept.stats : undefined
  }
  let found = new Map<string, Stats>()
  let missing: string[] = []
  for (let app of new Set(apps)) {
    let kept = fresh(app)
    if (kept) found.set(app, kept)
    else missing.push(app)
  }
  let inOrder = () => new Map(apps.map((app) => [app, found.get(app)!]))
  if (!missing.length) return Promise.resolve(inOrder())
  return remember(asked(env, missing, window, now, bots), (answer) => {
    for (let [app, stats] of answer) {
      let id = key(app)
      if ((held.get(id)?.at ?? -Infinity) <= now) {
        held.set(id, { at: now, stats })
      }
      found.set(app, stats)
    }
  }).then(inOrder)
}

/**
 * Every app's views by people over the last `days` ({@link DAYS} by
 * default), one query a batch of {@link APPS}, for the hourly reading to keep
 * on each row: an app absent from the answer had none.
 */
export let visited = (
  env: ViewsEnv,
  apps: string[],
  days: number = DAYS,
): Promise<Map<string, number>> =>
  batched(apps, async (apps) => {
    let rows = await ran(env, totals(apps, days, env.VIEWS_DATASET ?? DATASET))
    return new Map(rows.map((r) => [word(r.app), num(r.views)]))
  })

// The last day's answers, by the apps asked about, held like `held`.
let lastDays = new Map<
  string,
  { at: number; views: Map<string, number> }
>()

/** Each app's views by people over the last day, for a space's Updates
 * (@yaks/dashboard/updates-across),
 * held for {@link FRESH}; `null` where analytics are not switched on. */
export let lastDay = (
  env: ViewsEnv,
  apps: string[],
  now: number = Date.now(),
): Promise<Map<string, number>> | null => {
  if (!env.CF_ANALYTICS_TOKEN || !env.CF_ACCOUNT) return null
  let key = `${sqlAt(env)}:${env.VIEWS_DATASET ?? DATASET}:${
    [...apps].sort().join(',')
  }`
  let kept = lastDays.get(key)
  if (kept && now - kept.at < FRESH) return Promise.resolve(kept.views)
  return remember(visited(env, apps, 1), (views) => {
    if ((lastDays.get(key)?.at ?? -Infinity) <= now) {
      lastDays.set(key, { at: now, views })
    }
  })
}

// ---- one app's answer, kept at the edge (T-143071) -------------------------

// The SQL API answers in 0.2 s at best, so an answer held in one isolate left
// every other isolate, and every one past FRESH, waiting on it. One app's
// answer is kept in Site's cache instead (@yaks/gallery/public-site), as its pages are: fresh
// for FRESH, then answered at once while Site counts again behind the asker,
// for a day. An answer that old says when it was counted (`ago`). Only
// an app's people are told it (the doors below ask first), and Site is
// reachable only through the gateway's binding; the key is the app's eid.
//
// A kept answer comes back in a few ms. One Site has not kept yet is counted
// in a colo of the cache's choosing and costs twice the SQL API's time, so
// past HIT it is counted here as well, and Site's counting goes on behind the
// answer to keep it for the next asker.

/** Longer than Site takes to answer what it keeps. */
export let HIT: number = 60

/** Where Site keeps one app's answer. */
export let COUNTED: string = '/stats/'

// Which shape a kept answer has: a key names it, so Site never answers one
// kept before its split or its kinds changed (T-4019 added `unknown`).
let SHAPE = '?shape=2'

/** The key Site keeps an app's answer over `days` under, people's or every
 * visit (`bots`). */
export let statsAt = (
  app: string,
  days: number = DAYS,
  bots: boolean = false,
): string =>
  `https://site.invalid${COUNTED}${eid(app)}/${whole(days, KEPT_DAYS)}${
    bots ? '/bots' : ''
  }${SHAPE}`

/** How long Site keeps an answer fresh, and then stale while it counts. */
export let KEEP: string = `public, max-age=${FRESH / 1000}, ` +
  'stale-while-revalidate=86400'

/** Where Site keeps the platform's answer over `days` ({@link tallied}),
 * beside each app's. */
export let PLATFORM: string = 'platform'

/** The key Site keeps the platform's answer over `days` under. */
export let platformAt = (days: number = DAYS): string =>
  `https://site.invalid${COUNTED}${PLATFORM}/${whole(days, KEPT_DAYS)}${SHAPE}`

/** Site's half: the answer at a {@link statsAt} key, kept with its app's tag
 * (`tag`) so the app's erasure purges it, or at {@link platformAt}. A failure is never
 * kept. */
export let counted = async (
  env: ViewsEnv,
  path: string,
  tag: (app: string) => string,
): Promise<Response> => {
  let [app, days, bots] = path.slice(COUNTED.length).split('/')
  let unkept = (status: number, said: string) =>
    new Response(said, {
      status,
      headers: { 'cache-control': 'private, no-store' },
    })
  if (!statsOn(env)) return unkept(404, NOT_ON)
  try {
    let window = whole(Number(days), KEPT_DAYS)
    if (app == PLATFORM) {
      return Response.json(await tallied(env, window), {
        headers: { 'cache-control': KEEP },
      })
    }
    let answer = await asked(env, [eid(app)], window, Date.now(), !!bots)
    return Response.json(answer.get(app), {
      headers: { 'cache-control': KEEP, 'cache-tag': tag(app) },
    })
  } catch (e) {
    return unkept(502, e instanceof Error ? e.message : String(e))
  }
}

let statsOn = (env: ViewsEnv) => !!env.CF_ANALYTICS_TOKEN && !!env.CF_ACCOUNT

/** Who visited one app, people or everyone (`bots`): Site's kept answer
 * where Site is bound, else {@link statsFor} asked about it alone. */
export let statsOf = (
  env: ViewsEnv,
  app: string,
  days: number = DAYS,
  now: number = Date.now(),
  bots: boolean = false,
): Promise<Stats> | null =>
  statsOn(env)
    ? kept(
      env,
      statsAt(app, days, bots),
      () =>
        statsFor(env, [app], days, now, bots)!.then((each) => each.get(app)!),
      { app },
    )
    : null

/** Every app's views over the last `days`, as Cloudflare's analytics answer
 * them across the platform at once: by day, space and kind of client, and by
 * app and kind of client. The admin's Visits page tells them apart
 * (@yaks/visits/admin-visits). */
export let tallied = async (
  env: ViewsEnv,
  days: number = DAYS,
  now: number = Date.now(),
): Promise<Tallied> => {
  let dataset = env.VIEWS_DATASET ?? DATASET
  let [daily, apps] = await Promise.all([
    ran(env, platformDays(days, dataset)),
    ran(env, platformApps(days, dataset)),
  ])
  return {
    at: new Date(now).toISOString(),
    days: whole(days, KEPT_DAYS),
    daily: daily.map((r) => ({
      day: word(r.day),
      space: word(r.space),
      kind: word(r.kind),
      views: num(r.views),
    })),
    apps: apps.map((r) => ({
      app: word(r.app),
      kind: word(r.kind),
      views: num(r.views),
    })),
  }
}

/** The platform's visits: Site's kept answer where Site is bound, else
 * {@link tallied} here; null where analytics are not switched on. */
export let platformOf = (
  env: ViewsEnv,
  days: number = DAYS,
): Promise<Tallied> | null =>
  statsOn(env)
    ? kept(env, platformAt(days), () => tallied(env, days), {
      app: PLATFORM,
    })
    : null

// The answer Site keeps at `key`, or `here`'s where Site is slower than HIT
// or not bound; Site's counting goes on behind to keep it for the next asker.
let kept = <T>(
  env: ViewsEnv,
  key: string,
  here: () => Promise<T>,
  tags: { app: string },
): Promise<T> => {
  let site = env.SITE
  if (!site) return here()
  let held = (async () => {
    let res = await site.fetch(new Request(key))
    if (!res.ok) {
      throw failure(
        res,
        `analytics ${res.status}: ${(await res.text()).slice(0, 200)}`,
      )
    }
    return await res.json() as T
  })()
  background(
    held.then(() => {}, (e) => caught(e, { request: 'views keep', ...tags })),
  )
  return elapsed(
    'analytics_wait',
    () => hedged(() => held, HIT, undefined, here),
  )
}

// Five questions, five queries a batch of APPS apps: one round trip's worth
// of waiting, and a second only for an app a list cut short.
let asked = (
  env: ViewsEnv,
  apps: string[],
  days: number,
  now: number,
  bots: boolean,
): Promise<Map<string, Stats>> =>
  batched(apps, (apps) => askedOf(env, apps, days, now, bots))

// The window's views of one app by kind of visit, from its days' rows.
let kinds = (rows: Rows) => {
  let of: Record<string, number> = {}
  for (let r of rows) of[word(r.kind)] = (of[word(r.kind)] ?? 0) + num(r.views)
  return of
}

let askedOf = async (
  env: ViewsEnv,
  apps: string[],
  days: number,
  now: number,
  bots: boolean,
): Promise<Map<string, Stats>> => {
  let dataset = env.VIEWS_DATASET ?? DATASET
  let list = (query: typeof topPages, col: string) =>
    listed(env, query, col, apps, days, dataset, bots)
  let [day, pages, from, arrived, countries] = await Promise.all([
    ran(env, perDay(apps, days, dataset)).then((rows) => byApp(rows, apps)),
    list(topPages, 'path'),
    list(topFrom, 'site'),
    // A browser's first page is a person's alone, bots or not.
    listed(env, topArrived, 'source', apps, days, dataset, false),
    list(topCountries, 'country'),
  ])
  return new Map(apps.map((app) => {
    let series = daily(day.get(app)!, days, now, bots)
    return [app, {
      at: new Date(now).toISOString(),
      days,
      bots,
      total: series.reduce((n, d) => n + d.views, 0),
      split: split(kinds(day.get(app)!)),
      daily: series,
      pages: pages.get(app)!,
      from: from.get(app)!,
      arrived: arrived.get(app)!,
      countries: countries.get(app)!,
    }]
  }))
}

/**
 * What the page and the tool both say when the token is not set. Said once,
 * in @yaks/dashboard/visit-counts, so the doors cannot say different things.
 */
export { NOT_ON }

/**
 * The views of each of `apps` in the space `space`, as its Visits page holds
 * them (@yaks/dashboard/visit-counts): in the same four queries as
 * {@link statsFor}, or that the platform cannot say, where analytics are not
 * switched on or the read failed. A failure is reported, not thrown: the page
 * does not go down because Cloudflare's analytics did.
 */
export let visitRows = async (
  env: ViewsEnv,
  space: string,
  apps: string[],
  bots: boolean = false,
): Promise<Bundle[]> => {
  if (!apps.length) return countRows(space, new Map(), bots)
  let asked = statsFor(env, apps, DAYS, Date.now(), bots)
  try {
    return countRows(space, asked && await asked, bots)
  } catch (e) {
    caught(e, { request: 'views' })
    return countRows(space, null, bots)
  }
}

/** The last day's views of each of `apps` of the space `space`, as rows
 * (@yaks/dashboard/visit-counts `dayRows`): none counted where the platform
 * cannot say, or its analytics did not answer. */
export let visitDayRows = async (
  env: ViewsEnv,
  space: string,
  apps: string[],
): Promise<Bundle[]> => {
  if (!apps.length) return dayRows(space, new Map())
  let asked = lastDay(env, apps)
  try {
    return dayRows(space, asked && await asked)
  } catch (e) {
    caught(e, { request: 'views last day' })
    return dayRows(space, null)
  }
}

// ---- the door and tool ----------------------------------------------------

// Who visited, at the app's own address. The app's people, whatever its access
// says: a public app's pages are the world's to read and its visitor counts
// are not, so this asks for a role rather than for read access. Not switched
// on is a sentence and a 200, never a failure — the page showing it has
// nothing to do about a secret nobody set.
export let stats = async <E extends ViewsEnv>(at: {
  env: E
  req: Request
  path: string
  app: { eid: string }
  who: { role: unknown }
  refuse: (what?: string) => Promise<Response>
  json: (status: number, code: string, says?: string) => Response
}): Promise<Response | null> => {
  if (at.path != '/stats') return null
  if (!at.who.role) return at.refuse('not_a_reader')
  let q = new URL(at.req.url).searchParams
  let days = q.get('days')
  let asked = statsOf(
    at.env,
    at.app.eid,
    days ? Number(days) : undefined,
    Date.now(),
    q.has('bots'),
  )
  if (!asked) return Response.json({ on: false, say: NOT_ON })
  try {
    return Response.json({ on: true, ...await asked })
  } catch (e) {
    caught(e, { request: 'views read' })
    return at.json(502, 'refused', e instanceof Error ? e.message : String(e))
  }
}
