// The router: which of several offerings a default runs on. Pure, and its
// own module (`@yaks/model/route`) so what reads a default loads nothing else.
// The offerings are graph data, `routes` edges to `serves` edges, and so are
// the readings (`rate_limit`); the one who asks reads both and hands them
// here. Each rule orders the offerings it can speak for, best first, and the
// first rule that speaks for any answers. There are two: a pinned offering,
// then the plan with the most usage left. Which of a provider's accounts an
// offering runs on is chosen here too ({@link freest}).

import type { Eid } from '@yaks/graph'
import { elapsed } from './elapsed.ts'

/** One offering a default may run on. */
export type Route = {
  provider: Eid
  model: Eid
  /** what the model is called, for the reason */
  name: string
  /** the provider whose plan limits meter it (`provider.plan`, else its own) */
  plan: Eid
  /** when it was pinned (`routes.pinned`): a pinned offering is the answer,
   * whatever the plans read */
  pinned?: string
}

/** A plan limit's latest reading, as its `rate_limit` row holds it. */
export type Reading = {
  provider: Eid
  /** the account whose plan it is, where the reading came from one */
  account?: Eid
  /** minutes: 10080 a week, 300 five hours */
  window: number
  /** the model whose requests it meters, where it is a limit on one model */
  model?: Eid
  /** percent used */
  used: number
  resets?: string
  at?: string
  /** Whether this plan can spend beyond its included usage. */
  overage?: boolean
  /** Time of the last explicit overage observation. */
  overage_at?: string
}

/** What a router is asked: the offerings, what is known of their plans, and
 * the moment. A later rule's parameter (the work's kind) is another property
 * here. */
export type Asked = { routes: Route[]; readings: Reading[]; now: number }

/** The offering chosen and, in one line, why. */
export type Routed = { provider: Eid; model: Eid; why: string }

// An offering and what a rule learned of it, as the reason says it.
type Weighed = Route & { note?: string }
type Rule = (routes: Weighed[], asked: Asked) => Weighed[]

let span = (window: number) =>
  window == 10080 ? 'week' : window == 300 ? 'five hours' : `${window} min`

// A plan's reading, and its limit's on `model` where it has one: each one's
// longest window's, the newest where accounts differ.
let reading = (
  plan: Eid,
  readings: Reading[],
  model?: Eid,
): Reading | undefined =>
  readings.filter((r) => r.provider == plan && r.window > 0 && r.model == model)
    .sort((a, b) =>
      b.window - a.window || (b.at ?? '').localeCompare(a.at ?? '')
    )[0]

// The offerings whose plan has a reading, the most usage left first: what is
// left of the plan, or of its limit on the offering's model where that is
// less. A window that has reset since its reading is unused.
let roomiest: Rule = (routes, { readings, now }) =>
  routes.flatMap((route) => {
    let left = (r: Reading) =>
      r.resets && Date.parse(r.resets) <= now ? 100 : 100 - r.used
    let [r] = [
      reading(route.plan, readings),
      reading(route.plan, readings, route.model),
    ].filter((r) => r != null).sort((a, b) => left(a) - left(b))
    if (!r) return []
    let note = `has ${left(r)}% of its ${span(r.window)} left`
    return [{ left: left(r), route, note }]
  }).sort((a, b) => b.left - a.left)
    .map(({ route, note }) => ({ ...route, note }))

// The pinned offering, the newest pin where more than one is.
let pinned: Rule = (routes) =>
  routes.filter((r) => r.pinned)
    .sort((a, b) => b.pinned!.localeCompare(a.pinned!))
    .slice(0, 1).map((r) => ({ ...r, note: 'is pinned' }))

let rules: Rule[] = [pinned, roomiest]

/**
 * The offering to ask, or nothing where no rule can say: no routes, or none
 * pinned and no reading of any of their plans.
 *
 * ```ts
 * import { type Reading, route } from './route.ts'
 * import { equal } from '@yaks/testing'
 *
 * let routes = [
 *   { provider: 'claude', model: 'opus', name: 'opus', plan: 'claude' },
 *   { provider: 'openai', model: 'sol', name: 'sol', plan: 'codex' },
 * ]
 * let week = (provider: string, used: number, resets = '2026-11-17T00:00:00Z') =>
 *   ({ provider, window: 10080, used, resets })
 * let now = Date.parse('2026-11-11T00:00:00Z')
 * let ask = (readings: Reading[]) =>
 *   route({ routes, readings, now })
 *
 * equal(ask([week('claude', 84), week('codex', 82)]), {
 *   provider: 'openai',
 *   model: 'sol',
 *   why: 'sol has 18% of its week left, opus has 16% of its week left',
 * })
 * // A week that has reset since it was read is unused.
 * equal(ask([week('claude', 84, '2026-11-10T00:00:00Z'), week('codex', 82)])?.model, 'opus')
 * // A plan nothing has read can't win, and with no reading nothing is chosen.
 * equal(ask([week('claude', 99)])?.why, 'opus has 1% of its week left')
 * equal(ask([]), undefined)
 * // A limit on one model counts for that model where it leaves less.
 * equal(ask([week('claude', 40), { ...week('claude', 95), model: 'opus' }, week('codex', 82)])?.model, 'sol')
 * // A pinned offering wins over usage, and needs no reading.
 * let pin = { ...routes[0], pinned: '2026-11-11T00:00:00Z' }
 * equal(route({ routes: [pin, routes[1]], readings: [week('codex', 0)], now }), {
 *   provider: 'claude',
 *   model: 'opus',
 *   why: 'opus is pinned',
 * })
 * equal(route({ routes: [pin], readings: [], now })?.model, 'opus')
 * ```
 */
export let route = (asked: Asked): Routed | undefined => {
  let left = rules.map((rule) => rule(asked.routes, asked))
    .find((routes) => routes.length) ?? []
  return left.length
    ? {
      provider: left[0].provider,
      model: left[0].model,
      why: left.map((r) => `${r.name} ${r.note}`).join(', '),
    }
    : undefined
}

/**
 * Where a conversation goes on once the plan `from` runs on is spent: of the
 * offerings on another plan whose readings leave room, the one {@link route}
 * chooses, else the first of them. Nothing where every other plan is spent
 * too, or none is routed. The reason says which plan ran out.
 *
 * ```ts
 * import { onward } from './route.ts'
 * import { equal } from '@yaks/testing'
 *
 * let routes = [
 *   { provider: 'claude', model: 'opus', name: 'opus', plan: 'claude' },
 *   { provider: 'openai', model: 'sol', name: 'sol', plan: 'codex' },
 *   { provider: 'grok', model: 'grok-5', name: 'grok-5', plan: 'grok' },
 * ]
 * let now = Date.parse('2026-11-23T12:00:00Z')
 * let full = { provider: 'codex', window: 10080, used: 100, resets: '2026-11-25T00:00:00Z' }
 * let from = { provider: 'claude', model: 'opus' }
 * // With no readings, the next routed offering.
 * equal(onward({ routes, readings: [], now, from }), {
 *   provider: 'openai', model: 'sol', why: "opus's plan is spent; sol is next",
 * })
 * // A plan read full is passed over.
 * equal(onward({ routes, readings: [full], now, from })?.model, 'grok-5')
 * equal(onward({ routes: routes.slice(0, 2), readings: [full], now, from }), undefined)
 * ```
 */
export let onward = (
  asked: Asked & {
    from: { provider: Eid; model?: Eid }
    passed?: ReadonlySet<Eid>
    available?: ReadonlySet<Eid>
  },
): Routed | undefined => {
  let { routes, readings, now, from } = asked
  let was =
    routes.find((r) =>
      r.provider == from.provider && (!from.model || r.model == from.model)
    ) ?? routes.find((r) => r.provider == from.provider)
  let plan = was?.plan ?? from.provider
  let passed = new Set([plan, ...asked.passed ?? []])
  for (let r of routes) if (asked.passed?.has(r.provider)) passed.add(r.plan)
  let full = (plan: Eid) =>
    readings.some((r) =>
      r.provider == plan && r.used >= 100 &&
      !(r.resets && Date.parse(r.resets) <= now)
    )
  let open = routes.filter((r) =>
    (!asked.available || asked.available.has(r.provider)) &&
    !passed.has(r.plan) && !full(r.plan)
  )
  if (!open.length) return undefined
  let chosen = route({ ...asked, routes: open }) ??
    {
      provider: open[0].provider,
      model: open[0].model,
      why: `${open[0].name} is next`,
    }
  return {
    ...chosen,
    why: `${was ? `${was.name}'s plan` : 'its plan'} is spent; ${chosen.why}`,
  }
}

/** How capable a model is (`model.grade`), weakest first. Work names a grade,
 * never a model or a provider. */
export const GRADES = ['small', 'mid', 'strong', 'frontier'] as const
export type Grade = typeof GRADES[number]

/** The kinds of agent work (`provider.work`) and the grade each asks where it
 * names none: design, planning, strategy, UI and prose a person reads on the
 * frontier, security audits and fixes and every other change on the strong
 * models. */
export const WORK = {
  design: 'frontier',
  code: 'strong',
  security: 'strong',
} as const satisfies Record<string, Grade>
export type Work = keyof typeof WORK

// Whether a model takes a kind of work (`model.work`). One that names none
// takes every kind but security, which many models refuse: it goes only to a
// model whose row says it accepts it.
let takes = (s: { work?: readonly string[] }, work: Work) =>
  s.work?.includes(work) ?? work != 'security'

/** A model a provider serves (its `serves` edge), the model's grade, and
 * when the provider began serving it (`created.at`). */
export type Served = {
  provider: Eid
  model: Eid
  name: string
  grade?: string
  at?: string
  /** the kinds of work the model takes (`model.work`) */
  work?: readonly string[]
}

/**
 * Each provider's newest model of `grade` that takes the `work` (code where
 * none is named): of the models it serves in that grade, the one it began
 * serving last, so a new model takes its grade by its row and its `serves`
 * edge. An edge with no time is the oldest. Security work goes only to a model
 * whose row names it (`model.work`).
 *
 * ```ts
 * import { newest } from './route.ts'
 * import { equal } from '@yaks/testing'
 *
 * let served = [
 *   { provider: 'claude', model: 'opus-5', name: 'opus-5', grade: 'strong' },
 *   { provider: 'claude', model: 'opus-5-5', name: 'opus-5-5', grade: 'strong', at: '2026-11-06' },
 *   { provider: 'claude', model: 'fable', name: 'fable', grade: 'frontier', at: '2026-11-13' },
 *   { provider: 'codex', model: 'sol', name: 'sol', grade: 'strong', at: '2026-11-19' },
 * ]
 * equal(newest(served, 'strong').map((s) => s.model), ['opus-5-5', 'sol'])
 * equal(newest(served, 'frontier').map((s) => s.model), ['fable'])
 * equal(newest(served, 'small'), [])
 * equal(newest(served, 'strong', 'security'), [])
 * let audits = served.map((s) =>
 *   s.model == 'opus-5' ? { ...s, work: ['code', 'security'] } : s
 * )
 * equal(newest(audits, 'strong', 'security').map((s) => s.model), ['opus-5'])
 * ```
 */
export let newest = <T extends Served>(
  served: T[],
  grade: string,
  work: Work = 'code',
): T[] => {
  let best = new Map<Eid, T>()
  for (let s of served) {
    if (s.grade != grade || !takes(s, work)) continue
    let held = best.get(s.provider)
    if (!held || (s.at ?? '') > (held.at ?? '')) best.set(s.provider, s)
  }
  return [...best.values()]
}

/** An account an offering may run on (`account`), and what it is called,
 * for the reason. A `last` account is taken only once every other is spent
 * or over pace; work never starts on a `paced` one over its weekly pace,
 * realtime or not, and goes on there only a few points over. The caller marks
 * the operator's account both (@yaks/session/accounts
 * `reserved`). `resets` are when each reset it holds expires (`plan_reset`):
 * while one counts as room ({@link weeks}), or its week is about to reset
 * unused ({@link expiring}), the account is not taken last. */
export type Account = {
  account: Eid
  name: string
  running?: number
  last?: boolean
  paced?: boolean
  resets?: string[]
}

/** The account chosen and, in one line, why; `under`, its points under
 * weekly pace (below zero, over it); `full` where no account has room: each
 * is spent, or, for work nobody is waiting on, over pace. */
export type Freest = { account: Eid; why: string; under: number; full?: true }

const WEEK = 10080
const HOURS = 300

/** A window's usage against its pace, in points of the window. */
export type Pace = {
  /** the share of the window gone, rounded */
  gone: number
  /** the points used, as read */
  spent: number
  /** `gone` and any weeks a held reset adds, less `spent`: below zero, over
   * pace */
  under: number
}

/**
 * A window's usage as read, set against the share of the window gone by `now`.
 * A window with an unknown reset time is taken as all gone. `more` is the
 * points held resets add ({@link weeks}).
 *
 * ```ts
 * import { pace } from './route.ts'
 * import { equal } from '@yaks/testing'
 *
 * let now = Date.parse('2026-11-14T00:00:00Z') // three days into the week
 * let week = { window: 10080, used: 40, resets: '2026-11-18T00:00:00Z' }
 * equal(pace(week, now), { gone: 43, spent: 40, under: 3 })
 * equal(pace({ window: 10080, used: 40 }, now).gone, 100)
 * equal(pace(week, now, 100).under, 103)
 * ```
 */
export let pace = (
  window: { window: number; used: number; resets?: string },
  now: number,
  more = 0,
): Pace => {
  let ends = window.resets ? Date.parse(window.resets) : NaN
  let gone = isNaN(ends) ? 100 : Math.round(elapsed(window.window, ends, now))
  let spent = window.used
  return { gone, spent, under: gone + more - spent }
}

const HOUR = 60 * 60_000
const DAY = 24 * HOUR

// The points of a Claude week one point of its five hours spends: 122 for 1169
// over 16 windows of two accounts, 2026-12-21 to 24. A whole five hours is
// under a tenth of the week, so a week left unused cannot be spent in a day.
const SHARE = 0.105

// Fewer points than this lost at a reset are not worth moving work for.
const LOST = 10

// How long before they are lost unused points must start being spent: the five
// hour windows they fill, and half as long again for the hours work is slow to
// fill, at least a day.
let horizon = (unused: number) =>
  Math.max(DAY, 1.5 * 5 * HOUR * Math.min(100, unused) / (FULL * SHARE))

// The points of a week unused, from its points under pace and the time left.
let unusedOf = (under: number, left: number) =>
  under + 100 * left / (WEEK * 60_000)

/**
 * What an account's points under pace weigh against another's: themselves
 * until the time left is what spending its unused week takes, then more as
 * that time runs out. Points over pace never weigh more.
 *
 * ```ts
 * import { pull } from './route.ts'
 * import { equal } from '@yaks/testing'
 *
 * let hour = 60 * 60_000
 * equal(pull(30, 72 * hour), 30)
 * equal(pull(10, 6 * hour), 40)
 * equal(pull(-5, 6 * hour), -5)
 * ```
 */
export let pull = (under: number, left: number): number =>
  under > 0 && left > 0
    ? under * Math.max(1, horizon(unusedOf(under, left)) / left)
    : under

/**
 * Whether an account is about to lose points it has not used: it is well under
 * pace, and the time left is no more than spending them takes. Five hours
 * spend under a tenth of a week, so a week hardly touched is about to be lost
 * days before its reset. Work goes there first, whatever the cheapest
 * subscription for it is. `unused` defaults to what a week that far under pace
 * has left.
 *
 * ```ts
 * import { expiring } from './route.ts'
 * import { equal } from '@yaks/testing'
 *
 * let hour = 60 * 60_000
 * equal(expiring(77, 5 * hour), true)
 * equal(expiring(60, 60 * hour), true)
 * equal(expiring(60, 96 * hour), false)
 * equal(expiring(15, 48 * hour), false)
 * equal(expiring(4, 5 * hour), false)
 * ```
 */
export let expiring = (
  under: number,
  left: number,
  unused: number = unusedOf(under, left),
): boolean => left > 0 && under >= LOST && left <= horizon(unused)

// The points of the week left to the operator on their own account while a
// reset it holds counts as room.
const RESERVE = 5

let heldUntil = (resets: string[] | undefined, now: number) =>
  (resets ?? []).map(Date.parse).filter((expiry) => expiry > now)

/**
 * The points of room the resets an account holds add to its week: 100 for
 * each not expired, until the week is used up, or on a `paced` account until
 * only the operator's reserve of 5 points is left. A reset is worth most
 * pressed at the limit, so the account is spent toward it.
 *
 * ```ts
 * import { weeks } from './route.ts'
 * import { equal } from '@yaks/testing'
 *
 * let now = Date.parse('2026-12-22T12:00:00Z')
 * let resets = ['2026-12-25T07:59:00Z']
 * equal(weeks({ resets }, 99, now), 100)
 * equal(weeks({ resets }, 100, now), 0)
 * equal(weeks({ resets, paced: true }, 94, now), 100)
 * equal(weeks({ resets, paced: true }, 95, now), 0)
 * equal(weeks({ resets }, 50, Date.parse(resets[0])), 0)
 * ```
 */
export let weeks = (
  account: Pick<Account, 'resets' | 'paced'>,
  used: number,
  now: number,
): number =>
  used < 100 - (account.paced ? RESERVE : 0)
    ? 100 * heldUntil(account.resets, now).length
    : 0

let inReserve = (a: Account, used: number, now: number) =>
  !!a.paced && used >= 100 - RESERVE && heldUntil(a.resets, now).length > 0

// The points of the week a plan's limit on one model holds: Claude's cap on

// Five hours are spent from this share on: an account whose five hours read
// this much used has no room for a run until they reset. A week is spent only
// at its limit; short of it, the week is its pace's to weigh.
const FULL = 90

// Work already running on an account goes on there to this share of its five
// hours: another account holds none of its prompt cache, so a move writes the
// whole conversation again. The rest allows for a reading that runs behind. A
// `paced` account's last tenth stays the operator's.
const LAST = 98

// Allow for work already assigned since the meter last reported. Short-window
// headroom weighs twice as much as the same difference in weekly pace.
const RUN = 20

// Work already running on an account goes on past its weekly pace, told so on
// its meter line, and is held only this many points of the week over it: held
// sooner, its prompt cache goes cold and its whole context is paid for again.
// On a `paced` account it is a few, so a run is not cut off mid-step. Only a
// step of the same request, or one whose cached prompt is still warm,
// continues: a fork is new work, and so is a resume once that cache expires.
const TIP = 20
const PACED_TIP = 5
let tip = (a: { paced?: boolean }) => a.paced ? PACED_TIP : TIP

// The points under pace a `paced` account needs before work nobody waits on
// starts there. Work goes on there only a few points over pace, so work started
// at its pace soon leaves and writes its whole conversation to another
// account's cache. Usage is reported in whole points, so one point of room may
// be none; more than two keeps work waiting while the account sits unused.
const START = 2
let floor = (a: { paced?: boolean }, waited?: boolean) =>
  a.paced && !waited ? START : 0

// An account's newest reading of a window, of the plan or of its limit on
// one model.
let newestOf = (
  readings: Reading[],
  account: Eid,
  window: number,
  capped = false,
) =>
  readings.filter((r) =>
    r.account == account && r.window == window && !r.model == !capped
  ).sort((x, y) => (y.at ?? '').localeCompare(x.at ?? ''))[0]

// An account can report windows other than the week and five hours.
let windowsOf = (readings: Reading[], account: Eid) => {
  let own = readings.filter((r) =>
    r.account == account && !r.model && r.window > 0
  )
  return [...new Set(own.map((r) => r.window))].map((w) =>
    newestOf(own, account, w)
  )
}

// Whether a reading is of a window its account has spent: its five hours
// nearly used, or its week used up.
let ends = (r: Reading, staying: boolean) =>
  r.window != HOURS ? 100 : staying ? LAST : FULL
let spends = (r: Reading, now: number, staying = false) =>
  !(r.resets && Date.parse(r.resets) <= now) && r.used >= ends(r, staying)

/**
 * The points left before work running on an account is held: to the hard limit
 * over its weekly pace (20 points, 5 on a `paced` account; none for `realtime`
 * work elsewhere), or to the end of one of its windows, whichever is nearer.
 * `under` is its points under pace.
 *
 * ```ts
 * import { leeway } from './route.ts'
 * import { equal } from '@yaks/testing'
 *
 * let now = Date.parse('2026-11-14T00:00:00Z')
 * let week = (used: number) =>
 *   [{ provider: 'claude', account: 'a', window: 10080, used, resets: '2026-11-18T00:00:00Z' }]
 * equal(leeway({ account: 'a' }, -3, week(46), now), 17)
 * equal(leeway({ account: 'a', paced: true }, -3, week(46), now), 2)
 * equal(leeway({ account: 'a' }, -3, week(98), now), 2)
 * equal(leeway({ account: 'a' }, -30, week(73), now, true), 27)
 * ```
 */
export let leeway = (
  account: Pick<Account, 'account' | 'paced' | 'resets'>,
  under: number,
  readings: Reading[],
  now: number,
  realtime = false,
): number => {
  let kept = account.paced && heldUntil(account.resets, now).length
  let windows = windowsOf(readings, account.account)
    .filter((r) => !(Date.parse(r.resets ?? '') <= now))
    .map((r) =>
      ends(r, !account.paced) - r.used -
      (kept && r.window == WEEK ? RESERVE : 0)
    )
  let pace = realtime && !account.paced ? [] : [tip(account) + under]
  return Math.max(0, Math.min(...pace, ...windows))
}

/** Use an account is about to lose: the points `unused`, when they are lost,
 * and whether that is a held `reset` expiring rather than its week ending.
 * `open` while its five hours have room to spend some of it now: `room`
 * points of them, to be spent `by` their reset or the loss, the sooner. */
export type Burn = {
  account: Eid
  name: string
  unused: number
  ends: string
  reset: boolean
  open: boolean
  room: number
  by: string
}

/**
 * The accounts about to lose use they paid for, the soonest first: a week
 * well under pace with little more time than spending it takes ({@link
 * expiring}), or a held reset as near expiring while the week it would refill
 * has room left. A
 * `paced` account's reserve is not counted against a held reset.
 *
 * ```ts
 * import { burning } from './route.ts'
 * import { equal } from '@yaks/testing'
 *
 * let now = Date.parse('2026-11-14T00:00:00Z')
 * let read = (account: string, window: number, used: number, resets: string) =>
 *   ({ provider: 'claude', account, window, used, resets })
 * let accounts = [
 *   { account: 'a', name: 'a' },
 *   { account: 'b', name: 'b', resets: ['2026-11-14T09:00:00Z'] },
 *   { account: 'c', name: 'c' },
 * ]
 * let weeks = [
 *   read('a', 10080, 20, '2026-11-14T05:00:00Z'),
 *   read('b', 10080, 70, '2026-11-18T00:00:00Z'),
 *   read('c', 10080, 20, '2026-11-18T00:00:00Z'),
 * ]
 * let at = (hours: number) =>
 *   burning({ accounts, now, readings: [...weeks, read('a', 300, hours, '2026-11-14T02:00:00Z')] })
 * equal(at(40), [
 *   { account: 'a', name: 'a', unused: 80, ends: '2026-11-14T05:00:00.000Z', reset: false, open: true, room: 50, by: '2026-11-14T02:00:00.000Z' },
 *   { account: 'b', name: 'b', unused: 30, ends: '2026-11-14T09:00:00.000Z', reset: true, open: true, room: 90, by: '2026-11-14T05:00:00.000Z' },
 * ])
 * // Near its five-hour cap it takes no more until those reset.
 * equal(at(95)[0].open, false)
 * ```
 */
export let burning = (
  { accounts, readings, now }: {
    accounts: Account[]
    readings: Reading[]
    now: number
  },
): Burn[] =>
  accounts.flatMap((a): Burn[] => {
    let week = newestOf(readings, a.account, WEEK)
    let hours = newestOf(readings, a.account, HOURS)
    let ends = Date.parse(week?.resets ?? '')
    if (!week || !(ends > now) || spends(week, now)) return []
    let resets = Date.parse(hours?.resets ?? '')
    let current = resets > now
    let burn = (unused: number, at: number, reset: boolean): Burn[] => [{
      account: a.account,
      name: a.name,
      unused: Math.round(unused),
      ends: new Date(at).toISOString(),
      reset,
      open: !(hours && spends(hours, now)),
      room: Math.round(
        Math.min(
          unused / SHARE,
          Math.max(0, FULL - (current ? hours!.used : 0)),
        ),
      ),
      by: new Date(Math.min(at, current ? resets : now + HOURS * 60_000))
        .toISOString(),
    }]
    let held = Math.min(...heldUntil(a.resets, now))
    let left = 100 - (a.paced ? RESERVE : 0) - week.used
    if (held < ends && expiring(left, held - now, left)) {
      return burn(left, held, true)
    }
    return expiring(elapsed(WEEK, ends, now) - week.used, ends - now)
      ? burn(100 - week.used, ends, false)
      : []
  }).sort((x, y) => x.ends.localeCompare(y.ends))

// The caller takes `now` before it reads the plans, so a reading written
// meanwhile is dated after it: one this much later (ms) is still current.
const LATE = 60_000

type SubscriptionOffer = Served & { plan: Eid; runner: 'claude' | 'codex' }
type SubscriptionAccount = Account & { plan: Eid }

const SUBSCRIPTIONS: Record<Work, readonly SubscriptionOffer['runner'][]> = {
  code: ['claude', 'codex'],
  design: ['claude'],
  security: ['claude', 'codex'],
}

// The subscription a grade goes to first while it is under pace, where one
// serves that grade far cheaper: Luna on Codex for small work, Haiku after.
const CHEAPEST: Partial<Record<string, SubscriptionOffer['runner']>> = {
  small: 'codex',
}

// The tier whose model a subscription runs a tier's code on, where not its own:
// Codex's mid model ends most runs with the task open (T-10486), so its mid
// code goes to its strong model.
const STANDS_IN: Partial<
  Record<SubscriptionOffer['runner'], Partial<Record<string, string>>>
> = {
  codex: { mid: 'strong' },
}

type SubscriptionAsked = {
  offers: SubscriptionOffer[]
  accounts: SubscriptionAccount[]
  readings: Reading[]
  grade: string
  work: Work
  now: number
  realtime?: boolean
  held?: { model: Eid; account: Eid }
  continuing?: boolean
}

type SubscriptionChoice = Routed & { account: Eid; under: number }

// The earliest a reading of its window could be. A reset is reported to the
// whole second and by the provider's clock, so the first reading of a new week
// can seem to come just before that week starts.
let starts = (r: Reading) => Date.parse(r.resets!) - r.window * 60_000 - LATE
let fresh = (at: number, start: number, now: number) =>
  at >= start && at <= now + LATE && now - at < HOURS * 60_000

// A window nothing has used yet has not started, so its reading says no reset.
let unstarted = (r: Reading, now: number) =>
  !r.resets && r.used == 0 &&
  now - Date.parse(r.at ?? '') < HOURS * 60_000

// A reading of the window now running, however old.
let running = (r: Reading | undefined, now: number): r is Reading => {
  if (!r || !Number.isFinite(r.used) || r.used < 0 || r.used > 100) {
    return false
  }
  let at = Date.parse(r.at ?? '')
  return Date.parse(r.resets ?? '') > now && at >= starts(r) &&
    at <= now + LATE
}

let current = (r: Reading | undefined, now: number): r is Reading =>
  running(r, now) && fresh(Date.parse(r.at!), starts(r), now)

let capacity = (
  a: SubscriptionAccount,
  route: SubscriptionOffer,
  own: Reading[],
  now: number,
  staying = false,
) => {
  let read = newestOf(own, a.account, WEEK)
  // Work staying on an account whose week has just reset runs in the new one,
  // unused until its next request reports it.
  let ended = Date.parse(read?.resets ?? '')
  let week = staying && read && ended <= now &&
      now - Date.parse(read.at ?? '') < HOURS * 60_000
    ? {
      ...read,
      used: 0,
      at: new Date(now).toISOString(),
      resets: new Date(ended + WEEK * 60_000).toISOString(),
    }
    : read
  let windows = windowsOf(own, a.account).filter((r) =>
    !(Date.parse(r.resets ?? '') <= now)
  )
  let spent = windows.find((r) => spends(r, now, staying && !a.paced))
  if (spent) {
    return `${Math.round(spent.used)}% of its ${
      span(spent.window)
    } used (at the routing limit)`
  }
  if (!current(week, now)) return 'no current weekly reading'
  if (inReserve(a, week.used, now)) {
    return 'leaving the operator’s weekly reserve'
  }
  let unread = windows.find((r): boolean =>
    !current(r, now) && !unstarted(r, now)
  )
  if (unread) return `no current reading for its ${span(unread.window)} window`
  // Codex reports a credit balance, not an overage setting. It spends the
  // included windows first; the same window checks apply even with credits.
  if (route.runner == 'codex') return week
  let [overage] = own.filter((r) =>
    !r.model && r.window == WEEK &&
    fresh(Date.parse(r.overage_at ?? ''), starts(read), now)
  ).sort((a, b) => (b.overage_at ?? '').localeCompare(a.overage_at ?? ''))
  return overage?.overage === false
    ? week
    : overage?.overage === true
    ? 'paid overage is enabled'
    : 'paid overage is not verified off'
}

/**
 * Route automatic work on current, measured subscription capacity: the
 * account furthest under its weekly pace, a `last` one only after the rest;
 * small work goes to Codex first while it is under pace. An account about to
 * lose unused week at its reset ({@link expiring}) comes before either, a
 * `last` one too: what the operator would leave unused is lost.
 * Work nobody is waiting on waits while every account is over pace; only
 * `realtime` work (a person waiting: support, feedback, an outage) then takes
 * the one with the most room that spends no money, never a `paced` one. An
 * account at its weekly limit or near its five-hour limit is never chosen.
 * Claude must have paid overage disabled; Codex may hold a credit balance,
 * but only verified room in its included windows counts. Pace only
 * decides where work starts: a request `continuing` on the model and account
 * an earlier step was `held` on goes on there up to 20 points over pace, 5 on
 * a `paced` account, nearly to the end of its five hours and across its week's
 * reset. New work on a held session (a fork, a
 * resume after its cache expired) stays only where its account is under pace and not `last`;
 * otherwise it is routed as a new start: to an account under pace, or it
 * waits. A reset an account holds is room too ({@link weeks}), on a `paced`
 * or `last` account as on any other.
 *
 * ```ts
 * import { subscriptionRoute } from './route.ts'
 * import { equal } from '@yaks/testing'
 *
 * let now = Date.parse('2026-11-14T00:00:00Z') // three days into the week
 * let offers = [{ provider: 'claude', plan: 'claude', runner: 'claude' as const, model: 'opus', name: 'opus', grade: 'strong' }]
 * let accounts = [
 *   { account: 'a', name: '.claude', plan: 'claude', paced: true, last: true },
 *   { account: 'b', name: '.claude-teams', plan: 'claude' },
 * ]
 * let week = (account: string, used: number) => ({
 *   provider: 'claude', account, window: 10080, used, resets: '2026-11-18T00:00:00Z',
 *   at: '2026-11-13T23:00:00Z', overage: false, overage_at: '2026-11-13T23:00:00Z',
 * })
 * let ask = (a: number, b: number, held: string, continuing = true) =>
 *   subscriptionRoute({
 *     offers, accounts, readings: [week('a', a), week('b', b)], grade: 'strong',
 *     work: 'code', now, held: { model: 'opus', account: held }, continuing,
 *   })?.account
 * // A request held on an account goes on there well over its pace,
 * equal([ask(20, 46, 'b'), ask(20, 60, 'b')], ['b', 'b'])
 * // and the answer says how far over it runs (`under` below zero),
 * equal(subscriptionRoute({
 *   offers, accounts, readings: [week('a', 20), week('b', 46)], grade: 'strong',
 *   work: 'code', now, held: { model: 'opus', account: 'b' }, continuing: true,
 * })?.under, -3.1)
 * // but not past the hard limit,
 * equal(ask(20, 64, 'b'), 'a')
 * // which is near on a `paced` one: past it, it moves to an account under
 * // pace, or waits.
 * equal(ask(46, 30, 'a'), 'a')
 * equal(ask(60, 30, 'a'), 'b')
 * equal(ask(60, 50, 'a'), undefined)
 * // So work starts on a `paced` one only with room to stay a while; work
 * // already there, or that a person waits on, needs only to be under pace.
 * let start = (a: number, more = {}) =>
 *   subscriptionRoute({
 *     offers, accounts, readings: [week('a', a), week('b', 50)],
 *     grade: 'strong', work: 'code', now, ...more,
 *   })?.account
 * equal([start(42), start(30)], [undefined, 'a'])
 * equal([ask(42, 50, 'a'), start(42, { realtime: true })], ['a', 'a'])
 * // A fork or a cold resume is new work: it leaves a held account over pace,
 * equal(ask(20, 46, 'b', false), 'a')
 * // and a `last` one while another is under pace.
 * equal(ask(20, 30, 'a', false), 'b')
 * equal(ask(20, 30, 'b', false), 'b')
 * // It stays past where new work stops in the five hours, and across its
 * // week's reset, before a request has reported the new week.
 * let going = (hours: number, resets: string, continuing: boolean) =>
 *   subscriptionRoute({
 *     offers, accounts, grade: 'strong', work: 'code', now,
 *     readings: [
 *       week('a', 20), { ...week('b', 30), resets },
 *       { ...week('b', hours), window: 300, resets: '2026-11-14T02:00:00Z' },
 *     ],
 *     held: { model: 'opus', account: 'b' }, continuing,
 *   })?.account
 * let later = '2026-11-18T00:00:00Z', just = '2026-11-14T00:00:00Z'
 * equal([going(92, later, true), going(92, later, false), going(98, later, true)], ['b', 'a', 'a'])
 * equal([going(59, just, true), going(59, just, false)], ['b', 'a'])
 * // Five hours nothing has used yet report no reset, and are room.
 * equal(subscriptionRoute({
 *   offers, accounts, grade: 'strong', work: 'code', now,
 *   readings: [week('b', 30), { ...week('b', 0), window: 300, resets: undefined }],
 * })?.account, 'b')
 * // A held reset is a week of room, on the operator's account too, up to the
 * // operator's reserve.
 * let holding = (used: number) =>
 *   subscriptionRoute({
 *     offers, readings: [week('a', used), week('b', 50)], grade: 'strong', work: 'code', now,
 *     accounts: [{ ...accounts[0], resets: ['2026-11-15T00:00:00Z'] }, accounts[1]],
 *   })?.account
 * equal([holding(60), holding(94), holding(95)], ['a', 'a', undefined])
 * // A Fable cap reading holds until its window resets, and is unused after.
 * let capped = (used: number, resets: string) =>
 *   subscriptionRoute({
 *     offers: [{ ...offers[0], grade: 'frontier' }], accounts: [accounts[1]],
 *     grade: 'frontier', work: 'code', now,
 *     readings: [week('b', 20), { ...week('b', used), model: 'opus', at: '2026-11-12T00:00:00Z', resets }],
 *   })?.account
 * equal(capped(40, '2026-11-18T00:00:00Z'), 'b')
 * equal(capped(100, '2026-11-18T00:00:00Z'), undefined)
 * equal(capped(100, '2026-11-13T00:00:00Z'), 'b')
 * // Small work goes to Codex while it is under pace, however much further
 * // under a Claude account is, and to Claude once Codex is over.
 * let small = [
 *   { provider: 'claude', plan: 'claude', runner: 'claude' as const, model: 'haiku', name: 'haiku', grade: 'small' },
 *   { provider: 'codex', plan: 'codex', runner: 'codex' as const, model: 'luna', name: 'luna', grade: 'small' },
 * ]
 * let both = [...accounts, { account: 'c', name: 'codex', plan: 'codex' }]
 * let cheap = (codex: number) =>
 *   subscriptionRoute({
 *     offers: small, accounts: both, grade: 'small', work: 'code', now,
 *     readings: [week('a', 0), week('b', 0), { ...week('c', codex), provider: 'codex' }],
 *   })?.model
 * equal(cheap(30), 'luna')
 * equal(cheap(60), 'haiku')
 * // A reading written while the caller was reading the plans counts.
 * equal(subscriptionRoute({
 *   offers, accounts: [accounts[1]], grade: 'strong', work: 'code', now,
 *   readings: [{ ...week('b', 20), at: '2026-11-14T00:00:05Z' }],
 * })?.account, 'b')
 * // Security work asked of a tier none of whose models takes it runs on the
 * // strong model that does.
 * let audit = (work?: string[]) =>
 *   subscriptionRoute({
 *     offers: [...small, { ...offers[0], work }], accounts: both, grade: 'small',
 *     work: 'security', now, readings: [week('a', 0), week('b', 0)],
 *   })?.model
 * equal([audit(['security']), audit()], ['opus', undefined])
 * // A week about to reset unused is spent first, while its five hours last.
 * let ending = (hours: number) =>
 *   subscriptionRoute({
 *     offers: small, accounts: both, grade: 'small', work: 'code', now,
 *     readings: [
 *       week('a', 0), { ...week('b', 20), resets: '2026-11-14T05:00:00Z' },
 *       { ...week('b', hours), window: 300, resets: '2026-11-14T02:00:00Z' },
 *       { ...week('c', 0), provider: 'codex' },
 *     ],
 *   })?.model
 * equal(ending(40), 'haiku')
 * equal(ending(95), 'luna')
 * // The operator's own account too, until little of its week is left.
 * let mine = (used: number) =>
 *   subscriptionRoute({
 *     offers, accounts, grade: 'strong', work: 'code', now,
 *     readings: [{ ...week('a', used), resets: '2026-11-14T05:00:00Z' }, week('b', 0)],
 *   })?.account
 * equal([mine(20), mine(90)], ['a', 'b'])
 * ```
 */
export let subscriptionRoute = (
  asked: SubscriptionAsked,
): SubscriptionChoice | undefined => subscriptionDecision(asked).chosen

/** The subscription choice and the reason each other account was skipped. */
export let subscriptionDecision = ({
  offers,
  accounts,
  readings,
  grade,
  work,
  now,
  realtime,
  held,
  continuing,
}: SubscriptionAsked): {
  chosen?: SubscriptionChoice
  eligible: boolean
  skipped: { account: Eid; why: string }[]
} => {
  let allowed = offers.filter((o) => SUBSCRIPTIONS[work].includes(o.runner))
  // A tier whose every model refuses the work would never start: it runs on
  // the work's own tier (an auditor's small helper).
  let graded = allowed.filter((o) => o.grade == grade)
  if (graded.length && !graded.some((o) => takes(o, work))) grade = WORK[work]
  let frontier = new Set(
    allowed.filter((o) => o.runner == 'claude' && o.grade == 'frontier')
      .map((o) => o.model),
  )
  let skipped = new Map<Eid, string>()
  let skip = (a: SubscriptionAccount, why: string, capped: boolean) => {
    if (!capped || !skipped.has(a.account)) skipped.set(a.account, why)
    return []
  }
  let eligible = false
  let pick = (grade: string, capped = false) => {
    let tier = (o: SubscriptionOffer) =>
      work == 'code' && STANDS_IN[o.runner]?.[grade] || grade
    let routes = newest(
      allowed.flatMap((o) => o.grade == tier(o) ? [{ ...o, grade }] : []),
      grade,
      work,
    )
    return routes.flatMap((route) =>
      accounts.flatMap((a) => {
        if (a.plan != route.plan) return []
        eligible = true
        let own = readings.filter((r) =>
          r.provider == a.plan && r.account == a.account
        )
        let staying = continuing && held?.account == a.account &&
          held.model == route.model
        let week = capacity(a, route, own, now, staying)
        if (typeof week == 'string') return skip(a, week, capped)
        let claude = route.runner == 'claude'
        let cap = claude
          ? newestOf(
            own.filter((r) => r.model && frontier.has(r.model)),
            a.account,
            WEEK,
            true,
          )
          : undefined
        // Only a run reads a cap once its account's CLI sign-in has expired,
        // so a cap reading holds until its window resets, and is unused after.
        let reset = !!cap?.resets && Date.parse(cap.resets) <= now
        let fable = reset ? 0 : running(cap, now) ? cap.used : undefined
        if (claude && grade == 'frontier' && !(fable != null && fable < 100)) {
          return skip(
            a,
            fable == 100
              ? 'Fable’s weekly cap is spent'
              : 'no current Fable cap reading',
            capped,
          )
        }
        if (capped && !(claude && fable == 100)) {
          return []
        }
        let more = weeks(a, week.used, now)
        let ends = Date.parse(week.resets!)
        let under = elapsed(week.window, ends, now) + more - week.used
        let left = ends - now
        // A held reset is not lost with the week.
        let soon = expiring(under - more, left)
        return [{
          route,
          a: { ...a, last: a.last && !more && !soon },
          under,
          more,
          soon: soon ? 1 : 0,
          pull: pull(under - more, left) + more,
        }]
      })
    ).sort((a, b) => b.soon - a.soon || cheap(b) - cheap(a) || b.pull - a.pull)
  }
  let cheap = (r: { route: SubscriptionOffer }) =>
    r.route.runner == CHEAPEST[grade] ? 1 : 0
  let routes = pick(grade)
  let capped = work == 'design' && grade == 'frontier'
    ? pick('strong', true)
    : []
  // A `last` account only after every other under pace.
  let paced = (ranked: typeof routes) =>
    ranked.find((r) => r.under > floor(r.a, realtime) && !r.a.last) ??
      ranked.find((r) => r.under > floor(r.a, realtime))
  let room = (ranked: typeof routes) => ranked.find((r) => !r.a.paced)
  let kept = held &&
    [...routes, ...capped].find((r) =>
      r.route.model == held.model && r.a.account == held.account &&
      (continuing ? r.under > -tip(r.a) : r.under > 0 && !r.a.last)
    )
  let chosen = kept ?? paced(routes) ?? paced(capped) ??
    (realtime ? room(routes) ?? room(capped) : undefined)
  let passed = accounts.filter((a) => a.account != chosen?.a.account).map(
    (a) => {
      let eligible = [...routes, ...capped].find((r) =>
        r.a.account == a.account
      )
      let why = !eligible
        ? skipped.get(a.account) ?? 'no eligible model for this tier and work'
        : eligible.under <= 0 && (!realtime || eligible.a.paced)
        ? eligible.under == 0
          ? 'at its weekly pace'
          : `${(-eligible.under).toFixed(1)} points over its weekly pace`
        : eligible.under <= floor(eligible.a, realtime)
        ? `${
          eligible.under.toFixed(1)
        } points under its weekly pace, too few to start work on the operator’s account`
        : eligible.a.last && chosen && !chosen.a.last
        ? 'reserved for the operator while another account has room'
        : 'another account ranked first'
      return { account: a.account, why }
    },
  )
  if (!chosen) return { eligible, skipped: passed }
  let { route, a, under, more, soon } = chosen
  return {
    eligible,
    skipped: passed,
    chosen: {
      provider: route.provider,
      model: route.model,
      account: a.account,
      under: Math.round(under * 10) / 10,
      why: `${route.name}: ${a.name} is ${Math.abs(under).toFixed(1)} points ${
        under > 0
          ? `under its weekly pace${more ? ', counting a held reset' : ''}${
            soon ? ', its week about to reset' : ''
          }`
          : chosen == kept
          ? 'over its weekly pace, where this session runs'
          : 'over its weekly pace, the most room of any account'
      }`,
    },
  }
}

/**
 * When the first of these accounts has room for a run again, as
 * {@link freest} weighs room: the latest reset among each account's spent
 * windows, and, unless the work is `realtime`, its return under weekly
 * pace, which a held reset puts it at once ({@link weeks}); the soonest of
 * those. `now` where one has room already. Nothing
 * where an account's spent window says no reset, or there are no accounts.
 *
 * ```ts
 * import { freed } from './route.ts'
 * import { equal } from '@yaks/testing'
 *
 * let now = Date.parse('2026-12-10T12:00:00Z')
 * let read = (account: string, window: number, used: number, resets?: string) =>
 *   ({ provider: 'claude', account, window, used, resets })
 * let accounts = [{ account: 'a', name: 'a' }, { account: 'b', name: 'b' }]
 * // Each account's five hours spent: the sooner reset.
 * equal(freed({ accounts, now, readings: [
 *   read('a', 300, 100, '2026-12-10T15:00:00Z'),
 *   read('b', 300, 95, '2026-12-10T14:00:00Z'),
 * ] }), '2026-12-10T14:00:00Z')
 * // An account whose week is spent too is free once both reset.
 * equal(freed({ accounts: accounts.slice(0, 1), now, readings: [
 *   read('a', 300, 100, '2026-12-10T15:00:00Z'),
 *   read('a', 10080, 100, '2026-12-12T00:00:00Z'),
 * ] }), '2026-12-12T00:00:00Z')
 * // One with room is free now.
 * equal(freed({ accounts, now, readings: [read('a', 300, 100, '2026-12-10T15:00:00Z')] }), '2026-12-10T12:00:00.000Z')
 * equal(freed({ accounts: accounts.slice(0, 1), now, readings: [read('a', 300, 100)] }), undefined)
 * // Over pace, work nobody waits on has room once the week's share gone
 * // reaches its use; realtime work has it now.
 * let over = [read('a', 10080, 50, '2026-12-14T12:00:00Z')]
 * equal(freed({ accounts: accounts.slice(0, 1), now, readings: over }), '2026-12-11T00:00:00.000Z')
 * equal(freed({ accounts: accounts.slice(0, 1), now, readings: over, realtime: true }), '2026-12-10T12:00:00.000Z')
 * equal(freed({ accounts: [{ ...accounts[0], resets: ['2026-12-11T00:00:00Z'] }], now, readings: over }), '2026-12-10T12:00:00.000Z')
 * ```
 */
export let freed = (
  asked: {
    accounts: Account[]
    readings: Reading[]
    now: number
    realtime?: boolean
  },
): string | undefined => {
  let { readings, now } = asked
  let times = asked.accounts.map((a) => {
    let spent = [WEEK, HOURS].map((w) => newestOf(readings, a.account, w))
      .filter((r): r is Reading => !!r && spends(r, now))
    if (spent.some((r) => !r.resets)) return undefined
    let week = newestOf(readings, a.account, WEEK)
    let reserve = week && inReserve(a, week.used, now) && week.resets &&
        Date.parse(week.resets) > now
      ? Math.min(Date.parse(week.resets), Math.max(...heldUntil(a.resets, now)))
      : now
    let paced = (!asked.realtime || a.paced) && week?.resets &&
      !spends(week, now) && Date.parse(week.resets) > now &&
      !weeks(a, week.used, now)
    // Back under pace once the share of the week gone reaches its use.
    let under = paced
      ? Math.min(
        Date.parse(week.resets!),
        Date.parse(week.resets!) - week.window * 60_000 *
            (1 - (week.used + floor(a, asked.realtime)) / 100),
      )
      : now
    return Math.max(
      now,
      under,
      reserve,
      ...spent.map((r) => Date.parse(r.resets!)),
    )
  }).filter((t): t is number => t != null)
  if (!times.length) return undefined
  let first = Math.min(...times)
  let said = readings.find((r) => r.resets && Date.parse(r.resets) == first)
  return said?.resets ?? new Date(Math.round(first)).toISOString()
}

/**
 * Rank account headroom by weekly pace ({@link pace}), five-hour usage, and
 * work already assigned. Subtract five-hour usage and 20 points per assigned
 * run from half the points under weekly pace, which weigh more in the last day
 * before the week resets ({@link pull}). A reset or unread five-hour
 * window counts as unused. A fresh or unread week starts with full headroom.
 * An account whose five hours are
 * spent or nearly so, or whose week is used up, goes after every account
 * with room, however close its week is to resetting, and the answer says
 * `full` where none has any. Unless the work is `realtime`, an account over
 * its weekly pace has no room either; a `paced` account never does over
 * pace, and a `last` one goes after every other with room. Pace only decides
 * where work starts: work `continuing` on an account it already runs on goes
 * on up to 20 points over pace, 5 on a `paced` account. An account a person's
 * session runs on (`kept`)
 * goes after every other account with room, however far over its pace that
 * one is, so runs leave it to the person: it is taken only where every other
 * is spent. A reset an account holds counts as room ({@link weeks}), and
 * while it does the account is neither `last` nor kept. Nothing where there
 * are no accounts.
 *
 * ```ts
 * import { freest } from './route.ts'
 * import { equal } from '@yaks/testing'
 *
 * let accounts = [{ account: 'a', name: '.claude' }, { account: 'b', name: '.claude-teams' }]
 * let now = Date.parse('2026-11-14T00:00:00Z') // three days into the week
 * let week = (account: string, used: number, resets = '2026-11-18T00:00:00Z') =>
 *   ({ provider: 'claude', account, window: 10080, used, resets })
 * equal(freest({ accounts, readings: [week('a', 20), week('b', 50)], now, realtime: true }), {
 *   account: 'a',
 *   why: '.claude is 23 points under its weekly pace, ' +
 *     '.claude-teams is 7 points over its weekly pace',
 *   under: 23,
 * })
 * // The Fable cap does not change how much of the week has been used.
 * let fable = { ...week('b', 80), model: 'fable' }
 * equal(freest({ accounts, readings: [week('a', 20), week('b', 50), fable], now, realtime: true })?.account, 'a')
 * equal(freest({ accounts, readings: [week('a', 20)], now, realtime: true })?.account, 'b')
 * equal(freest({ accounts, readings: [week('a', 20), week('b', 90, '2026-11-13T00:00:00Z')], now, realtime: true })?.account, 'b')
 * // Five hours used up put an account last, until they reset.
 * let hours = (account: string, used: number, resets = '2026-11-14T02:00:00Z') =>
 *   ({ provider: 'claude', account, window: 300, used, resets })
 * equal(freest({ accounts, readings: [week('a', 20), hours('a', 95), week('b', 50)], now, realtime: true }), {
 *   account: 'b',
 *   why: '.claude-teams is 7 points over its weekly pace, ' +
 *     '.claude has used 95% of its five hours',
 *   under: -7,
 * })
 * // A week used up puts an account last, though its reset is near and it
 * // is less over pace than the other.
 * let late = Date.parse('2026-11-17T20:00:00Z')
 * equal(freest({ accounts, readings: [week('a', 100), week('b', 70, '2026-11-21T00:00:00Z')], now: late, realtime: true }), {
 *   account: 'b',
 *   why: '.claude-teams is 15 points over its weekly pace, .claude has used 100% of its week',
 *   under: -15,
 * })
 * equal(freest({ accounts, readings: [week('a', 100), { ...week('a', 100), model: 'fable' }, week('b', 70)], now, realtime: true })?.account, 'b')
 * equal(freest({ accounts, readings: [hours('a', 100, '2026-11-13T23:00:00Z')], now, realtime: true })?.account, 'a')
 * equal(freest({ accounts: accounts.slice(0, 1), readings: [hours('a', 100)], now, realtime: true })?.full, true)
 * equal(freest({ accounts, readings: [week('a', 20), hours('a', 40), week('b', 50)], now, realtime: true })?.account, 'b')
 * equal(freest({ accounts: [{ ...accounts[0], running: 1 }, accounts[1]], readings: [week('a', 20), week('b', 50)], now, realtime: true })?.account, 'b')
 * equal(freest({ accounts: [], readings: [], now, realtime: true }), undefined)
 * // An account a person's session runs on is left to it while another has
 * // room, over its pace or not, and taken once every other is spent.
 * equal(freest({ accounts, readings: [week('a', 20), week('b', 50)], now, realtime: true, kept: ['a'] }), {
 *   account: 'b',
 *   why: '.claude-teams is 7 points over its weekly pace, ' +
 *     '.claude is 23 points under its weekly pace, kept for an operator',
 *   under: -7,
 * })
 * equal(freest({ accounts, readings: [week('a', 20), hours('b', 40), week('b', 50)], now, realtime: true, kept: ['a'] })?.account, 'b')
 * equal(freest({ accounts, readings: [week('a', 20), week('b', 100)], now, realtime: true, kept: ['a'] })?.account, 'a')
 * // Above, realtime work, which may run over pace. Over pace, work nobody
 * // waits on finds no room; realtime work takes the
 * // most, though never a `paced` account's.
 * let over = [week('a', 60), week('b', 50)]
 * equal(freest({ accounts, readings: over, now })?.full, true)
 * equal(freest({ accounts: accounts.slice(0, 1), readings: [week('a', 64)], now, continuing: true })?.full, true)
 * // Continuing work goes on over pace, short of the hard limit.
 * equal(freest({ accounts: accounts.slice(0, 1), readings: over, now, continuing: true })?.full, undefined)
 * equal(freest({ accounts: accounts.slice(0, 1), readings: [week('a', 100)], now, continuing: true })?.full, true)
 * // A `paced` account is continued on only a few points over its pace.
 * let mine = [{ ...accounts[0], paced: true }]
 * equal(freest({ accounts: mine, readings: [week('a', 60)], now, continuing: true })?.full, true)
 * equal(freest({ accounts: mine, readings: [week('a', 46)], now, continuing: true })?.full, undefined)
 * equal(freest({ accounts, readings: over, now, realtime: true }), {
 *   account: 'b',
 *   why: '.claude-teams is 7 points over its weekly pace, .claude is 17 points over its weekly pace',
 *   under: -7,
 * })
 * let personal = [{ ...accounts[0], paced: true, last: true }, accounts[1]]
 * equal(freest({ accounts: personal, readings: [week('a', 60), week('b', 70)], now, realtime: true })?.account, 'b')
 * equal(freest({ accounts: personal, readings: [week('a', 60), week('b', 100)], now, realtime: true })?.full, true)
 * // A `last` account waits for every other under pace.
 * equal(freest({ accounts: personal, readings: [week('a', 10), week('b', 30)], now })?.account, 'b')
 * equal(freest({ accounts: personal, readings: [week('a', 10), week('b', 50)], now })?.account, 'a')
 * equal(freest({ accounts, readings: [week('a', 20)], now, kept: ['b'] })?.account, 'a')
 * // A held reset is room on a person's own account too, up to their reserve.
 * let holding = [{ ...personal[0], resets: ['2026-11-15T00:00:00Z'] }, accounts[1]]
 * equal(freest({ accounts: holding, readings: [week('a', 60), week('b', 30)], now, kept: ['a'] }), {
 *   account: 'a',
 *   why: '.claude is 83 points under its weekly pace, counting a held reset, ' +
 *     '.claude-teams is 13 points under its weekly pace',
 *   under: 83,
 * })
 * equal(freest({ accounts: holding, readings: [week('a', 95), week('b', 50)], now, kept: ['a'] })?.full, true)
 * // In a week's last hours its unused points outweigh more points elsewhere,
 * // and runs already there.
 * let ending = week('b', 60, '2026-11-14T05:00:00Z')
 * equal(freest({
 *   accounts: [accounts[0], { ...accounts[1], running: 2 }],
 *   readings: [week('a', 0), ending], now,
 * })?.account, 'b')
 * // A person's own account is not left to them while its week is expiring.
 * equal(freest({
 *   accounts: personal, kept: ['a'], now,
 *   readings: [week('a', 60, '2026-11-14T05:00:00Z'), week('b', 0)],
 * })?.account, 'a')
 * // The operator keeps the reserve even if the ordinary pace would permit it.
 * let nearEnd = Date.parse('2026-11-14T23:55:00Z')
 * equal(freest({ accounts: holding.slice(0, 1), readings: [week('a', 95, '2026-11-15T00:00:00Z')], now: nearEnd })?.full, true)
 * ```
 */
export let freest = (
  asked: {
    accounts: Account[]
    readings: Reading[]
    now: number
    kept?: Eid[]
    realtime?: boolean
    continuing?: boolean
  },
): Freest | undefined => {
  let { readings, now } = asked
  let kept = new Set(asked.kept)
  let current = (r: Reading) => !(r.resets && Date.parse(r.resets) <= now)
  let newest = (a: Account, window: number) =>
    newestOf(readings, a.account, window)
  // Points under pace, and what the reason says where it is not a number.
  let weigh = (
    a: Account,
    r?: Reading,
  ): { under: number; more: number; fresh?: string } => {
    let more = weeks(a, r && current(r) ? r.used : 0, now)
    let under = 100 + more
    if (!r) return { under, more, fresh: 'has no reading of its week' }
    if (!current(r)) return { under, more, fresh: 'has a fresh week' }
    return { more, under: Math.round(pace(r, now, more).under) }
  }
  let weighed = asked.accounts.map((a) => {
    let week = newest(a, WEEK)
    let hours = newest(a, HOURS)
    let used = hours && current(hours) ? hours.used : 0
    let running = a.running ?? 0
    let pace = weigh(a, week)
    let left = week?.resets ? Date.parse(week.resets) - now : 0
    let soon = expiring(pace.under - pace.more, left)
    return {
      ...a,
      ...pace,
      used,
      running,
      score: (pull(pace.under - pace.more, left) + pace.more) / 2 - used -
        running * RUN,
      spent: windowsOf(readings, a.account).find((r) =>
        spends(r, now, asked.continuing && !a.paced)
      ),
      weekUsed: week?.used,
      reserve: !!week && current(week) && inReserve(a, week.used, now),
      over: pace.under <
          (asked.continuing ? -tip(a) : floor(a, asked.realtime)) &&
        (!asked.realtime || !!a.paced),
      last: a.last && !pace.more && !soon,
      kept: kept.has(a.account) && !pace.more && !soon,
    }
  })
  let open = (w: typeof weighed[0]) => !w.spent && !w.over && !w.reserve
  let spare = weighed.some((w) => !w.kept && open(w))
  let tier = (w: typeof weighed[0]) =>
    !open(w) ? 3 : w.kept && spare ? 2 : w.last ? 1 : 0
  weighed.sort((x, y) => tier(x) - tier(y) || y.score - x.score)
  if (!weighed.length) return
  let said = (w: typeof weighed[0]) =>
    `${w.name} ${
      w.spent
        ? `has used ${w.spent.used}% of its ${span(w.spent.window)}`
        : w.reserve
        ? `has used ${w.weekUsed}% of its week, leaving the operator’s reserve`
        : w.fresh ??
          `is ${Math.abs(w.under)} points ${w.under < 0 ? 'over' : 'under'} ` +
            `its weekly pace${w.more ? ', counting a held reset' : ''}`
    }${!w.spent && w.used ? `, ${w.used}% of its five hours used` : ''}${
      w.running ? `, ${w.running} assigned` : ''
    }${w.kept ? ', kept for an operator' : ''}`
  return {
    account: weighed[0].account,
    why: weighed.map(said).join(', '),
    under: weighed[0].under,
    ...!open(weighed[0]) ? { full: true as const } : {},
  }
}
