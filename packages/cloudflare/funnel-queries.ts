// Analytics Engine SQL for the sign-up and publishing funnel.
import { COUNT } from './analytics-engine.ts'
import {
  BUTTON,
  CAMPAIGN,
  CLIENT,
  FROM,
  SECONDS,
  SLUG,
  VARIANT,
} from './view-point.ts'
import { DATASET, TOP } from './view-queries.ts'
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
  lt,
  ne,
  not,
  op,
  or,
  type Select,
  select,
  table,
} from '@yaks/sql/core'

// The steps counted for each home page variant. A first app or deploy is
// made away from the browser, under the campaign kept at sign-up.
export let PER = [
  'home',
  'home_loaded',
  'click',
  'started',
  'signup',
  'checkout',
] as const

/** The variant steps plus first apps and first releases by campaign. */
export let PER_CAMPAIGN = [...PER, 'first_app', 'first_deploy'] as const

let second = (at: Date) =>
  fn('toDateTime', lit(Math.floor(at.getTime() / 1000)))

// Whether a point is the `step` written at the second `at`.
let written = (step: string, at: string) =>
  and(eq(col(SLUG), lit(step)), eq(col('timestamp'), second(new Date(at))))

/** Steps written as a browser's that were an agent's check, each its step
 * and the second it was written at: T-154822's check of the box on /churches,
 * on 2026-11-10, whose visits did not name it (T-1824), and T-2625's press of
 * "Make your own copy" on `recipes` on 2026-11-23, posted from the box with a
 * browser's user agent and no tag (T-2633). A point is never
 * rewritten, so these are read as a test's (`WHO`). Once they are further
 * back than a step is kept, they go. */
let MISCOUNTED = [
  ['started', '2026-11-10T20:47:37Z'],
  ['started', '2026-11-10T20:55:10Z'],
  ['started', '2026-11-10T20:58:23Z'],
  ['started', '2026-11-10T20:59:36Z'],
  ['install_sign_in', '2026-11-23T13:35:10Z'],
] as const

/** Builds begun in the box by somebody signed in, written as `started`
 * before the step said who began it (T-1826), each the second it was written
 * at: U-334's two of 2026-11-20. A point is never rewritten, so these are read
 * as `started_signed_in` (`STEP`). Once they are further back than a step is
 * kept, they go. */
let SIGNED_IN = ['2026-11-20T04:54:52Z', '2026-11-20T05:18:00Z'] as const

// Which step a point is: `started_signed_in` for one in SIGNED_IN, else `step`,
// by default the step it was written as.
let stepped = (step: Expr = col(SLUG)) =>
  fn(
    'if',
    or(...SIGNED_IN.map((at) => written('started', at))),
    lit('started_signed_in'),
    step,
  )

// Which step a person's point is: `home_loaded_untold` for a home page's visit
// from before `sorted`, when the platform owner's signed-out browsers began to
// be told from a stranger's. One counted apart was never in doubt, so it keeps
// its own step.
let doubted = (sorted: string) =>
  stepped(fn(
    'if',
    and(
      eq(col(SLUG), lit('home_loaded')),
      lt(col('timestamp'), second(new Date(sorted))),
    ),
    lit('home_loaded_untold'),
    col(SLUG),
  ))

// Who took a step: the client it was written with, or `test` for one whose
// arrival names an agent's check as its source (@yaks/browser/checking `CHECK`),
// though a browser, or a script saying it is one, took it, and for one in
// MISCOUNTED. A person's step is one a browser took, or one taken away from
// any request; a crawler's, an agent's or a test account's is counted apart
// (`apart`).
let whoOf = (check: string) =>
  fn(
    'if',
    or(
      op('like', col(CAMPAIGN), lit(`${check}/%`)),
      ...MISCOUNTED.map(([step, at]) => written(step, at)),
    ),
    lit('test'),
    col(CLIENT),
  )

/** The second two deliveries of one plan payment were each written as `paid`,
 * before a payment was counted by its invoice (T-12247). A point is never
 * rewritten, so each is read as half. Once it is further back than a step is
 * kept, it goes. */
let TWICE = written('paid', '2026-12-18T15:35:04Z')

let N = as(COUNT, 'n')
// The count where payments are among the steps.
let ONCE = as(
  fn('sum', op('/', col('_sample_interval'), fn('if', TWICE, lit(2), lit(1)))),
  'n',
)
let busiest = [desc(col('n'))]
let said = (blob: string) => ne(col(blob), lit(''))

// Historical embedded-player counts no longer appear in any funnel view.
let RETIRED = ['play_stopped', 'play_left', 'played_1m', 'played_3m']

let from = (funnel: string, people: Expr) =>
(
  since: Date,
  dataset: string,
  who = people,
  ...more: Expr[]
) => ({
  from: table(dataset),
  where: and(
    eq(col('index1'), lit(funnel)),
    not(among(col(SLUG), RETIRED.map(lit))),
    who,
    ge(col('timestamp'), second(since)),
    ...more,
  ),
})

type Read = (since: Date, dataset?: string) => Select

type Queries =
  & Record<
    | 'counts'
    | 'apart'
    | 'sources'
    | 'campaigns'
    | 'variants'
    | 'buttons'
    | 'badges'
    | 'waits'
    | 'daily'
    | 'campaignDaily',
    Read
  >
  & {
    /** How many times people took each step from `since` until `until`. */
    between: (since: Date, until: Date, dataset?: string) => Select
  }

// The UTC day a point was written on.
let DAY = as(
  fn('toStartOfInterval', col('timestamp'), interval(1, 'DAY')),
  'day',
)

/** Count funnel steps under an index, separating checks from visitors, and
 * home page visits before `sorted` from those since. */
export let queries = (
  funnel: string,
  check: string,
  sorted: string,
): Queries => {
  let STEP = doubted(sorted)
  let who = whoOf(check)
  let people = among(who, [lit('browser'), lit('')])
  let over = from(funnel, people)

  // People's steps from `since` that are `step` and say something in `blob`.
  let saying = (since: Date, dataset: string, step: string, blob: string) =>
    over(since, dataset, people, eq(STEP, lit(step)), said(blob))

  /** How many times people took each step from `since`. */
  let counts = (since: Date, dataset = DATASET) =>
    select({
      cols: [as(STEP, 'step'), ONCE],
      ...over(since, dataset),
      group: [col('step')],
    })

  /** How many times each step was taken by somebody other than a person: a
   * crawler, an agent's script or a test account, by which. */
  let apart = (since: Date, dataset = DATASET) =>
    select({
      cols: [as(who, 'client'), as(stepped(), 'step'), N],
      ...over(since, dataset, not(people)),
      group: [col('client'), col('step')],
      order: busiest,
    })

  /** The sites that sent people to the home page, busiest first. */
  let sources = (since: Date, dataset = DATASET) =>
    select({
      cols: [as(col(FROM), 'site'), N],
      ...saying(since, dataset, 'home', FROM),
      group: [col('site')],
      order: busiest,
      limit: lit(TOP),
    })

  /** Campaign counts, including publishing away from the browser. Keep
   * tagged test runs separate from the counts of people's steps. */
  let campaigns = (since: Date, dataset = DATASET) => {
    let test = eq(who, lit('test'))
    return select({
      cols: [as(col(CAMPAIGN), 'key'), as(STEP, 'step'), as(test, 'test'), N],
      ...over(
        since,
        dataset,
        or(people, test),
        among(STEP, PER_CAMPAIGN.map(lit)),
        said(CAMPAIGN),
      ),
      group: [col('key'), col('step'), col('test')],
      order: busiest,
      limit: lit(2 * TOP * PER_CAMPAIGN.length),
    })
  }

  /** The home pages visitors were shown, and the steps taken on them. */
  let variants = (since: Date, dataset = DATASET) =>
    select({
      cols: [as(col(VARIANT), 'key'), as(STEP, 'step'), N],
      ...over(since, dataset, people, among(STEP, PER.map(lit)), said(VARIANT)),
      group: [col('key'), col('step')],
      order: busiest,
      limit: lit(TOP * PER.length),
    })

  /** How many times each call to action was clicked, busiest first. */
  let buttons = (since: Date, dataset = DATASET) =>
    select({
      cols: [as(col(BUTTON), 'button'), N],
      ...saying(since, dataset, 'click', BUTTON),
      group: [col('button')],
      order: busiest,
    })

  // A badge's or a line's follow, by its request and by its landing's script.
  let FOLLOWS = ['badge', 'badge_loaded'] as const

  /** How many times people followed each app's badge or line, busiest first,
   * by the app it names (view-point.ts `badgeFollowed`), each by its request
   * (`badge`) and by its landing's script (`badge_loaded`). */
  let badges = (since: Date, dataset = DATASET) =>
    select({
      cols: [as(col(BUTTON), 'app'), as(STEP, 'step'), N],
      ...over(
        since,
        dataset,
        people,
        among(STEP, FOLLOWS.map(lit)),
        said(BUTTON),
      ),
      group: [col('app'), col('step')],
      order: busiest,
      limit: lit(TOP * FOLLOWS.length),
    })

  // A wait for a game begun, and each way it can end.
  let WAITS = [
    'play_tapped',
    'play_ready',
    'play_died',
  ]

  /** How many waits for a game began, and ended each way after each number of
   * seconds, on a phone and on anything else. */
  let waits = (since: Date, dataset = DATASET) =>
    select({
      cols: [
        as(STEP, 'step'),
        as(col(BUTTON), 'device'),
        as(col(SECONDS), 'seconds'),
        N,
      ],
      ...over(since, dataset, people, among(STEP, WAITS.map(lit))),
      group: [col('step'), col('device'), col('seconds')],
    })

  let between = (since: Date, until: Date, dataset = DATASET) =>
    select({
      cols: [as(STEP, 'step'), ONCE],
      ...over(since, dataset, people, lt(col('timestamp'), second(until))),
      group: [col('step')],
    })

  /** How many times people took each step on each UTC day from `since`. */
  let daily = (since: Date, dataset = DATASET) =>
    select({
      cols: [DAY, as(STEP, 'step'), ONCE],
      ...over(since, dataset),
      group: [col('day'), col('step')],
      order: [col('day')],
    })

  /** Home page visits on each UTC day from `since`, by campaign. */
  let campaignDaily = (since: Date, dataset = DATASET) =>
    select({
      cols: [as(col(CAMPAIGN), 'key'), DAY, N],
      ...saying(since, dataset, 'home_loaded', CAMPAIGN),
      group: [col('key'), col('day')],
      order: [col('day')],
    })
  return {
    counts,
    apart,
    sources,
    campaigns,
    variants,
    buttons,
    badges,
    waits,
    between,
    daily,
    campaignDaily,
  }
}
