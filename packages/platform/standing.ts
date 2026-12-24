// Where a space stands against its plan, as a person reads it: its gauges,
// the line an agent hears near a ceiling, and every refusal a spend or a
// write meets there. The arithmetic is ./meter.ts's and the figures
// ./plans.ts's; each line ends at the page that describes the plans.
import type { Ceiling } from './directory-types.ts'
import { count, dollars } from '@yaks/text/money'
import { commandRef, type RefusalText, refusalWords } from '@yaks/tools/errors'
import { size } from '@yaks/fp'
import type { Host } from './host.ts'
import { planSettings } from './routes.ts'
import {
  AWAKE,
  BUDGET,
  budgeted,
  ceilings,
  extraPrice,
  FILE_PRICE,
  FILES,
  filesCeiling,
  FREE_OUTPUT,
  letters,
  LIMITED,
  paid,
  PAST_RATE,
  planName,
  planTier,
  PRO,
  PRO_GRANT,
  SPACES,
  type Spend,
  STORES_MORE,
  SUBSCRIBED,
  type Tier,
  WARN,
} from './plans.ts'
import { days, trialOf } from './trial.ts'
import {
  allowed,
  budget,
  capOf,
  type Capped,
  left,
  likely,
  limitOf,
  type Meter,
  type Metered,
  over,
  OVERAGE,
  owedOf,
  requestUnits,
  spent,
  used,
  visitorCalls,
} from './meter.ts'
import { split, type Unmeasured } from './budget.ts'

/** What a space, or one of its apps, holds: app data and photos and files. */
export type Held = { bytes: number; files: number }

/** What a space holds, and each app's share of it by identity. */
export type Holding = Held & {
  apps: Map<string, Held>
  names?: Map<string, string>
}

/** A space's standing as data (`standingOf`). */
export type SpaceStanding = {
  tier?: Tier
  month: string
  read: string | null
  level: Level
  limits: Partial<Record<Ceiling, Gauge>>
  /** dollars measured on models and on voice; `held` is what open holds draw
   * beside them, and `estimated` what unmeasured calls most likely cost, which
   * draws nothing */
  models: number
  voice: number
  held: number
  estimated: number
  settings?: string
}

/** Where a space stands: nothing to say, near a ceiling, or past one. */
export type Level = 'ok' | 'near' | 'over'

/** The line a space's owner hears at a {@link capped} standing: what it
 * has spent past its plan, against which cap, and where the cap is raised. */
export let capLine = (
  space: Metered,
  standing: Capped,
  env: Host = {},
  now: Date = new Date(),
): string => {
  let cap = capOf(space)
  let at = planSettings(space.slug, env)
  if (standing == 'near') {
    return `${space.slug} has spent ${
      dollars(owedOf(space, now))
    } past its plan this ` +
      `month, of the ${dollars(cap)} monthly cap you set, and is likely to ` +
      `reach ${dollars(likely(space, now))}. It is billed on the plan's next ` +
      `invoice, and nothing is billed past the cap. Raise it in plan ` +
      `settings: ${at}`
  }
  return `${space.slug} has reached the ${dollars(cap)} monthly cap you set ` +
    `on use past its plan, so its models, voices and texts stop and its ` +
    `photos and files stop growing until the 1st, every one kept. Nothing ` +
    `is billed past the cap. Raise it in plan settings: ${at}`
}

/** What lifts a paid space's spent budget, or null for a space whose plan
 * spends nothing past its budget: the cap it reached, or the cap its owner
 * has not set. */
export let pastPlan = (space: Metered, env: Host = {}): string | null => {
  if (!OVERAGE.includes(space.tier ?? 'free')) return null
  let at = planSettings(space.slug, env)
  if (!space.billable) {
    return `Use past the plan is billed on its subscription, and ` +
      `${space.slug} has none paid up: ${at}`
  }
  let cap = capOf(space)
  return cap
    ? `It has reached the ${dollars(cap)} monthly cap you set on use past ` +
      `its plan; nothing is billed past it. Raise it in plan settings: ${at}`
    : `Set a monthly cap in plan settings and it spends past its plan by ` +
      `use, billed on its next invoice, never past the cap: ${at}`
}

/** What tells a visitor who has asked for `calls` model calls today that the
 * app answers them again tomorrow, or null while they have more. */
export let tooManyCalls = (space: Metered, calls: number): string | null =>
  calls < visitorCalls(space) ? null : `You have asked this app for as many ` +
    `answers today as its owner lets one visitor, so it cannot answer you ` +
    `now. It answers you again tomorrow`

/** What refuses holding `dollars` of a space's model and voice budget this
 * month, or null when it fits: the space at its ceiling, or too little left
 * for this call, or for a visitor's, their share spent. The directory refuses
 * a held spend with it (./meter-graph.ts `spend`), and a caller quoting a call
 * says it before asking. A visitor is told plainly when the app answers them
 * again, and never of plans that are not theirs to buy. */
export let unaffordable = (
  space: Metered,
  what: 'models' | 'realtime' | 'texts',
  dollars: number,
  now: Date = new Date(),
  visitor: boolean = false,
): string | null => {
  // A quote fitted to exactly what is left is a sum of floats, so a hold may
  // overshoot it by a rounding.
  if (dollars <= left(space, now, visitor) + 1e-9) return null
  if (visitor) {
    return `This app's visitors have spent what an owner sets aside for ` +
      `them this month, so it cannot answer you now. It answers visitors ` +
      `again on the 1st`
  }
  if (space.newcomer) return UNKEPT
  let { spent, limit } = budget(space, now)
  return spent >= limit
    ? atCeiling(space, what)
    : `What is left of ${space.slug}'s model and voice budget this month is ` +
      `too little for this call. ${plans(space, {})}`
}

/** Why yaks.app's key will not pay for `model`, which lists `output` dollars
 * per million output tokens, in this space, or null to go ahead. */
export let beyondPlan = (
  space: Metered,
  model: string,
  output: number,
  visitor: boolean = false,
): string | null =>
  paid(space.tier) || output <= FREE_OUTPUT ? null : visitor
    // A visitor hears nothing of plans that are not theirs to buy.
    ? `This app asks ${model}, which it cannot answer you with here`
    : `${model} is not a ` +
      `model ${planName(space.tier)} pays for: it asks those listed at up to ` +
      `$${FREE_OUTPUT} per million output tokens, such as the luna and ` +
      `claude-haiku families. Connect your own key for it on ${space.slug}'s ` +
      `connections page. ${plans(space, {})}`

/** What stops this spend in this space, or null to go ahead. */
export let refusedSpend = (
  space: Metered,
  what: Spend,
  env: Host = {},
  more: number = 0,
  now: Date = new Date(),
): string | null => {
  if (budgeted(what)) {
    let b = budget(space, now)
    return b.spent + more >= b.limit ? atCeiling(space, what, env) : null
  }
  return over(space, what, more, now) ? atCeiling(space, what, env) : null
}

export { planName }

/**
 * Where a space's trial stands, as a person reads it: none for a space with
 * no trial, or one a plan has taken over.
 *
 * ```ts
 * import { trialSaid } from '@yaks/platform/standing'
 * import { begun } from '@yaks/platform/trial'
 * import { equal } from '@yaks/testing'
 *
 * let at = Date.parse('2026-12-01T00:00:00Z')
 * let trial = begun(at)
 * let day = 86_400_000
 * equal(trialSaid({ tier: 'plus', trialing: true, trial }, at + day), 'a free trial, 29 days left')
 * equal(trialSaid({ tier: null, trial }, at + 31 * day), 'its trial has ended')
 * ```
 */
export let trialSaid = (
  space: Pick<Metered, 'tier' | 'trial' | 'trialing'>,
  now: number = Date.now(),
): string | null => {
  if (!space.trial) return null
  if (paid(space.tier) && !space.trialing) return null
  let s = trialOf(space.trial, now)
  let left = `${count(days(s.left))} ${days(s.left) == 1 ? 'day' : 'days'} left`
  return s.state == 'ended'
    ? 'its trial has ended'
    : s.state == 'paused'
    ? `a free trial, paused while you are away, ${left}`
    : `a free trial, ${left}`
}

/**
 * The plan a space is on and what it allows a month, in one line: what its
 * Operator is told, so it speaks of this space's allowances and never a new
 * free space's. A comped space reads as the plan it is given.
 *
 * ```ts
 * import { planned } from '@yaks/platform/standing'
 * import { equal } from '@yaks/testing'
 *
 * equal(
 *   planned({ slug: 'yourname', tier: 'plus' }),
 *   'yourname is on the Plus plan: as many apps as it likes, 2,500 emails and ' +
 *     '36,000 compute seconds per month.',
 * )
 * ```
 */
export let planned = (
  space: Pick<Metered, 'slug' | 'tier' | 'trial' | 'trialing' | 'compute'>,
  now: number = Date.now(),
): string => {
  let trial = trialSaid(space, now)
  if (trial && !paid(space.tier)) {
    return `${space.slug}: ${trial}. ${PAUSED}: no new apps or versions ` +
      `until it subscribes to ${planName('plus')}.`
  }
  let apps = ceilings(space.tier, space)?.apps
  return `${space.slug} is on ${planName(space.tier)}${
    trial ? ` (${trial})` : ''
  }: ${apps == null ? 'as many apps as it likes' : `${count(apps)} apps`}, ${
    count(letters(space.tier))
  } emails and ${count(allowed(space, 'seconds'))} compute seconds per month.`
}

/** A space's plan as its Billing page shows it, in a line: the plan, the day
 * one given free runs through or a cancelled one ends, what it spent past the
 * plan this month against its cap where it has one, and whom it is billed to
 * where that was read.
 *
 * ```ts
 * import { billing } from '@yaks/platform/standing'
 * import { equal } from '@yaks/testing'
 *
 * equal(
 *   billing(
 *     {
 *       slug: 'ada',
 *       tier: 'plus',
 *       budget: null,
 *       meter: null,
 *       plan: { tier: 'plus', ending: '2026-12-03T00:00:00Z' },
 *     },
 *     new Date('2026-11-24'),
 *     { name: 'Ada', email: 'ada@example.com' },
 *   ),
 *   'ada is on the Plus plan, ending 2026-12-03, billed to Ada <ada@example.com>.',
 * )
 * ```
 */
export let billing = (
  space: Metered & {
    plan?: {
      tier?: Tier | null
      subscription?: string | null
      until?: string | null
      ending?: string | null
    } | null
    comped?: string | null
  },
  now: Date = new Date(),
  payer?: { name: string; email: string } | null,
): string => {
  let free = !paid(planTier(space.plan, now.getTime())) && space.comped &&
      Date.parse(space.comped) > now.getTime()
    ? space.comped
    : null
  let cap = capOf(space)
  let trial = trialSaid(space, now.getTime())
  let billed = payer?.email && payer.name
    ? `${payer.name} <${payer.email}>`
    : payer?.name || payer?.email
  return `${space.slug} is on ${
    [
      planName(space.tier),
      trial,
      !space.trialing && free && `given free through ${free.slice(0, 10)}`,
      space.plan?.ending && `ending ${space.plan.ending.slice(0, 10)}`,
      cap &&
      `${dollars(owedOf(space, now))} of its ${
        dollars(cap)
      } monthly cap spent past the plan`,
      billed && `billed to ${billed}`,
    ].filter(Boolean).join(', ')
  }.`
}

/** A ceiling a space answers to: what it has used and what it is allowed. */
export type Gauge = { used: number; limit: number }

// What the space held at the sweep's last reading (workers/yak held.ts says
// what it holds).
let reading = (m: Meter): Held => ({ bytes: m.bytes, files: m.files ?? 0 })

// Each ceiling a space answers to this month: apps, request units and app data
// where its plan limits them, and the allowances every plan carries. The
// space's dollar budget is checked through `budget`.
// What it holds is the sweep's last reading unless a caller has the space's
// apps in hand and passes what they hold now (workers/yak held.ts `holding`).
export let gauges = (
  space: Metered,
  apps: number,
  now: Date = new Date(),
  held: Held = reading(spent(space, now)),
): Partial<Record<Ceiling, Gauge>> => {
  let free = ceilings(space.tier, space)
  let m = spent(space, now)
  return {
    ...(free?.apps == null ? {} : { apps: { used: apps, limit: free.apps } }),
    ...(free
      ? {
        requests: { used: requestUnits(m), limit: free.requests },
        bytes: { used: held.bytes, limit: free.bytes },
      }
      : {}),
    files: {
      used: held.files,
      limit: filesCeiling(space.tier, space.extraFiles),
    },
    ...Object.fromEntries(LIMITED.map((what) => [what, {
      used: used(m, what),
      limit: allowed(space, what),
    }])),
  }
}

let full = (g: Gauge) => g.used / g.limit

// Where a space stands: nothing to say, near a ceiling, or past one. The
// sweep watches this for a change, which is what un-tells the agent.
export let level = (
  space: Metered,
  apps: number,
  now: Date = new Date(),
  held?: Held,
): Level => {
  let worst = Math.max(
    ...Object.values(gauges(space, apps, now, held)).map(full),
  )
  return worst >= 1 ? 'over' : worst >= WARN ? 'near' : 'ok'
}

/** A share of the model and voice budget as a person reads it, a percent:
 * the budget's dollars are ours to allocate, never shown (T-138720). */
export let share = (n: number, of: number): string =>
  n <= 0 || !of
    ? '0%'
    : n / of < 0.01
    ? 'under 1%'
    : `${Math.round((n / of) * 100)}%`

// When the metered figures were last read. Everything but the app count comes
// from the hourly sweep above, not from a live counter, so a line that prints
// those numbers bare reads as live and looks broken: the ninth user test made
// ~25 requests to a new app and was told `0 of 50,000 requests` (C-32869
// item 6). A reading says its hour; no reading says so instead of saying zero.
let asOf = (at: string) => {
  let read = new Date(at)
  return Number.isNaN(read.getTime())
    ? ''
    : ` (as of ${read.toISOString().slice(11, 16)} UTC)`
}

/** Where a space stands, as data: each ceiling it answers to, what models and
 * voice cost here from its budget, and when the hourly sweep
 * last read it (null before the month's first reading). */
export let standingOf = (
  space: Metered,
  apps: number,
  now: Date = new Date(),
  env: Host = {},
  held?: Held,
  unsure?: Unmeasured,
): SpaceStanding => {
  let m = spent(space, now)
  let measured = (what: 'models' | 'realtime') =>
    Math.max(0, m[what] - (unsure?.held[what] ?? 0))
  let draw = split(used(m, 'models'), unsure)
  return {
    ...env.commerceRestricted ? {} : { tier: space.tier ?? 'free' },
    month: m.month,
    read: m.at || null,
    level: level(space, apps, now, held),
    limits: gauges(space, apps, now, held),
    models: measured('models'),
    voice: measured('realtime'),
    held: draw.held,
    estimated: draw.estimated,
    ...env.commerceRestricted
      ? {}
      : { settings: planSettings(space.slug, env) },
  }
}

// Each ceiling as a person reads it: what it is called, and how much of it.
// Request units say that visitors are served past it, since a spike is news to
// the owner, never a reason to stop serving.
let NAME: Record<Ceiling, string> = {
  apps: 'apps',
  requests: 'request units (visitors are always served)',
  bytes: 'app data',
  files: 'photos and files',
  emails: 'emails',
  seconds: 'compute seconds',
}

let READ: Record<Ceiling, (g: Gauge) => string> = {
  apps: (g) => `${count(g.used)} of ${count(g.limit)} apps`,
  requests: (g) => `${count(g.used)} of ${count(g.limit)} request units`,
  bytes: (g) => `${size(g.used)} of ${size(g.limit)} of app data`,
  files: (g) => `${size(g.used)} of ${size(g.limit)} of photos and files`,
  emails: (g) => `${count(g.used)} of ${count(g.limit)} emails`,
  seconds: (g) => `${count(g.used)} of ${count(g.limit)} compute seconds`,
}

// What only the hourly sweep reads. Before its first reading of the month
// it is no reading at all, and zero would be a claim (`asOf`). What the space
// holds is no month's figure, so last month's reading still says it.
let SWEPT: Ceiling[] = ['requests']

/**
 * Where a space stands this month, in one line: every ceiling it answers to,
 * what models and voice cost here from its budget, and, at
 * four fifths of a ceiling or past it, which ones and where the plan is
 * settled.
 */
export let gauged = (
  space: Metered,
  apps: number,
  now: Date = new Date(),
  env: Host = {},
  held?: Held,
  unsure?: Unmeasured,
): string => {
  let m = spent(space, now)
  let read = asOf(m.at)
  let all = Object.entries(gauges(space, apps, now, held)) as [
    Ceiling,
    Gauge,
  ][]
  let shown = all.filter(([what]) => read || !SWEPT.includes(what))
  let close = shown.filter(([, g]) => full(g) >= WARN)
  let over = close.filter(([, g]) => full(g) >= 1).length
  let state = !over ? 'near' : over == close.length ? 'at' : 'at or near'
  let limit = limitOf(space, now)
  let draw = split(used(m, 'models'), unsure)
  let talked = m.realtime - (unsure?.held.realtime ?? 0)
  let voice = talked > 0 ? ` (${share(talked, limit)} on voice)` : ''
  let beside = [
    draw.held ? `${share(draw.held, limit)} held by calls still running` : '',
    draw.estimated
      ? `${
        share(draw.estimated, limit)
      } estimated for calls nothing measured, which doesn't count`
      : '',
  ].filter(Boolean).map((s) => `, ${s}`).join('')
  return `This month${read}: ${
    shown.map(([what, g]) => READ[what](g)).join(', ')
  }${shown.length < all.length ? ', request units not read yet' : ''}, and ${
    share(draw.spent, limit)
  } of ${space.slug}'s model and voice budget used${voice}${beside}${
    close.length
      ? ` — ${state} the limit for ${
        close.map(([what]) => NAME[what]).join(', ')
      }${
        env.commerceRestricted
          ? ''
          : `; plan settings: ${planSettings(space.slug, env)}`
      }`
      : ''
  }`
}

// The refusal, one sentence: what the ceiling is, and where the plans are
// written down. Every door that says no says it this way.
//
// It names the space's plan settings, never a checkout link. This is a policy
// line rather than a preference (C-33033 on D-32751): an agent surface may
// explain that a feature needs a plan and may link to a page describing the
// plans; it may not hand back anything that starts a purchase. Paying is the
// signed-in web page's door (plan-billing.ts).
export let atCeiling = (
  space: Metered,
  what: 'apps' | 'connections' | Spend,
  env: Host = {},
): string => {
  if (
    space.newcomer && what != 'apps' && what != 'connections' && budgeted(what)
  ) return UNKEPT
  let free = ceilings(space.tier, space)!
  let said = {
    apps: () =>
      `${space.slug} is on ${
        planName(space.tier)
      }, which is ${free.apps} apps` +
      ` — delete one (app_delete) to make another`,
    // Only the connect that would make one more stops here: a space holding
    // more from before the limit keeps every one.
    connections: () => connectionsFull(space),
    // The one refusal both tiers can hit, and the one a person cannot clear
    // by deleting something: the month is what lifts it. An arrival is never
    // refused — a letter turned away at the door is somebody else's words
    // lost — so it says which half stopped.
    emails: () =>
      `${space.slug} is on ${planName(space.tier)}, which is ${
        count(letters(space.tier))
      } emails per month, and this month's are sent — it can send ` +
      `again on the 1st, and letters written to it still arrive`,
    // Every model call on the space stops here, the Operator's and its apps'
    // alike, so it names neither: models answer again on the 1st. Voice
    // spends the same dollars, so each sentence says both.
    models: () =>
      `${space.slug}'s model and voice budget for this month is spent — ` +
      `models answer again on the 1st, and a connected agent can keep ` +
      `building`,
    realtime: () =>
      `${space.slug}'s model and voice budget for this month is spent — ` +
      `voices go quiet until the 1st`,
    // The Operator's texts and an app's broadcast stop here; the answers to
    // STOP and HELP a carrier requires go regardless (app-texts.ts), and so
    // does the text telling a person their Operator's answer did not
    // (operator-channels.ts `texted`).
    texts: () =>
      `${space.slug}'s model and voice budget for this month is spent, and ` +
      `texts spend it too — texts go again on the 1st`,
    stored: () =>
      `${space.slug}'s budget for this month is spent, and photos and ` +
      `files past its plan's allowance are paid from it — nothing more is ` +
      `stored past it until the 1st, and every file it holds is kept`,
    seconds: () =>
      `${space.slug} has reached its limit of ${
        count(allowed(space, 'seconds'))
      } compute seconds per month on ${planName(space.tier)}. ` +
      `You can still use your apps and deploy plain HTML, CSS and JavaScript ` +
      `that need no compilation`,
  }[what]()
  if (env.commerceRestricted) {
    return what == 'seconds'
      ? `${said}. The allowance covers sandbox time and compilation. It resets on the 1st.`
      : `${said}.`
  }
  if (what == 'seconds') {
    let comp = space.tier == 'pro'
      ? ''
      : 'A platform admin can grant a comp for a higher plan. '
    return `${said}. ${comp}${computePlans(space, env)}. ` +
      'The allowance covers sandbox time and compilation. It resets on the 1st.'
  }
  let past = what != 'apps' && what != 'connections' && budgeted(what) &&
    pastPlan(space, env)
  return past ? `${said}. ${past}` : `${said}. ${plans(space, env)}`
}

let computePlans = (space: Pick<Metered, 'slug' | 'tier'>, env: Host) => {
  if (env.commerceRestricted) return 'The space has reached its current limit.'
  let settings = planSettings(space.slug, env)
  if (space.tier == 'pro') {
    return `You can review usage in Settings: ${settings}`
  }
  let next = planName(space.tier == 'plus' ? 'pro' : 'plus')
  return `If you need a higher limit, you can upgrade this space to ${next} in Settings: ${settings}`
}

/** The space has reached its limit on sandboxes awake at the same time. */
export let sandboxBusy = (
  space: Pick<Metered, 'slug' | 'tier'>,
  awake: number,
  env: Host,
): string =>
  `${space.slug} has ${awake} sandbox${
    awake == 1 ? '' : 'es'
  } awake for other ` +
  `members. On ${planName(space.tier)}, the space can have ${
    AWAKE[space.tier ?? 'free']
  } awake at a time. You can still use your apps and edit their files. ` +
  "Try again after another member's sandbox goes idle. " +
  computePlans(space, env)

// What stops a newcomer's build at its budget, spent or too little for the
// next call: their space holds one build (newcomer.ts `oneBuild`), and what
// lifts it is giving their email in the card above their chat (page-parts.ts
// `keepCard`, newcomer.ts `keep`), not a plan they have no way to buy yet.
export let UNKEPT: string =
  `You've used this guest build's credit. Your app and chat are still here. ` +
  `Add your email above to keep building for free`

/** What a paid plan includes each month for AI use. */
export let aiUse = (tier: 'plus' | 'pro'): string =>
  `$${BUDGET[tier]} of AI use per month`

/**
 * What the Pro plan gives beyond the Plus plan, AI use first, from the
 * numbers it holds.
 *
 * ```ts
 * import { beyond } from '@yaks/platform/standing'
 * import { equal } from '@yaks/testing'
 *
 * equal(
 *   beyond(),
 *   '$35 of AI use per month, 50 GB of app data, 250 GB of photos and ' +
 *     'files and 10,000 emails per month',
 * )
 * ```
 */
export let beyond = (): string =>
  `${aiUse('pro')}, ${size(PRO.bytes)} of app data, ` +
  `${size(PRO.files)} of photos and files and ${
    count(letters('pro'))
  } emails per month`

// A refusal points to the space's plan settings and says what room an upgrade
// can give, including the one-time building credit for each paid plan. A
// space in its trial hears what subscribing during it adds, and one whose
// trial is over that subscribing keeps it building (D-476).
export let plans = (space: Metered, env: Host): string =>
  `${
    space.tier == 'pro'
      ? `Manage usage and plan settings`
      : space.trialing
      ? `${space.slug} is trying ${planName('plus')}. Subscribing to it ` +
        `before the trial ends adds $${SUBSCRIBED} of building credit, and ` +
        `the trial's days left come first. The Pro plan includes ` +
        `${aiUse('pro')} and adds $${PRO_GRANT} of building credit once ` +
        `per space. Compare paid plans in its settings`
      : paid(space.tier)
      ? `Putting ${space.slug} on ${planName('pro')} allows more: ` +
        `${beyond()}, and adds $${PRO_GRANT} of building credit once. ` +
        `Manage usage and plan settings`
      : space.trial
      ? `Subscribing to ${planName('plus')} keeps ${space.slug} building, ` +
        `with as many apps and connections as it likes, more storage and ` +
        `${aiUse('plus')}. The Pro plan includes ${aiUse('pro')} and ` +
        `adds $${PRO_GRANT} of building credit once per space. Compare ` +
        `paid plans in its settings`
      : `Putting ${space.slug} on ${planName('plus')} allows more apps, ` +
        `connections and storage and includes ${aiUse('plus')}. A first paid ` +
        `subscription to ${planName('plus')} adds $${SUBSCRIBED} of ` +
        `building credit. The Pro plan includes ${aiUse('pro')} and adds ` +
        `$${PRO_GRANT} of building credit once per space. Compare ` +
        `paid plans in its settings`
  }: ${planSettings(space.slug, env)}`

/**
 * What a space at its plan's connections says, before what a plan would
 * give: the limit, and what lifts it.
 *
 * ```ts
 * import { connectionsFull } from '@yaks/platform/standing'
 * import { equal } from '@yaks/testing'
 *
 * equal(
 *   connectionsFull({ slug: 'ada', tier: null }),
 *   'ada is on the free plan, which is 3 connections — disconnect one to ' +
 *     'connect another',
 * )
 * ```
 */
export let connectionsFull = (space: Pick<Metered, 'slug' | 'tier'>): string =>
  `${space.slug} is on ${planName(space.tier)}, which is ${
    ceilings(space.tier, space)?.connections
  } connections — disconnect one to connect another`

/**
 * What refuses a custom domain, or null when the space's plan has room.
 * `held` is how many domains already serve the space where this makes one
 * more, and null where it makes none more (@yaks/domains/attach `others`), so
 * a space holding more than its plan allows keeps every one. `limit` is the
 * plan's (./plans.ts `domains`).
 *
 * ```ts
 * import { domainsFull } from '@yaks/platform/standing'
 * import { equal, ok } from '@yaks/testing'
 *
 * let ada = { slug: 'ada', tier: 'plus' } as const
 * equal(domainsFull(ada, 40), null)
 * equal(domainsFull(ada, 1, {}, 2), null)
 * equal(domainsFull(ada, null, {}, 2), null)
 * ok(domainsFull(ada, 2, {}, 2)!.startsWith(
 *   'ada is on the Plus plan, which is 2 custom domains, and 2 are attached',
 * ))
 * ok(domainsFull({ slug: 'ada', tier: 'free' }, null)!.startsWith(
 *   'Custom domains require the Plus plan',
 * ))
 * ```
 */
export let domainsFull = (
  space: Pick<Metered, 'slug' | 'tier' | 'store'>,
  held: number | null,
  env: Host = {},
  limit: number | null | undefined = ceilings(space.tier, space)?.domains,
): string | null => {
  if (limit == null) return null
  let settings = planSettings(space.slug, env)
  if (limit == 0) {
    if (env.commerceRestricted) {
      return 'The space’s current plan does not include custom domains. No domain or DNS changes have been made.'
    }
    return `Custom domains require ${planName('plus')}. Open your space's ` +
      `plan settings to compare paid plans: ${settings}. Sign in if asked; ` +
      `you will return to settings. No domain or DNS changes have been made.`
  }
  return held == null || held < limit
    ? null
    : `${space.slug} is on ${planName(space.tier)}, which is ${count(limit)} ` +
      `custom ${limit == 1 ? 'domain' : 'domains'}, and ${count(held)} ${
        held == 1 ? 'is' : 'are'
      } attached. Detach one to attach another. ` +
      (env.commerceRestricted
        ? ''
        : `What each plan includes is in its settings: ${settings}. `) +
      'No domain or DNS changes have been made.'
}

/** Whether a space's plan includes custom domains at all. */
export let domainsIncluded = (
  space: Pick<Metered, 'slug' | 'tier' | 'store'>,
): boolean => ceilings(space.tier, space)?.domains !== 0

/** What refuses one more app in a space holding `apps`, or null when its
 * plan has room: an app in the trash is one its person is done with, so it
 * stands against nothing (workers/yak erase.ts). app_new and app_install
 * both ask it, since an installed app costs what any other does. */
export let appsFull = (
  space: Metered,
  apps: { trashed?: unknown }[],
  env: Host = {},
): string | null => {
  let limit = ceilings(space.tier, space)?.apps
  return limit != null && apps.filter((a) => !a.trashed).length >= limit
    ? atCeiling(space, 'apps', env)
    : null
}

/** The words that say building has paused, on every page and refusal that
 * says it (D-476). */
export let PAUSED: string = 'Your apps keep running; subscribe to keep building'

/**
 * What stops building in this space (a new app, an install or a deploy), or
 * null to go ahead: a space whose trial is over and that pays for no plan
 * builds nothing until it subscribes. Its apps keep running, its content can
 * still be saved and its people keep everything; only building pauses. A paid
 * plan, a comp, a trial still open, and a space never given a trial (as every
 * space is until trials begin, workers/yak trial.ts) all build.
 *
 * ```ts
 * import { buildPaused } from '@yaks/platform/standing'
 * import { equal } from '@yaks/testing'
 *
 * let space = (tier: 'plus' | null) => ({ slug: 'ada', tier, budget: null, meter: null })
 * equal(buildPaused(space('plus')), null)
 * equal(buildPaused(space(null)), null)
 * equal(
 *   buildPaused({ ...space(null), trial: { at: '', through: '' } })!.split('. ').slice(0, 2),
 *   ["ada's trial has ended", 'Your apps keep running; subscribe to keep building'],
 * )
 * ```
 */
export let buildPaused = (space: Metered, env: Host = {}): string | null =>
  paid(space.tier) || !space.trial
    ? null
    : env.commerceRestricted
    ? `${space.slug}'s trial has ended. Building is paused, but your apps keep running.`
    : `${space.slug}'s trial has ended. ${PAUSED}. ${plans(space, env)}`

/** What one app holds, as a person reads it, leaving out what it holds none
 * of: `holds 2 MB of app data and 880 MB of photos and files`, or nothing. */
export let heldAloud = (h: Held): string => {
  let what = [
    h.bytes ? `${size(h.bytes)} of app data` : '',
    h.files ? `${size(h.files)} of photos and files` : '',
  ].filter(Boolean)
  return what.length ? `holds ${what.join(' and ')}` : ''
}

/** Each app's share of one stored ceiling, largest first, leaving out the
 * apps that hold none of it: `openai-math 900 MB, robolab 120 MB`. */
export let shares = (held: Holding, what: keyof Held): string =>
  [...held.apps].filter(([, h]) => h[what] > 0)
    .sort(([, a], [, b]) => b[what] - a[what])
    .map(([id, h]) => `${held.names?.get(id) ?? id} ${size(h[what])}`)
    .join(', ')

/** A line for each stored ceiling the space is near or at, saying each app's
 * share of it, so the agent can choose what to delete before a write is
 * refused: `Photos and files by app: openai-math 900 MB, robolab 120 MB`. */
export let divided = (
  space: Metered,
  apps: number,
  held: Holding,
  now: Date = new Date(),
): string[] => {
  let g = gauges(space, apps, now)
  return (['bytes', 'files'] as const)
    .filter((what) => g[what] && full(g[what]) >= WARN && shares(held, what))
    .map((what) =>
      `${NAME[what][0].toUpperCase()}${NAME[what].slice(1)} by app: ${
        shares(held, what)
      }`
    )
}

/**
 * The refusal at a stored ceiling (app data, or photos and files): what the
 * plan allows, what the space holds and how that divides across its apps, so
 * the agent can choose what to delete, and where the plans are written.
 */
export let atStored = (
  space: Metered,
  what: 'bytes' | 'files',
  held: Holding,
  env: Host = {},
): string => {
  let tier = space.tier ?? 'free'
  let limit = what == 'files' ? FILES[tier] : ceilings(space.tier)!.bytes
  let each = shares(held, what)
  let more = what == 'files' && STORES_MORE.includes(tier)
  let extra = more && space.extraFiles ? space.extraFiles : 0
  return `${space.slug} is on ${planName(space.tier)}, which is ${
    size(limit)
  } of ${NAME[what]}${
    extra ? `, its owner allowed ${extra} GB more,` : ''
  } and holds ${size(held[what])}${each ? ` (${each})` : ''} — ${
    what != 'files'
      ? 'delete what it no longer needs to save more'
      : more && !env.commerceRestricted
      ? `delete files it no longer needs, or let it hold more past its ` +
        `plan at ${FILE_PRICE_SAID} from its budget (space_set files_extra)`
      : 'delete files it no longer needs to upload more'
  }.${
    env.commerceRestricted
      ? ''
      : ` ${
        more
          ? `Plan settings: ${planSettings(space.slug, env)}`
          : plans(space, env)
      }`
  }`
}

/** The price of photos and files past a plan's allowance, as a person
 * reads it. */
export let FILE_PRICE_SAID: string = `$${FILE_PRICE} per GB per month`

/** The rate use past a plan is billed at, as a person reads it. */
export let PAST_RATE_SAID: string = `${
  Math.round((PAST_RATE - 1) * 100)
}% over what it costs from the budget`

/**
 * The refusal of photos and files past a plan's allowance when the space's
 * budget for the month is spent: they are paid from it, so nothing more is
 * stored past the allowance until it has room.
 *
 * ```ts
 * import { unpaidFiles } from '@yaks/platform/standing'
 * import { equal } from '@yaks/testing'
 *
 * equal(
 *   unpaidFiles({ slug: 'ada', tier: 'plus', budget: null, meter: null }).split(' — ')[0],
 *   "ada's budget for this month is spent, and photos and files past the Plus plan's 50 GB are paid from it",
 * )
 * ```
 */
export let unpaidFiles = (space: Metered, env: Host = {}): string =>
  `${space.slug}'s budget for this month is spent, and photos and files ` +
  `past ${planName(space.tier)}'s ${
    size(FILES[space.tier ?? 'free'])
  } are paid from it — delete files it no longer needs, or wait for next ` +
  `month.${
    env.commerceRestricted
      ? ''
      : ` Plan settings: ${planSettings(space.slug, env)}`
  }`

/**
 * What a space may hold past its plan's allowance, said before anything is
 * charged: the GB its owner chose, the price and the most it costs a month.
 * None for a space that chose none, or whose plan holds none past it.
 *
 * ```ts
 * import { extraSaid } from '@yaks/platform/standing'
 * import { equal } from '@yaks/testing'
 *
 * equal(
 *   extraSaid({ slug: 'ada', tier: 'pro', extraFiles: 100 }),
 *   'ada may hold 100 GB of photos and files past the Pro plan\'s 250 GB, ' +
 *     'at $0.04 per GB per month from its budget: at most $4.00 per month.',
 * )
 * equal(extraSaid({ slug: 'ada', tier: null, extraFiles: 100 }), null)
 * ```
 */
export let extraSaid = (
  space: Pick<Metered, 'slug' | 'tier' | 'extraFiles'>,
): string | null =>
  space.extraFiles && STORES_MORE.includes(space.tier ?? 'free')
    ? `${space.slug} may hold ${space.extraFiles} GB of photos and files ` +
      `past ${planName(space.tier)}'s ${
        size(FILES[space.tier ?? 'free'])
      }, at ${FILE_PRICE_SAID} from its budget: at most ${
        dollars(extraPrice(space.extraFiles))
      } per month.`
    : null

/** The refusal at a person's allowance (`allowed`, {@link SPACES} unless
 * theirs was raised): the free spaces they own, and what makes room. Sharing
 * is never what stops them, so it says so. */
export let tooManySpaces = (
  held: Metered[],
  env: Host = {},
  allowed: number = SPACES,
): RefusalText => {
  let gets = allowed == 1 ? 'one free space' : `${allowed} free spaces`
  let extra = held.length - allowed + 1
  return refusalWords(
    `${
      allowed == SPACES ? 'one person gets' : 'you get'
    } ${gets}, and you own ${count(held.length)} ` +
      `(${held.map((s) => s.slug).join(', ')}) — ` +
      (env.commerceRestricted
        ? ''
        : `put ${extra == 1 ? 'one' : extra} on ${planName('plus')} or `) +
      `delete ${extra == 1 ? 'one' : 'them'} (`,
    commandRef('space_delete'),
    `) to make another. A space on a paid plan does not ` +
      `count, and neither does a space somebody else invited you into. `,
    'To use an existing space, call ',
    commandRef('app_list', { space: held[0].slug }),
    ` and pass space: "${held[0].slug}" to `,
    commandRef('app_new'),
    env.commerceRestricted
      ? '.'
      : `. Compare paid plans in its settings: ${
        planSettings(held[0].slug, env)
      }`,
  )
}

export type { Ceiling } from './directory-types.ts'
