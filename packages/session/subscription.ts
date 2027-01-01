import type { Bundle, Comp, Graph } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import {
  type Burn,
  burning,
  GRADES,
  leeway,
  subscriptionDecision,
  WORK,
  type Work,
} from '@yaks/model/route'
import { line, sub } from '@yaks/query'
import {
  nameOf,
  offeredTo,
  overOf,
  ranked,
  readingsOf,
  type ReadUsage,
  reserved,
  type Signed,
} from './accounts.ts'

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

export type SubscriptionProvider = {
  name: string
  plan: 'claude' | 'codex'
}

/** The subscriptions the native harness reaches, each a provider of its
 * own name: `claude` (@yaks/claude) and `codex` (@yaks/openai). */
export const NATIVE_SUBSCRIPTIONS: readonly SubscriptionProvider[] = [
  { name: 'claude', plan: 'claude' },
  { name: 'codex', plan: 'codex' },
]

/** The subscriptions about to lose use they paid for, the soonest first
 * (@yaks/model/route `burning`). */
export let burns = async (
  g: Graph,
  now: number,
  readUsage?: ReadUsage,
  login?: (runner: string) => string | undefined,
): Promise<Burn[]> => {
  if (!g.vocab.comp('account') || !g.vocab.comp('rate_limit')) return []
  let rows = (await Promise.all(
    NATIVE_SUBSCRIPTIONS.map(({ plan }) =>
      offeredTo(g, plan, now, login?.(plan))
    ),
  )).flat()
  if (!rows.length) return []
  return burning({
    accounts: await ranked(g, rows, await reserved(g, rows), now),
    readings: await readingsOf(g, rows, readUsage),
    now,
  })
}

/** Resolve a tier on the subscription transports the caller can use. A
 * request `continuing` on the model and account an earlier step routed goes on
 * there up to 20 points over pace (@yaks/model/route `subscriptionRoute`), and
 * is told how far (`over`); new work on the session is routed by pace. The
 * operator's {@link reserved} account is taken last and run at most 5 points
 * over pace, except that a reset it holds is room. */
export let subscriptionUsing = async (
  g: Graph,
  using: Comp,
  transports: readonly SubscriptionProvider[],
  now: number,
  readUsage?: ReadUsage,
  login?: (runner: string) => string | undefined,
  accepts?: (account: string) => boolean,
  continuing = false,
): Promise<
  Signed & { eligible?: boolean; skipped?: { account: string; why: string }[] }
> => {
  let grade = GRADES.find((g) => g == using.grade)
  let work = (using.work ?? 'code') as Work
  let unavailable = { spent: 'No subscription has verified room.' }
  if (!grade || !Object.hasOwn(WORK, work)) return unavailable
  let offered = transports.map(({ name, plan }) => ({
    provider: identityEid('provider', [name]),
    plan: identityEid('provider', [plan]),
    runner: plan,
  }))
  let ids = [...new Set(offered.flatMap((o) => [o.provider, o.plan]))]
  if (!ids.length) return unavailable
  let [rows, edges] = await Promise.all([
    g.get(ids, ['provider']),
    g.read(
      line`.serves .edge.from=${ids} ${
        sub(
          g.vocab.comp('created')
            ? line`.fields=edge,serves,created.at`
            : line`.fields=edge,serves`,
        )
      }`,
    ),
  ])
  let providers = new Map(
    rows.filter(Boolean).map((b) => [
      b.entity.eid,
      comp(b, 'provider'),
    ]),
  )
  let admits = (provider?: Comp) =>
    !!provider && provider.offered !== false && !provider.recorded &&
    !provider.machine &&
    (!Array.isArray(provider.work) || provider.work.includes(work))
  let candidates = offered.filter(({ provider, plan }) => {
    let row = providers.get(provider)
    return admits(row) && admits(providers.get(plan)) &&
      (row?.plan ?? provider) == plan
  })
  if (!candidates.length) return unavailable
  let to = (b: Bundle) => String(comp(b, 'edge')?.to)
  let from = (b: Bundle) => String(comp(b, 'edge')?.from)
  let serves = new Set(edges.map((b) => `${from(b)}/${to(b)}`))
  let plans = new Map(candidates.map(({ plan, runner }) => [plan, runner]))
  let [grades, accounts] = await Promise.all([
    g.get([...new Set(edges.map(to))], ['model']),
    Promise.all(
      [...plans.values()].map((runner) =>
        offeredTo(g, runner, now, login?.(runner))
      ),
    ).then((rows) =>
      rows.flat().filter((b) => !accepts || accepts(b.entity.eid))
    ),
  ])
  let modelsById = new Map(
    grades.filter(Boolean).map((b) => [
      b.entity.eid,
      comp(b, 'model'),
    ]),
  )
  let mine = await reserved(g, accounts)
  let ranks = await ranked(g, accounts, mine, now)
  let readings = accounts.length ? await readingsOf(g, accounts, readUsage) : []
  let realtime = using.realtime === true
  let { chosen: choice, eligible, skipped } = subscriptionDecision({
    grade,
    work,
    now,
    offers: candidates.flatMap((candidate) =>
      edges.filter((b) =>
        from(b) == candidate.provider &&
        serves.has(`${candidate.plan}/${to(b)}`) &&
        modelsById.get(to(b))?.offered !== false
      ).map((b) => ({
        ...candidate,
        model: to(b),
        grade: modelsById.get(to(b))?.grade as string | undefined,
        work: modelsById.get(to(b))?.work as string[] | undefined,
        name: String(comp(b, 'serves')?.name),
        at: comp(b, 'created')?.at as string | undefined,
      }))
    ),
    accounts: ranks.map((a, i) => ({
      ...a,
      plan: String(comp(accounts[i], 'account')?.provider),
    })),
    realtime,
    ...using.model && using.account
      ? { held: { model: String(using.model), account: String(using.account) } }
      : {},
    continuing,
    readings,
  })
  if (!choice) return { ...unavailable, eligible, skipped }
  let { under, ...chosen } = choice
  let row = accounts.find((b) => b.entity.eid == chosen.account)
  let home = comp(row, 'account')?.home
  if (!home) return unavailable
  let rank = ranks.find((a) => a.account == chosen.account)!
  let over = overOf(
    nameOf(row!),
    under,
    leeway(rank, under, readings, now, realtime),
    realtime,
  )
  return {
    using: { ...using, ...chosen },
    home: String(home),
    skipped,
    ...over ? { over } : {},
  }
}
