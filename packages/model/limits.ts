// A provider's plan limits: how much of a subscription's window is used. Who
// hears a provider say so (a model's reply, a CLI's log, a status line) says
// it as a `Limit`, and whoever records it keeps the latest as a `rate_limit`
// row and timestamped observations as `rate_reading` rows.

import type { Bundle, Comp, Eid } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'

/** A provider's plan limit, as the provider reported it (`rate_limit`). */
export type Limit = {
  /** the provider whose plan it is, by name: `claude`, `codex` */
  provider: string
  /** the account whose plan it is, where the one reporting knows it */
  account?: Eid
  /** what it meters where that is not the whole plan: `model`, the requests
   * of the one model the reading came back from (Claude's cap on Fable) */
  per?: 'model'
  /** the model a limit `per` model meters, as whoever knows which model the
   * request asked says it ({@link metering}) */
  model?: Eid
  /** the limit's window in minutes */
  window: number
  /** percent of the window's limit used */
  used: number
  /** whether the account allows paid usage past its plan's limit */
  overage?: boolean
  resets?: string
}

/** Whether a Codex credit report allows usage beyond the subscription. Both
 * fields must explicitly deny credit use to establish that it is unavailable. */
export let creditOverage = (
  hasCredits: unknown,
  unlimited: unknown,
): boolean | undefined =>
  hasCredits === true || unlimited === true
    ? true
    : hasCredits === false && unlimited === false
    ? false
    : undefined

/** The latest row of an account's window, independent of the provider that
 * read it. If no account is known, the window is named by the provider.
 * A limit on one model's requests also names the model. */
export let limitEid = (
  provider: Eid,
  window: number,
  account?: Eid,
  model?: Eid,
): Eid =>
  identityEid('rate_limit', [
    account ?? provider,
    String(window),
    ...model ? [model] : [],
  ])

/**
 * Readings as those of a request that asked `model`: a limit `per` model
 * meters that one.
 *
 * ```ts
 * import { metering } from './limits.ts'
 * import { equal } from '@yaks/testing'
 *
 * let week = { provider: 'claude', window: 10080, used: 43 }
 * let cap = { ...week, used: 6, per: 'model' as const }
 * equal(metering([week, cap], 'fable'), [week, { ...cap, model: 'fable' }])
 * equal(metering([week, cap]), [week, cap])
 * ```
 */
export let metering = (limits: Limit[], model?: Eid): Limit[] =>
  limits.map((l) => l.per == 'model' && model ? { ...l, model } : l)

// The codes a provider answers its own account running dry with: the Codex
// backend's plan window, the API's billing quota, an OpenAI project's spend
// limit and its hard billing limit, and an account out of credit
// (@yaks/anthropic `credit`).
let DRY = new Set([
  'usage_limit_reached',
  'insufficient_quota',
  'project_spend_limit_exceeded',
  'billing_hard_limit_reached',
  'credit',
])

/**
 * Whether a failed request says the provider's own account has nothing left
 * to spend: a code a provider answers that with, or a plan window it read
 * full that has not reset by `now`. A provider merely busy is not dry, nor is
 * a caller's own ceiling (`limit`, {@link spent}).
 *
 * ```ts
 * import { dry } from './limits.ts'
 * import { equal } from '@yaks/testing'
 *
 * let now = Date.parse('2026-11-23T12:00:00Z')
 * let full = { provider: 'claude', window: 300, used: 100, resets: '2026-11-23T14:00:00Z' }
 * equal(dry({ code: 'busy', limits: [full] }, now), true)
 * equal(dry({ code: 'busy', limits: [{ ...full, resets: '2026-11-23T11:00:00Z' }] }, now), false)
 * equal(dry({ code: 'project_spend_limit_exceeded' }, now), true)
 * equal(dry({ code: 'credit' }, now), true)
 * equal(dry({ code: 'limit' }, now), false)
 * equal(dry({ code: 'busy' }, now), false)
 * ```
 */
export let dry = (
  e: { code?: string; limits?: Limit[] },
  now: number = Date.now(),
): boolean => DRY.has(e.code ?? '') || !!exhausted(e.limits ?? [], now)

/**
 * The first reading of a window used up that has not reset by `now`: past
 * it, a plan that allows overage spends paid credits on every request, so
 * nothing more is asked of it until it resets.
 *
 * ```ts
 * import { exhausted } from './limits.ts'
 * import { equal } from '@yaks/testing'
 *
 * let now = Date.parse('2026-12-16T18:30:00Z')
 * let week = { window: 10080, used: 100, resets: '2026-12-22T16:21:27Z' }
 * equal(exhausted([{ ...week, used: 99 }, week], now), week)
 * equal(exhausted([{ ...week, resets: '2026-12-16T18:00:00Z' }], now), undefined)
 * equal(exhausted([{ ...week, used: 99 }], now), undefined)
 * ```
 */
export let exhausted = <T extends Pick<Limit, 'used' | 'resets'>>(
  limits: readonly T[],
  now: number = Date.now(),
): T | undefined =>
  limits.find((l) =>
    l.used >= 100 && !(l.resets && Date.parse(l.resets) <= now)
  )

/**
 * Whether a failed request says the plan it spends is used up: the
 * provider's account {@link dry}, or the ceiling @yaks/openai's native door
 * holds it to (`limit`).
 *
 * ```ts
 * import { spent } from './limits.ts'
 * import { equal } from '@yaks/testing'
 *
 * equal(spent({ code: 'usage_limit_reached' }), true)
 * equal(spent({ code: 'limit' }), true)
 * equal(spent({ code: 'busy' }), false)
 * ```
 */
export let spent = (
  e: { code?: string; limits?: Limit[] },
  now: number = Date.now(),
): boolean => e.code == 'limit' || dry(e, now)

/** The row of an account a CLI keeps on this machine (`account`), named by
 * its directory. */
export let accountEid = (home: string): Eid => identityEid('account', [home])

/** Where each CLI on this machine keeps the account it signs in with, and
 * its transcripts: the variable that names the directory, and the one it
 * keeps under the home directory without it. Antigravity's CLI reads no such
 * variable. `token` is the variable a long-lived sign-in is given in, which
 * the CLI uses over the directory's own. */
export let ACCOUNTS = {
  claude: {
    env: 'CLAUDE_CONFIG_DIR',
    dir: '.claude',
    token: 'CLAUDE_CODE_OAUTH_TOKEN',
  },
  codex: { env: 'CODEX_HOME', dir: '.codex', token: undefined },
  grok: { env: 'GROK_HOME', dir: '.grok', token: undefined },
  antigravity: {
    env: undefined,
    dir: '.gemini/antigravity-cli',
    token: undefined,
  },
} as const

/** A CLI that keeps an account on this machine (`ACCOUNTS`). */
export type Runner = keyof typeof ACCOUNTS

/** The directory of the account a CLI signs in with in an environment: the
 * one its variable names (`CLAUDE_CONFIG_DIR`, `CODEX_HOME`, `GROK_HOME`),
 * else its own under the home directory (`~/.claude`, `~/.codex`, ...). */
export let accountHome = (
  runner: Runner,
  env: (name: string) => string | undefined,
): string | undefined => {
  let { env: name, dir } = ACCOUNTS[runner]
  let at = env('HOME')
  return (name && env(name)) || (at && `${at}/${dir}`) || undefined
}

/**
 * An environment that signs a CLI in with the account in `home`, the
 * inverse of {@link accountHome}: the variable names it, except for the
 * account the CLI keeps by default, which it is run without. Claude Code
 * keeps its default account's config beside `~/.claude`, in `~/.claude.json`,
 * and reads `$CLAUDE_CONFIG_DIR/.claude.json` once the variable is set.
 *
 * The account's long-lived `token` signs it in where it has one. A token the
 * environment already held is always taken out, since it would sign in
 * whichever account it is of. With no `home`, the environment's own account
 * stays.
 *
 * ```ts
 * import { signingIn } from './limits.ts'
 * import { equal } from '@yaks/testing'
 *
 * let env = { HOME: '/u', CLAUDE_CONFIG_DIR: '/u/.claude-work' }
 * equal(signingIn('claude', '/u/.claude-teams', env).CLAUDE_CONFIG_DIR, '/u/.claude-teams')
 * equal(signingIn('claude', '/u/.claude', env), { HOME: '/u' })
 * equal(signingIn('codex', '/u/.codex-2', { HOME: '/u' }).CODEX_HOME, '/u/.codex-2')
 *
 * let held = { HOME: '/u', CLAUDE_CODE_OAUTH_TOKEN: 'other' }
 * equal(signingIn('claude', '/u/.claude', held), { HOME: '/u' })
 * equal(signingIn('claude', '/u/.claude', held, 'own').CLAUDE_CODE_OAUTH_TOKEN, 'own')
 * ```
 */
export let signingIn = (
  runner: Runner,
  home: string | undefined,
  env: Record<string, string>,
  token?: string,
): Record<string, string> => {
  let { env: name, dir, token: held } = ACCOUNTS[runner]
  let out = { ...env }
  if (held) {
    delete out[held]
    if (token) out[held] = token
  }
  if (name && home) {
    delete out[name]
    if (home != `${env.HOME}/${dir}`) out[name] = home
  }
  return out
}

/**
 * Readings as rows: each one's `rate_limit`, read at `at`, and its provider's
 * row. A limit on one model's requests is kept where the model is known, and
 * otherwise says nothing of any plan.
 *
 * ```ts
 * import { limitEid, limitRows } from './limits.ts'
 * import { identityEid } from '@yaks/graph/identity'
 * import { equal } from '@yaks/testing'
 *
 * let codex = identityEid('provider', ['codex'])
 * let week = { provider: 'codex', window: 10080, used: 9 }
 * equal(limitRows([week], '2026-11-11T00:00:00.000Z'), [
 *   { entity: { eid: codex }, provider: { name: 'codex' } },
 *   {
 *     entity: { eid: limitEid(codex, 10080) },
 *     rate_limit: { provider: codex, window: 10080, used: 9, resets: null, at: '2026-11-11T00:00:00.000Z' },
 *   },
 * ])
 * let [, cap] = limitRows([{ ...week, per: 'model', model: 'm' }])
 * equal(cap, {
 *   entity: { eid: limitEid(codex, 10080, undefined, 'm') },
 *   rate_limit: { provider: codex, window: 10080, model: 'm', used: 9, resets: null, at: null },
 * })
 * equal(limitRows([{ ...week, per: 'model' }]), [])
 * ```
 */
export let limitRows = (read: Limit[], at?: string): Bundle[] => {
  let provider = (name: string) => identityEid('provider', [name])
  let limits = read.filter((l) => !l.per || l.model)
  return [
    ...[...new Set(limits.map((l) => l.provider))].map((name) => ({
      entity: { eid: provider(name) },
      provider: { name },
    })),
    ...limits.map((l) => ({
      entity: {
        eid: limitEid(provider(l.provider), l.window, l.account, l.model),
      },
      rate_limit: {
        provider: provider(l.provider),
        window: l.window,
        ...l.account ? { account: l.account } : {},
        ...l.model ? { model: l.model } : {},
        used: l.used,
        ...l.overage == null
          ? {}
          : { overage: l.overage, overage_at: at ?? null },
        resets: l.resets ?? null,
        at: at ?? null,
      },
    })),
  ]
}

/** The timestamped observations in a batch of `rate_limit` readings. The
 * same observation can be imported again without adding another point.
 * Different values at the same instant are distinct observations. */
export let rateReadings = (rows: Bundle[]): Bundle[] =>
  rows.flatMap((b) => {
    let r = b.rate_limit as Comp | undefined
    if (!r || typeof r.used != 'number' || !Number.isFinite(r.used)) return []
    let time = typeof r.at == 'string' ? Date.parse(r.at) : NaN
    if (!Number.isFinite(time)) return []
    let limit = b.entity.eid
    let at = new Date(time).toISOString()
    let used = r.used
    let resets = typeof r.resets == 'string' ? r.resets : undefined
    return [{
      entity: {
        eid: identityEid('rate_reading', [
          limit,
          at,
          String(used),
          resets ?? '',
        ]),
      },
      rate_reading: { limit, at, used, ...resets ? { resets } : {} },
    }]
  })

const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ')

// The milliseconds a time zone is ahead of UTC at `at`.
let offset = (zone: string, at: number): number => {
  let parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    }).formatToParts(at).map((p) => [p.type, Number(p.value)]),
  )
  let wall = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  )
  return wall - Math.floor(at / 1000) * 1000
}

/**
 * When a provider's limit message says its window resets, as Claude says it
 * ("You've hit your 5-hour limit · resets 10pm (America/Detroit)", "resets
 * Dec 12, 5pm"): the next such moment after `now`, in the zone it names, else
 * UTC. Nothing where the text says no reset.
 *
 * ```ts
 * import { resetSaid } from './limits.ts'
 * import { equal } from '@yaks/testing'
 *
 * let now = Date.parse('2026-12-09T20:00:00Z') // 3pm in Detroit
 * equal(resetSaid("You've hit your 5-hour limit · resets 10pm (America/Detroit)", now), '2026-12-10T03:00:00.000Z')
 * equal(resetSaid('resets 3:50pm (America/Detroit)', now), '2026-12-09T20:50:00.000Z')
 * equal(resetSaid('resets 2:30pm (America/Detroit)', now), '2026-12-10T19:30:00.000Z')
 * equal(resetSaid('resets Dec 12, 5pm (America/Detroit)', now), '2026-12-12T22:00:00.000Z')
 * equal(resetSaid('resets 12am', now), '2026-12-10T00:00:00.000Z')
 * equal(resetSaid("You've reached your Fable limit.", now), undefined)
 * ```
 */
export let resetSaid = (text: string, now: number): string | undefined => {
  let m = text.match(
    /resets\s+(?:([a-z]{3})[a-z]*\s+(\d{1,2}),?\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)(?:\s*\(([^)]+)\))?/i,
  )
  if (!m) return undefined
  let [, month, day, h, min, half, zone = 'UTC'] = m
  let hour = Number(h) % 12 + (half.toLowerCase() == 'pm' ? 12 : 0)
  let shift: number
  try {
    shift = offset(zone, now)
  } catch {
    return undefined
  }
  let wall = new Date(now + shift)
  let at = (y: number, mo: number, d: number) => {
    let guess = Date.UTC(y, mo, d, hour, Number(min ?? 0)) - shift
    // Across a change of offset, the zone's own offset at that moment.
    return guess + shift - offset(zone, guess)
  }
  let y = wall.getUTCFullYear()
  if (month) {
    let mo = MONTHS.indexOf(month.toLowerCase())
    if (mo < 0) return undefined
    let t = at(y, mo, Number(day))
    if (t <= now) t = at(y + 1, mo, Number(day))
    return new Date(t).toISOString()
  }
  let t = at(y, wall.getUTCMonth(), wall.getUTCDate())
  if (t <= now) t = at(y, wall.getUTCMonth(), wall.getUTCDate() + 1)
  return new Date(t).toISOString()
}
