/**
 * Reading yaks.app's own funnel back: each step's count (./funnel-step.ts)
 * over a window, asked of the analytics it was written to and shaped as the
 * admin's page and tool answer it (./funnel.ts `Funnel`).
 *
 * @module
 */
import { type Engine, KEPT_DAYS, ran } from '@yaks/cloudflare/analytics-engine'
import { PER, PER_CAMPAIGN, queries } from '@yaks/cloudflare/funnel-queries'
import { DATASET, whole } from '@yaks/cloudflare/view-queries'
import { elapsed } from '@yaks/workerd/hops'
import { CHECK } from '@yaks/browser/checking'
import {
  CTAS,
  type Funnel,
  type FunnelFollowed,
  type FunnelWait,
  SORTED,
  STAGES,
  STEPS,
  UNTOLD,
} from './funnel.ts'
import { FUNNEL } from './view-point.ts'

/** The analytics account steps are counted in, and the dataset they are
 * written to. */
export type Counted = Engine & { VIEWS_DATASET?: string }

let {
  counts,
  sources,
  campaigns,
  buttons,
  variants,
  apart,
  badges,
  waits,
  between,
  daily,
  campaignDaily,
} = queries(
  FUNNEL,
  CHECK,
  SORTED,
)

/** When the funnel's steps became people's: the release after 965f3dbbc, by
 * which a step written by the CLI's own fetch (e70d31490), a test account or an
 * agent's check (965f3dbbc) counted apart. From 2026-11-03 to then the fleet's
 * own sign-ups read as 11 of 13 connector sign-ins and 11 of 12 first sign-ins
 * (T-154788). A window never starts before it (`start`), so a count is never
 * of days nothing was counted on, or counted wrong. Once it is further back
 * than a step is kept, it bounds nothing and goes. */
export let BEGAN: string = '2026-11-07T13:23:04Z'

let DAY = 86_400_000

/**
 * Where a window starts: `days` before now, or at a moment, and never further
 * back than a step is kept or than the funnel has counted (`BEGAN`).
 *
 * @example
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { start } from '@yaks/visits/funnel-read'
 * let now = Date.parse('2026-11-10T00:00:00Z')
 * let at = (window: number | Date) => start(window, now).toISOString()
 * assertEquals(at(2), '2026-11-08T00:00:00.000Z')
 * assertEquals(at(30), '2026-11-07T13:23:04.000Z')
 * assertEquals(at(new Date('2026-10-11T00:00:00Z')), '2026-11-07T13:23:04.000Z')
 * assertEquals(at(new Date('2026-11-09T00:00:00Z')), '2026-11-09T00:00:00.000Z')
 * ```
 */
export let start = (window: number | Date, now: number = Date.now()): Date =>
  new Date(Math.min(
    now,
    Math.max(
      Date.parse(BEGAN),
      now - KEPT_DAYS * DAY,
      typeof window == 'number'
        ? now - whole(window, KEPT_DAYS) * DAY
        : window.getTime(),
    ),
  ))

/** The space an app lives in, by its slug, or null for an app the directory
 * no longer has. */
export type SpaceOfApp = (app: string) => Promise<string | null>

/**
 * The follows of each space's badges and lines, busiest first: each app's
 * count by its request (`n`) and by its landing's script (`loaded`), added up
 * under its space. An app the directory no longer has, or with no way to ask,
 * is counted under its eid.
 *
 * @example
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { bySpace } from '@yaks/visits/funnel-read'
 * let spaces: Record<string, string> = { a: 'church', b: 'church', c: 'garden' }
 * let rows = [
 *   { app: 'a', step: 'badge', n: 2 },
 *   { app: 'c', step: 'badge', n: 4 },
 *   { app: 'b', step: 'badge', n: 3 },
 *   { app: 'b', step: 'badge_loaded', n: 1 },
 *   { app: 'd', step: 'badge', n: 1 },
 * ]
 * assertEquals(await bySpace(rows, (app) => Promise.resolve(spaces[app] ?? null)), [
 *   { space: 'church', n: 5, loaded: 1, apps: ['a', 'b'] },
 *   { space: 'garden', n: 4, loaded: 0, apps: ['c'] },
 *   { space: 'app d', n: 1, loaded: 0, apps: ['d'] },
 * ])
 * ```
 */
export let bySpace = async (
  rows: Record<string, unknown>[],
  spaceOf?: SpaceOfApp,
): Promise<FunnelFollowed[]> => {
  let apps = [...new Set(rows.map((r) => String(r.app ?? '')))]
  let spaces = new Map(
    await Promise.all(
      apps.map(async (app) =>
        [app, app && spaceOf ? await spaceOf(app) : null] as const
      ),
    ),
  )
  let named = rows.map((r) => {
    let app = String(r.app ?? ''), n = Number(r.n) || 0
    let script = r.step == 'badge_loaded'
    return {
      app,
      space: spaces.get(app) ?? `app ${app}`,
      n: script ? 0 : n,
      loaded: script ? n : 0,
    }
  })
  let sum = (all: typeof named, k: 'n' | 'loaded') =>
    all.reduce((t, r) => t + r[k], 0)
  return [...Map.groupBy(named, (r) => r.space)]
    .map(([space, all]) => ({
      space,
      n: sum(all, 'n'),
      loaded: sum(all, 'loaded'),
      apps: [...new Set(all.map((r) => r.app))].filter(Boolean),
    }))
    .filter((r) => r.n || r.loaded)
    .sort((a, b) => b.n - a.n || b.loaded - a.loaded)
}

// Where a step comes in the order a person meets them.
let placed = (step: string) => STEPS.findIndex((s) => s.name == step)

/**
 * The waits begun, and how long they took by how each ended, phones first,
 * from the count at each number of seconds: the seconds half of them, and
 * nine in ten, had ended by.
 *
 * @example
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { waited } from '@yaks/visits/funnel-read'
 * let rows = [
 *   { step: 'play_died', device: 'other', seconds: 8, n: 1 },
 *   { step: 'play_ready', device: 'phone', seconds: 30, n: 1 },
 *   { step: 'play_ready', device: 'phone', seconds: 2.5, n: '3' },
 *   { step: 'play_tapped', device: 'phone', seconds: 0, n: 5 },
 * ]
 * assertEquals(waited(rows), [
 *   { step: 'play_tapped', phone: true, n: 5, half: 0, most: 0 },
 *   { step: 'play_ready', phone: true, n: 4, half: 2.5, most: 30 },
 *   { step: 'play_died', phone: false, n: 1, half: 8, most: 8 },
 * ])
 * ```
 */
export let waited = (rows: Record<string, unknown>[]): FunnelWait[] =>
  [...Map.groupBy(rows, (r) => `${r.step} ${r.device}`)].map(([key, all]) => {
    let [step, device] = key.split(' ')
    let took = all.map((r) => ({
      s: Number(r.seconds) || 0,
      n: Number(r.n) || 0,
    })).sort((a, b) => a.s - b.s)
    let n = took.reduce((sum, t) => sum + t.n, 0)
    let by = (share: number) => {
      let past = 0
      return took.find((t) => (past += t.n) >= n * share)?.s ?? 0
    }
    return {
      step,
      phone: device == 'phone',
      n,
      half: by(0.5),
      most: by(0.9),
    }
  }).sort((a, b) =>
    Number(b.phone) - Number(a.phone) || placed(a.step) - placed(b.step)
  )

let split = <S extends string>(
  rows: Record<string, unknown>[],
  steps: readonly S[],
): ({ name: string } & Record<S, number>)[] =>
  [...Map.groupBy(rows, (r) => String(r.key))].map(([name, rows]) => {
    let n = (step: string) => Number(rows.find((r) => r.step == step)?.n) || 0
    return {
      name,
      ...Object.fromEntries(steps.map((s) => [s, n(s)])) as Record<S, number>,
    }
  })

let testCampaign = (r: Record<string, unknown>) => Number(r.test) == 1

/** The funnel from `since`, from the counts as the SQL API answers them: a
 * step nobody took is a zero, not a gap, and a share of one is no share. A
 * step counted more often than the one it follows says no share either. */
export let shaped = (
  since: Date,
  rows: Record<string, unknown>[],
  from: Record<string, unknown>[] = [],
  by: Record<string, unknown>[] = [],
  pressed: Record<string, unknown>[] = [],
  shown: Record<string, unknown>[] = [],
  others: Record<string, unknown>[] = [],
  followed: FunnelFollowed[] = [],
): Funnel => {
  let had = new Map(rows.map((r) => [String(r.step), Number(r.n) || 0]))
  let n = (name: string) => had.get(name) ?? 0
  let count = <T extends { name: string; say: string; of?: string }>(
    all: readonly T[],
    step: (s: T) => string,
  ) =>
    all.map((s) => {
      let of = s.of && all.find((o) => o.name == s.of)
      // The visits kept from before SORTED are nobody's in particular, so no
      // share is taken of the visits since, nor of the requests by them.
      let part = n(UNTOLD) &&
        [step(s), of && step(of)].includes('home_loaded')
      return {
        name: s.name,
        say: s.say,
        n: n(step(s)),
        ...of && !part && n(step(of)) && n(step(s)) <= n(step(of))
          ? { share: n(step(s)) / n(step(of)), of: s.of }
          : {},
      }
    })
  return {
    since: since.toISOString(),
    stages: count<typeof STAGES[number]>(STAGES, (s) => s.step),
    steps: count<typeof STEPS[number]>(STEPS, (s) => s.name)
      .filter((s) => s.name != UNTOLD || s.n),
    apart: others.map((r) => ({
      client: String(r.client),
      step: String(r.step),
      n: Number(r.n) || 0,
    })),
    from: from.map((r) => ({ site: String(r.site), n: Number(r.n) || 0 })),
    buttons: pressed.flatMap((r) => {
      let cta = CTAS.find((c) => c.name == r.button)
      return cta
        ? [{ button: cta.name, say: cta.say, n: Number(r.n) || 0 }]
        : []
    }),
    campaigns: split(by.filter((r) => !testCampaign(r)), PER_CAMPAIGN),
    testCampaigns: split(by.filter(testCampaign), PER_CAMPAIGN),
    variants: split(shown, PER),
    badges: followed,
  }
}

/**
 * Counts by day as the SQL API answers them, a dense run of days for each
 * `key` from the day `from` to the day of `now`; a quiet day is a zero.
 *
 * @example
 * ```ts
 * import { assertEquals } from '@std/assert'
 * import { byDay } from '@yaks/visits/funnel-read'
 * let rows = [
 *   { step: 'home', day: '2026-12-27 00:00:00', n: 2 },
 *   { step: 'home', day: '2026-12-29 00:00:00', n: 5 },
 * ]
 * let now = Date.parse('2026-12-29T08:00:00Z')
 * assertEquals(byDay(rows, 'step', '2026-12-27', now), { home: [2, 0, 5] })
 * ```
 */
export let byDay = (
  rows: Record<string, unknown>[],
  key: string,
  from: string,
  now: number = Date.now(),
): Record<string, number[]> => {
  let first = Date.parse(from)
  let length = Math.floor((now - first) / DAY) + 1
  let out: Record<string, number[]> = {}
  for (let r of rows) {
    let at = Math.round(
      (Date.parse(String(r.day).slice(0, 10)) - first) / DAY,
    )
    if (at < 0 || at >= length) continue
    let days = out[String(r[key])] ??= Array(length).fill(0)
    days[at] += Number(r.n) || 0
  }
  return out
}

/** The funnel over the last `days`, or from a moment to now (`start`), or
 * null where analytics are not switched on, with the badges followed by the
 * space each app is in (`spaceOf`). The admin's page and its tool
 * (./admin-funnel.ts) both read this. */
export let funnel = async (
  env: Counted,
  window: number | Date = 7,
  spaceOf?: SpaceOfApp,
): Promise<Funnel | null> => {
  if (!env.CF_ANALYTICS_TOKEN || !env.CF_ACCOUNT) return null
  let since = start(window)
  let dataset = env.VIEWS_DATASET ?? DATASET
  let read = (q: Parameters<typeof ran>[1]) =>
    elapsed('analytics_wait', () => ran(env, q))
  // The period before, as long as this one, and the days of both; at least a
  // week of days, so a day's window is drawn against something.
  let now = Date.now()
  let period = now - since.getTime()
  let earlier = new Date(since.getTime() - period)
  let counted = earlier.getTime() >= Date.parse(BEGAN)
  let drawn = start(new Date(Math.min(earlier.getTime(), now - 7 * DAY)), now)
  let [
    rows,
    from,
    by,
    pressed,
    shown,
    others,
    followed,
    ends,
    days,
    byCampaign,
    was,
  ] = await Promise.all([
    ...[counts, sources, campaigns, buttons, variants, apart, badges, waits]
      .map((
        q,
      ) => read(q(since, dataset))),
    read(daily(drawn, dataset)),
    read(campaignDaily(drawn, dataset)),
    counted ? read(between(earlier, since, dataset)) : undefined,
  ])
  let first = drawn.toISOString().slice(0, 10)
  return {
    ...shaped(
      since,
      rows!,
      from,
      by,
      pressed,
      shown,
      others,
      await bySpace(followed!, spaceOf),
    ),
    waits: waited(ends!),
    ...was
      ? {
        before: {
          since: earlier.toISOString(),
          steps: Object.fromEntries(
            was.map((r) => [String(r.step), Number(r.n) || 0]),
          ),
        },
      }
      : {},
    daily: { from: first, steps: byDay(days!, 'step', first, now) },
    campaignDaily: byDay(byCampaign!, 'key', first, now),
  }
}
