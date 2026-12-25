// Analytics Engine SQL for visits. The caller supplies the rollout-era
// classification and the funnel index excluded from platform-wide totals.
import { interval } from '@yaks/sql/analytics'
import {
  among,
  and,
  as,
  col,
  desc,
  eq,
  type Expr,
  fn,
  ge,
  lit,
  ne,
  op,
  type Select,
  select,
  table,
} from '@yaks/sql/core'
import { COUNT, KEPT_DAYS } from './analytics-engine.ts'
import {
  CLIENT,
  COUNTRY,
  FROM,
  PATH,
  SOURCE,
  SPACE,
  VISITOR,
} from './view-point.ts'

type ViewKind = (client: Expr, timestamp: Expr) => Expr

export let whole = (n: number, most: number): number =>
  Math.max(1, Math.min(most, Math.floor(n) || 1))

/** The dataset the queries below read. wrangler.toml binds it as views. */
export let DATASET: string = 'yak_views'

/**
 * The window a creator is shown, and the longest one they may ask for — past
 * KEPT_DAYS there is nothing to read, so asking for more is a slower way to
 * see the same thing.
 */
export let DAYS: number = 30

/**
 * How many rows a "top" list is. Enough to see the shape, short enough to read
 * on a phone.
 */
export let TOP: number = 10

/**
 * How many rows one list may come back with when it is asked for several apps
 * at once. The SQL API has no `LIMIT … BY` and no window functions, so no
 * query can say "ten an app": it says the busiest rows across all of them, this
 * many, and an app whose own ten may lie past them is asked again alone
 * (`cut`). One app's crawler following relative links can leave thousands of
 * one-visit paths, and this is what keeps them out of the answer.
 */
export let ROWS: number = 1000

/**
 * How many apps one query names. The SQL API refuses SQL longer than 10000
 * characters, and each app is 40 of them (`'<eid>', `), so a platform's every
 * app is asked about this many at a time, the batches side by side.
 */
export let APPS: number = 200

let APP = col('index1')
let TIMESTAMP = col('timestamp')

// Some apps, one window — the source and where every query below shares. A
// query asks about every app a page shows and groups by the app, because the
// page waits on its slowest round trip: four queries an app had a space of ten
// apps' visits tab waiting 10 to 11 s live, and the same forty took the SQL
// API 5 to 20 s from the box, where these four take half a second (T-132744).
// The SQL API binds no parameters, so each eid is written as a literal by
// @yaks/sql/analytics, which refuses one that could end it.
let over = (
  apps: string[],
  days: number,
  dataset: string,
  ...more: Expr[]
) => ({
  from: table(dataset),
  where: and(among(APP, apps.map(lit)), since(days), ...more),
})

let since = (days: number) =>
  ge(TIMESTAMP, op('-', fn('NOW'), interval(whole(days, KEPT_DAYS), 'DAY')))

let DAY = as(fn('toStartOfInterval', TIMESTAMP, interval(1, 'DAY')), 'day')

let CLIENT_COL = col(CLIENT)

/** What kind of visit a data point is, for counting
 * (@yaks/visits/visitor `kindOf`). */
let kind = (kindOf: ViewKind) => as(kindOf(CLIENT_COL, TIMESTAMP), 'kind')

/** The data points a list counts: every visit where bots are shown, else
 * people's alone. */
let counting = (bots: boolean) => (bots ? ne : eq)(CLIENT_COL, lit('person'))

/**
 * Views per app per day by kind of visit, oldest first: the bars, and how
 * many were people's and bots'. A day nobody came is absent from the answer
 * and filled in by `daily` below, because a gap in a chart is a quiet day and
 * not a missing one.
 */
export let perDay = (
  kindOf: ViewKind,
  apps: string[],
  days = DAYS,
  dataset = DATASET,
): Select =>
  select({
    cols: [as(APP, 'app'), DAY, kind(kindOf), as(COUNT, 'views')],
    ...over(apps, days, dataset),
    group: [col('app'), col('day'), col('kind')],
    order: [col('day')],
  })

/** Each app's views by people over the window, one row an app that had
 * any. */
export let totals = (apps: string[], days = DAYS, dataset = DATASET): Select =>
  select({
    cols: [as(APP, 'app'), as(COUNT, 'views')],
    ...over(apps, days, dataset, counting(false)),
    group: [col('app')],
  })

// The three "top" lists are one query with a different column, so they are one
// function. `skip` drops the rows that never had the fact: a direct visit has
// no referring site, and an unknown country is not a country.
type Top = (
  apps: string[],
  days?: number,
  limit?: number,
  dataset?: string,
  bots?: boolean,
) => Select

let top = (blob: string, name: string, skip: boolean) =>
(
  apps: string[],
  days = DAYS,
  limit = TOP,
  dataset = DATASET,
  bots = false,
): Select =>
  select({
    cols: [as(APP, 'app'), as(col(blob), name), as(COUNT, 'views')],
    ...over(
      apps,
      days,
      dataset,
      counting(bots),
      ...skip ? [ne(col(blob), lit(''))] : [],
    ),
    group: [col('app'), col(name)],
    order: [desc(col('views'))],
    limit: lit(whole(limit, ROWS)),
  })

/** The most-visited pages. Every view has a path, so none is skipped. */
export let topPages: Top = top(PATH, 'path', false)

/** The sites that linked here. A direct visit refers nothing and is left out. */
export let topFrom: Top = top(FROM, 'site', true)

/** Where the visitors were. An unknown country is left out. */
export let topCountries: Top = top(COUNTRY, 'country', true)

/** Where the browsers first came from, each counted once, on the first page
 * it ran (`pageRan`). A page that is not a browser's first says none. */
export let topArrived: Top = top(SOURCE, 'source', true)

/**
 * One browser's pages of one app that ran, oldest first: when, which, the
 * site that linked each and, on its first, where it first came from. The
 * browser is its instrument, as an order or a registration it wrote names it
 * (`created.via`).
 */
export let trailOf = (
  app: string,
  visitor: string,
  days = KEPT_DAYS,
  dataset = DATASET,
): Select =>
  select({
    cols: [
      as(TIMESTAMP, 'at'),
      as(col(PATH), 'path'),
      as(col(FROM), 'site'),
      as(col(SOURCE), 'source'),
      as(col(COUNTRY), 'country'),
    ],
    ...over(
      [app],
      days,
      dataset,
      counting(false),
      eq(col(VISITOR), lit(visitor)),
    ),
    // Analytics Engine sorts the projected columns: timestamp is named at
    // in the result, but the time filter still reads the dataset column.
    order: [col('at')],
    limit: lit(TRAIL),
  })

/** How many of one browser's pages a trail lists. */
export let TRAIL: number = 200

// ---- every app at once (T-4011) --------------------------------------------

// Every app's views, the platform's own funnel steps left out
// (view-point.ts `FUNNEL`): those are steps, not pages of an app.
let everyApp = (days: number, dataset: string, funnel: string) => ({
  from: table(dataset),
  where: and(ne(APP, lit(funnel)), since(days)),
})

/** How many rows a platform-wide answer may hold: a day, a space and a kind
 * of client a row, or an app and a kind of client. */
export let PLATFORM_ROWS: number = 10_000

/** Every app's views by day, the space they were served under and the kind
 * of visit (@yaks/visits/visitor `kindOf`): the platform's chart, test
 * spaces told apart by their slug. */
export let platformDays = (
  kindOf: ViewKind,
  funnel: string,
  days = DAYS,
  dataset = DATASET,
): Select =>
  select({
    cols: [DAY, as(col(SPACE), 'space'), kind(kindOf), as(COUNT, 'views')],
    ...everyApp(days, dataset, funnel),
    group: [col('day'), col('space'), col('kind')],
    order: [col('day')],
    limit: lit(PLATFORM_ROWS),
  })

/** Every app's views over the window by the kind of visit, busiest first:
 * the platform's top spaces and apps. */
export let platformApps = (
  kindOf: ViewKind,
  funnel: string,
  days = DAYS,
  dataset = DATASET,
): Select =>
  select({
    cols: [as(APP, 'app'), kind(kindOf), as(COUNT, 'views')],
    ...everyApp(days, dataset, funnel),
    group: [col('app'), col('kind')],
    order: [desc(col('views'))],
    limit: lit(PLATFORM_ROWS),
  })
