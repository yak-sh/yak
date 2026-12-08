// Account choice for commands runs off graph rows. The runner and automatic
// dispatch ask the same question before spending a checkout.

import { system as systemClock } from '@yaks/fp'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { absolute } from '@yaks/file/local'
import { ACCOUNTS } from '@yaks/model'
import { freest, type Reading } from '@yaks/model/route'

/** An account a run signs in with: its row, and its directory. */
export type Account = { eid: string; home: string }

let comp = (b: Bundle | undefined, name: string): Comp | undefined =>
  b?.[name] as Comp | undefined

/** The account a request names, which must still be offered to runs. */
export let accountOf = async (g: Graph, eid: string): Promise<Account> => {
  let a = comp((await g.get([eid], ['account']))[0], 'account')
  if (!a?.home) throw new Error(`${eid} names no account`)
  if (!open(a, systemClock.now())) {
    throw new Error(`${a.home} is not offered to runs`)
  }
  return { eid, home: String(a.home) }
}

// An account a run may be given: offered, and its plan not yet ended.
let open = (a: Comp, now: number) =>
  a.offered === true && !(Date.parse(String(a.expires)) <= now)

/**
 * The accounts of a CLI's provider offered to runs (`account{offered}`), the
 * only ones a spawn signs in with: one never falls back to the box's default
 * login. An account whose plan has ended (`account{expires}`) is offered no
 * longer.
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
): Promise<Bundle[]> => {
  let provider = identityEid('provider', [runner])
  return (await g.read('.account *')).filter((b) => {
    let a = comp(b, 'account')
    return a && open(a, now) && a.provider == provider && a.home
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

/** The offered account a run is best given, and whether its plan is full.
 * One a person's live session runs on is left to that person while another
 * is under its pace ({@link freest} `kept`). */
export let offered = async (
  g: Graph,
  runner: string,
  now: number,
  accepts: (eid: string) => boolean = () => true,
): Promise<(Account & { full?: true }) | undefined> => {
  let rows = (await offeredTo(g, runner, now)).filter((b) =>
    accepts(b.entity.eid)
  )
  let homes = new Map(
    rows.map((b) => [b.entity.eid, String(comp(b, 'account')!.home)]),
  )
  let chosen = freest({
    accounts: [...homes].map(([account, home]) => ({
      account,
      name: home.slice(home.lastIndexOf('/') + 1),
    })),
    readings: (await g.read('.rate_limit *')).map((b) =>
      b.rate_limit as Reading
    ),
    now,
    kept: await operated(g, homes),
  })
  return chosen && {
    eid: chosen.account,
    home: homes.get(chosen.account)!,
    ...chosen.full ? { full: chosen.full } : {},
  }
}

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
