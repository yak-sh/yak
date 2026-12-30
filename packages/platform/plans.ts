// What each plan gives a space: its tier, the ceilings and allowances it
// answers to, its model and voice budget and what it costs. The space's month
// is spent against these (@yaks/billing/meter) and said aloud (@yaks/billing/standing);
// workers/yak counts it.
import type {
  Dollars,
  Interval,
  Limited,
  Spend,
  Tier,
} from './directory-types.ts'
import { priceTag } from '@yaks/text/money'
import { DEMO_STORE, demoSpace, platformSpace } from './names.ts'
import type { Comp } from './comp.ts'

/** The order of plans in a comparison. */
export let TIERS: readonly Tier[] = ['free', 'plus', 'pro']

/** What each plan is called where a person reads it. The stored tier keeps
 * its id, `plus`, so a rename is this one line and no row moves. */
export let NAMES: Record<Tier, string> = {
  free: 'Free',
  plus: 'Plus',
  pro: 'Pro',
}

/** A plan as a person reads it: "the Plus plan" or "the Pro plan", never
 * a bare name (M-37846).
 *
 * ```ts
 * import { planName } from '@yaks/platform/plans'
 * import { equal } from '@yaks/testing'
 *
 * equal(planName('plus'), 'the Plus plan')
 * equal(planName(null), 'the free plan')
 * ```
 */
export let planName = (tier: Tier | null | undefined): string =>
  !tier || tier == 'free' ? 'the free plan' : `the ${NAMES[tier]} plan`

/** Whether a tier is paid for: the Plus plan or the Pro plan
 * (D-134567). Every paid feature asks this, never one plan's name. */
export let paid = (tier: Tier | null | undefined): boolean =>
  tier == 'plus' || tier == 'pro'

/** The tier a space's `plan` row gives now. A plan with a subscription gives
 * the tier its provider last derived. One held with no subscription, given
 * for a period, gives its tier until that period runs out and the free plan
 * after: read against the clock, so nothing is stored when it ends.
 *
 * ```ts
 * import { planTier } from '@yaks/platform/plans'
 * import { equal } from '@yaks/testing'
 *
 * let held = { tier: 'pro', until: '2027-12-21T00:00:00.000Z' } as const
 * equal(planTier(held, Date.parse('2027-12-20T23:59:59.000Z')), 'pro')
 * equal(planTier(held, Date.parse('2027-12-21T00:00:00.000Z')), 'free')
 * equal(planTier(held, Date.parse('2028-01-01T00:00:00.000Z')), 'free')
 * equal(planTier({ ...held, subscription: 'sub_1' }, Date.parse('2028-01-01')), 'pro')
 * equal(planTier({ tier: 'plus' }, 0), 'plus')
 * equal(planTier(null, 0), null)
 * ```
 */
export let planTier = (
  plan:
    | {
      tier?: Tier | null
      subscription?: string | null
      until?: string | null
    }
    | null
    | undefined,
  now: number = Date.now(),
): Tier | null =>
  plan?.tier == null
    ? null
    : !plan.subscription && plan.until && Date.parse(plan.until) <= now
    ? 'free'
    : plan.tier

// Spaces the platform comps. `yak` holds its own directory, whose requests
// serve every space. The demo space is its shopfront, with the example apps
// every home page links to, known by its handle (`DEMO_STORE`). Neither has
// app/data or visitor ceilings (`ceilings` below); platform traffic must not
// shut the directory's public doors.
//
// These two platform spaces keep their unlimited app/data/visit exemption.
// Operational comps are stamped comp{tier, reason, by} rows, managed through
// the platform-only comp.ts door independently of Stripe's subscription.
type SpacePlan = string | { slug: string; store?: unknown }

export let compedSpace = (space: SpacePlan): boolean =>
  typeof space == 'string'
    ? space == DEMO_STORE
    : demoSpace(space) || platformSpace(space)

/**
 * The tier a space is on. Paid features and usage allowances: `plus`
 * also applies to comps. Their separate app/data exemption is resolved by
 * `ceilings` from the space’s identity. A space given the Plus plan free until a day
 * (`comped`: a month for each person its owner invited who built an app,
 * workers/yak referral.ts, or the day its trial runs through, @yaks/billing/trial
 * `freeUntil`) is on it until then. Operational comps are granted through the
 * platform-only door (workers/yak comp.ts).
 *
 * ```ts
 * import { tierOf } from '@yaks/platform/plans'
 * import { equal } from '@yaks/testing'
 *
 * equal(tierOf('yourname', null), 'plus')
 * equal(tierOf('yourname', 'free'), 'plus')
 * equal(tierOf('jeff', null), null)
 * equal(tierOf('jeff', 'free'), 'free')
 * equal(tierOf('jeff', 'plus'), 'plus')
 * equal(tierOf('jeff', 'free', '2999-01-01'), 'plus')
 * equal(tierOf('jeff', 'plus', null, Date.now(), { tier: 'pro' }), 'pro')
 * ```
 */
export let tierOf = (
  space: SpacePlan,
  tier: Tier | null,
  comped: string | null = null,
  now: number = Date.now(),
  comp?: Pick<Comp, 'tier'> | null,
): Tier | null => {
  let base = compedSpace(space)
    ? 'plus'
    : !paid(tier) && comped && Date.parse(comped) > now
    ? 'plus'
    : tier
  return comp?.tier == 'pro' || base == 'pro' ? 'pro' : comp?.tier ?? base
}

// ---- the ceilings (T-32758) ------------------------------------------------
//
// At 80% the agent gets one line on the unseen channel (unseen.ts `ceiling`).
// Request units are never a ceiling on visitors: however many come, they are
// served, and the owner is told when a month's units pass the plan's figure.

let GB = 1024 ** 3

/** What a plan holds a space to: its apps, its connections and its custom
 * domains (null for as many as it likes, 0 for none), the month's request
 * units, its app data and its photos and files. A connection counts once it
 * holds a key or a grant, a domain once it serves the space or an app
 * (@yaks/domains/attach `others`). */
export type Ceilings = {
  apps: number | null
  connections: number | null
  domains: number | null
  requests: number
  bytes: number
  files: number
}

// The free tier, as decided (D-32751): what a space gets for nothing.
export let FREE: Ceilings = {
  apps: 5,
  connections: 3,
  domains: 0,
  requests: 50_000,
  bytes: GB,
  files: GB,
}
export let PLUS: Ceilings = {
  apps: null,
  connections: null,
  domains: null,
  requests: 1_000_000,
  bytes: 10 * GB,
  files: 50 * GB,
}
// The Pro plan (D-134567) holds more of each than the Plus plan, about five
// times. It also adds a larger model budget, the Operator and support.
export let PRO: Ceilings = {
  apps: null,
  connections: null,
  domains: null,
  requests: 5_000_000,
  bytes: 50 * GB,
  files: 250 * GB,
}

// Photos and files, including on comped spaces (only apps/data are exempt).
// Free: proposed 1 GB allowance (T-37149), pending owner feedback.
export let FILES: Record<Tier, number> = {
  free: FREE.files,
  plus: PLUS.files,
  pro: PRO.files,
}

// ---- photos and files past the allowance (T-7060) ---------------------------
//
// A space on a paid plan may hold photos and files past its plan's allowance
// once its owner chooses how many GB more (`files_extra.gb`, set with
// space_set and shown with its price on the plan card before anything is
// charged). What it holds past the allowance is charged by the hour from the
// space's one budget (M-42105, @yaks/billing/meter `storedDollars`), and past that
// budget by use, up to the cap its owner set (@yaks/billing/meter `overageOf`).

/** Dollars per GB per month for photos and files past a plan's allowance:
 * Jeff's call (T-7061). R2 keeps a GB for $0.015 per month, and a second copy
 * kept against loss adds $0.010. */
export let FILE_PRICE: number = 0.04

/** What a dollar of the meter past a plan's budget is billed at: the
 * meter's dollars plus 25%, Jeff's call (T-7082). Its metered price is 1.25
 * cents a unit, each unit a cent of the meter, and the cap its owner sets is
 * in these billed dollars (@yaks/billing/meter `overageOf`). */
export let PAST_RATE: number = 1.25

/** The plans that may hold photos and files past their allowance. */
export let STORES_MORE: Tier[] = ['plus', 'pro']

/** The photos and files a space may hold: its plan's allowance, and on a
 * paid plan the GB more its owner chose.
 *
 * ```ts
 * import { filesCeiling, PLUS } from '@yaks/platform/plans'
 * import { equal } from '@yaks/testing'
 *
 * let GB = 1024 ** 3
 * equal(filesCeiling('plus', 100), PLUS.files + 100 * GB)
 * equal(filesCeiling('plus', null), PLUS.files)
 * equal(filesCeiling('free', 100), GB)
 * ```
 */
export let filesCeiling = (
  tier: Tier | null,
  extra: number | null | undefined,
): number =>
  FILES[tier ?? 'free'] +
  (STORES_MORE.includes(tier ?? 'free') ? Math.max(0, extra ?? 0) * GB : 0)

/** What `gb` more of photos and files costs a month, held whole. */
export let extraPrice = (gb: number): number => gb * FILE_PRICE

// Where the warning line sits, as a fraction of a ceiling.
export let WARN: number = 0.8

// Comped spaces retain their app/data/visit exemption independently of the Plus plan.
export let ceilings = (
  tier: Tier | null,
  space: SpacePlan = '',
): Ceilings | null =>
  compedSpace(space) ? null : tier == 'pro' ? PRO : tier == 'plus' ? PLUS : FREE

// The letters, both directions, a space may spend in a month — the one
// allowance both tiers carry, because a letter costs money to carry however
// the plan is paid for, and the pricing page sells a number on each
// (site/pricing.tsx). Counted at the two mail doors as they happen:
// workers/yak meter.ts `counted` for a letter that left, mail-arrivals.ts for one
// that arrived.
export let LETTERS: Record<Tier, number> = {
  free: 100,
  plus: 2_500,
  pro: 10_000,
}

export let letters = (tier: Tier | null): number => LETTERS[tier ?? 'free']

// Each space spends from one monthly AI budget after its building credit.
export let BUDGET: Record<Tier, number> = {
  free: 10,
  plus: 8,
  pro: 35,
}

/** The most a model yaks.app pays for may list on the free plan, in dollars
 * per million output tokens: Luna, Haiku, Terra and the Flash models are
 * within it. A paid plan, or a key of the app's own, asks any model. */
export let FREE_OUTPUT: number = 5

/** The included support channel, where a plan provides one. */
export let PLAN_SUPPORT: Partial<Record<Tier, 'email'>> = { pro: 'email' }

export let FREE_BUDGET_FROM: string = '2026-12'

let MONTHLY: Record<string, Partial<Record<Tier, number>>> = {
  '2026-11': { plus: 30, pro: 100 },
}

/** Included AI use for a UTC month. November's allowances stay in effect
 * through month end. From December on the platform can set Free's amount. */
export let monthlyBudget = (
  tier: Tier | null,
  month: string,
  freeMonthly?: number | null,
): number => {
  let plan = tier ?? 'free'
  return plan == 'free'
    ? month < FREE_BUDGET_FROM ? 20 : freeMonthly ?? BUDGET.free
    : MONTHLY[month]?.[plan] ?? BUDGET[plan]
}

// The building credit given once, spent before a space's monthly budget.
// A person's first space starts its trial with {@link STARTER}, which is the
// trial's AI use (@yaks/billing/trial). Subscribing to the Plus plan while that
// trial runs or is paused adds {@link SUBSCRIBED}, once
// (`plan_trial.subscribed`); a space never given a trial adds it on its
// owners' first paid subscription, once a person (`subscribed`).
// The first time a space takes the Pro plan, paid or comped, it adds
// {@link PRO_GRANT}, once per space, stamped `pro_grant` (workers/yak
// directory.ts `granting`).
export let STARTER: number = 20
export let SUBSCRIBED: number = 100
export let PRO_GRANT: number = 200

// Compute seconds a month: the sandbox container's (sandbox.ts) and the compile
// at app_deploy's (app-compiler.ts). An hour free is six builds' whole sandbox
// budget (sandbox.ts `BUDGET`); ten hours on the Plus plan is at most about
// $2.20 of standard-3 time at Cloudflare's rates (wrangler.toml), and fifty on
// the Pro plan about $11. A compile's second
// costs less than a container's, so the one allowance bounds both.
export let SECONDS: Record<Tier, number> = {
  free: 3_600,
  plus: 36_000,
  pro: 180_000,
}

/** How many sandboxes one space can have awake at once (D-131886). */
export let AWAKE: Record<Tier, number> = { free: 1, plus: 2, pro: 3 }

/** How many sandboxes every linked machine together can have awake. The
 * containers past these (workers/yak/sandbox/wrangler.toml `max_instances`)
 * are always members' and Operators'. */
export let MACHINES_AWAKE = 5

/** The separate container capacity of the larger coder image. */
export let CODERS_AWAKE = 10

// What a tier costs a month, in whole dollars (D-32751). The number is
// tax-inclusive: $12 is what a customer pays anywhere, so this is the whole
// price rather than a subtotal something is added to. The payment provider
// holds the same number as the price config.ts `payments` sells the tier at,
// and that is what a card is charged against; this is the number the site
// says out loud on its plan cards and in the home page's JSON-LD. The
// provider's old id stays recognized as config.ts `payments` `kept`.
export let PRICE: Record<Tier, number> = { free: 0, plus: 12, pro: 49 }

// What a year costs, for a plan sold by the year as well (D-134567: organizations
// budget by the year), ten months' price. The payment provider holds it as the
// tier's yearly price in config.ts `payments`.
export let YEARLY: Partial<Record<Tier, number>> = { plus: 120, pro: 490 }

export let CURRENCY: string = 'USD'

/** The list price of a plan at its billing interval, in cents. */
export let planAmount = (tier: Tier, interval: Interval = 'month'): number =>
  (interval == 'year' ? YEARLY[tier] ?? 0 : PRICE[tier]) * 100

/** What paying a plan by the year saves on twelve months of it, in cents.
 *
 * ```ts
 * import { planSaving } from '@yaks/platform/plans'
 * import { equal } from '@yaks/testing'
 * equal(planSaving('plus'), 12 * 1200 - 12000)
 * equal(planSaving('pro'), 12 * 4900 - 49000)
 * equal(planSaving('free'), 0)
 * ```
 */
export let planSaving = (tier: Tier): number =>
  YEARLY[tier] ? 12 * planAmount(tier) - planAmount(tier, 'year') : 0

/** The list price of a paid plan at its billing interval. */
export let planPrice = (
  tier: 'plus' | 'pro',
  interval: Interval = 'month',
): string =>
  priceTag({
    cents: planAmount(tier, interval),
    interval,
  })

let DOMAIN_CAP = 1200

/** Annual renewal credit, in cents, for one domain registered through yaks.app. */
export let DOMAIN_CREDIT = {
  free: { month: 0, year: 0 },
  plus: { month: 0, year: DOMAIN_CAP },
  pro: { month: DOMAIN_CAP, year: DOMAIN_CAP },
}

export let domainCredit = (
  tier: Tier | null,
  per?: 'month' | 'year' | null,
): number => DOMAIN_CREDIT[tier ?? 'free'][per ?? 'month']

export let DOMAIN_RENEWAL: string =
  `One domain’s renewal is included on ${planName('pro')}, and on ${
    planName('plus')
  } when you pay yearly. ` +
  `The plan covers up to $${
    DOMAIN_CAP / 100
  } per year for that domain. Other domains renew at the registrar’s price, with no markup.`

// ---- the space (D-131886) ----------------------------------------------------
//
// Every allowance and the model budget belong to the space: each one compares
// the space's own meter with the space's own plan, and nothing is summed
// across the spaces one person owns. A person has no plan, allowance or
// budget; they own at most {@link SPACES} free spaces (T-131887). Jeff,
// 2026-10-22: "and yes, one included space." Spaces that were free before
// the cap stay free; it only stops making or restoring another.

/** The free spaces one person may own, unless their own allowance says
 * otherwise ({@link freeSpaces}). */
export let SPACES: number = 1

/** An allowance of free spaces as an admin set it (admin_spaces): a
 * `count`, or none for no limit. */
export type Allowance = { count?: number | null }

/** The free spaces this person may own: the first allowance set, in the
 * order given (their own, then their role's), else {@link SPACES}. An
 * allowance without a count is no limit. */
export let freeSpaces = (
  ...set: (Allowance | null | undefined)[]
): number => {
  let first = set.find(Boolean)
  return first ? first.count ?? Infinity : SPACES
}

export let DOLLARS: Spend[] = ['models', 'realtime', 'texts', 'stored']
export let budgeted = (what: Spend): what is Dollars => DOLLARS.includes(what)

let ALLOWANCE: Record<Limited, Record<Tier, number>> = {
  emails: LETTERS,
  seconds: SECONDS,
}
export let LIMITED: Limited[] = Object.keys(ALLOWANCE) as Limited[]

/** What a tier allows of a spend in a month. */
export let allowance = (what: Limited, tier: Tier | null): number =>
  ALLOWANCE[what][tier ?? 'free']

/** The most sandbox seconds one build, or one call outside a build, may hold. */
export let BUILD_SECONDS = 600

export type { Tier } from './directory-types.ts'
export type { Spend } from './directory-types.ts'
export type { Dollars } from './directory-types.ts'
export type { Limited } from './directory-types.ts'
