import { env } from '@yaks/process/env'
import * as io from '@yaks/file/io'
/**
 * The Claude plan's limits, as `rate_limit` rows (@yaks/model). Claude Code
 * hands its status line the account's limits, and claude-status keeps the
 * last reading in a cache file per project (`usage.<label>` in
 * `~/.cache/claude-usage`): `SEVEN_DAY_PCT`, `SEVEN_DAY_RESET`,
 * `FIVE_HOUR_PCT`, `FIVE_HOUR_RESET` and `UPDATED_AT`, times in epoch
 * seconds. The limits are the account's, so each account's newest file is its
 * reading: of the account a `CLAUDE_CONFIG_DIR` line in it names, else of the
 * one `yak serve`'s environment signs in with. Only an interactive session has a
 * status line: a `claude -p` run reports its limits in its stream, read with
 * the run (@yaks/session's `claude` reader), and the newer of the two
 * readings is the one kept. Both windows cached by claude-plan-usage
 * (`plan` or `plan.<account>`) are read the same way. Codex's arrive with its sessions, each account's
 * in its own (@yaks/session's importer). A native session's requests carry
 * theirs on each reply (@yaks/model `Reply.limits`), kept as it is recorded.
 *
 * None of those reads anything while nothing runs, so a window that resets
 * while an account sits full would go unseen. {@link meter} asks each
 * account's provider for its meters directly, as its own CLI's usage page
 * does, with the sign-in that CLI keeps: the providers are data
 * ({@link METERS}).
 *
 * @module
 */
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import {
  accountEid,
  creditOverage,
  type Limit,
  limitEid,
  limitRows,
  rateReadings,
} from '@yaks/model'
import { home } from './files.ts'
import { accountHome } from '@yaks/model'
import {
  asking,
  type Heard,
  reached,
  READ,
  refusedBy,
} from '@yaks/model/asking'
import { line } from '@yaks/query'

let iso = (s?: string) =>
  s && Number(s) ? new Date(Number(s) * 1000).toISOString() : undefined

/**
 * A cache file's reading, as rows: of the account it names, else of the
 * account in `dir`.
 *
 * ```ts
 * import { limits } from './usage.ts'
 * import { accountEid } from '@yaks/model'
 * import { identityEid } from '@yaks/graph/identity'
 * import { equal } from '@yaks/testing'
 *
 * let [, , week] = limits('SEVEN_DAY_PCT=25\nSEVEN_DAY_RESET=1793098800\nUPDATED_AT=1792531227\n', '/u/.claude')
 * equal(week.rate_limit, {
 *   provider: identityEid('provider', ['claude']),
 *   account: accountEid('/u/.claude'),
 *   window: 10080,
 *   used: 25,
 *   resets: '2026-10-27T11:00:00.000Z',
 *   at: '2026-10-20T21:20:27.000Z',
 * })
 * ```
 */
export let limits = (text: string, dir?: string, fable?: Eid): Bundle[] => {
  let v = Object.fromEntries(
    text.split('\n').map((l) => l.split('=')).filter((p) => p.length == 2),
  ) as Record<string, string>
  let provider: Eid = identityEid('provider', ['claude'])
  let of = v.CLAUDE_CONFIG_DIR || dir
  let account = of ? accountEid(of) : undefined
  let at = iso(v.UPDATED_AT)
  let overage = !v.CLAUDE_CONFIG_DIR
    ? undefined
    : v.OVERAGE_ENABLED === 'true'
    ? true
    : v.OVERAGE_ENABLED === 'false'
    ? false
    : undefined
  let reading = (
    window: number,
    used?: string,
    resets?: string,
    about: Pick<Limit, 'model' | 'overage'> = {},
  ): Limit[] =>
    used == null || used === '' ? [] : [{
      provider: 'claude',
      account,
      window,
      used: Number(used),
      resets: iso(resets),
      ...about,
    }]
  let [plan, ...windows] = limitRows([
    ...reading(10080, v.SEVEN_DAY_PCT, v.SEVEN_DAY_RESET, { overage }),
    ...reading(300, v.FIVE_HOUR_PCT, v.FIVE_HOUR_RESET),
    ...v.CLAUDE_CONFIG_DIR && fable
      ? reading(10080, v.FABLE_PCT, v.FABLE_RESET, { model: fable })
      : [],
  ], at)
  return plan
    ? [
      plan,
      ...account
        ? [{ entity: { eid: account }, account: { home: of, provider } }]
        : [],
      ...windows,
    ]
    : []
}

/** Where claude-status keeps its readings. */
export let usageDir = (): string | undefined => {
  return env.get('CLAUDE_USAGE_DIR') ??
    (env.get('HOME') ? `${env.get('HOME')}/.cache/claude-usage` : undefined)
}

// The newest reading of each account in a directory, or none.
let statusLines = (dir: string): string[] => {
  let best = new Map<string, [number, string]>()
  try {
    for (let f of io.readDirSync(dir)) {
      if (!f.isFile || !f.name.startsWith('usage.')) continue
      let path = `${dir}/${f.name}`
      let at = io.statSync(path).mtime?.getTime() ?? 0
      let text = io.readTextFileSync(path)
      let of = text.match(/^CLAUDE_CONFIG_DIR=(.*)$/m)?.[1] ?? ''
      if (at > (best.get(of)?.[0] ?? -1)) best.set(of, [at, text])
    }
  } catch {
    return [] // no cache: Claude Code has no status line here
  }
  return [...best.values()].map(([, text]) => text)
}

// claude-plan-usage names the default account's cache 'plan' and every other
// account's cache by its directory name.
let plans = (dir: string, accounts: Bundle[], fable?: Eid): Bundle[] => {
  let standard = accountHome(
    'claude',
    (key) => key == 'HOME' ? env.get(key) : undefined,
  )
  let names = new Map<string, Set<string>>()
  for (let row of accounts) {
    let of = String((row.account as { home: string }).home)
    let name = of == standard
      ? 'plan'
      : `plan.${of.split('/').at(-1)?.replace(/^\./, '')}`
    let homes = names.get(name) ?? new Set<string>()
    homes.add(of)
    names.set(name, homes)
  }
  return [...names].flatMap(([name, homes]) => {
    // Two homes with one basename share a cache filename; its owner is unknown.
    if (homes.size != 1) return []
    try {
      let [home] = homes
      let account = accountEid(home)
      return limits(io.readTextFileSync(`${dir}/${name}`), home, fable)
        .filter((b) => limitOf(b).account == account)
    } catch (error) {
      if (error instanceof io.errors.NotFound) return []
      throw error
    }
  })
}

let limitOf = (b?: Bundle): Comp => b?.rate_limit as Comp | undefined ?? {}

// Status lines measure usage without reading the overage setting. Keep each
// observation on its own clock when either source publishes a newer reading.
let patch = (before: Comp, next: Comp, ties = false): Comp => {
  let { overage, overage_at, ...usage } = next
  let newer = (key: string) => {
    let order = String(next[key] ?? '').localeCompare(String(before[key] ?? ''))
    return order > 0 || ties && order == 0
  }
  return {
    ...newer('at') ? usage : {},
    ...typeof overage == 'boolean' && newer('overage_at')
      ? { overage, overage_at }
      : {},
  }
}

// Read cache sources separately so each observation can be kept before the
// newest readings are combined for the router.
let sources = async (
  g: Graph,
  dir: string | undefined = usageDir(),
): Promise<Bundle[]> => {
  if (!dir) return []
  let claude = identityEid('provider', ['claude'])
  let [accounts, [offer]] = await Promise.all([
    g.read(line`.account.provider=${claude} .fields=account.home`),
    g.vocab.comp('serves') && g.vocab.comp('edge') && g.vocab.comp('created')
      ? g.read(
        line`.serves .edge.from=${claude} .serves.name~=claude-fable-
        .edge.to.model.offered!=false .fields=edge.to .order=-created.at .limit=1`,
      )
      : [],
  ])
  let fable = (offer?.edge as { to: Eid } | undefined)?.to
  let status = statusLines(dir).flatMap((text) => limits(text, home('claude')))
  return [
    ...status,
    ...plans(dir, [...accounts, ...status.filter((b) => b.account)], fable),
  ]
}

// A plan cache wins a tie with a status line.
let latestOf = (rows: Bundle[]): Bundle[] => {
  let latest = new Map<string, Bundle>()
  for (let b of rows) {
    let before = limitOf(latest.get(b.entity.eid))
    latest.set(
      b.entity.eid,
      b.rate_limit
        ? {
          ...b,
          rate_limit: { ...before, ...patch(before, limitOf(b), true) },
        }
        : b,
    )
  }
  return [...latest.values()]
}

/** The newest local Claude meters, including both windows in each plan cache. */
export let cached = async (
  g: Graph,
  dir: string | undefined = usageDir(),
): Promise<Bundle[]> => latestOf(await sources(g, dir))

/** Keep each observed reading and update the account's latest reading. */
export let read = async (
  g: Graph,
  dir: string | undefined = usageDir(),
): Promise<void> => {
  let rows = await sources(g, dir)
  await keep(g, latestOf(rows), rateReadings(rows))
}

// Advance the latest rows without losing an older observation. Cached files
// keep their original timestamp and are often read again before they change.
let keep = async (
  g: Graph,
  rows: Bundle[],
  history = rateReadings(rows),
): Promise<void> => {
  let readings = rows.filter((b) => b.rate_limit)
  if (!readings.length) return
  let kept = new Map(
    (await g.get([
      ...new Set([...readings, ...history].map((b) => b.entity.eid)),
    ], ['rate_limit', 'rate_reading']))
      .filter((r) => r).map((r) => [r!.entity.eid, r!]),
  )
  let newer = readings.flatMap((b) => {
    let rate_limit = patch(limitOf(kept.get(b.entity.eid)), limitOf(b))
    return Object.keys(rate_limit).length ? [{ ...b, rate_limit }] : []
  })
  let unseen = history.filter((b) => !kept.get(b.entity.eid)?.rate_reading)
  if (newer.length || unseen.length) {
    await g.apply([...rows.filter((b) => !b.rate_limit), ...newer, ...unseen], {
      trusted: true,
    })
  }
}

/** How one provider's plan meters are read without a session: where its CLI
 * asks, the sign-in file it keeps in the account's home, the headers that
 * sign-in gives (none when it has expired), and what the answer says. */
export type Meter = {
  url: string
  creds: string
  headers: (creds: Comp, now: number) => Record<string, string> | undefined
  limits: (body: Comp, fable?: Eid) => Limit[]
  /** where the CLI's sign-in has expired, how a long-lived token
   * (`account.token`) reads the meters instead: a request, and what its
   * reply's headers say */
  probe?: {
    request: (token: string) => [string, RequestInit]
    limits: (headers: Headers) => Limit[]
  }
}

let obj = (v: unknown): Comp => v && typeof v == 'object' ? v as Comp : {}
let num = (v: unknown) => typeof v == 'number' ? v : undefined
let when = (v: unknown) =>
  typeof v == 'string' && v
    ? new Date(v).toISOString()
    : typeof v == 'number'
    ? new Date(v * 1000).toISOString()
    : undefined

/**
 * Claude's usage endpoint, behind Claude Code's /usage: the week, the five
 * hours, and a weekly row for each model with a cap of its own (Fable).
 *
 * ```ts
 * import { claudeMeters } from './usage.ts'
 * import { equal } from '@yaks/testing'
 *
 * equal(claudeMeters({
 *   seven_day: { utilization: 69, resets_at: '2026-12-24T05:00:00Z' },
 *   five_hour: { utilization: 5, resets_at: null },
 *   limits: [{ kind: 'weekly_scoped', percent: 2, resets_at: '2026-12-24T05:00:00Z', scope: { model: { display_name: 'Fable' } } }],
 *   extra_usage: { is_enabled: false },
 * }, 'f'), [
 *   { provider: 'claude', window: 10080, used: 69, resets: '2026-12-24T05:00:00.000Z', overage: false },
 *   { provider: 'claude', window: 300, used: 5 },
 *   { provider: 'claude', window: 10080, used: 2, resets: '2026-12-24T05:00:00.000Z', model: 'f' },
 * ])
 * ```
 */
export let claudeMeters = (b: Comp, fable?: Eid): Limit[] => {
  let overage = obj(b.extra_usage).is_enabled
  let at = (w: unknown, window: number, about: Partial<Limit> = {}) => {
    let used = num(obj(w).utilization ?? obj(w).percent)
    let resets = when(obj(w).resets_at)
    return used == null ? [] : [{
      provider: 'claude',
      window,
      used,
      ...resets ? { resets } : {},
      ...about,
    }]
  }
  let capped = (Array.isArray(b.limits) ? b.limits : []).map(obj).find((l) =>
    l.kind == 'weekly_scoped' &&
    String(obj(obj(l.scope).model).display_name ?? '').toLowerCase() == 'fable'
  )
  return [
    ...at(b.seven_day, 10080, typeof overage == 'boolean' ? { overage } : {}),
    ...at(b.five_hour, 300),
    ...fable && capped ? at(capped, 10080, { model: fable }) : [],
  ]
}

/**
 * Codex's usage endpoint, behind its /status: a primary window and perhaps a
 * secondary one, and whether credits would pay past them.
 *
 * ```ts
 * import { codexMeters } from './usage.ts'
 * import { equal } from '@yaks/testing'
 *
 * equal(codexMeters({
 *   rate_limit: { primary_window: { used_percent: 1, limit_window_seconds: 604800, reset_at: 1798324783 }, secondary_window: null },
 *   credits: { has_credits: true, unlimited: false },
 * }), [{ provider: 'codex', window: 10080, used: 1, resets: '2026-12-26T22:39:43.000Z', overage: true }])
 * ```
 */
export let codexMeters = (b: Comp): Limit[] => {
  let r = obj(b.rate_limit)
  let credits = obj(b.credits)
  let overage = creditOverage(credits.has_credits, credits.unlimited)
  return [r.primary_window, r.secondary_window].map(obj).flatMap((w) => {
    let used = num(w.used_percent), seconds = num(w.limit_window_seconds)
    let resets = when(w.reset_at)
    return used == null || !seconds ? [] : [{
      provider: 'codex',
      window: seconds / 60,
      used,
      ...resets ? { resets } : {},
      ...overage == null ? {} : { overage },
    }]
  })
}

/**
 * Claude's meters as a reply's headers carry them: utilization as a fraction
 * of each window, and whether usage past the plan is allowed.
 *
 * ```ts
 * import { claudeHeaders } from './usage.ts'
 * import { equal } from '@yaks/testing'
 *
 * equal(claudeHeaders(new Headers({
 *   'anthropic-ratelimit-unified-7d-utilization': '0.69',
 *   'anthropic-ratelimit-unified-7d-reset': '1798088400',
 *   'anthropic-ratelimit-unified-5h-utilization': '0.08',
 *   'anthropic-ratelimit-unified-overage-status': 'rejected',
 * })), [
 *   { provider: 'claude', window: 10080, used: 69, resets: '2026-12-24T05:00:00.000Z', overage: false },
 *   { provider: 'claude', window: 300, used: 8 },
 * ])
 * ```
 */
export let claudeHeaders = (h: Headers): Limit[] => {
  let overage = h.get('anthropic-ratelimit-unified-overage-status')
  let at = (key: string, window: number, about: Partial<Limit> = {}) => {
    let used = h.get(`anthropic-ratelimit-unified-${key}-utilization`)
    let resets = Number(h.get(`anthropic-ratelimit-unified-${key}-reset`))
    return used == null ? [] : [{
      provider: 'claude',
      window,
      used: Math.round(Number(used) * 1000) / 10,
      ...resets ? { resets: new Date(resets * 1000).toISOString() } : {},
      ...about,
    }]
  }
  return [
    ...at('7d', 10080, overage ? { overage: overage == 'allowed' } : {}),
    ...at('5h', 300),
  ]
}

/** Each provider whose meters can be read without a session, by name. */
export let METERS: Record<string, Meter> = {
  claude: {
    url: 'https://api.anthropic.com/api/oauth/usage',
    creds: '.credentials.json',
    headers: (c, now) => {
      let o = obj(c.claudeAiOauth)
      return typeof o.accessToken == 'string' &&
          Number(o.expiresAt ?? 0) > now
        ? {
          authorization: `Bearer ${o.accessToken}`,
          'anthropic-beta': 'oauth-2025-04-20',
        }
        : undefined
    },
    limits: claudeMeters,
    // A setup-token may not read the usage endpoint (it lacks
    // `user:profile`), but every reply carries the meters: one token of the
    // smallest model asks for them.
    probe: {
      request: (token) => ['https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${token}`,
          'anthropic-beta': 'oauth-2025-04-20',
          'anthropic-version': '2023-06-01',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          model: 'claude-haiku-5-5',
          max_tokens: 1,
          system: "You are Claude Code, Anthropic's official CLI for Claude.",
          messages: [{ role: 'user', content: '.' }],
        }),
      }],
      limits: claudeHeaders,
    },
  },
  codex: {
    url: 'https://chatgpt.com/backend-api/wham/usage',
    creds: 'auth.json',
    headers: (c) => {
      let t = obj(c.tokens)
      return typeof t.access_token == 'string'
        ? {
          authorization: `Bearer ${t.access_token}`,
          ...typeof t.account_id == 'string'
            ? { 'chatgpt-account-id': t.account_id }
            : {},
        }
        : undefined
    },
    limits: (b) => codexMeters(b),
  },
}

/**
 * Ask each account's provider for its meters and keep what is newer. The
 * sign-in its CLI keeps reads them where it has not expired; else the
 * long-lived token its row names (`account.token`, revealed by `token`)
 * asks with a request, except while the last reading says the week is used
 * up, has not reset and may be paid past, so no request can be paid for.
 * An account that could not be read keeps its last reading, and why is a
 * failure: an expired sign-in with no token to ask with, or an answer with no
 * meters. Failures are returned, not thrown, so one account never stops
 * another's. An account signed in nowhere is not asked and is no failure.
 */
export let meter = async (
  g: Graph,
  get: typeof fetch = fetch,
  now: number = Date.now(),
  meters: Record<string, Meter> = METERS,
  token: (connection: Eid) => Promise<string | undefined> = () =>
    Promise.resolve(undefined),
  heard?: Heard,
): Promise<{ account: string; error: unknown }[]> => {
  let named = new Map(
    Object.keys(meters).map((name) => [identityEid('provider', [name]), name]),
  )
  let claude = identityEid('provider', ['claude'])
  let [accounts, [offer]] = await Promise.all([
    g.read('.account .fields=account'),
    g.vocab.comp('serves') && g.vocab.comp('edge') && g.vocab.comp('created')
      ? g.read(
        line`.serves .edge.from=${claude} .serves.name~=claude-fable-
        .edge.to.model.offered!=false .fields=edge.to .order=-created.at .limit=1`,
      )
      : [],
  ])
  let fable = (offer?.edge as { to: Eid } | undefined)?.to
  let failed: { account: string; error: unknown }[] = []
  let read = await Promise.all(accounts.map(async (row) => {
    let { home: of, provider, token: held } = row.account as {
      home: string
      provider: Eid
      token?: Eid
    }
    let m = meters[named.get(provider) ?? '']
    if (!m) return []
    let account = accountEid(of)
    // A 429 is an answer here: it carries the meters it refuses by.
    let ask = <T>(
      url: string,
      init: RequestInit,
      read: (res: Response) => Promise<T>,
    ) =>
      asking(
        {
          service: named.get(provider)!,
          name: init.method ? 'plan limits probe' : 'plan limits',
          ...init.method ? {} : READ,
          attemptTimeout: 10_000,
        },
        async (signal) => {
          let res = await reached(get, url, { ...init, signal }, url)
          if (res.ok || res.status == 429) {
            return { status: res.status, said: await read(res) }
          }
          await res.body?.cancel()
          throw refusedBy(res.status, `${url} answered ${res.status}`)
        },
        heard,
      )
    let answered = (limits: Limit[], url: string, status: number) => {
      if (!limits.length) {
        throw new Error(`${url} answered ${status} with no meters`)
      }
      return limits.map((l) => ({ ...l, account }))
    }
    try {
      let creds: Comp | undefined
      try {
        creds = JSON.parse(io.readTextFileSync(`${of}/${m.creds}`))
      } catch (error) {
        if (!(error instanceof io.errors.NotFound)) throw error
      }
      let headers = creds && m.headers(creds, now)
      if (headers) {
        let { said, status } = await ask(
          m.url,
          { headers },
          (r) => r.json() as Promise<Comp>,
        )
        return answered(m.limits(said, fable), m.url, status)
      }
      let secret = m.probe && held ? await token(held) : undefined
      if (!m.probe || !secret) {
        if (!creds) return []
        throw new Error(
          `the sign-in in ${m.creds} has expired and no long-lived token reads its meters`,
        )
      }
      if (await full(g, provider, account, now)) return []
      let [url, init] = m.probe.request(secret)
      let { said, status } = await ask(url, init, async (r) => {
        await r.body?.cancel()
        return r.headers
      })
      return answered(m.probe.limits(said), url, status)
    } catch (error) {
      failed.push({ account: of, error })
      return []
    }
  }))
  await keep(g, limitRows(read.flat(), new Date(now).toISOString()))
  return failed
}

// Whether an account's last weekly reading says its week is used up and has
// not reset, and does not say usage past it is refused, so a request might
// be paid for.
let full = async (g: Graph, provider: Eid, account: Eid, now: number) => {
  let [row] = await g.get([limitEid(provider, 10080, account)], ['rate_limit'])
  let r = limitOf(row)
  return Number(r.used) >= 100 && Date.parse(String(r.resets)) > now &&
    r.overage !== false
}
