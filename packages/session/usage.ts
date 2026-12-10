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
 * readings is the one kept. Both windows cached by claude-budget
 * (`plan` or `plan.<account>`) are read the same way. Codex's arrive with its sessions, each account's
 * in its own (@yaks/session's importer). A native session's requests carry
 * theirs on each reply (@yaks/model `Reply.limits`), kept as it is recorded.
 *
 * @module
 */
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { accountEid, type Limit, limitRows } from '@yaks/model'
import { home } from './files.ts'
import { accountHome } from '@yaks/model'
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
        .filter((b) => meter(b).account == account)
    } catch (error) {
      if (error instanceof io.errors.NotFound) return []
      throw error
    }
  })
}

let meter = (b?: Bundle): Comp => b?.rate_limit as Comp | undefined ?? {}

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

/** Read the newest local Claude meters, including both windows in each plan
 * cache. A plan cache wins a tie with a status line. */
export let cached = async (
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
  let latest = new Map<string, Bundle>()
  let status = statusLines(dir).flatMap((text) => limits(text, home('claude')))
  for (
    let b of [
      ...status,
      ...plans(dir, [...accounts, ...status.filter((b) => b.account)], fable),
    ]
  ) {
    let before = meter(latest.get(b.entity.eid))
    latest.set(
      b.entity.eid,
      b.rate_limit
        ? { ...b, rate_limit: { ...before, ...patch(before, meter(b), true) } }
        : b,
    )
  }
  return [...latest.values()]
}

/** Keep each account's newest reading as rows, where it is newer than the
 * one kept. */
export let read = async (
  g: Graph,
  dir: string | undefined = usageDir(),
): Promise<void> => {
  let rows = await cached(g, dir)
  let readings = rows.filter((b) => b.rate_limit)
  if (!readings.length) return
  let kept = new Map(
    (await g.get(readings.map((b) => b.entity.eid), ['rate_limit']))
      .filter((r) => r).map((r) => [r!.entity.eid, r!]),
  )
  let newer = readings.flatMap((b) => {
    let rate_limit = patch(meter(kept.get(b.entity.eid)), meter(b))
    return Object.keys(rate_limit).length ? [{ ...b, rate_limit }] : []
  })
  if (newer.length) {
    await g.apply([...rows.filter((b) => !b.rate_limit), ...newer], {
      trusted: true,
    })
  }
}
