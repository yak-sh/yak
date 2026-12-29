// yaks.app's own funnel as the platform answers it (./admin-funnel.ts)
// and as a person reads it, the same on the box's admin_funnel and wherever
// else it is shown in lines.
import { type Tally, tallyLines } from '@yaks/platform/trial-state'

/** One step's count over the window, and its share of the step it is
 * measured against (`of`), where that step was taken. */
export type FunnelCount = {
  name: string
  say: string
  n: number
  share?: number
  of?: string
}

/** The home page's requests naming a browser (`home`), its visits, counted
 * once the page's script ran (`home_loaded`), clicks, builds begun in its box,
 * sign-ups and checkouts under one campaign or variant. Campaigns also count
 * first apps and first deploys. A Worker older than
 * the builds begun, or the script's count, has none of them. */
export type FunnelSplit = {
  name: string
  home: number
  home_loaded?: number
  click: number
  started?: number
  signup: number
  checkout: number
  first_app?: number
  first_deploy?: number
}

/** A space's badges and lines "Website by yaks.app" followed: by the
 * request that opened their landing (`n`), and by the landing's own script
 * (`loaded`), which a crawler or a script that only fetched the link never
 * runs. A Worker older than the script's count has no `loaded`. */
export type FunnelFollowed = { space: string; n: number; loaded?: number }

/**
 * A space's follows, in a line's words.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(followedSays({ space: 'church', n: 5, loaded: 2 }), "5 (2 by the landing's script)")
 * assertEquals(followedSays({ space: 'church', n: 5 }), '5')
 * ```
 */
export let followedSays = ({ n, loaded }: FunnelFollowed): string =>
  loaded == null ? String(n) : `${n} (${loaded} by the landing's script)`

/** Steps taken by somebody other than a person, by which: `bot`, `agent` or
 * `test`, a test account. */
export type FunnelApart = { client: string; step: string; n: number }

/** Sign-ups and months earned in the window from one app's badge or byline. */
export type BadgeReferralCount = {
  app: string
  label: string
  signups: number
  rewarded: number
}

export let badgeReferralSays = ({ signups, rewarded }: BadgeReferralCount) =>
  `${signups} ${signups == 1 ? 'sign-up' : 'sign-ups'} · ${rewarded} free ${
    rewarded == 1 ? 'month' : 'months'
  } earned`

/** Count sign-ups and rewards by when each happened. A sign-up before
 * the window can still earn a month in it. */
export let badgeReferralCounts = (
  rows: { app: string; signed: string; rewarded: string }[],
  since: string,
  labelOf: (app: string) => string,
): BadgeReferralCount[] =>
  Array.from(Map.groupBy(rows, (r) => r.app), ([app, all]) => ({
    app,
    label: labelOf(app),
    signups: all.filter((r) => r.signed >= since).length,
    rewarded: all.filter((r) => r.rewarded >= since).length,
  })).sort((a, b) =>
    b.rewarded - a.rewarded || b.signups - a.signups ||
    a.label.localeCompare(b.label)
  )

/** One person who signed up in the window and where they came from
 * (workers/yak arrivals.ts): when; who, their address or number; the way in
 * (`door`: `box`, `login`, `connector`, `invitation`, `email`, `text` or
 * `app`); the home page they opened last and the campaign their link named;
 * the app (`slug`) they signed in to by the door `app`, else whose badge they
 * followed; the assistant whose connector they came by;
 * who invited them (`invited`): the invitation's sender, or whoever's invite,
 * a texted code or a link, they signed up by. */
export type FunnelPerson = {
  at: string
  who: string
  door: string
  page?: string
  campaign?: string
  slug?: string
  assistant?: string
  invited?: string
}

/**
 * The way a person came in, with the home page they had opened: a build begun
 * in that page's box, or another door (a sign-in) with the page beside it,
 * which says they opened it at some point before, not that it sent them.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(doorSays('box', 'ask'), 'box on home page variant ask')
 * assertEquals(doorSays('login', 'ask'), 'login, had opened home page variant ask')
 * assertEquals(doorSays('login'), 'login')
 * ```
 */
export let doorSays = (door: string, page?: string): string =>
  !page
    ? door
    : door == 'box'
    ? `box on home page variant ${page}`
    : `${door}, had opened home page variant ${page}`

/**
 * Where one person came from, in a line.
 *
 * ```ts
 * import { assertEquals } from '@std/assert'
 * assertEquals(
 *   cameLine({
 *     at: '2026-11-18T14:02:09.000Z',
 *     who: 'dana@example.com',
 *     door: 'login',
 *     page: 'church',
 *     campaign: 'meta//pilot',
 *   }),
 *   '  2026-11-18 14:02 dana@example.com: login, had opened home page variant church, campaign meta//pilot',
 * )
 * assertEquals(
 *   cameLine({ at: '2026-11-18T14:02:09.000Z', who: 'eve@example.com', door: 'box', page: 'ask' }),
 *   '  2026-11-18 14:02 eve@example.com: box on home page variant ask',
 * )
 * ```
 */
export let cameLine = (p: FunnelPerson): string =>
  `  ${p.at.slice(0, 16).replace('T', ' ')} ${p.who}: ${cameSays(p)}`

/// cameSays({ door: 'invitation', invited: 'ann@example.com' }) -> 'invitation, invited by ann@example.com'
/** Where one person came from, without who or when: their door and whatever
 * else brought them. */
export let cameSays = (
  p: Pick<
    FunnelPerson,
    'door' | 'page' | 'campaign' | 'slug' | 'assistant' | 'invited'
  >,
): string =>
  [
    doorSays(p.door, p.page),
    p.campaign && `campaign ${p.campaign}`,
    p.slug && `${p.door == 'app' ? 'signed in to' : 'badge of'} ${p.slug}`,
    p.assistant && `assistant ${p.assistant}`,
    p.invited &&
    `${p.door == 'invitation' ? 'invited' : 'brought'} by ${p.invited}`,
  ].filter(Boolean).join(', ')

/** The first sign-ins and first apps of people with a verified signup source. */
export type SignupSourceCounts = {
  source: string
  signins: number
  apps: number
}

export let signupSourceFacts = (
  counts: SignupSourceCounts,
): [string, string][] => [
  ['First sign-ins', String(counts.signins)],
  ['First apps', String(counts.apps)],
]

/** The waits for a game that began (`play_tapped`), or that ended one way, on
 * a phone or on anything else, and how long they took in seconds: half took
 * `half` or less, and nine in ten `most` or less. */
export type FunnelWait = {
  step: string
  phone: boolean
  n: number
  half: number
  most: number
}

/// waitSays({ step: 'play_tapped', phone: true, n: 9, half: 0, most: 0 }) -> '9'
/// waitSays({ step: 'play_ready', phone: true, n: 8, half: 4.2, most: 11 }) -> '8, half within 4.2 s, nine in ten within 11 s'
export let waitSays = ({ step, n, half, most }: FunnelWait): string =>
  step == 'play_tapped'
    ? String(n)
    : `${n}, half within ${half} s, nine in ten within ${most} s`

export type Funnel = {
  /** Where the window starts, as an ISO time; it runs to now. */
  since: string
  /** How far strangers got: each stage of their way, from a visit to coming
   * back, and its share of the stage it follows (`of`), for one that follows
   * one. A Worker older than these has none. */
  stages?: FunnelCount[]
  /** Each step people took, in the order a person meets them. */
  steps: FunnelCount[]
  apart: FunnelApart[]
  from: { site: string; n: number }[]
  buttons: { button: string; say: string; n: number }[]
  campaigns: FunnelSplit[]
  testCampaigns?: FunnelSplit[]
  variants: FunnelSplit[]
  /** Each person who signed up in the window, oldest first, and where they
   * came from. A Worker older than these has none. */
  people?: FunnelPerson[]
  /** How many times people followed a free space's badge or a paid space's
   * line "Website by yaks.app", by the space it was on, busiest first. A
   * Worker older than these has none. */
  badges?: FunnelFollowed[]
  badgeReferrals?: BadgeReferralCount[]
  signupSources?: SignupSourceCounts[]
  /** How long people waited for a game a landing page opens with, by how the
   * wait ended. A Worker older than these has none. */
  waits?: FunnelWait[]
  /** Each step's count over the period before this one, as long as it, where
   * the funnel had counted that far back (./funnel-read.ts `BEGAN`). */
  before?: { since: string; steps: Record<string, number> }
  /** Each step's count on each UTC day, from the day `from`, oldest first. It
   * reaches back past `since`, to show the window against what came before. */
  daily?: { from: string; steps: Record<string, number[]> }
  /** Home page visits on each of the same days, by campaign. */
  campaignDaily?: Record<string, number[]>
  /** Every trial of the Plus plan (@yaks/billing/trial `tally`), read from the
   * spaces' own rows. A Worker older than these has none. */
  trials?: Tally
}

/** What changed on a day, for the marks on the funnel's days: a page or a
 * price that became something else. An ad's start is read from its network
 * (./ad-report.ts). */
export let CHANGES: { at: string; say: string }[] = [
  { at: '2026-12-28T23:20:00Z', say: 'Hero became a conversation' },
]

/** A stage most go no further than, and the share of it that went on. */
export type Stop = { after: FunnelCount; went: number }

/**
 * Where most stop: the stage a stage that follows it keeps the smallest share
 * of, and that share. None until a stage after one somebody reached is read.
 *
 * @example
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let at = (name: string, n: number, of?: string, share?: number) =>
 *   ({ name, say: name, n, of, share })
 * let way = [
 *   at('visit', 40),
 *   at('built', 4, 'visit', 0.1),
 *   at('connected', 3),
 *   at('signup', 6),
 *   at('first_app', 2, 'signup', 1 / 3),
 * ]
 * assertEquals(stopped(way), { after: way[0], went: 0.1 })
 * assertEquals(stopped([at('visit', 0)]), undefined)
 * ```
 */
export let stopped = (stages: FunnelCount[] = []): Stop | undefined =>
  stages.reduce<Stop | undefined>((low, s) => {
    let after = stages.find((a) => a.name == s.of)
    return !after || s.share == null || (low && low.went <= s.share)
      ? low
      : { after, went: s.share }
  }, undefined)

/** When signed-out browsers on the platform owner's own network began to count
 * apart from a stranger's (./own-network.ts). */
export let SORTED: string = '2026-12-24T07:00:00Z'

/** When typing in the home page's box began to be counted (T-12204): before it
 * a count of none says nothing. */
export let TYPED_SINCE: string = '2026-12-29T11:54:00Z'

/** The step a home page's visit from before SORTED is read as. */
export let UNTOLD = 'home_loaded_untold' as const

/** The visits from before SORTED in this window, if it holds any. */
export let untold = (f: Funnel): FunnelCount | undefined =>
  f.steps.find((s) => s.name == UNTOLD)

let pct = (share: number) => `${Math.round(share * 100)}%`

/** What one campaign or variant brought, in a line. */
export let splitSays = (s: FunnelSplit) =>
  `${s.home_loaded ?? 0} visits (${s.home} requests naming a browser) · ` +
  `${s.click} clicks · ${s.started ?? 0} builds begun · ` +
  `${s.signup} sign-ups · ${s.checkout} checkouts` +
  (s.first_app == null
    ? ''
    : ` · ${s.first_app} first apps · ${s.first_deploy ?? 0} first deploys`)

let split = (s: FunnelSplit) => `  ${s.name}: ${splitSays(s)}`

/**
 * The funnel in lines: how far strangers got, stage by stage, and where most
 * of them stop; each step people took and its share of the one it follows; then the sites, calls to action, badges followed by space, campaigns and variants, and last
 * what crawlers, agents, test accounts and people signed in took, which no
 * count above holds.
 *
 * @example
 * ```ts
 * import { assertEquals } from '@std/assert'
 * let f = {
 *   since: '2026-11-07T00:00:00.000Z',
 *   stages: [
 *     { name: 'visit', say: 'Home page visits', n: 40 },
 *     { name: 'built', say: "Builds begun in the home page's box", n: 4, share: 0.1, of: 'visit' },
 *     { name: 'connected', say: 'Connector sign-ins begun', n: 3 },
 *   ],
 *   steps: [
 *     { name: 'home', say: 'Home page visits', n: 40 },
 *     { name: 'click', say: 'Calls to action clicked', n: 10, share: 0.25, of: 'home' },
 *     { name: 'paid', say: 'Plan payments', n: 0 },
 *   ],
 *   apart: [{ client: 'test', step: 'signup', n: 2 }],
 *   from: [], buttons: [], campaigns: [], variants: [],
 * }
 * assertEquals(funnelLines(f), [
 *   'How far strangers got since 2026-11-07T00:00:00.000Z:',
 *   '  Home page visits: 40',
 *   "  Builds begun in the home page's box: 4 (10% of visit)",
 *   '  Connector sign-ins begun: 3',
 *   '  Most stop after home page visits: 10% went on',
 *   'People since 2026-11-07T00:00:00.000Z:',
 *   '  Home page visits: 40',
 *   '  Calls to action clicked: 10 (25% of home)',
 *   '  Plan payments: 0',
 *   'Not strangers, counted apart:',
 *   '  test signup: 2',
 * ])
 * ```
 */
export let funnelLines = (f: Funnel): string[] => {
  let group = <T>(say: string, rows: T[], line: (r: T) => string) =>
    rows.length ? [say, ...rows.map(line)] : []
  let count = (s: FunnelCount) =>
    `  ${s.say}: ${s.n}` +
    (s.share == null ? '' : ` (${pct(s.share)} of ${s.of})`)
  let early = untold(f)
  let stop = early ? undefined : stopped(f.stages)
  return [
    ...group(`How far strangers got since ${f.since}:`, f.stages ?? [], count),
    ...early && f.stages ? [count(early)] : [],
    ...stop
      ? [
        `  Most stop after ${stop.after.say.toLowerCase()}: ${
          pct(stop.went)
        } went on`,
      ]
      : [],
    `People since ${f.since}:`,
    ...f.steps.map(count),
    ...group(
      'From tapping Play, phones apart:',
      f.waits ?? [],
      (w) => `  ${waitOf(w)}: ${waitSays(w)}`,
    ),
    ...f.trials ? tallyLines(f.trials, f.since) : [],
    ...group(
      'Came to the home page from:',
      f.from,
      (r) => `  ${r.site}: ${r.n}`,
    ),
    ...group(
      'Calls to action clicked:',
      f.buttons,
      (r) => `  ${r.button} (${r.say}): ${r.n}`,
    ),
    ...group(
      'Badges and lines followed, by space:',
      f.badges ?? [],
      (r) => `  ${r.space}: ${followedSays(r)}`,
    ),
    ...group(
      'Badge referrals, by app:',
      f.badgeReferrals ?? [],
      (r) => `  ${r.label}: ${badgeReferralSays(r)}`,
    ),
    ...(f.signupSources ?? []).flatMap((source) =>
      group(
        `Verified sign-up source ${source.source}:`,
        signupSourceFacts(source),
        ([say, n]) => `  ${say}: ${n}`,
      )
    ),
    ...group('By campaign:', f.campaigns, split),
    ...group('By home page variant:', f.variants, split),
    ...group(
      'Test accounts and visits by campaign:',
      f.testCampaigns ?? [],
      split,
    ),
    ...group(`Signed up since ${f.since}:`, f.people ?? [], cameLine),
    ...group(
      'Not strangers, counted apart:',
      f.apart,
      (r) => `  ${r.client} ${r.step}: ${r.n}`,
    ),
  ]
}

/** Each step, in the order a person meets them, what the admin calls it, and
 * the step it is a share of. */
export let STEPS = [
  // A page of yaks.app opened from an app's badge on the free plan, or a paid
  // space's line "Website by yaks.app" (view-point.ts `badgeFollowed`), which
  // names the app; `badges` reads it by space.
  { name: 'badge', say: 'Badges and "Website by yaks.app" lines followed' },
  // The same follow, counted once its landing's script ran (`loaded`), so a
  // crawler or a script that only fetched the link is not counted.
  {
    name: 'badge_loaded',
    say:
      'Badges and "Website by yaks.app" lines followed, counted by the landing\'s script',
    of: 'badge',
  },
  // A person's invite link opened (referral.ts `linkOf`, identity.ts), for a
  // code somebody holds; a crawler's or an agent's opening is counted apart.
  { name: 'invite', say: 'Invite links opened' },
  // Counted as the page is answered, so it holds every scanner that says it is
  // a browser. A visit is the next step, counted once the page ran.
  { name: 'home', say: 'Home page requests naming a browser' },
  // Nothing tells an automated browser that hides what it is from a person's.
  {
    name: 'home_loaded',
    say: "Home page visits not known to be ours or a bot's",
    of: 'home',
  },
  // Read for a visit written before SORTED (@yaks/cloudflare/funnel-queries).
  // Once further back than a step is kept, it goes.
  {
    name: UNTOLD,
    say:
      "Home page visits before 2026-12-24 07:00 UTC, strangers' and our own signed-out browsers' together: nothing kept tells them apart",
  },
  { name: 'click', say: 'Calls to action clicked', of: 'home_loaded' },
  // The first letters a person puts in the box, sent or not
  // (./funnel-step.ts `typed`), counted since TYPED_SINCE.
  {
    name: 'typed',
    say: "Strangers who typed in the home page's box",
    of: 'home_loaded',
  },
  // A game a landing page opens with, started in place (./funnel-step.ts
  // `played`), and the same page still playing it a minute and three minutes
  // on, counted while the page shows.
  {
    name: 'played',
    say: 'Games started on a landing page',
    of: 'home_loaded',
  },
  // Each start, a page's second as well as its first, and how the wait for the
  // game ended (@yaks/game/loading). A page that died is counted when that
  // browser next opens the page; a start with no ending is one still waiting,
  // or one whose browser has not been back.
  { name: 'play_tapped', say: 'Times Play was tapped' },
  {
    name: 'play_ready',
    say: 'Waits for a game that ended with the player able to move',
    of: 'play_tapped',
  },
  {
    name: 'play_stopped',
    say: 'Waits for a game stopped before the player could move',
    of: 'play_tapped',
  },
  {
    name: 'play_left',
    say: 'Pages left before the player could move',
    of: 'play_tapped',
  },
  {
    name: 'play_died',
    say: 'Pages the browser ended before the player could move',
    of: 'play_tapped',
  },
  { name: 'played_1m', say: 'Games played for a minute', of: 'played' },
  { name: 'played_3m', say: 'Games played for three minutes', of: 'played' },
  {
    name: 'started',
    say: "Newcomers' builds begun in the home page's box",
    of: 'home_loaded',
  },
  {
    name: 'started_signed_in',
    say: "Builds begun in the home page's box by somebody signed in",
  },
  { name: 'code_sent', say: 'Sign-in codes sent', of: 'home_loaded' },
  { name: 'signed_in', say: 'Sign-ins finished', of: 'code_sent' },
  { name: 'signup', say: 'Sign-ups', of: 'signed_in' },
  { name: 'connector_start', say: 'Connector sign-ins started' },
  {
    name: 'connector_granted',
    say: 'Connectors granted',
    of: 'connector_start',
  },
  {
    name: 'install_sign_in',
    say: '"Make your own copy" pressed by a stranger, sent to sign in',
  },
  {
    name: 'install_back',
    say: 'Strangers back from signing in to the install page',
    of: 'install_sign_in',
  },
  { name: 'install_form', say: 'Install pages opened' },
  // By the form's button, or straight back from signing in with nothing to
  // ask (install.ts), so not a share of install_form.
  { name: 'install_done', say: 'Installs finished' },
  // Written until T-2621 for any browser's GET of the install page, a
  // stranger's sent to sign in as much as one shown the form, and never
  // rewritten. Once further back than a step is kept, it goes.
  {
    name: 'install',
    say: 'Install page requests, signed in or not, counted until 2026-11-23',
  },
  { name: 'first_app', say: "Spaces' first apps", of: 'signup' },
  { name: 'first_deploy', say: "Apps' first deploys", of: 'first_app' },
  { name: 'checkout', say: 'Checkouts started', of: 'signup' },
  // Money received for a plan, once a payment, renewals included, so it is no
  // share of the checkouts (@yaks/billing/counted-payment).
  { name: 'paid', say: 'Plan payments' },
  // A trial's clock stopping while its owners were away, starting again when
  // they came back, ending, and its space subscribing (D-476, trial.ts and
  // plan-billing.ts `granted`). Where each trial stands now is admin_funnel's
  // trials line, read from the rows (@yaks/billing/trial `tally`).
  { name: 'trial_paused', say: 'Trials paused while their owners were away' },
  { name: 'trial_resumed', say: 'Paused trials whose owners came back' },
  { name: 'trial_ended', say: 'Trials ended without a subscription' },
  { name: 'trial_converted', say: 'Trials subscribed', of: 'signup' },
  { name: 'returned', say: 'People back a day or more later' },
] as const

export type Step = typeof STEPS[number]['name']

/** What a wait's step is called, and what it was on. */
export let waitOf = (w: FunnelWait): string =>
  `${w.phone ? 'Phones' : 'Not phones'}, ${
    STEPS.find((s) => s.name == w.step)?.say ?? w.step
  }`

/** A stranger's way, stage by stage, each one step, and the stage it is a
 * share of: a visit to the home page, then by either of two doors, a build
 * begun in the home page's box by a newcomer, never by somebody signed in
 * (`started_signed_in`), or a connector's sign-in begun from an
 * assistant, which no visit leads to; a sign-up, somebody's first space, by
 * whichever door, so a share of neither; a space's first app, and coming back a
 * day or more later. The steps join nobody to anybody, so a stage counts the
 * times it was reached, not who reached it. */
export let STAGES = [
  {
    name: 'visit',
    say: "Home page visits not known to be ours or a bot's",
    step: 'home_loaded',
  },
  {
    name: 'built',
    say: "Builds begun in the home page's box",
    step: 'started',
    of: 'visit',
  },
  {
    name: 'connected',
    say: 'Connector sign-ins begun',
    step: 'connector_start',
  },
  { name: 'signup', say: 'Sign-ups', step: 'signup' },
  { name: 'first_app', say: 'First apps', step: 'first_app', of: 'signup' },
  {
    name: 'back',
    say: 'Back a day or more later',
    step: 'returned',
    of: 'first_app',
  },
] as const satisfies readonly {
  name: string
  say: string
  step: Step
  of?: string
}[]

/** Each call to action on the home page, by the name its `data-cta` gives it
 * (@yaks/site pages/home.tsx, and the sign the yak holds up in the margin,
 * home/sky.js), and what the admin calls it. The Operator's page (@yaks/site
 * pages/operator.tsx) names its hero's and closing card's alike. */
export let CTAS = [
  { name: 'start', say: 'Start free, the code or Build it, in the hero' },
  { name: 'signup', say: "Or sign up first, under the hero's box" },
  { name: 'examples', say: 'See examples' },
  { name: 'yak', say: 'Start Free, on the sign the yak holds up' },
  { name: 'tabs', say: "Build my app, beside a narrow page's feature tabs" },
  { name: 'free', say: "The Free plan's Start Free" },
  { name: 'plus', say: "The Plus plan's Get Started" },
  { name: 'pro', say: "The Pro plan's Get Started" },
  { name: 'join', say: 'Start, in the closing card' },
  {
    name: 'connect',
    say: 'Connect Claude, ChatGPT or another, in the superpowers hero',
  },
] as const
