// Account choice for commands runs off graph rows. The runner and automatic
// dispatch ask the same question before spending a checkout.

import { system as systemClock } from '@yaks/fp'
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { absolute } from '@yaks/file/local'
import {
  accountEid,
  ACCOUNTS,
  exhausted,
  type Limit,
  limitRows,
  metering,
  rateReadings,
} from '@yaks/model'
import {
  type Account as Ranked,
  freed,
  freest,
  leeway,
  type Reading,
} from '@yaks/model/route'
import { line } from '@yaks/query'
import { NEAR, type Over } from './meter.ts'

/** An account a run signs in with: its row, and its directory; `closed`
 * where a request named it and it is no longer offered to runs. */
export type Account = { eid: string; home: string; closed?: true }

type Choice = Account & {
  full?: true
  why: string
  under: number
  left: number
}
export type ReadUsage = (g: Graph) => Promise<Bundle[]>

export let spentPlan = (choice: Choice): string =>
  `No eligible account has plan capacity. ${choice.why}.`

/** The resets these accounts hold, neither used nor expired by `now`
 * (`plan_reset`): when each expires, by account. */
export let resetsOf = async (
  g: Graph,
  accounts: string[],
  now: number,
): Promise<Map<string, string[]>> => {
  let held = new Map<string, string[]>()
  if (!accounts.length || !g.vocab.comp('plan_reset')) return held
  let rows = await g.read(
    line`.plan_reset.account=${accounts} !plan_reset.used_at .fields=plan_reset`,
  )
  for (let b of rows) {
    let { account, expires } = comp(b, 'plan_reset')!
    if (!(Date.parse(String(expires)) > now)) continue
    let of = String(account)
    held.set(of, [...held.get(of) ?? [], String(expires)].sort())
  }
  return held
}

/** What the router needs of offered account rows: each one's name, the
 * resets it holds, and whether it is reserved for the operator, so taken last
 * and run at most a few points over pace. */
export let ranked = async (
  g: Graph,
  rows: Bundle[],
  reserved: readonly string[],
  now: number,
): Promise<Ranked[]> => {
  let held = await resetsOf(g, rows.map((b) => b.entity.eid), now)
  return rows.map((b) => {
    let account = b.entity.eid
    let resets = held.get(account)
    return {
      account,
      name: nameOf(b),
      ...reserved.includes(account) ? { last: true, paced: true } : {},
      ...resets ? { resets } : {},
    }
  })
}

/** What an account is called: its directory's last name (`.claude`). */
export let nameOf = (b: Bundle): string =>
  String(comp(b, 'account')?.home).split('/').at(-1)!

let comp = (b: Bundle | undefined, name: string): Comp | undefined =>
  b?.[name] as Comp | undefined

/** The account a request names, `closed` once it is no longer offered to
 * runs: a run that named it is given another (@yaks/spawn `accountFor`). */
export let accountOf = async (g: Graph, eid: string): Promise<Account> => {
  let a = comp((await g.get([eid], ['account']))[0], 'account')
  if (!a?.home) throw new Error(`${eid} names no account`)
  return {
    eid,
    home: String(a.home),
    ...open(a, systemClock.now(), a.home) ? {} : { closed: true as const },
  }
}

/** The long-lived token of the account in `home`, read by `reveal` from the
 * connection its row names (`account{token}`); nothing where it names none,
 * and its CLI signs in with the login it keeps there. */
export let tokenOf = async (
  g: Graph,
  home: string,
  reveal: (connection: string) => Promise<string | undefined>,
): Promise<string | undefined> => {
  let [row] = await g.get([accountEid(home)], ['account'])
  let token = comp(row, 'account')?.token
  return token ? await reveal(String(token)) : undefined
}

// An account withdrawn from runs: `account{offered: false}`, as the
// operator's own login is, or past `account{expires}`.
let withdrawn = (a: Comp | undefined, now: number) =>
  a?.offered === false || Date.parse(String(a?.expires)) <= now

// Codex already uses the box's login by default. Include that account when
// it has a row, unless it was explicitly withdrawn.
let codex = identityEid('provider', ['codex'])
let open = (a: Comp, now: number, defaultCodex?: unknown) =>
  (a.offered === true ||
    a.offered == null && a.provider == codex &&
      a.home === defaultCodex) &&
  !(Date.parse(String(a.expires)) <= now)

/**
 * The accounts of a CLI's provider offered to runs (`account{offered}`),
 * including Codex's existing login. Accounts past `account{expires}` are
 * left out.
 *
 * ```ts
 * import { offeredTo } from '@yaks/session/accounts'
 *
 * // let rows = await offeredTo(graph, 'claude')
 * ```
 */
export let offeredTo = async (
  g: Graph,
  runner: string,
  now: number = systemClock.now(),
  defaultCodex?: string,
): Promise<Bundle[]> => {
  let provider = identityEid('provider', [runner])
  return (await g.read(line`.account.provider=${provider} .fields=account`))
    .filter((b) => {
      let a = comp(b, 'account')
      return a && open(a, now, defaultCodex) && a.home
    })
}

/**
 * The accounts a person's live session runs on (`session{operator}` not
 * `ended`): the one whose directory holds its transcript's file. These are
 * reserved for the operator: taken last, and never given a run over their
 * weekly pace (@yaks/model/route `Account{last, paced}`), whichever account
 * that is today.
 *
 * ```ts
 * import { reserved } from '@yaks/session/accounts'
 *
 * // let mine = await reserved(graph, await offeredTo(graph, 'claude'))
 * ```
 */
export let reserved = (g: Graph, rows: Bundle[]): Promise<string[]> =>
  operated(
    g,
    new Map(rows.map((b) => [b.entity.eid, String(comp(b, 'account')?.home)])),
  )

let operated = async (g: Graph, homes: Map<string, string>) => {
  let live = await g.read('.session.operator=true&.session.ended!=true')
  let transcripts = live.map((b) => comp(b, 'session')?.transcript)
    .filter((t) => t != null).map(String)
  let files = transcripts.length ? await g.get(transcripts, ['file']) : []
  let paths = await Promise.all(files.map((f) => absolute(g, f)))
  return [...homes].filter(([, home]) =>
    paths.some((p) => p?.startsWith(`${home}/`))
  ).map(([eid]) => eid)
}

// A native session counts as working an account while it has asked on it,
// or been asked to, this recently.
const ASKING = 10 * 60_000

/** How many sessions each account has at work: of each command run not over,
 * and of each native session asking or asked to in the last ten minutes, the
 * most recent account request, once per session. A request committed before
 * its process or first step starts takes a share too, so a burst sees its own
 * assignments. */
export let assigned = async (
  g: Graph,
  now: number,
): Promise<Map<string, number>> => {
  let since = new Date(now - ASKING).toISOString()
  let [runs, native] = await Promise.all([
    // Command runs are @yaks/process's, where the graph declares them.
    !g.vocab.comp('exit') ? [] : g.read(
      line`.entry .using.account !ask !lines .entry.session.session
        !entry.session.exit !entry.session.stop !entry.session.native
        .entry.session.session.ended!=true .order=-entry.seq
        .fields=entry.session,using.account`,
    ),
    // When a native session asked is @yaks/provenance's `created`.
    !g.vocab.comp('created') ? [] : g.read(
      line`.entry .using.account .entry.session.native
        .entry.session.session.ended!=true .created.at>${since} .order=-entry.seq
        .fields=entry.session,using.account`,
    ),
  ])
  let seen = new Set<unknown>()
  let counts = new Map<string, number>()
  for (let row of [...runs, ...native]) {
    let session = comp(row, 'entry')?.session
    if (seen.has(session)) continue
    seen.add(session)
    let account = String(comp(row, 'using')?.account)
    counts.set(account, (counts.get(account) ?? 0) + 1)
  }
  return counts
}

// Account selection and its graph write share a turn. The turn ends before a
// caller waits on a process, while queued requests are visible to the next pick.
let turns = new WeakMap<Graph, Promise<unknown>>()
export let assigning = <T>(g: Graph, choose: () => Promise<T>): Promise<T> => {
  let turn = (turns.get(g) ?? Promise.resolve()).then(choose)
  turns.set(g, turn.catch(() => {}))
  return turn
}

/** The plan limits a provider answered with, as the rows that keep each
 * window's latest reading, read now, where this graph keeps them: a limit on
 * one model is on `model`. A provider's row is written only where it is
 * missing. */
export let limitReadings = async (
  g: Graph,
  limits?: Limit[],
  model?: Eid,
): Promise<Bundle[]> => {
  if (!limits?.length || !g.vocab.comp('rate_limit')) return []
  let rows = limitRows(metering(limits, model), new Date().toISOString())
  let there = new Set(
    (await g.get(
      rows.filter((b) => b.provider).map((b) => b.entity.eid),
      ['provider'],
    )).filter((b) => b?.provider).map((b) => b!.entity.eid),
  )
  return [
    ...rows.filter((b) => b.rate_limit || !there.has(b.entity.eid)),
    ...rateReadings(rows),
  ]
}

// The plan readings of these account rows: their `rate_limit` rows, and
// Claude's usage cache where one of them is Claude's.
/** The latest graph and local cache readings for the given account rows. */
export let readingsOf = async (
  g: Graph,
  rows: Bundle[],
  readUsage?: ReadUsage,
): Promise<Reading[]> => {
  let [readings, cache] = await Promise.all([
    g.read(
      line`.rate_limit.account=${
        rows.map((b) => b.entity.eid)
      } .fields=rate_limit`,
    ),
    readUsage &&
      rows.some((b) =>
        comp(b, 'account')?.provider == identityEid('provider', ['claude'])
      )
      ? readUsage(g)
      : [],
  ])
  return [...cache.filter((b) => b.rate_limit), ...readings]
    .map((b) => b.rate_limit as Reading)
}

/**
 * When an offered account of a CLI's provider has room for a run again, as
 * its plan readings say (@yaks/model `freed`): `now` where one has room
 * already, and nothing where no reading says when a spent window resets.
 *
 * ```ts
 * import { roomAt } from '@yaks/session/accounts'
 *
 * // let at = await roomAt(graph, 'claude', Date.now())
 * ```
 */
export let roomAt = async (
  g: Graph,
  runner: string,
  now: number,
  readUsage?: ReadUsage,
  realtime = false,
): Promise<string | undefined> => {
  let rows = await offeredTo(g, runner, now)
  if (!rows.length) return
  let mine = await reserved(g, rows)
  return freed({
    accounts: await ranked(g, rows, mine, now),
    readings: await readingsOf(g, rows, readUsage),
    now,
    realtime,
  })
}

/** Rank offered account rows with the usage and assignments in this graph:
 * over pace, only `realtime` work (a person waiting) finds room, and work
 * `continuing` on its account goes on over pace to a hard limit. */
export let best = async (
  g: Graph,
  rows: Bundle[],
  now: number,
  readUsage?: ReadUsage,
  realtime = false,
  continuing = false,
): Promise<Choice | undefined> => {
  if (!rows.length) return
  let homes = new Map(
    rows.map((b) => [b.entity.eid, String(comp(b, 'account')!.home)]),
  )
  let [readings, kept, running] = await Promise.all([
    readingsOf(g, rows, readUsage),
    operated(g, homes),
    rows.length > 1 ? assigned(g, now) : new Map<string, number>(),
  ])
  let accounts = await ranked(g, rows, kept, now)
  let chosen = freest({
    accounts: accounts.map((a) => ({
      ...a,
      running: running.get(a.account),
    })),
    readings,
    now,
    kept,
    realtime,
    continuing,
  })
  return chosen && {
    eid: chosen.account,
    home: homes.get(chosen.account)!,
    why: chosen.why,
    under: chosen.under,
    left: leeway(
      accounts.find((a) => a.account == chosen.account)!,
      chosen.under,
      readings,
      now,
      realtime,
    ),
    ...chosen.full ? { full: chosen.full } : {},
  }
}

/** The offered account a run is best given, and whether its plan is full.
 * One a person's live session runs on is left to that person while another
 * has room ({@link freest} `kept`). */
export let offered = async (
  g: Graph,
  runner: string,
  now: number,
  accepts: (eid: string) => boolean = () => true,
  readUsage?: ReadUsage,
  realtime = false,
): Promise<Choice | undefined> => {
  let rows = (await offeredTo(g, runner, now)).filter((b) =>
    accepts(b.entity.eid)
  )
  return best(g, rows, now, readUsage, realtime)
}

/** The account a step signs in with: the `using` to ask and record, the
 * account's directory, or why no account has room (`spent`); and, where the
 * account runs over its weekly pace or near a limit, by how many points
 * (`over`), which the step's meter line tells the model (./meter.ts). */
export type Signed = {
  using?: Comp
  home?: string
  spent?: string
  over?: Over
}

// The points an account a step was given runs over its weekly pace and has
// left before the step's session is held, where it is over or nearly held.
// Pace doesn't hold work a person waits on, so nothing is said of it there.
let tenth = (n: number) => Math.round(n * 10) / 10
export let overOf = (
  name: string,
  under: number,
  left: number,
  realtime = false,
): Over | undefined => {
  let over = realtime ? 0 : Math.max(0, -under)
  return over > 0 || left < NEAR
    ? { account: name, points: tenth(over), left: tenth(left) }
    : undefined
}

export let PLAN_SPENT = 'Plan capacity unavailable'

export class PlanSpent extends Error {}

// The CLI a provider runs on this machine, where it keeps accounts here
// (@yaks/model `ACCOUNTS`): none for remote machines, recordings and
// transports that run no local CLI.
let localRunner = async (g: Graph, provider: unknown) => {
  if (!provider || !g.vocab.comp('account') || !g.vocab.comp('rate_limit')) {
    return
  }
  let row = comp((await g.get([String(provider)], ['provider']))[0], 'provider')
  if (row?.transport != 'process' || row.machine || row.recorded) return
  let runner = String(row.api ?? row.name)
  return Object.hasOwn(ACCOUNTS, runner) ? runner : undefined
}

// A provider that runs no CLI here but spends another's plan
// (`provider.plan`: `openai` signed in with a ChatGPT grant spends Codex's)
// has no account to choose, so it asks nothing once a window of that plan's
// account here reads used up: past it, every request spends paid credits.
let planUsedUp = async (
  g: Graph,
  provider: unknown,
  now: number,
  login?: (runner: string) => string | undefined,
): Promise<string | undefined> => {
  if (!provider || !g.vocab.comp('rate_limit')) return
  let plan = comp(
    (await g.get([String(provider)], ['provider']))[0],
    'provider',
  )
    ?.plan
  if (!plan) return
  let name = String(
    comp((await g.get([String(plan)], ['provider']))[0], 'provider')?.name ??
      'its',
  )
  let home = Object.hasOwn(ACCOUNTS, name) ? login?.(name) : undefined
  let readings = (await g.read(
    line`.rate_limit.provider=${String(plan)} .fields=rate_limit`,
  )).map((b) => b.rate_limit as Reading)
  let used = exhausted(
    readings.filter((r) =>
      !r.model && (!home || r.account == accountEid(home))
    ),
    now,
  )
  return used &&
    `${name}'s plan has used ${used.used}% of a window that resets ` +
      `${used.resets ?? 'at a time it did not say'}; past its limit every ` +
      'request spends paid credits.'
}

/** Whether a local process model has no account to run on: the one its
 * `using` names is full or withdrawn from runs, or the offered one is full.
 * Remote machines, recordings and transports that do not use a local CLI
 * account have no local plan to check. An unread plan may be tried. */
export let accountFull = async (
  g: Graph,
  using: Comp,
  now: number,
): Promise<boolean> => {
  let runner = await localRunner(g, using.provider)
  if (!runner) return false
  if (using.account) {
    let [named] = await g.get([String(using.account)], ['account'])
    if (withdrawn(comp(named, 'account'), now)) return true
  }
  let chosen = await offered(
    g,
    runner,
    now,
    (eid) => !using.account || eid == using.account,
    undefined,
    using.realtime === true,
  )
  return chosen?.full === true
}

/**
 * The `using` a native session's step asks with, and the directory of the
 * account its provider's CLI signs in with. Where the provider runs a local
 * CLI that keeps accounts, that is the offered account `using` names, else
 * the one {@link offered} gives it, written into `using{account}` so the
 * step's ask records it and every later step reads it back: a session keeps
 * one account, and its prompt cache, until it moves to another provider or
 * that account's plan is spent. Pace chose that account when the session
 * started; a request `continuing` there goes on up to 20 points over pace, 5
 * on the operator's {@link reserved} account, and is told so (`over`). New
 * work on the session (a fork, a
 * resume after its cache expired) keeps the account only while it is under pace.
 *
 * Where no offered account has room, the step is not asked: `spent` says why,
 * and the session moves on as from a spent plan. So does one with no offered
 * account whose CLI's own login (`login`, the directory it signs in with
 * unnamed) is withdrawn from runs (`account{offered: false}`), as the
 * operator's ~/.claude is. Any other provider, or none offered and a login
 * not withdrawn, leaves `using` as it is.
 *
 * ```ts
 * import { accountUsing } from '@yaks/session/accounts'
 *
 * // let { using, home, spent } = await accountUsing(graph, asked, Date.now())
 * ```
 */
export let accountUsing = async (
  g: Graph,
  using: Comp | undefined,
  now: number,
  readUsage?: ReadUsage,
  login?: (runner: string) => string | undefined,
  continuing = false,
): Promise<Signed> => {
  let runner = await localRunner(g, using?.provider)
  if (!using) return { using }
  if (!runner) {
    let spent = await planUsedUp(g, using.provider, now, login)
    return spent ? { using, spent } : { using }
  }
  let own = login?.(runner)
  let rows = await offeredTo(g, runner, now, own)
  let realtime = using.realtime === true
  let named = rows.find((b) => b.entity.eid == using.account)
  let kept = named &&
    await best(g, [named], now, readUsage, realtime, continuing)
  if (kept && !kept.full) {
    let over = overOf(nameOf(named!), kept.under, kept.left, realtime)
    return { using, home: kept.home, ...over ? { over } : {} }
  }
  let chosen = await best(g, rows, now, readUsage, realtime)
  if (chosen && !chosen.full) {
    let row = rows.find((b) => b.entity.eid == chosen.eid)!
    let over = overOf(nameOf(row), chosen.under, chosen.left, realtime)
    return {
      using: { ...using, account: chosen.eid },
      home: chosen.home,
      ...over ? { over } : {},
    }
  }
  // A refused step keeps the offered account it ran on, so the session goes
  // on there once that account has room again, its prompt cache intact.
  let { account: _, ...rest } = using
  if (chosen) return { using: named ? using : rest, spent: spentPlan(chosen) }
  let [mine] = own ? await g.get([accountEid(own)], ['account']) : []
  return withdrawn(comp(mine, 'account'), now)
    ? {
      using: rest,
      spent: `No ${runner} account is offered to runs, and ${own} is ` +
        'withdrawn from them.',
    }
    : { using: rest }
}
