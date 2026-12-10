// A space's month: what it spent, what its plan (./plans.ts) and its owner
// let it spend, and the patches a spend makes. All of it is arithmetic on a
// space as the directory reads it (`Metered`). ./counted-spend.ts writes the
// spends through the host's directory, and ./standing.ts says where a space stands.
import { type ByDay, kept, summed } from '@yaks/ui/chart'
import {
  allowance,
  budgeted,
  DOLLARS,
  FILE_PRICE,
  FILES,
  filesCeiling,
  type Limited,
  monthlyBudget,
  paid,
  PAST_RATE,
  planTier,
  type Spend,
  STARTER,
  type Tier,
  tierOf,
  WARN,
} from './plans.ts'
import { freeUntil, type Trial } from './trial.ts'

// What a space or an app spent this calendar month (platform.rs `Meter`,
// usage.ts writes it): on an app its own store's, on a space every app of it
// summed plus the letters it sent and received. Null where nothing has been
// metered yet.
export type Meter = {
  month: string
  // GraphQL invocation requests include hibernated WebSocket messages.
  requests: number
  // All inbound messages, and the subset included in `requests`. Older rows
  // without them remain conservative until the next hourly reading.
  ws_messages?: number
  ws_hibernated?: number
  rows_read: number
  rows_written: number
  bytes: number
  // An app's page views over the last 30 days, no month's figure.
  visits?: number
  // Stored R2 bytes, independent of the calendar month; absent before rollout.
  files?: number
  emails: number
  // Dollars spent on models this month: the Operator's and the apps' calls,
  // each weighed by its model's price (models.ts).
  models: number
  // Dollars an app's voices received this month (rtc.ts): Cloudflare
  // Realtime's egress, weighed at each renewal of a session's lease. It spends
  // the same space budget as `models` (`budget`).
  realtime: number
  // Dollars an app's texts cost this month (app-texts.ts), the same budget.
  texts?: number
  // Dollars this month's photos and files past the plan's allowance cost,
  // charged by the hour (`storedDollars`), the same budget.
  stored?: number
  // The seconds the workbench spent awake (sandbox.ts, T-34264).
  // Its own property beside `models` because a model call and a
  // container-second are billed separately, and one number made of both is a
  // number nobody can add up.
  seconds: number
  // Every dollar models, voice, texts and stored files have spent here, all months
  // together: what the starter is drawn against (`starterOf`).
  drawn?: number
  // The dollars of models, voice and texts this month that were spent for
  // the space's apps' visitors, already counted in each source's own.
  visitors?: number
  // The dollars of models, voice and texts this month that the platform's
  // owner refunded (budget.ts): off what the month spent and off `drawn`,
  // while each source's own still says what it cost.
  refunded?: number
  // The dollars of models, voice, texts and stored files this month past the
  // space's budget, billed by use (`overdrawn`).
  overage?: number
  at: string
}

/** A space's use past its plan (`overageOf`): the hard cap its owner set
 * on a month of it, every dollar of it drawn, and the cents of that billed. */
export type Overage = { cap: number; spent: number; billed: number }

/** A space as its plan and its meter read it: what its month is spent
 * against. The directory's whole space (workers/yak directory.ts `Space`)
 * is one of these and more. */
export type Metered = {
  slug: string
  store?: string | null
  // What this space pays (D-32751), a comp or a trial read as the plan it
  // gives (`tierOf`). Null for a space on no plan.
  tier: Tier | null
  // Its trial of the Plus plan (./trial.ts), where it was given one: a
  // person's first space. Null on every other.
  trial?: Trial | null
  // Whether that trial is all that gives it the Plus plan now: while it
  // does, the trial's AI use is the starter alone (`budgetOf`).
  trialing?: boolean
  // Its use past its plan, where its owner ever set a cap; null on every
  // other space, which spends nothing past its budget.
  overage?: Overage | null
  // Whether its subscription can be billed for use past its plan now: there
  // is one, and it is paid up (`billable`). A comp or a trial is not.
  billable?: boolean
  // The GB of photos and files its owner lets it hold past its plan's
  // allowance (plans.ts `filesCeiling`), where they chose any.
  extraFiles?: number | null
  // The limits it is at whose owners were told (./limit-notices.ts).
  limitsTold?: MeteredLimits | null
  // An override in dollars for the space's model and voice budget. It renews
  // monthly for an admin override and is one-time for a newcomer's build.
  budget: number | null
  // The platform's monthly Free plan allowance, where the owner set one.
  freeMonthly?: number | null
  // Whether that budget is a newcomer's one build (newcomer.ts `oneBuild`):
  // what lifts it is keeping the app, so its refusals ask for their email
  // rather than offering a plan (./standing.ts `UNKEPT`).
  newcomer?: boolean
  // The dollars this space holds once, before its monthly budget, where it
  // holds other than `STARTER`: none for a person's later spaces
  // (directory.ts `mint`). Absent on almost every space.
  starter?: number | null
  // The percent of that budget its apps' visitors may spend together, where
  // its owner set one (`visiting`); none is `VISITORS`.
  visitors?: number | null
  // The model calls one visitor may ask its apps for in a day, where its
  // owner set a number (`visitorCalls`); none is `VISITOR_CALLS`.
  visitorCalls?: number | null
  meter: Meter | null
}

/** The components of a space's directory row that say how it is
 * {@link Metered}, each optional, since a row is whichever of them it wears. */
type MeteredLimits = import('./limit-notices.ts').Told

export type MeteredRow = {
  space?: { slug: string; store?: string | null }
  plan?: {
    tier?: Tier | null
    customer?: string | null
    per?: 'month' | 'year' | null
    subscription?: string | null
    status?: string | null
    from?: string | null
    until?: string | null
    ending?: string | null
    method?: 'card' | 'invoice' | null
    at?: string | null
  }
  comped?: { until: string }
  plan_trial?: Partial<Trial>
  comp?: {
    tier: 'plus' | 'pro'
    reason: string
    by: string | { eid: string }
  }
  overage?: {
    cap?: number | null
    spent?: number | null
    billed?: number | null
  }
  budget?: { dollars?: number | null; newcomer?: boolean | null }
  starter?: { dollars?: number | null }
  visitor_share?: { percent?: number | null; calls?: number | null }
  files_extra?: { gb?: number | null }
  limits_told?: MeteredLimits
  meter?: Partial<Meter>
}

// The meter as a whole number, however little of the row is written: a property
// nobody has filled reads zero, so nothing downstream tests for null twice.
export let meterOf = (r: MeteredRow): Meter | null =>
  r.meter
    ? {
      month: r.meter.month ?? '',
      requests: r.meter.requests ?? 0,
      ws_messages: r.meter.ws_messages ?? 0,
      ws_hibernated: r.meter.ws_hibernated ?? 0,
      rows_read: r.meter.rows_read ?? 0,
      rows_written: r.meter.rows_written ?? 0,
      bytes: r.meter.bytes ?? 0,
      ...r.meter.visits == null ? {} : { visits: r.meter.visits },
      files: r.meter.files ?? 0,
      emails: r.meter.emails ?? 0,
      models: r.meter.models ?? 0,
      realtime: r.meter.realtime ?? 0,
      texts: r.meter.texts ?? 0,
      stored: r.meter.stored ?? 0,
      seconds: r.meter.seconds ?? 0,
      drawn: r.meter.drawn ?? 0,
      visitors: r.meter.visitors ?? 0,
      refunded: r.meter.refunded ?? 0,
      overage: r.meter.overage ?? 0,
      at: r.meter.at ?? '',
    }
    : null

/** A trial as its row holds it, or none for a row without one whole. */
export let trialRow = (r: Pick<MeteredRow, 'plan_trial'>): Trial | null =>
  r.plan_trial?.at && r.plan_trial.through ? r.plan_trial as Trial : null

/** A space's row as its meter reads it. A trial gives the Plus plan as
 * a comped month does, and while nothing else gives it, the space is
 * `trialing`. */
export let meteredOf = (r: MeteredRow, now: number = Date.now()): Metered => {
  let space = r.space!
  let tier = planTier(r.plan, now)
  let trial = trialRow(r)
  let comped = r.comped?.until ?? null
  let without = tierOf(space, tier, comped, now, r.comp)
  let until = freeUntil(trial, now)
  let given = until && (!comped || Date.parse(until) > Date.parse(comped))
    ? until
    : comped
  return {
    ...metered(r),
    slug: space.slug,
    ...(space.store ? { store: space.store } : {}),
    tier: tierOf(space, tier, given, now, r.comp),
    trial,
    trialing: !paid(without) && !!until,
  }
}

/** Whether a plan's subscription can be billed for use past the plan now:
 * there is one, and the provider last said it is paid up (`active`, or
 * `trialing` while given time free), never `past_due` or worse.
 *
 * ```ts
 * import { billable } from '@yaks/platform/meter'
 * import { equal } from '@yaks/testing'
 *
 * equal(billable({ subscription: 'sub_1', status: 'active' }), true)
 * equal(billable({ subscription: 'sub_1', status: 'past_due' }), false)
 * equal(billable({ status: 'active' }), false)
 * ```
 */
export let billable = (plan: MeteredRow['plan']): boolean =>
  !!plan?.subscription &&
  (plan.status == 'active' || plan.status == 'trialing')

let metered = (r: MeteredRow) => ({
  overage: r.overage
    ? {
      cap: r.overage.cap ?? 0,
      spent: r.overage.spent ?? 0,
      billed: r.overage.billed ?? 0,
    }
    : null,
  billable: billable(r.plan),
  budget: r.budget?.dollars ?? null,
  newcomer: !!r.budget?.newcomer,
  starter: r.starter?.dollars ?? null,
  visitors: r.visitor_share?.percent ?? null,
  visitorCalls: r.visitor_share?.calls ?? null,
  extraFiles: r.files_extra?.gb ?? null,
  limitsTold: r.limits_told ?? null,
  meter: meterOf(r),
})

// What one store did, as the analytics answer them (usage.ts `read`). Bytes
// come from the store itself, and the month and the letters from the row being
// written (`Meter` is the whole component).
export type Counts = {
  requests: number
  ws_messages: number
  ws_hibernated: number
  rows_read: number
  rows_written: number
  /** an app's page views over the last 30 days, when they could be read */
  visits?: number
}

// The month's counters for an entity that may have none, or whose row is a
// month behind: a new month is a fresh reading, never a running total.
export let thisMonth = (meter: Meter | null, month: string): Meter | null =>
  meter && meter.month == month ? meter : null

export let monthOf = (at: Date): string => at.toISOString().slice(0, 7)

/** The first instant of the next UTC budget month, in epoch milliseconds. */
export let nextMonth = (at: Date): number =>
  Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1)

export let none = (): Counts => ({
  requests: 0,
  ws_messages: 0,
  ws_hibernated: 0,
  rows_read: 0,
  rows_written: 0,
})

// `requests` is the raw invocation reading, kept in its original shape.
// Hibernated messages are included in it; active-socket messages are not.
// An unknown invocation type counts once. Cloudflare bills incoming messages
// at 20:1, so this is a conservative estimate until analytics catches up.
export let requestUnits = (
  m: Pick<Meter, 'requests' | 'ws_messages' | 'ws_hibernated'>,
): number => {
  let hibernated = m.ws_hibernated ?? 0
  return Math.ceil(
    m.requests - hibernated + (m.ws_messages ?? 0) / 20,
  )
}

/** What a month counts a spend by: each one the plan allows a number of
 * (`Limited`), and the dollars that spend its budget. */
let SPENDS: Spend[] = [
  'emails',
  'models',
  'realtime',
  'texts',
  'stored',
  'seconds',
]
// What a spend adds to: each source, the visitors' share of the dollars,
// which is already counted in its source, and the dollars refunded.
let COUNTERS = [...SPENDS, 'visitors', 'refunded']

/** The dollars a space may spend and has spent, or a visitors' share of
 * them. */
export type Budget = { spent: number; limit: number }

/** What a reading has spent: model, voice, text and stored-file dollars
 * together, less what the platform's owner refunded this month (workers/yak
 * budget.ts). */
export let used = (m: Meter, what: Spend): number =>
  budgeted(what)
    ? m.models + m.realtime + (m.texts ?? 0) + (m.stored ?? 0) -
      (m.refunded ?? 0)
    : m[what] ?? 0

/** A space on the free tier: not on a paid plan, and not comped
 * (`tierOf` reads a comp as the Plus plan). */
export let free = (space: Pick<Metered, 'tier'>): boolean => !paid(space.tier)

/** Whether a space draws from the platform's Free plan allowance. */
export let usesFreeBudget = (space: Metered): boolean =>
  free(space) && space.budget == null

/** Whether a space is at an allowance this month; `more` is what the caller
 * holds that is not counted yet — the dollars and seconds of a build still
 * going. */
export let over = (
  space: Metered,
  what: Limited,
  more: number = 0,
  now: Date = new Date(),
): boolean =>
  used(spent(space, now), what) + more >= allowance(what, space.tier)

/** What is left of a space's starter as this month began: what it holds,
 * less every dollar it drew before this month (`drawn` counts them all). */
export let starterOf = (space: Metered, now: Date = new Date()): number =>
  Math.max(0, (space.starter ?? STARTER) - drawnBefore(space, now))

// Every dollar a space drew before this month.
let drawnBefore = (space: Metered, now: Date) =>
  Math.max(0, (space.meter?.drawn ?? 0) - used(spent(space, now), 'models'))

/** The starter that leaves `dollars` more of it than {@link starterOf} does
 * now: a grant on top of what is left, never swallowed by what was drawn
 * before it (workers/yak billing.ts `granted`).
 *
 * ```ts
 * import { meterOf, starterOf, topUp } from '@yaks/platform/meter'
 * import { equal } from '@yaks/testing'
 *
 * let now = new Date('2026-11-19T00:00:00Z')
 * let space = (starter: number | null, drawn: number) => ({
 *   slug: 'a',
 *   tier: null,
 *   budget: null,
 *   starter,
 *   meter: meterOf({ meter: { month: '2026-11', drawn } }),
 * })
 * equal(topUp(space(null, 5), 100, now), 120)
 * equal(topUp(space(0, 150), 100, now), 250)
 * equal(starterOf({ ...space(0, 150), starter: 250 }, now), 100)
 * ```
 */
export let topUp = (
  space: Metered,
  dollars: number,
  now: Date = new Date(),
): number =>
  Math.max(space.starter ?? STARTER, drawnBefore(space, now)) + dollars

/** The dollars a space's models and voice may spend this month before its
 * use past the plan. A newcomer's one build carries its remaining credit
 * across months. Other spaces have their monthly budget plus any starter. */
export let budgetOf = (space: Metered, now: Date = new Date()): number =>
  space.newcomer
    ? Math.max(0, (space.budget ?? 0) - drawnBefore(space, now))
    : (space.budget ??
      (space.trialing
        ? 0
        : monthlyBudget(space.tier, monthOf(now), space.freeMonthly))) +
      starterOf(space, now)

/** The dollars a space's models and voice may spend this month: its budget,
 * and past it its cap on use past the plan. A month that drew past a cap
 * since lowered keeps what it drew. */
export let limitOf = (space: Metered, now: Date = new Date()): number =>
  budgetOf(space, now) + Math.max(overageOf(space), drawnOf(space, now))

// ---- use past the plan (T-7075) ----------------------------------------------
//
// Past its monthly budget, a space on the Plus plan or the Pro plan spends by
// use, billed on its plan's next invoice (T-131904), up to a hard monthly cap
// its owner sets: $0 until they choose one, so a space nobody chose a cap for
// spends what it always has. Nothing is bought ahead and nothing is ever
// billed past the cap: what the month draws past its budget stops at it, and
// at it the space's models, voices and texts stop and its photos and files
// stop growing, every one kept.
//
// Only a space whose subscription is paid up spends past its budget: a comp,
// a trial, or a plan whose invoice is late has no room past it, so what is
// owed for use already served is never more than one month's cap.
//
// `overage.spent` counts every dollar drawn past a budget, all months
// together, and the month's meter what this month drew (`meter.overage`), the
// draw kept in the directory's own transaction with the spend that made it
// (./meter-graph.ts `spend`). `overage.billed` is the cents of it the provider
// was told of, so what is left to bill is a subtraction (`unbilled`), however
// many hours or months the telling falls behind. The provider bills each cent
// of the meter at `PAST_RATE` (./plans.ts), and the cap is in what it bills,
// so the meter draws up to the cap less that rate (`overageOf`).

/** The plans whose spaces may spend past their budget, by use. */
export let OVERAGE: Tier[] = ['plus', 'pro']

/** Whether a space may spend past its budget now: its plan is one that may,
 * and its subscription is paid up. */
export let overages = (space: Metered): boolean =>
  OVERAGE.includes(space.tier ?? 'free') && !!space.billable

/** What this month has drawn past the space's budget. */
export let drawnOf = (space: Metered, now: Date = new Date()): number =>
  spent(space, now).overage ?? 0

/** The hard monthly cap on what is billed past the space's budget, where it
 * may spend past it at all. */
export let capOf = (space: Metered): number =>
  overages(space) ? Math.max(0, space.overage?.cap ?? 0) : 0

/** What `dollars` of the meter past a budget are billed at (`PAST_RATE`). */
export let charged = (dollars: number): number => dollars * PAST_RATE

/** The meter's dollars past its budget a space may spend this month: its
 * cap, less the rate it is billed at, so the bill never passes the cap. */
export let overageOf = (space: Metered): number => capOf(space) / PAST_RATE

/** What this month's use past the budget is billed so far. */
export let owedOf = (space: Metered, now: Date = new Date()): number =>
  charged(drawnOf(space, now))

/** What is left of that this month. */
export let overageLeft = (space: Metered, now: Date = new Date()): number =>
  Math.max(0, overageOf(space) - drawnOf(space, now))

/**
 * What the month's use past the budget will likely be billed: what it has
 * drawn, at the pace it drew it, never past the cap. Zero before it has
 * drawn anything.
 *
 * ```ts
 * import { likely } from '@yaks/platform/meter'
 * import { equal } from '@yaks/testing'
 *
 * let space = (drawn: number) => ({
 *   tier: 'plus', billable: true, budget: 8, starter: 0,
 *   overage: { cap: 100, spent: drawn, billed: 0 },
 *   meter: { month: '2026-11', overage: drawn },
 * }) as never
 * let mid = new Date('2026-11-16T00:00:00Z')
 * // $10 of the meter by mid-month is $20 by its end, billed at $25
 * equal(likely(space(10), mid), 25)
 * equal(likely(space(80), mid), 100)
 * equal(likely(space(0), mid), 0)
 * ```
 */
export let likely = (space: Metered, now: Date = new Date()): number => {
  let drawn = drawnOf(space, now)
  if (!drawn) return 0
  let begun = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)
  let gone = (now.getTime() - begun) / 3_600_000 / hoursIn(now)
  return charged(Math.min(
    Math.max(overageOf(space), drawn),
    drawn / Math.max(gone, 1 / hoursIn(now)),
  ))
}

/**
 * The cents of use past the plan drawn and not yet billed: what the provider
 * is told of next (workers/yak billing.ts `bill`). A fraction of a cent waits
 * for the next.
 *
 * ```ts
 * import { unbilled } from '@yaks/platform/meter'
 * import { equal } from '@yaks/testing'
 *
 * equal(unbilled({ overage: { cap: 50, spent: 12.349, billed: 1000 } } as never), 234)
 * equal(unbilled({ overage: null } as never), 0)
 * ```
 */
export let unbilled = (space: Pick<Metered, 'overage'>): number =>
  space.overage
    ? Math.max(
      0,
      Math.floor(Math.round(space.overage.spent * 1e6) / 1e4) -
        space.overage.billed,
    )
    : 0

/**
 * The patch a spend makes to a space's use past its plan and its month: the
 * draw, what the month now spends past its budget, up to the cap. Null where
 * the space has no `overage`, which is every space that never chose a cap.
 * `meter` is the month's reading once the spend is added, and `held` what
 * calls still running hold of it, which is never billed.
 *
 * ```ts
 * import { overdrawn } from '@yaks/platform/meter'
 * import { equal } from '@yaks/testing'
 *
 * let now = new Date('2026-11-07T12:00:00Z')
 * let base = { tier: 'pro', billable: true, budget: 60, starter: 0, meter: null }
 * let space = { ...base, overage: { cap: 25, spent: 0, billed: 0 } } as never
 * equal(overdrawn(space, { month: '2026-11', models: 65 }, now), {
 *   overage: { cap: 25, spent: 5, billed: 0 },
 *   drawn: 5,
 * })
 * // $3 of it held by calls still running
 * equal(overdrawn(space, { month: '2026-11', models: 65 }, now, 3)?.drawn, 2)
 * // never past the cap: $25 billed is $20 of the meter
 * equal(overdrawn(space, { month: '2026-11', models: 90 }, now)?.drawn, 20)
 * equal(overdrawn({ ...base, overage: null } as never, { month: '2026-11', models: 90 }, now), null)
 * ```
 */
export let overdrawn = (
  space: Metered,
  meter: Partial<Meter>,
  now: Date = new Date(),
  held: number = 0,
): { overage: Overage; drawn: number } | null => {
  if (!space.overage) return null
  let overage = { ...space.overage }
  let before = drawnOf(space, now)
  let past = used({ ...spent(space, now), ...meter } as Meter, 'models') -
    held - budgetOf(space, now)
  let drawn = Math.max(0, Math.min(past, Math.max(before, overageOf(space))))
  overage.spent += drawn - before
  return { overage, drawn }
}

/** Where a space stands against its cap this month: four fifths of it
 * drawn, or all of it; null otherwise and for a space with no cap. */
export let capped = (space: Metered, now: Date = new Date()): Capped | null => {
  let cap = overageOf(space)
  if (!cap) return null
  let drawn = drawnOf(space, now)
  if (drawn >= cap - 1e-9) return 'at'
  return drawn >= cap * WARN ? 'near' : null
}

export type Capped = 'near' | 'at'

/** The space's models and voice this month, against its budget. */
export let budget = (space: Metered, now: Date = new Date()): Budget => ({
  spent: used(spent(space, now), 'models'),
  limit: limitOf(space, now),
})

// ---- photos and files past the allowance (T-7060) ---------------------------
//
// What a space holds past its plan's allowance is charged by the hour as the
// sweep reads it (workers/yak usage.ts `measured`): the GB past it, at
// plans.ts `FILE_PRICE` a month, for one hour of the month's hours. Only what
// its owner chose to hold past it is charged (plans.ts `filesCeiling`): a
// space that holds more without choosing to, one that moved to a smaller
// plan, is charged nothing and refused more. A month held whole costs the
// price; an hour the sweep misses is not charged.

/** The dollars `hours` of holding `files` bytes cost a space: none within
 * its plan's allowance, nor past what its owner chose to hold.
 *
 * ```ts
 * import { storedDollars } from '@yaks/platform/meter'
 * import { FILE_PRICE, FILES } from '@yaks/platform/plans'
 * import { equal } from '@yaks/testing'
 *
 * let GB = 1024 ** 3
 * let june = new Date('2026-06-15T00:00:00Z')
 * let over = (gb: number, extraFiles: number | null = 100) =>
 *   storedDollars({ tier: 'plus', extraFiles }, FILES.plus + gb * GB, 720, june)
 * equal(over(0), 0)
 * equal(over(100), 100 * FILE_PRICE)
 * equal(over(500), 100 * FILE_PRICE)
 * equal(over(100, null), 0)
 * equal(storedDollars({ tier: 'free', extraFiles: 100 }, 5 * GB, 720, june), 0)
 * ```
 */
export let storedDollars = (
  space: Pick<Metered, 'tier' | 'extraFiles'>,
  files: number,
  hours: number,
  now: Date = new Date(),
): number => {
  let held = Math.min(files, filesCeiling(space.tier, space.extraFiles))
  let past = Math.max(0, held - FILES[space.tier ?? 'free']) / 1024 ** 3
  return past * FILE_PRICE * hours / hoursIn(now)
}

// The hours in the UTC month holding `now`.
let hoursIn = (now: Date) =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0))
    .getUTCDate() * 24

// ---- the visitors (T-144737) ------------------------------------------------
//
// Anyone who may write an app whose manifest opens its models or voices to
// them (`"models": "open"`, `"rtc": "open"`) spends the space's one budget,
// and its owner says how much of it visitors as a whole may spend a month
// (`space_set visitors`): a share of that budget, never a second one. What
// they spend is counted on the month's meter (`visitors`) beside the source
// counters, so a stranger can spend the share and never the owner's month.
// One visitor may ask for a number of model calls a day as well
// (`space_set visitor_calls`), counted in the directory as each is held
// (model-spend.ts `reserved`), so no one of them spends the whole share.

/** The model calls one visitor may ask a space's apps for in a day (UTC)
 * where its owner has set none. */
export let VISITOR_CALLS: number = 50

/** The model calls one visitor may ask a space's apps for today. */
export let visitorCalls = (space: Metered): number =>
  space.visitorCalls ?? VISITOR_CALLS

/** The percent of a space's month budget its visitors may spend where its
 * owner has set none. */
export let VISITORS: number = 25

/** What a space's visitors spent this month, against the share of its
 * budget its owner lets them. */
export let visiting = (space: Metered, now: Date = new Date()): Budget => ({
  spent: spent(space, now).visitors ?? 0,
  limit: limitOf(space, now) * (space.visitors ?? VISITORS) / 100,
})

/** The dollars a call may hold now: what is left of the space's month, and,
 * for a visitor's, no more than is left of their share. */
export let left = (
  space: Metered,
  now: Date = new Date(),
  visitor: boolean = false,
): number => {
  let room = (b: Budget) => Math.max(0, b.limit - b.spent)
  let all = room(budget(space, now))
  return visitor ? Math.min(all, room(visiting(space, now))) : all
}

// A month with nothing spent yet. What the space holds (`bytes`, `files`) is
// not a month's figure, so a new month neither starts it over nor writes it.
let empty = (month: string): Omit<Meter, 'bytes'> => ({
  month,
  ...none(),
  emails: 0,
  models: 0,
  realtime: 0,
  texts: 0,
  stored: 0,
  seconds: 0,
  visitors: 0,
  refunded: 0,
  at: '',
})

// This month's reading, whatever the row holds — a month behind is nothing
// spent, and no row at all is the same. What the space holds carries through
// the month (held.ts).
export let spent = (space: Metered, now: Date = new Date()): Meter =>
  thisMonth(space.meter, monthOf(now)) ??
    {
      ...empty(monthOf(now)),
      bytes: space.meter?.bytes ?? 0,
      files: space.meter?.files ?? 0,
    }

/**
 * A meter with a spend added, as the patch that writes it: onto what it holds
 * when it holds the spend's month, and onto a fresh month when it holds
 * a month before it. `drawn` counts dollars across all months, so a new month
 * carries it, and a spend of a month already over changes it alone. A refund counts on the month beside what each
 * source cost, and comes off `drawn`, so the month and the starter read as if
 * the dollars refunded had never been spent.
 *
 * ```ts
 * import { added } from '@yaks/platform/meter'
 *
 * let sep = { month: '2026-09', models: 0.5 }
 * added(sep, { month: '2026-09', models: 0.25 })
 * // { month: '2026-09', models: 0.75 }
 * added(sep, { month: '2026-10', emails: 1 }).models // 0
 * added({ ...sep, drawn: 4 }, { month: '2026-10', models: 0.5 }).drawn // 4.5
 * added({ ...sep, drawn: 4 }, { month: '2026-09', refunded: 0.5 })
 * // { month: '2026-09', refunded: 0.5, drawn: 3.5 }
 * added({ ...sep, drawn: 4 }, { month: '2026-08', models: -1 }) // { drawn: 3 }
 * ```
 */
export let added = (
  meter: Record<string, unknown> | undefined,
  spend: Record<string, unknown>,
): Record<string, unknown> => {
  let n = (v: unknown) => Number(v ?? 0)
  let month = String(spend.month)
  let late = !!meter?.month && String(meter.month) > month
  let held = meter?.month == month ? meter : undefined
  let out: Record<string, unknown> = late ? {} : held ? { month } : empty(month)
  if (!late) {
    for (let k of COUNTERS) if (n(spend[k])) out[k] = n(held?.[k]) + n(spend[k])
  }
  let cost = DOLLARS.reduce((sum, k) => sum + n(spend[k]), 0) -
    n(spend.refunded)
  if (cost) out.drawn = n(meter?.drawn) + cost
  return out
}

/** What a dollar is spent on, as the admin's spending page tells them
 * apart: each model provider by the name its plug serves under (config.ts),
 * a voice (an app's or an Operator's call, and speech), texts and numbers,
 * and the browser that renders a preview. A spend that names none is said
 * by what it buys (`sourceOf`). */
export let SOURCES: Record<string, string> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  'workers-ai': 'Workers AI',
  'vertex-ai': 'Google Cloud Vertex AI',
  elevenlabs: 'ElevenLabs',
  openrouter: 'OpenRouter',
  voice: 'Voice',
  texts: 'Texts',
  browser: 'Browser',
  scripts: 'Scripts',
  onnx: 'ONNX inference',
  storage: 'App data',
  files: 'Photos and files',
  models: 'Other models',
}

/** What Cloudflare charges for a store's rows, read or written
 * (https://developers.cloudflare.com/durable-objects/platform/pricing/): what
 * an app's store spends past its windows costs its space this
 * (@yaks/durable-object `pays`).
 *
 * ```ts
 * import { rowDollars } from '@yaks/platform/meter'
 * import { equal } from '@yaks/testing'
 *
 * equal([rowDollars('written', 100_000), rowDollars('read', 50e6)], [0.1, 0.05])
 * ```
 */
export let rowDollars = (kind: 'read' | 'written', rows: number): number =>
  rows * (kind == 'written' ? 1 : 0.001) / 1e6

/** What Browser Rendering charges for a browser kept open `ms`. */
export let browserDollars = (ms: number): number => ms / 1000 * 0.09 / 3600

/** Marginal price of a fresh Dynamic Worker, one invocation, and its CPU. */
export let scriptDollars = (cpuMs: number): number =>
  (2_000_000 + 300 + Math.round(cpuMs * 20)) / 1_000_000_000

/** The source a spend is kept under: the one it names, else what it buys. */
export let sourceOf = (spend: Record<string, unknown>): string =>
  typeof spend.source == 'string' && spend.source
    ? spend.source
    : Number(spend.realtime ?? 0)
    ? 'voice'
    : Number(spend.texts ?? 0)
    ? 'texts'
    : Number(spend.stored ?? 0)
    ? 'files'
    : 'models'

/**
 * The patch a spend makes to a space's `trend`: what it cost on its day, in
 * all and under its source (`sourceOf`), under `paid` too when the space
 * pays for a plan, so a day's dollars say who covered them: the space's own
 * plan, or the platform, and under `people` by the person whose work it paid
 * for, where it names one. A letter or a spend of nothing costs nothing and
 * leaves the days as they are. A spend made `at` an earlier moment (a hold
 * settled after its day) lands on that day.
 *
 * ```ts
 * import { trended } from '@yaks/platform/meter'
 * import { equal } from '@yaks/testing'
 *
 * let now = Date.parse('2026-10-31T12:00:00Z')
 * equal(
 *   trended({ spend: { '2026-10-31': 1 } }, {
 *     models: 0.5,
 *     source: 'anthropic',
 *   }, now),
 *   {
 *     spend: { '2026-10-31': 1.5 },
 *     sources: { anthropic: { '2026-10-31': 0.5 } },
 *   },
 * )
 * equal(trended({}, { texts: 0.25 }, now, true), {
 *   spend: { '2026-10-31': 0.25 },
 *   sources: { texts: { '2026-10-31': 0.25 } },
 *   paid: { '2026-10-31': 0.25 },
 * })
 * equal(trended({}, { emails: 1 }, now), {})
 * let held = Date.parse('2026-10-30T23:00:00Z')
 * equal(trended({ spend: { '2026-10-30': 9 } }, { models: -8 }, now, false, held), {
 *   spend: { '2026-10-30': 1 },
 *   sources: { models: { '2026-10-30': -8 } },
 * })
 * ```
 */
export let trended = (
  trend: Record<string, unknown> | undefined,
  spend: Record<string, unknown>,
  now: number,
  paying: boolean = false,
  at: number = now,
): Record<string, unknown> => {
  let cost = spendDollars(spend)
  if (!cost) return {}
  let source = sourceOf(spend)
  let sources = (trend?.sources ?? {}) as Record<string, ByDay>
  let on = (days: ByDay | undefined) => kept(days, cost, now, undefined, at)
  return {
    spend: on(trend?.spend as ByDay),
    sources: { ...sources, [source]: on(sources[source]) },
    ...paying ? { paid: on(trend?.paid as ByDay) } : {},
  }
}

export let spendDollars = (spend: Record<string, unknown>) =>
  DOLLARS.reduce((sum, k) => sum + Number(spend[k] ?? 0), 0)

export type WorkSpend = {
  space: string
  person: string
  days: ByDay
  last: string
}

/** Work by person in any space, with the remaining platform spend under nobody. */
export let byPerson = (
  work: Pick<WorkSpend, 'person' | 'days'>[],
  totals: (ByDay | undefined)[] = [],
): { people: Record<string, ByDay>; nobody: ByDay } => {
  let people: Record<string, ByDay> = {}
  for (let { person, days } of work) {
    people[person] = summed([people[person], days])
  }
  let nobody = Object.fromEntries(
    Object.entries(summed([...totals, ...Object.values(people).map(negated)]))
      .filter(([, n]) => n > 0),
  )
  return { people, nobody }
}

let negated = (days: ByDay): ByDay =>
  Object.fromEntries(Object.entries(days ?? {}).map(([d, n]) => [d, -n]))
