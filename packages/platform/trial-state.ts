// Where a space's trial of the Plus plan stands, computed from its marks, and
// the trials counted.
import type { Tier, Trial } from './directory-types.ts'

export let DAY_MS: number = 86_400_000

/** The trial's length, in days of its clock. */
export let DAYS: number = 30

/** How long nothing from an owner stops the clock. */
export let AWAY: number = 7 * DAY_MS

export type State = 'running' | 'paused' | 'ended'

/** Where a trial stands: its state, the time its clock has left and has run,
 * and the day it ends if its clock runs from now on. */
export type Standing = {
  state: State
  left: number
  ran: number
  through: string
}

export let iso: (t: number) => string = (t: number) => new Date(t).toISOString()

// When the clock stops for an owner last seen at `last`: a week on, never
// before the trial began.
export let stops = (t: Trial, last: number): number =>
  Math.max(Date.parse(t.at), last + AWAY)

/**
 * The trial at `now`, its owners last seen at `last` where that was read.
 * A pause written and not yet lifted is one, unless they were seen since;
 * without a mark, a week since they were seen is one.
 *
 * ```ts
 * import { begun, trialOf } from '@yaks/platform/trial-state'
 * import { equal } from '@yaks/testing'
 *
 * let day = 86_400_000
 * let t = begun(Date.parse('2026-12-01T00:00:00Z'))
 * let at = Date.parse(t.at)
 * equal(trialOf(t, at + 10 * day, at + 9 * day).state, 'running')
 * equal(trialOf(t, at + 10 * day, at + 9 * day).left, 20 * day)
 * // away since day 2: the clock stopped on day 9, with 21 days left
 * equal(trialOf(t, at + 40 * day, at + 2 * day).state, 'paused')
 * equal(trialOf(t, at + 40 * day, at + 2 * day).left, 21 * day)
 * equal(trialOf(t, at + 31 * day, at + 30 * day).state, 'ended')
 * ```
 */
export let trialOf = (
  t: Trial,
  now: number,
  last?: number | null,
): Standing => {
  let through = Date.parse(t.through)
  let length = DAYS * DAY_MS
  let held = t.paused ? Date.parse(t.paused) : null
  if (held != null && last != null && last > held) {
    through += last - held
    held = null
  }
  if (held == null && last != null) {
    let stop = stops(t, last)
    if (stop <= now && stop < through) held = stop
  }
  if (held != null && held < through) {
    let left = through - held
    return {
      state: 'paused',
      left,
      ran: length - left,
      through: iso(now + left),
    }
  }
  let left = Math.max(0, through - now)
  return {
    state: left ? 'running' : 'ended',
    left,
    ran: length - left,
    through: iso(through),
  }
}

/** Whether the trial still gives its space the Plus plan: running or
 * paused, read from its marks alone. */
export let inTrial = (t: Trial | null | undefined, now: number): boolean =>
  !!t && trialOf(t, now).state != 'ended'

/** The day the trial gives the Plus plan through, as of `now`: its end,
 * or for a paused one, its days left counted from now. None once ended.
 * It is the free time a subscription bought now starts after
 * (@yaks/billing/billing `freeThrough`). */
export let freeUntil = (
  t: Trial | null | undefined,
  now: number,
): string | null => {
  if (!t) return null
  let s = trialOf(t, now)
  return s.state == 'ended' ? null : s.through
}

/** The trials on the platform at `now`, and what happened to them since
 * `since`: begun, subscribed and ended in the window, where every one
 * stands now, and the median days of the clock the trials subscribed or
 * ended in the window ran. */
export type Tally = {
  started: number
  converted: number
  ended: number
  running: number
  paused: number
  over: number
  paying: number
  ran: number | null
}

/**
 * The trials counted, from their rows alone.
 *
 * ```ts
 * import { begun, tally } from '@yaks/platform/trial-state'
 * import { equal } from '@yaks/testing'
 *
 * let day = 86_400_000
 * let at = Date.parse('2026-12-01T00:00:00Z')
 * let rows = [
 *   { trial: begun(at) },
 *   { trial: { ...begun(at), subscribed: '2026-12-05T00:00:00Z' }, tier: 'plus' as const },
 *   { trial: begun(at - 40 * day) },
 * ]
 * equal(tally(rows, at - day, at + 10 * day), {
 *   started: 2, converted: 1, ended: 0, running: 1, paused: 0, over: 1,
 *   paying: 1, ran: 4,
 * })
 * ```
 */
export let tally = (rows: Tallied[], since: number, now: number): Tally => {
  let ran: number[] = []
  let n: Tally = {
    started: 0,
    converted: 0,
    ended: 0,
    running: 0,
    paused: 0,
    over: 0,
    paying: 0,
    ran: null,
  }
  for (let { trial: t, tier } of rows) {
    let s = trialOf(t, now)
    let bought = t.subscribed ? Date.parse(t.subscribed) : null
    if (Date.parse(t.at) >= since) n.started++
    if (bought != null && bought >= since) n.converted++
    if (tier == 'plus' || tier == 'pro') n.paying++
    else n[s.state == 'ended' ? 'over' : s.state]++
    let ended = bought == null && s.state == 'ended' &&
      Date.parse(s.through) >= since
    if (ended) n.ended++
    if (bought != null && bought >= since) ran.push(trialOf(t, bought).ran)
    else if (ended) ran.push(s.ran)
  }
  if (ran.length) {
    let sorted = ran.sort((a, b) => a - b)
    let mid = sorted.length >> 1
    let ms = sorted.length % 2
      ? sorted[mid]
      : (sorted[mid - 1] + sorted[mid]) / 2
    n.ran = Math.round(ms / DAY_MS * 10) / 10
  }
  return n
}

/** The tally in lines, as admin_funnel and the daily digest say it. */
export let tallyLines = (t: Tally, since: string): string[] => [
  `Trials since ${since}: ${t.started} begun, ${t.converted} subscribed, ` +
  `${t.ended} ended`,
  `  Now: ${t.running} running, ${t.paused} paused while away, ${t.over} ` +
  `ended without subscribing, ${t.paying} paying`,
  ...t.ran == null
    ? []
    : [`  Median days a trial ran before it was bought or ended: ${t.ran}`],
]

/** Every trial of the Plus plan counted ({@link tally}), from the spaces' own
 * rows, since `since`: the funnel's trials, and the platform's daily digest. */
export let trialsSince = async (
  dir: {
    all: () => Promise<
      { trial?: Trial | null; plan?: { tier?: Tier } | null }[]
    >
  },
  since: number,
  now: number = Date.now(),
): Promise<Tally> =>
  tally(
    (await dir.all()).flatMap((s) =>
      s.trial ? [{ trial: s.trial, tier: s.plan?.tier ?? null }] : []
    ),
    since,
    now,
  )

/** A space's trial row as {@link tally} reads it: the trial, and the tier
 * its plan says it pays for, where it pays. */
export type Tallied = { trial: Trial; tier?: Tier | null }

/** A trial begun at `now`. A new space's owner is told of it as they sign
 * up, so it starts told; an existing space's starts untold, and its notice
 * is the first note due. */
export let begun = (now: number, told = true): Trial => ({
  at: iso(now),
  through: iso(now + DAYS * DAY_MS),
  told: told ? 'started' : '',
})
