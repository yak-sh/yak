/**
 * Every subscription as it stands now, in words: pure, so the page and the
 * report say the same lines. `./now.ts` reads what they say.
 *
 * @module
 */

/** One account: its week and five hours, the resets it holds, its work. */
export type AccountNow = {
  name: string
  /** percent of the week used, and when it resets */
  week?: number
  ends?: string
  /** percent of the five hours used, and when they reset */
  hours?: number
  hoursEnd?: string
  codex?: boolean
  /** Why the router skipped this account, grouped by tiers with the same reason. */
  skipped?: { tiers: string[]; why: string }[]
  /** when each held reset expires */
  resets: string[]
  /** sessions at work on it */
  running: number
  /** what it is about to lose, where it is */
  losing?: string
}

/** The accounts, where the router sends each tier next, and how many tasks
 * are ready to start by themselves. */
export type Now = {
  at: string
  accounts: AccountNow[]
  next: { tier: string; why: string }[]
  /** absent where the graph keeps no board of what may start */
  ready?: number
  /** why none of them starts now, where none may */
  waits?: string
}

/**
 * The time from `now` to `at`, short.
 *
 * ```ts
 * import { until } from './now-words.ts'
 * import { equal } from '@yaks/testing'
 *
 * let now = Date.parse('2026-11-14T00:00:00Z')
 * equal(until('2026-11-14T00:40:00Z', now), '40m')
 * equal(until('2026-11-14T05:10:00Z', now), '5h')
 * equal(until('2026-11-18T06:00:00Z', now), '4d 6h')
 * ```
 */
export let until = (at: string, now: number): string => {
  let minutes = Math.max(0, Math.round((Date.parse(at) - now) / 60_000))
  if (minutes < 60) return `${minutes}m`
  let hours = Math.floor(minutes / 60)
  return hours < 48 ? `${hours}h` : `${Math.floor(hours / 24)}d ${hours % 24}h`
}

/**
 * An account in a line.
 *
 * ```ts
 * import { accountLine } from './now-words.ts'
 * import { equal } from '@yaks/testing'
 *
 * let now = Date.parse('2026-11-14T00:00:00Z')
 * equal(accountLine({ name: '.claude', week: 20, ends: '2026-11-14T05:00:00Z',
 *   hours: 7, hoursEnd: '2026-11-14T02:00:00Z', resets: [], running: 2 }, now),
 *   '.claude: 20% of the week used, resets in 5h; 7% of five hours used, resets in 2h; no reset held; 2 at work')
 * equal(accountLine({ name: 'codex', resets: ['2026-11-14T09:00:00Z'], running: 0 }, now),
 *   'codex: week not read; five hours not read; holds 1 reset, expiring in 9h; 0 at work')
 * equal(accountLine({ name: '.codex', codex: true, week: 80, resets: [], running: 0,
 *   skipped: [{ tiers: ['small', 'mid'], why: '18 points over its weekly pace' }] }, now),
 *   '.codex: 80% of the week used; no active five-hour window reported; no reset held; 0 at work; skipped small/mid: 18 points over its weekly pace')
 * ```
 */
export let accountLine = (a: AccountNow, now: number): string => {
  let window = (what: string, used?: number, ends?: string) =>
    used == null
      ? `${what} not read`
      : `${Math.round(used)}% of ${what == 'week' ? 'the week' : what} used${
        ends ? `, resets in ${until(ends, now)}` : ''
      }`
  let held = a.resets.length
    ? `holds ${a.resets.length} reset${a.resets.length > 1 ? 's' : ''}, ` +
      `expiring in ${a.resets.map((at) => until(at, now)).join(', ')}`
    : 'no reset held'
  return `${a.name}: ${
    [
      window('week', a.week, a.ends),
      a.hours == null && a.week != null && a.codex
        ? 'no active five-hour window reported'
        : window('five hours', a.hours, a.hoursEnd),
      held,
      `${a.running} at work`,
      ...(a.skipped ?? []).map(({ tiers, why }) =>
        `skipped ${tiers.join('/')}: ${why}`
      ),
    ].join('; ')
  }`
}

/** What is about to be lost, the router's next pick for each tier, and the
 * depth of the ready queue, a line each. */
export let nextLines = (n: Now): string[] => [
  ...n.accounts.flatMap((a) => a.losing ? [`About to lose: ${a.losing}`] : []),
  ...n.next.map(({ tier, why }) => `Next ${tier} run: ${why}`),
  n.ready == null
    ? 'No board says what may start by itself.'
    : `Ready to start by itself: ${n.ready} task${n.ready == 1 ? '' : 's'}; ${
      n.waits ? `none starts now: ${n.waits}` : 'the next starts now'
    }`,
]
