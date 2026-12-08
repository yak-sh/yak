// Account choice for commands runs off graph rows. The runner and automatic
// dispatch ask the same question before spending a checkout.

import { system as systemClock } from '@yaks/fp'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { absolute } from '@yaks/file/local'
import { ACCOUNTS } from '@yaks/model'
import { freest, type Reading } from '@yaks/model/route'
import { line } from '@yaks/query'

/** An account a run signs in with: its row, and its directory. */
export type Account = { eid: string; home: string }

type Choice = Account & { full?: true; why: string }
export type ReadUsage = (g: Graph) => Promise<Bundle[]>

export let spentPlan = (choice: Choice): string =>
  `No eligible account has plan capacity. ${choice.why}.`

let comp = (b: Bundle | undefined, name: string): Comp | undefined =>
  b?.[name] as Comp | undefined

/** The account a request names, which must still be offered to runs. */
export let accountOf = async (g: Graph, eid: string): Promise<Account> => {
  let a = comp((await g.get([eid], ['account']))[0], 'account')
  if (!a?.home) throw new Error(`${eid} names no account`)
  if (!open(a, systemClock.now(), a.home)) {
    throw new Error(`${a.home} is not offered to runs`)
  }
  return { eid, home: String(a.home) }
}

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
 * import { offeredTo } from '@yaks/spawn'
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

// The accounts a person's live session runs on (`session{operator}` not
// `ended`): the one whose directory holds its transcript's file.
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

// Count the first account request once per session. A request committed before
// its process starts takes a share too, so a burst sees its own assignments.
let assigned = async (g: Graph) => {
  let rows = await g.read(
    line`.entry .using.account !ask !lines .entry.session.session
      !entry.session.exit !entry.session.stop !entry.session.native
      .entry.session.session.ended!=true .order=entry.seq
      .fields=entry.session,using.account`,
  )
  let seen = new Set<unknown>()
  let counts = new Map<string, number>()
  for (let row of rows) {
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

/** Rank offered account rows with the usage and assignments in this graph. */
export let best = async (
  g: Graph,
  rows: Bundle[],
  now: number,
  readUsage?: ReadUsage,
): Promise<Choice | undefined> => {
  if (!rows.length) return
  let homes = new Map(
    rows.map((b) => [b.entity.eid, String(comp(b, 'account')!.home)]),
  )
  let [readings, cache, kept, running] = await Promise.all([
    g.read(line`.rate_limit.account=${[...homes.keys()]} .fields=rate_limit`),
    readUsage &&
      rows.some((b) =>
        comp(b, 'account')?.provider == identityEid('provider', ['claude'])
      )
      ? readUsage(g)
      : [],
    rows.length > 1 ? operated(g, homes) : [],
    rows.length > 1 ? assigned(g) : new Map<string, number>(),
  ])
  let chosen = freest({
    accounts: [...homes].map(([account, home]) => ({
      account,
      name: home.slice(home.lastIndexOf('/') + 1),
      running: running.get(account),
    })),
    readings: [...cache.filter((b) => b.rate_limit), ...readings]
      .map((b) => b.rate_limit as Reading),
    now,
    kept,
  })
  return chosen && {
    eid: chosen.account,
    home: homes.get(chosen.account)!,
    why: chosen.why,
    ...chosen.full ? { full: chosen.full } : {},
  }
}

/** The offered account a run is best given, and whether its plan is full.
 * One a person's live session runs on is left to that person while another
 * is under its pace ({@link freest} `kept`). */
export let offered = async (
  g: Graph,
  runner: string,
  now: number,
  accepts: (eid: string) => boolean = () => true,
  readUsage?: ReadUsage,
): Promise<Choice | undefined> => {
  let rows = (await offeredTo(g, runner, now)).filter((b) =>
    accepts(b.entity.eid)
  )
  return best(g, rows, now, readUsage)
}

export let PLAN_SPENT = 'Plan capacity unavailable'

export class PlanSpent extends Error {}

/** Whether the offered account for a local process model is already full.
 * Remote machines, recordings and transports that do not use a local CLI
 * account have no local plan to check. An unread plan may be tried. */
export let accountFull = async (
  g: Graph,
  using: Comp,
  now: number,
): Promise<boolean> => {
  let provider = comp(
    (await g.get([String(using.provider)], ['provider']))[0],
    'provider',
  )
  if (
    provider?.transport != 'process' || provider.machine || provider.recorded
  ) return false
  let runner = String(provider.api ?? provider.name)
  if (
    !Object.hasOwn(ACCOUNTS, runner) || !g.vocab.comp('account') ||
    !g.vocab.comp('rate_limit')
  ) {
    return false
  }
  let chosen = await offered(
    g,
    runner,
    now,
    (eid) => !using.account || eid == using.account,
  )
  return chosen?.full === true
}
